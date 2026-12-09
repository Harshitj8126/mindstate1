// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — RULE-BUILDING ASSISTANT
//
// LLM-powered natural-language → AutomationRule builder. The owner types
// something like "auto-reply when messages contain 'complaint'" and the
// assistant returns a fully-formed AutomationRule (or asks a clarifying
// question when critical info is missing).
//
// Flow:
//   1. Gather tenant context — available channels (ConnectedChannel rows),
//      teammates (User rows), labels (ConversationLabel rows), and the
//      Chatbot's business hours. Sent to the LLM so its response uses
//      real IDs + names the tenant actually has.
//   2. Build a system prompt explaining the 6 automation families, the
//      trigger/condition/action model, and the exact JSON shape to return.
//   3. Call the Z.AI LLM with thinking disabled (we want fast structured
//      output, not chain-of-thought).
//   4. Parse the JSON response — either { needsMoreInfo: true, question }
//      or a full rule object.
//   5. If complete: persist the AutomationRule with a generated name +
//      plain-English description (the summary produced by the engine's
//      generateRuleSummary function).
//   6. Return { needsMoreInfo, question?, rule? } so the caller (UI or API)
//      can either ask for more info or confirm the rule was created.
//
// Five exact test cases from the spec:
//   - "create a ticket whenever a message is flagged" → trigger=message_flagged, action=create_ticket (no missing info needed)
//   - "auto-reply when messages contain certain words or phrases" → needsMoreInfo: "Which words or phrases?" → then trigger=keyword_match, action=reply
//   - "auto-reply outside business hours" → trigger=business_hours (outside), action=reply (asks for reply text if missing)
//   - "assign new chats round robin" → trigger=message_received, action=round_robin
//   - "flag messages containing certain words or patterns" → needsMoreInfo: "Which words or patterns?" → then trigger=keyword_match, action=flag
// ════════════════════════════════════════════════════════════════════════════

import ZAI from "z-ai-web-dev-sdk"
import { db } from "./db"
import {
  parseRule,
  generateRuleSummary,
  type ParsedAutomationRule,
} from "./automation-engine"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface BuildRuleResult {
  needsMoreInfo: boolean
  question?: string
  rule?: {
    id: string
    name: string
    description: string
    family: string
    triggerType: string
    triggerConfig: Record<string, unknown>
    conditions: unknown[]
    actions: unknown[]
    enabled: boolean
    priority: number
    executionCount: number
    lastExecutedAt: string | null
    createdAt: string
  }
}

interface LLMRuleResponse {
  needsMoreInfo?: boolean
  question?: string
  name?: string
  description?: string
  family?: string
  triggerType?: string
  triggerConfig?: Record<string, unknown>
  conditions?: unknown[]
  actions?: unknown[]
}

// ─── System prompt ──────────────────────────────────────────────────────────

/**
 * Build the system prompt for the rule-building assistant. Includes:
 *   - The 6 automation families + their purpose
 *   - The trigger/condition/action model with all valid values
 *   - The exact JSON shape the LLM must return
 *   - The tenant's available channels, teammates, and labels (so the LLM
 *     uses real IDs + names)
 *   - The 5 example requests the spec calls out
 */
function buildSystemPrompt(ctx: {
  channels: Array<{ id: string; type: string; label: string | null; phoneNumber: string | null; accountUsername: string | null }>
  teammates: Array<{ id: string; name: string | null; email: string; role: string }>
  labels: Array<{ id: string; name: string; color: string }>
  businessHoursStart: string
  businessHoursEnd: string
}): string {
  const channelLines = ctx.channels.length === 0
    ? "  (no connected channels — only 'widget', 'whatsapp', 'demo' channels available)"
    : ctx.channels
        .map((c) => `  - id="${c.id}" type="${c.type}" label="${c.label || ""}" phone="${c.phoneNumber || ""}" username="${c.accountUsername || ""}"`)
        .join("\n")
  const teammateLines = ctx.teammates.length === 0
    ? "  (no teammates yet — only the owner)"
    : ctx.teammates
        .map((t) => `  - id="${t.id}" name="${t.name || t.email}" role="${t.role}"`)
        .join("\n")
  const labelLines = ctx.labels.length === 0
    ? "  (no labels yet)"
    : ctx.labels
        .map((l) => `  - id="${l.id}" name="${l.name}" color="${l.color}"`)
        .join("\n")

  return `You are the MindStack AI Rule-Building Assistant. You convert a tenant owner's plain-English request into a JSON AutomationRule. If critical information is missing, you respond with a clarifying question instead of a rule.

# The 6 Automation Families
- auto_reply     — automatically reply to the customer with a fixed message
- auto_ticket    — create an internal ticket (Phase 3: stored as a PrivateNote with [TICKET] prefix)
- auto_assign    — assign the conversation to a specific teammate (or round-robin)
- auto_escalate  — mark the conversation as escalated + notify a teammate
- auto_flag      — flag the message (sets Message.isFlagged + applies a "🚩 Flagged" label)
- auto_notify    — add an internal notification note (NOT sent to the customer)

# Trigger types
- message_received     — fires on every inbound message
- message_flagged      — fires when a message is flagged (either by auto_flag or a teammate)
- conversation_assigned — fires when a conversation is assigned (Phase 3 future)
- no_reply_within      — fires when no reply is sent within N minutes (triggerConfig: { minutes: number })
- business_hours       — fires when outside/inside business hours (triggerConfig: { mode: "outside" | "inside" })
- keyword_match        — fires on a message containing one of the configured keywords (triggerConfig: { keywords: string[] })
- pattern_match        — fires on a message matching one of the configured regex patterns (triggerConfig: { patterns: string[] })
- ai_escalation        — fires when the chatbot escalates a conversation

# Condition types (AND-combined; all must pass for the rule to fire)
- keyword              — value: comma-separated keywords or string[]
- channel              — value: "whatsapp" | "widget" | "demo" | "instagram" | "whatsapp_qr"
- connected_channel    — value: a connectedChannel id
- label                — value: a conversation label name
- assigned_to          — value: a userId, or "unassigned"
- time_of_day          — value: "inside" or "outside" (relative to Chatbot business hours: ${ctx.businessHoursStart}–${ctx.businessHoursEnd})
- day_of_week          — value: comma-separated day names (e.g. "monday,tuesday")
- customer_has_label   — value: a contact label name
- message_is_flagged   — value: "true" or "false"

# Action types (executed in order)
- reply                — config: { text: string } — the reply to send to the customer
- create_ticket        — config: { ticketText: string } — the ticket summary
- assign               — config: { assigneeId: string } — a teammate userId
- escalate             — config: { message?: string, notifyUserId?: string } — escalate + notify
- flag                 — config: {} — flag the message
- notify               — config: { message: string, notifyUserId?: string } — internal note
- send_webhook         — config: { url: string, payload?: object } — fires a webhook (Phase 3 stub)
- round_robin          — config: { userIds?: string[] } — round-robin assignment (omit userIds for all active teammates)

# Available context for THIS tenant
Connected channels:
${channelLines}
Teammates:
${teammateLines}
Conversation labels:
${labelLines}
Business hours: ${ctx.businessHoursStart} to ${ctx.businessHoursEnd} (IST)

# Response format
Respond with a SINGLE JSON object — no markdown, no prose before/after. The shape is either:

{ "needsMoreInfo": true, "question": "<one-sentence clarifying question>" }

OR

{
  "needsMoreInfo": false,
  "name": "<short human-readable name>",
  "description": "<one-sentence plain-English summary>",
  "family": "auto_reply | auto_ticket | auto_assign | auto_escalate | auto_flag | auto_notify",
  "triggerType": "<one of the trigger types above>",
  "triggerConfig": { ... trigger-specific config ... },
  "conditions": [ { "type": "...", "value": "..." }, ... ],
  "actions": [ { "type": "...", "config": { ... } }, ... ]
}

# Rules
1. If the user mentions specific words or phrases, use triggerType="keyword_match" with triggerConfig.keywords = [...]. If they said "certain words or phrases" without specifying, ask which words.
2. If the user mentions patterns or regex, use triggerType="pattern_match" with triggerConfig.patterns = [...]. If they said "patterns" without specifying, ask which patterns.
3. If the user mentions "outside business hours" or "after hours", use triggerType="business_hours" with triggerConfig.mode="outside". If they mention "during business hours", use mode="inside".
4. If the user mentions round-robin assignment, use action.type="round_robin".
5. If the user mentions a specific teammate, use action.type="assign" with config.assigneeId set to their userId (from the teammate list above).
6. If the user mentions flagging, use action.type="flag".
7. If the user mentions creating a ticket on flagged messages, use triggerType="message_flagged" + action.type="create_ticket".
8. If the user mentions auto-reply, the reply text MUST be specified. If they didn't provide it, ASK for the reply text (needsMoreInfo). Pick a sensible default only if they implied one (e.g. "auto-reply outside hours" → use a reasonable "we're closed" message).
9. The "name" should be a short human-readable label like "Auto-reply to complaints" or "Round-robin assignment".
10. The "description" is a one-sentence plain-English summary like "When a message is received containing 'complaint', automatically reply with an apology."

# Examples
User: "create a ticket whenever a message is flagged"
Response: { "needsMoreInfo": false, "name": "Auto-ticket on flag", "description": "When a message is flagged, automatically create a ticket.", "family": "auto_ticket", "triggerType": "message_flagged", "triggerConfig": {}, "conditions": [], "actions": [{ "type": "create_ticket", "config": { "ticketText": "Flagged message needs review" } }] }

User: "auto-reply when messages contain certain words or phrases"
Response: { "needsMoreInfo": true, "question": "Which words or phrases should trigger the auto-reply?" }

User: "auto-reply when messages contain 'complaint' or 'issue' with text 'Sorry to hear that — we'll look into it.'"
Response: { "needsMoreInfo": false, "name": "Auto-reply to complaints", "description": "When a message is received containing 'complaint' or 'issue', automatically reply with an apology.", "family": "auto_reply", "triggerType": "keyword_match", "triggerConfig": { "keywords": ["complaint", "issue"] }, "conditions": [], "actions": [{ "type": "reply", "config": { "text": "Sorry to hear that — we'll look into it." } }] }

User: "auto-reply outside business hours"
Response: { "needsMoreInfo": false, "name": "After-hours auto-reply", "description": "When a message is received outside business hours, automatically reply with a 'we're closed' message.", "family": "auto_reply", "triggerType": "business_hours", "triggerConfig": { "mode": "outside" }, "conditions": [], "actions": [{ "type": "reply", "config": { "text": "Thanks for reaching out! We're currently outside business hours (${ctx.businessHoursStart}–${ctx.businessHoursEnd} IST). We'll get back to you when we reopen." } }] }

User: "assign new chats round robin"
Response: { "needsMoreInfo": false, "name": "Round-robin assignment", "description": "When a new message is received, assign round-robin to a teammate.", "family": "auto_assign", "triggerType": "message_received", "triggerConfig": {}, "conditions": [], "actions": [{ "type": "round_robin", "config": {} }] }

User: "flag messages containing certain words or patterns"
Response: { "needsMoreInfo": true, "question": "Which words or patterns should trigger the flag?" }`
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Build an AutomationRule from a plain-English request. Flow:
 *   1. Gather tenant context (channels, teammates, labels, business hours).
 *   2. Build the system prompt with the context inlined.
 *   3. Send the user's text + optional conversation history to the Z.AI LLM.
 *   4. Parse the JSON response.
 *   5. If needsMoreInfo → return the question so the caller can ask the user.
 *   6. If a complete rule → persist an AutomationRule row + return the
 *      parsed rule with the LLM-generated name + plain-English description.
 *
 * On any error (LLM failure, malformed JSON, persistence failure), throws
 * with a clear message — the API route catches + returns a 500.
 */
export async function buildRuleFromText(
  tenantId: string,
  text: string,
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>,
): Promise<BuildRuleResult> {
  if (!text || !text.trim()) {
    return { needsMoreInfo: true, question: "What would you like the automation to do?" }
  }

  // 1. Gather tenant context.
  const [channels, teammates, labels, chatbot] = await Promise.all([
    db.connectedChannel.findMany({
      where: { tenantId },
      select: { id: true, type: true, label: true, phoneNumber: true, accountUsername: true },
      take: 50,
    }),
    db.user.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, email: true, role: true },
      take: 50,
    }),
    db.conversationLabel.findMany({
      where: { tenantId },
      select: { id: true, name: true, color: true },
      take: 50,
    }),
    db.chatbot.findFirst({
      where: { tenantId, isActive: true },
      select: { businessHoursStart: true, businessHoursEnd: true },
    }),
  ])

  const businessHoursStart = chatbot?.businessHoursStart || "09:00"
  const businessHoursEnd = chatbot?.businessHoursEnd || "21:00"

  // 2. Build the system prompt.
  const systemPrompt = buildSystemPrompt({
    channels,
    teammates,
    labels,
    businessHoursStart,
    businessHoursEnd,
  })

  // 3. Call the Z.AI LLM.
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: systemPrompt },
  ]
  if (conversationHistory && conversationHistory.length > 0) {
    for (const m of conversationHistory.slice(-6)) {
      messages.push({ role: m.role, content: m.content })
    }
  }
  messages.push({ role: "user", content: text })

  let llmResponse: string
  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: messages as any,
      thinking: { type: "disabled" },
    })
    llmResponse = (completion.choices[0]?.message?.content || "").trim()
  } catch (e: any) {
    throw new Error(`Rule-assistant LLM call failed: ${e?.message || String(e)}`)
  }

  if (!llmResponse) {
    throw new Error("Rule-assistant LLM returned empty response")
  }

  // 4. Parse the JSON response — extract the first JSON object from the
  //    response (the LLM may wrap it in markdown ```json ... ``` fences).
  const parsed = extractJsonFromResponse(llmResponse)
  if (!parsed) {
    throw new Error("Rule-assistant LLM response was not valid JSON")
  }

  // 5. If needsMoreInfo, return the question.
  if (parsed.needsMoreInfo) {
    return {
      needsMoreInfo: true,
      question: parsed.question || "Could you provide more details about the automation you want?",
    }
  }

  // 6. Validate the rule shape + persist.
  const validated = validateRuleShape(parsed)
  // Generate the name + description if the LLM didn't provide them.
  const name = (parsed.name || "").trim() || generateDefaultName(validated)
  // Build a minimal ParsedAutomationRule-shape for generateRuleSummary — it
  // needs the full structure but only family/triggerType/triggerConfig/
  // conditions/actions are used by the summary functions.
  const ruleForSummary: ParsedAutomationRule = {
    id: "",
    tenantId,
    name,
    description: null,
    family: validated.family,
    enabled: true,
    priority: 50,
    triggerType: validated.triggerType,
    triggerConfig: validated.triggerConfig,
    conditions: (validated.conditions as ParsedAutomationRule["conditions"]) || [],
    actions: (validated.actions as ParsedAutomationRule["actions"]) || [],
    executionCount: 0,
    lastExecutedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  const description = (parsed.description || "").trim() || generateRuleSummary(ruleForSummary)

  // Pick a sensible default priority — rules created via the assistant
  // get priority 50 (higher than manually-created rules at 100, so the
  // assistant's rules fire first when overlapping).
  const priority = 50

  const created = await db.automationRule.create({
    data: {
      tenantId,
      name,
      description,
      family: validated.family,
      enabled: true,
      priority,
      triggerType: validated.triggerType,
      triggerConfig: JSON.stringify(validated.triggerConfig || {}),
      conditions: validated.conditions && validated.conditions.length > 0 ? JSON.stringify(validated.conditions) : null,
      actions: JSON.stringify(validated.actions || []),
    },
  })

  const parsedRow = parseRule(created)
  return {
    needsMoreInfo: false,
    rule: serializeRule(parsedRow),
  }
}

/** Serialize a ParsedAutomationRule for the API response. */
function serializeRule(rule: ParsedAutomationRule): BuildRuleResult["rule"] {
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description || generateRuleSummary(rule),
    family: rule.family,
    triggerType: rule.triggerType,
    triggerConfig: rule.triggerConfig,
    conditions: rule.conditions,
    actions: rule.actions,
    enabled: rule.enabled,
    priority: rule.priority,
    executionCount: rule.executionCount,
    lastExecutedAt: rule.lastExecutedAt ? rule.lastExecutedAt.toISOString() : null,
    createdAt: rule.createdAt.toISOString(),
  }
}

// ─── JSON extraction + validation ──────────────────────────────────────────

/**
 * Extract the first JSON object from a possibly-markdown-fenced LLM response.
 * Handles:
 *   - Bare JSON: '{ "needsMoreInfo": true, ... }'
 *   - Markdown code fences: '```json\n{ ... }\n```'
 *   - Surrounding prose: 'Here is the rule:\n{ ... }\nHope this helps!'
 *   - Multiple JSON objects (returns the first).
 *
 * Returns null if no JSON object can be parsed.
 */
export function extractJsonFromResponse(text: string): LLMRuleResponse | null {
  if (!text) return null
  let t = text.trim()

  // Strip leading markdown code fences if present.
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t)
  if (fenceMatch) {
    t = fenceMatch[1].trim()
  }

  // Find the first '{' and the matching closing '}' (balanced).
  const start = t.indexOf("{")
  if (start === -1) return null
  let depth = 0
  let end = -1
  let inString = false
  let escaped = false
  for (let i = start; i < t.length; i++) {
    const ch = t[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
    } else {
      if (ch === '"') {
        inString = true
      } else if (ch === "{") {
        depth++
      } else if (ch === "}") {
        depth--
        if (depth === 0) {
          end = i
          break
        }
      }
    }
  }
  if (end === -1) return null
  const jsonStr = t.slice(start, end + 1)
  try {
    return JSON.parse(jsonStr) as LLMRuleResponse
  } catch {
    return null
  }
}

const VALID_FAMILIES = new Set([
  "auto_reply",
  "auto_ticket",
  "auto_assign",
  "auto_escalate",
  "auto_flag",
  "auto_notify",
])

const VALID_TRIGGERS = new Set([
  "message_received",
  "message_flagged",
  "conversation_assigned",
  "no_reply_within",
  "business_hours",
  "keyword_match",
  "pattern_match",
  "ai_escalation",
])

const VALID_ACTION_TYPES = new Set([
  "reply",
  "create_ticket",
  "assign",
  "escalate",
  "flag",
  "notify",
  "send_webhook",
  "round_robin",
])

/**
 * Validate the LLM's rule shape. Throws on invalid input. Returns a
 * normalized version with defaults applied (empty conditions/actions
 * arrays, etc.).
 */
export function validateRuleShape(parsed: LLMRuleResponse): {
  family: string
  triggerType: string
  triggerConfig: Record<string, unknown>
  conditions: unknown[]
  actions: unknown[]
} {
  if (!parsed) throw new Error("LLM returned no rule object")
  const family = (parsed.family || "").trim().toLowerCase()
  if (!VALID_FAMILIES.has(family)) {
    throw new Error(`LLM returned invalid family: "${parsed.family}"`)
  }
  const triggerType = (parsed.triggerType || "").trim().toLowerCase()
  if (!VALID_TRIGGERS.has(triggerType)) {
    throw new Error(`LLM returned invalid triggerType: "${parsed.triggerType}"`)
  }
  const triggerConfig =
    parsed.triggerConfig && typeof parsed.triggerConfig === "object" && !Array.isArray(parsed.triggerConfig)
      ? (parsed.triggerConfig as Record<string, unknown>)
      : {}

  let conditions: unknown[] = []
  if (Array.isArray(parsed.conditions)) {
    conditions = parsed.conditions.filter((c) => c && typeof c === "object")
  }

  let actions: unknown[] = []
  if (Array.isArray(parsed.actions)) {
    actions = parsed.actions.filter((a) => a && typeof a === "object")
    // Validate each action has a known type.
    for (const a of actions) {
      const action = a as { type?: string }
      if (!action.type || !VALID_ACTION_TYPES.has(action.type)) {
        throw new Error(`LLM returned invalid action type: "${action.type}"`)
      }
    }
  }
  if (actions.length === 0) {
    throw new Error("LLM returned rule with no actions")
  }

  // Validate triggerConfig for keyword/pattern triggers.
  if (triggerType === "keyword_match") {
    const keywords = (triggerConfig as { keywords?: unknown }).keywords
    if (!Array.isArray(keywords) || keywords.length === 0) {
      throw new Error("keyword_match trigger requires triggerConfig.keywords as a non-empty array")
    }
  }
  if (triggerType === "pattern_match") {
    const patterns = (triggerConfig as { patterns?: unknown }).patterns
    if (!Array.isArray(patterns) || patterns.length === 0) {
      throw new Error("pattern_match trigger requires triggerConfig.patterns as a non-empty array")
    }
  }
  if (triggerType === "no_reply_within") {
    const minutes = Number((triggerConfig as { minutes?: unknown }).minutes ?? null)
    if (isNaN(minutes) || minutes <= 0) {
      throw new Error("no_reply_within trigger requires triggerConfig.minutes as a positive number")
    }
  }
  if (triggerType === "business_hours") {
    const mode = String((triggerConfig as { mode?: unknown }).mode || "outside").toLowerCase()
    if (mode !== "inside" && mode !== "outside") {
      throw new Error("business_hours trigger requires triggerConfig.mode as 'inside' or 'outside'")
    }
    ;(triggerConfig as { mode?: string }).mode = mode
  }

  // Validate action config requirements.
  for (const a of actions) {
    const action = a as { type: string; config?: Record<string, unknown> }
    const cfg = action.config || {}
    if (action.type === "reply") {
      if (typeof cfg.text !== "string" || !cfg.text.trim()) {
        throw new Error("reply action requires config.text")
      }
    }
    if (action.type === "create_ticket") {
      // ticketText optional — defaults to a generic message at execution time.
    }
    if (action.type === "assign") {
      if (typeof cfg.assigneeId !== "string" || !cfg.assigneeId.trim()) {
        throw new Error("assign action requires config.assigneeId")
      }
    }
    if (action.type === "notify") {
      if (typeof cfg.message !== "string" || !cfg.message.trim()) {
        throw new Error("notify action requires config.message")
      }
    }
    if (action.type === "send_webhook") {
      if (typeof cfg.url !== "string" || !cfg.url.trim()) {
        throw new Error("send_webhook action requires config.url")
      }
    }
  }

  return { family, triggerType, triggerConfig, conditions, actions }
}

/** Generate a default rule name when the LLM didn't provide one. Based on
 *  the family + triggerType. */
function generateDefaultName(rule: {
  family: string
  triggerType: string
  triggerConfig: Record<string, unknown>
  actions: unknown[]
}): string {
  const familyLabel: Record<string, string> = {
    auto_reply: "Auto-reply",
    auto_ticket: "Auto-ticket",
    auto_assign: "Auto-assign",
    auto_escalate: "Auto-escalate",
    auto_flag: "Auto-flag",
    auto_notify: "Auto-notify",
  }
  const prefix = familyLabel[rule.family] || "Automation"
  if (rule.triggerType === "keyword_match") {
    const kws = rule.triggerConfig.keywords
    if (Array.isArray(kws) && kws.length > 0) {
      return `${prefix} on "${(kws as string[]).slice(0, 3).join(", ")}"`
    }
  }
  if (rule.triggerType === "business_hours") {
    const mode = String(rule.triggerConfig.mode || "outside")
    return `${prefix} ${mode} business hours`
  }
  if (rule.triggerType === "message_flagged") {
    return `${prefix} on flagged message`
  }
  if (rule.triggerType === "no_reply_within") {
    const m = Number(rule.triggerConfig.minutes ?? 0)
    return `${prefix} after ${m}m no-reply`
  }
  return prefix
}
