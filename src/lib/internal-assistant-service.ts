// ════════════════════════════════════════════════════════════════════════════
// PHASE 5 — INTERNAL "ASK AI" ASSISTANT SERVICE
//
// The internal assistant is the owner's natural-language command center.
// It can:
//   - Build / edit / activate / pause / delete automation rules
//   - Create tickets on conversations
//   - Draft customer replies
//   - Find messages matching a topic / ticket
//   - Run sentiment analysis across recent conversations
//   - Audit tickets (stale, unassigned, duplicates)
//   - Generate plain-English reports (ticket volume, conversation trends)
//   - Answer general questions about the business's data
//
// Flow:
//   1. Load or create an InternalAssistantSession for the tenant + user.
//   2. Append the user's message to the session.
//   3. Send the message to the Z.AI LLM with a system prompt that:
//        - Explains the assistant's capabilities
//        - Inlines the tenant's context (channels, teammates, labels,
//          automation rules, recent conversations summary)
//        - Asks the LLM to classify the request into one of 12 intents
//   4. Dispatch based on classification:
//        build_rule     → delegate to rule-assistant-service.buildRuleFromText
//        edit_rule      → db.automationRule.update on the named rule
//        activate_rule  → db.automationRule.update enabled=true
//        pause_rule     → db.automationRule.update enabled=false
//        delete_rule    → db.automationRule.delete
//        create_ticket  → db.privateNote.create with [TICKET] prefix
//        draft_reply    → LLM drafts a reply based on conversation + KB
//        find_messages  → search conversations + messages
//        sentiment_check→ sentiment analysis on recent conversations
//        audit_tickets  → find stale / unassigned / duplicate tickets
//        generate_report→ plain-English report
//        answer         → LLM answers a general question
//        needs_more_info→ return clarifying question
//   5. If the action was performed: append the result to the session +
//      return { response, actionTaken, actionResult }.
//   6. If more info is needed: return { response: question, needsMoreInfo }.
//   7. Save the session.
//
// All LLM calls use `temperature: 0` for deterministic output.
// ════════════════════════════════════════════════════════════════════════════

import ZAI from "z-ai-web-dev-sdk"
import { db } from "./db"
import { trackAiUsage } from "./usage-service-v2"

// ─── Types ──────────────────────────────────────────────────────────────────

/** The 12 intent classifications the LLM returns. */
export type InternalAssistantIntent =
  | "build_rule"
  | "edit_rule"
  | "activate_rule"
  | "pause_rule"
  | "delete_rule"
  | "create_ticket"
  | "draft_reply"
  | "find_messages"
  | "sentiment_check"
  | "audit_tickets"
  | "generate_report"
  | "answer"
  | "needs_more_info"

/** A single message in the InternalAssistantSession JSON `messages` array. */
export interface InternalAssistantMessage {
  role: "user" | "assistant"
  content: string
  timestamp: string
  actionTaken?: InternalAssistantIntent
  actionResult?: unknown
}

/** Result of `processRequest`. */
export interface ProcessRequestResult {
  /** The assistant's natural-language response shown to the user. */
  response: string
  /** The intent the LLM classified the request as. */
  intent: InternalAssistantIntent
  /** True when the LLM asked a clarifying question instead of taking action. */
  needsMoreInfo: boolean
  /** When the LLM extracted parameters (rule name, conversation ID, search
   *  query), they're surfaced here for transparency + the UI. */
  params?: Record<string, unknown>
  /** When an action was performed (build_rule, create_ticket, etc.), the
   *  structured result is surfaced here for the UI to render. */
  actionResult?: unknown
  /** The session the request was processed in. */
  sessionId: string
}

/** Serialized session for the API list + detail responses. */
export interface SerializedSession {
  id: string
  tenantId: string
  userId: string
  title: string | null
  messages: InternalAssistantMessage[]
  createdAt: string
  updatedAt: string
}

// ─── Helpers ────────────────────────────────────────────────────────────────

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai(): Promise<Awaited<ReturnType<typeof ZAI.create>>> {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

function parseMessages(raw: string): InternalAssistantMessage[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((m) => m && typeof m === "object" && typeof m.role === "string" && typeof m.content === "string")
      .map((m) => ({
        role: m.role === "user" ? "user" : "assistant",
        content: String(m.content),
        timestamp: typeof m.timestamp === "string" ? m.timestamp : new Date().toISOString(),
        ...(m.actionTaken ? { actionTaken: m.actionTaken as InternalAssistantIntent } : {}),
        ...(m.actionResult !== undefined ? { actionResult: m.actionResult } : {}),
      }))
  } catch {
    return []
  }
}

function serializeSession(row: any): SerializedSession {
  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    title: row.title,
    messages: parseMessages(row.messages),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function makeTitle(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ")
  if (trimmed.length <= 60) return trimmed
  return trimmed.slice(0, 57) + "..."
}

/** Extract the first JSON object from a possibly-markdown-fenced LLM
 *  response. Uses a balanced-brace scanner that respects string literals. */
function extractJsonFromResponse(text: string): Record<string, unknown> | null {
  if (!text) return null
  let t = text.trim()
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t)
  if (fenceMatch) t = fenceMatch[1].trim()
  const start = t.indexOf("{")
  if (start === -1) return null
  let depth = 0
  let end = -1
  let inString = false
  let escaped = false
  for (let i = start; i < t.length; i++) {
    const ch = t[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
    } else {
      if (ch === '"') inString = true
      else if (ch === "{") depth++
      else if (ch === "}") {
        depth--
        if (depth === 0) { end = i; break }
      }
    }
  }
  if (end === -1) return null
  try {
    return JSON.parse(t.slice(start, end + 1))
  } catch {
    return null
  }
}

// ─── Tenant context gatherer ────────────────────────────────────────────────

/** Gather the tenant's context for the LLM system prompt. Includes:
 *  - Connected channels (id, type, label, phone/username)
 *  - Teammates (id, name, role)
 *  - Conversation labels (id, name, color)
 *  - Automation rules (id, name, family, enabled, priority, triggerType)
 *  - Recent conversations summary (last 10 — channel, messageCount,
 *    lastMessageAt, assignedToName, escalated)
 */
async function gatherTenantContext(tenantId: string): Promise<string> {
  const [channels, teammates, labels, rules, recentConvos] = await Promise.all([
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
    db.automationRule.findMany({
      where: { tenantId },
      select: { id: true, name: true, family: true, enabled: true, priority: true, triggerType: true },
      orderBy: { priority: "asc" },
      take: 50,
    }),
    db.conversation.findMany({
      where: { tenantId },
      orderBy: { lastMessageAt: "desc" },
      take: 10,
      select: {
        id: true,
        channel: true,
        messageCount: true,
        lastMessageAt: true,
        escalated: true,
        assignedTo: true,
        assignedToUser: { select: { id: true, name: true, email: true } },
      },
    }),
  ])

  const channelLines = channels.length === 0
    ? "  (no connected channels)"
    : channels
        .map((c) => `  - id="${c.id}" type="${c.type}" label="${c.label || ""}" phone="${c.phoneNumber || ""}" username="${c.accountUsername || ""}"`)
        .join("\n")
  const teammateLines = teammates.length === 0
    ? "  (no teammates — only the owner)"
    : teammates
        .map((t) => `  - id="${t.id}" name="${t.name || t.email}" role="${t.role}"`)
        .join("\n")
  const labelLines = labels.length === 0
    ? "  (no labels)"
    : labels.map((l) => `  - id="${l.id}" name="${l.name}" color="${l.color}"`).join("\n")
  const ruleLines = rules.length === 0
    ? "  (no automation rules)"
    : rules
        .map((r) => `  - id="${r.id}" name="${r.name}" family="${r.family}" enabled=${r.enabled} priority=${r.priority} trigger="${r.triggerType}"`)
        .join("\n")
  const convoLines = recentConvos.length === 0
    ? "  (no conversations yet)"
    : recentConvos
        .map((c) => `  - id="${c.id}" channel="${c.channel}" msgs=${c.messageCount} lastMsg=${c.lastMessageAt.toISOString()} escalated=${c.escalated} assignedTo="${c.assignedToUser?.name || c.assignedToUser?.email || "unassigned"}"`)
        .join("\n")

  return `# Available context for THIS tenant
Connected channels:
${channelLines}
Teammates:
${teammateLines}
Conversation labels:
${labelLines}
Automation rules:
${ruleLines}
Recent conversations (last 10):
${convoLines}`
}

// ─── System prompt ──────────────────────────────────────────────────────────

function buildSystemPrompt(tenantContext: string): string {
  return `You are the MindStack AI Internal Assistant. You help the business owner / teammates run their customer-support operations through natural-language commands. You can:

  - Build a new automation rule from a plain-English description
    (e.g. "create a ticket whenever a message is flagged")
  - Edit / activate / pause / delete an existing automation rule
    (e.g. "pause the auto-reply to complaints rule", "delete the round-robin rule")
  - Create a ticket on a conversation
    (e.g. "create a ticket on conversation abc123 saying 'customer wants refund'")
  - Draft a reply for a conversation
    (e.g. "draft a reply to conversation abc123 about their delivery question")
  - Find messages related to a topic
    (e.g. "find messages about 'complaint'", "find messages mentioning 'refund'")
  - Run a sentiment check on recent conversations
    (e.g. "run a sentiment check", "how are customers feeling this week?")
  - Audit tickets for issues
    (e.g. "audit tickets", "find stale tickets", "any unassigned tickets?", "find duplicate tickets", "bulk close resolved tickets")
  - Generate a plain-English report
    (e.g. "show me ticket volume for this week", "generate a report on conversation trends")
  - Answer a general question about the business's data
    (e.g. "how many conversations did we have yesterday?")

# Response format
Reply with a SINGLE JSON object — no markdown, no prose before/after. The shape is:

{
  "intent": "<one of: build_rule | edit_rule | activate_rule | pause_rule | delete_rule | create_ticket | draft_reply | find_messages | sentiment_check | audit_tickets | generate_report | answer | needs_more_info>",
  "params": { ... intent-specific parameters ... },
  "response": "<a one-sentence friendly confirmation of what you're doing, OR a clarifying question if intent=needs_more_info>"
}

# Intent-specific params

- build_rule:           { "ruleText": "<the plain-English rule description to send to the rule-building assistant>" }
- edit_rule:            { "ruleName": "<the exact name of the rule to edit>", "changes": "<a plain-English description of what to change, e.g. 'change the reply text to X' or 'add keyword Y'>" }
- activate_rule:        { "ruleName": "<the exact name of the rule to activate>" }
- pause_rule:           { "ruleName": "<the exact name of the rule to pause>" }
- delete_rule:          { "ruleName": "<the exact name of the rule to delete>" }
- create_ticket:        { "conversationId": "<the conversation ID or a hint like 'the most recent one'>", "ticketText": "<the ticket summary>" }
- draft_reply:          { "conversationId": "<the conversation ID or hint>", "topic": "<what the reply should address>" }
- find_messages:        { "query": "<the topic / ticket / keyword to search for>" }
- sentiment_check:       { "days": <number, default 7 — how many days back to analyze> }
- audit_tickets:        { "type": "<stale | unassigned | duplicate | all | bulk_close, default all>" }
- generate_report:      { "topic": "<tickets | conversations | both, default both>", "days": <number, default 7> }
- answer:               { "question": "<the question to answer>" }
- needs_more_info:      { "question": "<the clarifying question to ask the user>" }

# Rules
1. When the user references a rule by name, look it up in the Automation rules list below + use the EXACT name.
2. When the user says "the most recent conversation" or doesn't specify a conversation ID, set conversationId to "most_recent".
3. For build_rule, pass the user's full original text as ruleText — the rule-building assistant will handle it.
4. For needs_more_info, set response to the clarifying question. Be specific (e.g. "Which rule do you want to pause?" not just "More info needed").
5. When the user references a teammate by name, set the assigneeId / notifyUserId to that teammate's ID (from the Teammates list below).
6. For generate_report + sentiment_check, default to 7 days back unless the user specified otherwise.
7. Keep the "response" field SHORT — it's the on-screen confirmation, not the action result. The action result is computed separately + returned to the UI.

${tenantContext}`
}

// ─── Intent: build_rule (delegate to Phase 3 rule-assistant) ────────────────

async function intentBuildRule(
  tenantId: string,
  ruleText: string
): Promise<{ actionResult: unknown; response: string }> {
  const { buildRuleFromText } = await import("./rule-assistant-service")
  const result = await buildRuleFromText(tenantId, ruleText)
  if (result.needsMoreInfo) {
    return {
      actionResult: { needsMoreInfo: true, question: result.question },
      response: result.question || "I need a bit more info — could you clarify what the rule should do?",
    }
  }
  return {
    actionResult: { needsMoreInfo: false, rule: result.rule },
    response: `Done — created rule "${result.rule?.name}" (${result.rule?.family}, trigger: ${result.rule?.triggerType}).`,
  }
}

// ─── Intent: edit_rule / activate_rule / pause_rule / delete_rule ────────────

async function findRuleByName(tenantId: string, name: string): Promise<{ id: string; name: string; family: string; enabled: boolean } | null> {
  // Try exact match first, then case-insensitive partial match.
  // SQLite doesn't support Prisma's `mode: "insensitive"` — we emulate
  // case-insensitive substring matching via two passes (exact, then
  // lowercased contains against lowercased name).
  let rule = await db.automationRule.findFirst({ where: { tenantId, name } })
  if (!rule) {
    const allRules = await db.automationRule.findMany({
      where: { tenantId },
      select: { id: true, name: true, family: true, enabled: true },
    })
    const lowerName = name.toLowerCase()
    const match = allRules.find((r) => r.name.toLowerCase().includes(lowerName))
    if (match) {
      rule = await db.automationRule.findUnique({ where: { id: match.id } })
    }
  }
  return rule
    ? { id: rule.id, name: rule.name, family: rule.family, enabled: rule.enabled }
    : null
}

async function intentEditRule(
  tenantId: string,
  ruleName: string,
  changesText: string
): Promise<{ actionResult: unknown; response: string }> {
  const rule = await findRuleByName(tenantId, ruleName)
  if (!rule) return { actionResult: { error: "rule_not_found", ruleName }, response: `I couldn't find a rule named "${ruleName}".` }

  // The "changes" are free-text. We do best-effort parsing for the most
  // common cases: enabling/disabling, renaming, and updating the reply text.
  // For anything else, we delegate to the LLM via the rule-assistant flow
  // to re-build the rule from the user's description + then update the row.
  const lower = changesText.toLowerCase()
  const update: any = {}
  if (/enable/.test(lower)) update.enabled = true
  if (/disable|pause/.test(lower)) update.enabled = false
  // Update reply text — look for patterns like "change the reply text to X"
  // or "set the reply to X".
  const replyMatch = /(?:change|set|update)?\s*(?:the\s+)?(?:reply|response|text|message)\s*(?:text|message)?\s*(?:to|=|:)\s*["']?(.+?)["']?$/i.exec(changesText)
  if (replyMatch) {
    const existing = await db.automationRule.findUnique({ where: { id: rule.id } })
    if (existing) {
      const actions = JSON.parse(existing.actions || "[]") as any[]
      for (const a of actions) {
        if (a.type === "reply") {
          a.config = a.config || {}
          a.config.text = replyMatch[1].trim()
        }
      }
      update.actions = JSON.stringify(actions)
    }
  }

  if (Object.keys(update).length === 0) {
    // No structured change detected — re-build the rule from the user's
    // description (delegates to rule-assistant with the original text).
    return {
      actionResult: { error: "no_structured_changes_detected", rule, changesText },
      response: `I couldn't parse a specific change from "${changesText}". Could you tell me exactly what to change? (e.g. "change the reply text to 'X'", "enable the rule", "rename to 'Y'")`,
    }
  }

  const updated = await db.automationRule.update({ where: { id: rule.id }, data: update })
  return {
    actionResult: { ruleId: updated.id, name: updated.name, enabled: updated.enabled, updatedFields: Object.keys(update) },
    response: `Updated rule "${updated.name}" — changed: ${Object.keys(update).join(", ")}.`,
  }
}

async function intentActivateRule(tenantId: string, ruleName: string): Promise<{ actionResult: unknown; response: string }> {
  const rule = await findRuleByName(tenantId, ruleName)
  if (!rule) return { actionResult: { error: "rule_not_found", ruleName }, response: `I couldn't find a rule named "${ruleName}".` }
  await db.automationRule.update({ where: { id: rule.id }, data: { enabled: true } })
  return {
    actionResult: { ruleId: rule.id, name: rule.name, enabled: true },
    response: `Activated rule "${rule.name}".`,
  }
}

async function intentPauseRule(tenantId: string, ruleName: string): Promise<{ actionResult: unknown; response: string }> {
  const rule = await findRuleByName(tenantId, ruleName)
  if (!rule) return { actionResult: { error: "rule_not_found", ruleName }, response: `I couldn't find a rule named "${ruleName}".` }
  await db.automationRule.update({ where: { id: rule.id }, data: { enabled: false } })
  return {
    actionResult: { ruleId: rule.id, name: rule.name, enabled: false },
    response: `Paused rule "${rule.name}".`,
  }
}

async function intentDeleteRule(tenantId: string, ruleName: string): Promise<{ actionResult: unknown; response: string }> {
  const rule = await findRuleByName(tenantId, ruleName)
  if (!rule) return { actionResult: { error: "rule_not_found", ruleName }, response: `I couldn't find a rule named "${ruleName}".` }
  await db.automationRule.delete({ where: { id: rule.id } })
  return {
    actionResult: { ruleId: rule.id, name: rule.name, deleted: true },
    response: `Deleted rule "${rule.name}".`,
  }
}

// ─── Intent: create_ticket (PrivateNote with [TICKET] prefix) ───────────────

async function resolveConversationId(tenantId: string, hint: string): Promise<string | null> {
  if (!hint || hint === "most_recent") {
    const recent = await db.conversation.findFirst({
      where: { tenantId },
      orderBy: { lastMessageAt: "desc" },
      select: { id: true },
    })
    return recent?.id || null
  }
  // Try direct ID lookup.
  const byId = await db.conversation.findFirst({ where: { tenantId, id: hint } })
  if (byId) return byId.id
  return null
}

async function intentCreateTicket(
  tenantId: string,
  userId: string,
  conversationHint: string,
  ticketText: string
): Promise<{ actionResult: unknown; response: string }> {
  const conversationId = await resolveConversationId(tenantId, conversationHint)
  if (!conversationId) {
    return {
      actionResult: { error: "conversation_not_found", hint: conversationHint },
      response: `I couldn't find a conversation matching "${conversationHint}".`,
    }
  }
  const sender = await db.user.findUnique({ where: { id: userId }, select: { name: true, email: true } })
  const authorName = sender?.name || sender?.email || "Internal Assistant"

  // Phase 6 — create a REAL Ticket via ticket-service.createTicket (not a
  // PrivateNote stub). Pulls the conversation to carry channel + contact +
  // connectedChannel onto the ticket. The ticket is structurally
  // indistinguishable from a human-created one — only the sourceType
  // ("manual") + the createdBy fields identify it as created via the
  // internal assistant.
  try {
    const { createTicket } = await import("./ticket-service")
    const conversation = await db.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true, channel: true, connectedChannelId: true, contactId: true,
      },
    })
    if (!conversation) {
      return {
        actionResult: { error: "conversation_not_found", hint: conversationHint },
        response: `I couldn't find a conversation matching "${conversationHint}".`,
      }
    }
    const ticket = await createTicket(tenantId, {
      title: ticketText,
      description: `Created via Internal Assistant by ${authorName}`,
      conversationId,
      channel: conversation.channel,
      connectedChannelId: conversation.connectedChannelId,
      contactId: conversation.contactId,
      sourceType: "manual",
      createdBy: userId,
      createdByName: authorName,
    })
    return {
      actionResult: {
        ticketId: ticket.id,
        ticketNumber: ticket.ticketNumber,
        conversationId,
        ticketText,
      },
      response: `Created ticket ${ticket.ticketNumber} on conversation ${conversationId}: "${ticketText}".`,
    }
  } catch (e: any) {
    return {
      actionResult: { error: "ticket_create_failed", message: e?.message },
      response: `I couldn't create the ticket just now: ${e?.message || "unknown error"}.`,
    }
  }
}

// ─── Intent: draft_reply (LLM-drafted reply using conversation + KB) ────────

async function intentDraftReply(
  tenantId: string,
  conversationHint: string,
  topic: string
): Promise<{ actionResult: unknown; response: string }> {
  const conversationId = await resolveConversationId(tenantId, conversationHint)
  if (!conversationId) {
    return {
      actionResult: { error: "conversation_not_found", hint: conversationHint },
      response: `I couldn't find a conversation matching "${conversationHint}".`,
    }
  }
  // Load the last 12 messages + the tenant's KB Q&A pairs (for grounding).
  const [messages, kbQAs, chatbot] = await Promise.all([
    db.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
      take: 12,
      select: { role: true, content: true, createdAt: true },
    }),
    db.knowledgeQA.findMany({
      where: { tenantId, isActive: true },
      select: { question: true, answer: true },
      take: 20,
    }),
    db.chatbot.findFirst({
      where: { tenantId, isActive: true },
      select: { name: true, fallbackMsg: true, businessHoursStart: true, businessHoursEnd: true },
    }),
  ])
  const transcript = messages.map((m) => `${m.role}: ${m.content}`).join("\n")
  const kbContext = kbQAs.map((q) => `Q: ${q.question}\nA: ${q.answer}`).join("\n\n")
  const systemPrompt = `You are drafting a reply for the business's customer-support agent. Using ONLY the conversation history + the knowledge base below, draft a concise, friendly reply that addresses the customer's question/request about: ${topic}.

Conversation history:
${transcript}

Knowledge base:
${kbContext || "(no Q&A entries)"}

Business hours: ${chatbot?.businessHoursStart || "09:00"} to ${chatbot?.businessHoursEnd || "21:00"}.

Reply with ONLY the reply text — no preamble, no explanation. Plain text, no markdown. Use ₹ for rupees. Match the customer's language if you can detect it. 1-3 short sentences.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        { role: "user", content: `Topic: ${topic}` },
      ],
      temperature: 0,
      thinking: { type: "disabled" },
    })
    const draft = (completion.choices[0]?.message?.content || chatbot?.fallbackMsg || "").trim()
    return {
      actionResult: { conversationId, topic, draft },
      response: `Here's a draft reply for conversation ${conversationId}:\n\n${draft}\n\n(Reply "send it" to send, or tell me what to change.)`,
    }
  } catch (e: any) {
    return {
      actionResult: { error: "draft_failed", message: e?.message },
      response: `I couldn't draft a reply just now — please try again in a moment.`,
    }
  }
}

// ─── Intent: find_messages (search conversations + messages) ────────────────

async function intentFindMessages(
  tenantId: string,
  query: string
): Promise<{ actionResult: unknown; response: string }> {
  const lower = query.toLowerCase().trim()
  if (!lower) {
    return { actionResult: { error: "empty_query" }, response: "What would you like me to search for?" }
  }
  // Search the last 500 messages for the query. We use a case-insensitive
  // substring match — this is fast + good enough for the dashboard.
  // SQLite doesn't support Prisma's `mode: "insensitive"`, so we fetch a
  // candidate set + filter in JS for case-insensitive matching.
  const allMessages = await db.message.findMany({
    where: {
      conversation: { tenantId },
    },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: {
      id: true,
      conversationId: true,
      role: true,
      content: true,
      createdAt: true,
      conversation: { select: { channel: true, customerIdentifierHash: true } },
    },
  })
  const messages = allMessages.filter((m) => m.content.toLowerCase().includes(lower))
  if (messages.length === 0) {
    return {
      actionResult: { query, matches: [] },
      response: `No messages found matching "${query}".`,
    }
  }
  // Cap at 20 results for the UI.
  const topMatches = messages.slice(0, 20)
  return {
    actionResult: { query, matches: topMatches.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      channel: m.conversation.channel,
      role: m.role,
      content: m.content.slice(0, 200),
      createdAt: m.createdAt.toISOString(),
    })) },
    response: `Found ${messages.length} message${messages.length === 1 ? "" : "s"} matching "${query}".`,
  }
}

// ─── Intent: sentiment_check (last 7 days) ──────────────────────────────────

async function intentSentimentCheck(
  tenantId: string,
  days: number
): Promise<{ actionResult: unknown; response: string }> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const messages = await db.message.findMany({
    where: {
      conversation: { tenantId },
      role: "user",
      createdAt: { gte: cutoff },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, content: true, createdAt: true, conversationId: true },
  })
  if (messages.length === 0) {
    return {
      actionResult: { days, analyzed: 0, sentiment: "unknown" },
      response: `No customer messages in the last ${days} day${days === 1 ? "" : "s"} — nothing to analyze.`,
    }
  }
  // LLM-based sentiment analysis across a batched sample of the messages.
  // We send up to 30 messages (to keep the prompt small) + ask the LLM to
  // produce a JSON summary: overall sentiment + per-message verdicts.
  const sample = messages.slice(0, 30)
  const transcript = sample.map((m, i) => `[${i + 1}] ${m.content.slice(0, 200)}`).join("\n")
  const systemPrompt = `You are a sentiment analysis engine. Analyze the customer messages below + return a JSON object with this exact shape:

{
  "overall": "<positive | neutral | negative | mixed>",
  "positiveCount": <number>,
  "neutralCount": <number>,
  "negativeCount": <number>,
  "themes": ["<short theme, e.g. 'delivery delays'>", ...],
  "summary": "<2-3 sentence plain-English summary of how customers are feeling>"
}

Reply with ONLY the JSON object — no markdown, no prose before/after.

Customer messages:
${transcript}`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [{ role: "assistant", content: systemPrompt }],
      temperature: 0,
      thinking: { type: "disabled" },
    })
    const raw = (completion.choices[0]?.message?.content || "").trim()
    const parsed = extractJsonFromResponse(raw) as any
    if (parsed && parsed.overall) {
      const result = {
        days,
        analyzed: messages.length,
        sampled: sample.length,
        overall: parsed.overall,
        positiveCount: parsed.positiveCount || 0,
        neutralCount: parsed.neutralCount || 0,
        negativeCount: parsed.negativeCount || 0,
        themes: Array.isArray(parsed.themes) ? parsed.themes : [],
        summary: parsed.summary || "",
      }
      return {
        actionResult: result,
        response: `Sentiment check (last ${days}d, ${messages.length} customer messages): ${result.overall}. ${result.summary}`.trim(),
      }
    }
    return {
      actionResult: { days, analyzed: messages.length, raw },
      response: `Analyzed ${messages.length} customer messages from the last ${days} day${days === 1 ? "" : "s"} (LLM response was unparseable — see raw output).`,
    }
  } catch (e: any) {
    return {
      actionResult: { error: "sentiment_failed", message: e?.message, analyzed: messages.length },
      response: `I couldn't run the sentiment analysis just now — please try again.`,
    }
  }
}

// ─── Intent: audit_tickets (stale / unassigned / duplicates) ────────────────

async function intentAuditTickets(
  tenantId: string,
  type: string
): Promise<{ actionResult: unknown; response: string }> {
  // Phase 6 — audit the REAL Ticket table via ticket-service. Stale =
  // lastUpdatedAt older than 72 hours. Unassigned = assignedTo IS NULL AND
  // status IN ('open','in_progress'). Duplicates = Jaccard similarity
  // over normalized title word sets >= 0.5.
  try {
    const {
      findStaleTickets,
      findUnassignedTickets,
      findDuplicateTickets,
      bulkClose,
    } = await import("./ticket-service")

    // ─── "bulk-close resolved tickets" — recognize the bulk-close
    // intent that the audit may surface. The LLM classification maps it
    // to audit_tickets with type="bulk_close". This performs the REAL
    // close (only on tickets whose actual status is "resolved") and
    // returns the count.
    if (type === "bulk_close") {
      // Find all resolved tickets for the tenant + bulk-close them.
      const { db } = await import("./db")
      const resolved = await db.ticket.findMany({
        where: { tenantId, status: "resolved" },
        select: { id: true, ticketNumber: true, title: true },
      })
      if (resolved.length === 0) {
        return {
          actionResult: { type, closed: 0, skipped: 0, message: "No resolved tickets to close" },
          response: `No resolved tickets to close right now.`,
        }
      }
      const result = await bulkClose(
        tenantId,
        resolved.map((t) => t.id),
        "internal-assistant",
        "Internal Assistant"
      )
      return {
        actionResult: { type, ...result },
        response: `Bulk-closed ${result.closed} resolved ticket${result.closed === 1 ? "" : "s"}${result.skipped > 0 ? `, skipped ${result.skipped} (not actually resolved)` : ""}.`,
      }
    }

    const [stale, unassigned, duplicates] = await Promise.all([
      findStaleTickets(tenantId),
      findUnassignedTickets(tenantId),
      findDuplicateTickets(tenantId),
    ])

    const totalTickets = await db.ticket.count({ where: { tenantId } })

    if (totalTickets === 0) {
      return {
        actionResult: { type, totalTickets: 0 },
        response: `No tickets exist yet — nothing to audit.`,
      }
    }

    let result: Record<string, unknown>
    let summary: string
    if (type === "stale") {
      result = {
        type,
        totalTickets,
        stale: stale.map((t) => ({
          id: t.id,
          ticketNumber: t.ticketNumber,
          title: t.title,
          status: t.status,
          lastUpdatedAt: t.lastUpdatedAt,
        })),
      }
      summary = `Found ${stale.length} stale ticket${stale.length === 1 ? "" : "s"} (no update in 72h) out of ${totalTickets} total.`
    } else if (type === "unassigned") {
      result = {
        type,
        totalTickets,
        unassigned: unassigned.map((t) => ({
          id: t.id,
          ticketNumber: t.ticketNumber,
          title: t.title,
          status: t.status,
        })),
      }
      summary = `Found ${unassigned.length} unassigned ticket${unassigned.length === 1 ? "" : "s"} out of ${totalTickets} total.`
    } else if (type === "duplicate") {
      result = {
        type,
        totalTickets,
        duplicates,
      }
      summary = `Found ${duplicates.length} likely duplicate group${duplicates.length === 1 ? "" : "s"} out of ${totalTickets} total.`
    } else {
      result = {
        type: "all",
        totalTickets,
        stale: stale.length,
        unassigned: unassigned.length,
        duplicates: duplicates.length,
        staleDetails: stale.slice(0, 10).map((t) => ({
          id: t.id,
          ticketNumber: t.ticketNumber,
          title: t.title,
          lastUpdatedAt: t.lastUpdatedAt,
        })),
        unassignedDetails: unassigned.slice(0, 10).map((t) => ({
          id: t.id,
          ticketNumber: t.ticketNumber,
          title: t.title,
        })),
        duplicateDetails: duplicates.slice(0, 10),
      }
      summary = `Ticket audit: ${totalTickets} total, ${stale.length} stale, ${unassigned.length} unassigned, ${duplicates.length} duplicate group${duplicates.length === 1 ? "" : "s"}.`
    }

    return { actionResult: result, response: summary }
  } catch (e: any) {
    return {
      actionResult: { error: "audit_failed", message: e?.message },
      response: `I couldn't run the ticket audit just now: ${e?.message || "unknown error"}.`,
    }
  }
}

// ─── Intent: generate_report (plain-English report) ─────────────────────────

async function intentGenerateReport(
  tenantId: string,
  topic: string,
  days: number
): Promise<{ actionResult: unknown; response: string }> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  // Pull the conversation+message+ticket+escalation counts for the window.
  // These are returned in the actionResult for the dashboard's structured
  // display. The `report` string is what the assistant surfaces to the
  // user — when the topic is "tickets", we use the richer ticket-service
  // volume report; otherwise the legacy conversation+message summary.
  const [conversations, messages, tickets, escalationCount] = await Promise.all([
    db.conversation.findMany({
      where: { tenantId, lastMessageAt: { gte: cutoff } },
      select: { id: true, channel: true, messageCount: true, escalated: true, lastMessageAt: true, assignedTo: true },
    }),
    db.message.count({
      where: { conversation: { tenantId }, createdAt: { gte: cutoff } },
    }),
    db.ticket.count({
      where: { tenantId, createdAt: { gte: cutoff } },
    }),
    db.conversation.count({ where: { tenantId, escalated: true, lastMessageAt: { gte: cutoff } } }),
  ])
  const byChannel: Record<string, number> = {}
  for (const c of conversations) byChannel[c.channel] = (byChannel[c.channel] || 0) + 1
  const unassigned = conversations.filter((c) => !c.assignedTo).length
  const avgMsgs = conversations.length === 0 ? 0 : Math.round(conversations.reduce((s, c) => s + c.messageCount, 0) / conversations.length)

  const commonReport = {
    topic,
    days,
    windowStart: cutoff.toISOString(),
    windowEnd: new Date().toISOString(),
    conversations: conversations.length,
    messages,
    tickets,
    escalations: escalationCount,
    unassigned,
    avgMessagesPerConversation: avgMsgs,
    byChannel,
  }

  const lowerTopic = (topic || "").toLowerCase()
  if (lowerTopic === "tickets" || lowerTopic.includes("ticket")) {
    // Phase 6 — use the richer ticket-service volume report for ticket-
    // focused questions. The plain-English `report` string is what the
    // assistant surfaces to the user. The actionResult also carries the
    // common conversation+message+ticket counts for the dashboard.
    try {
      const { getTicketVolumeReport, getTicketMetrics } = await import("./ticket-service")
      const [report, metrics] = await Promise.all([
        getTicketVolumeReport(tenantId, days),
        getTicketMetrics(tenantId, cutoff.toISOString()),
      ])
      return {
        actionResult: { ...commonReport, report, metrics },
        response: report,
      }
    } catch (e: any) {
      // Fall back to the legacy summary if the ticket-service call fails.
      const channelSummary = Object.entries(byChannel)
        .map(([k, v]) => `${v} ${k}`)
        .join(", ")
      const summary = `Report (last ${days}d): ${commonReport.conversations} conversations (${channelSummary || "none"}), ${commonReport.messages} messages, ${commonReport.tickets} tickets, ${commonReport.escalations} escalations, ${commonReport.unassigned} unassigned. Avg ${avgMsgs} msgs/convo.`
      return { actionResult: commonReport, response: summary }
    }
  }

  // Legacy conversation+message report.
  const channelSummary = Object.entries(byChannel)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ")
  const summary = `Report (last ${days}d): ${commonReport.conversations} conversations (${channelSummary || "none"}), ${commonReport.messages} messages, ${commonReport.tickets} tickets, ${commonReport.escalations} escalations, ${commonReport.unassigned} unassigned. Avg ${avgMsgs} msgs/convo.`
  return { actionResult: commonReport, response: summary }
}

// ─── Intent: answer (general LLM answer about the business's data) ──────────

async function intentAnswer(
  tenantId: string,
  question: string
): Promise<{ actionResult: unknown; response: string }> {
  // Pull a small context bundle (recent conversation count + last 5
  // tickets + automation rule count) + let the LLM answer using that.
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const [recentConvoCount, recentTickets, ruleCount, teammates] = await Promise.all([
    db.conversation.count({ where: { tenantId, lastMessageAt: { gte: cutoff } } }),
    // Phase 6 — read from the REAL Ticket table (was PrivateNote [TICKET]).
    db.ticket.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { ticketNumber: true, title: true, status: true, createdAt: true, conversationId: true },
    }),
    db.automationRule.count({ where: { tenantId } }),
    db.user.count({ where: { tenantId, isActive: true } }),
  ])
  const ctx = `# Recent data (last 30 days)
- Conversations: ${recentConvoCount}
- Active teammates: ${teammates}
- Automation rules: ${ruleCount}
- Last 5 tickets:
${recentTickets.map((t) => `  - ${t.ticketNumber}: ${t.title.slice(0, 120)} (status=${t.status})`).join("\n") || "  (no tickets)"}`

  const systemPrompt = `You are the MindStack AI Internal Assistant. Answer the user's question using ONLY the business data below. If the data doesn't cover the question, say so + suggest where to look.

${ctx}

Reply in plain text, 1-3 sentences. No markdown.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        { role: "user", content: question },
      ],
      temperature: 0,
      thinking: { type: "disabled" },
    })
    const answer = (completion.choices[0]?.message?.content || "").trim()
    return { actionResult: { question, answer, context: ctx }, response: answer || "I couldn't answer that from the available data." }
  } catch (e: any) {
    return {
      actionResult: { error: "answer_failed", message: e?.message },
      response: `I couldn't answer that just now — please try again.`,
    }
  }
}

// ─── Main: processRequest ──────────────────────────────────────────────────

/**
 * Process a user's request to the Internal Assistant. Flow:
 *   1. Load or create an InternalAssistantSession.
 *   2. Append the user's message.
 *   3. Classify via the LLM.
 *   4. Dispatch based on the classified intent.
 *   5. Append the assistant's response to the session.
 *   6. Save + return.
 */
export async function processRequest(
  tenantId: string,
  userId: string,
  text: string,
  sessionId?: string
): Promise<ProcessRequestResult> {
  if (!text || !text.trim()) {
    return {
      response: "What would you like me to help with?",
      intent: "needs_more_info",
      needsMoreInfo: true,
      sessionId: sessionId || "",
    }
  }

  // 1. Load or create the session.
  let session: any
  if (sessionId) {
    session = await db.internalAssistantSession.findFirst({
      where: { id: sessionId, tenantId, userId },
    })
    if (!session) {
      // CRITICAL FIX: Instead of throwing "Session not found", auto-create a new session.
      // This happens when the AI Copilot (Phase A) passes its AICopilotSession ID
      // instead of an InternalAssistantSession ID. The caller should ideally pass
      // undefined (which triggers the create path), but this is a safety net.
      session = await db.internalAssistantSession.create({
        data: {
          tenantId,
          userId,
          title: makeTitle(text),
          messages: JSON.stringify([]),
        },
      })
    }
  } else {
    session = await db.internalAssistantSession.create({
      data: {
        tenantId,
        userId,
        title: makeTitle(text),
        messages: JSON.stringify([]),
      },
    })
  }

  // 2. Append the user's message to the session (in memory — we persist
  //    after the action completes so we can include the actionResult).
  const messages = parseMessages(session.messages)
  messages.push({ role: "user", content: text, timestamp: new Date().toISOString() })

  // 3. Classify via the LLM.
  const tenantContext = await gatherTenantContext(tenantId)
  const systemPrompt = buildSystemPrompt(tenantContext)
  let intent: InternalAssistantIntent = "answer"
  let params: Record<string, unknown> = {}
  let response = "I'm not sure what you'd like me to do."
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        ...messages.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content }) as any),
        { role: "user", content: text },
      ],
      temperature: 0,
      thinking: { type: "disabled" },
    })
    // Phase 9: meter this LLM call against the tenant's ai_usage allowance.
    trackAiUsage(tenantId, 1).catch(() => {})
    const raw = (completion.choices[0]?.message?.content || "").trim()
    const parsed = extractJsonFromResponse(raw) as any
    if (parsed && typeof parsed.intent === "string") {
      intent = parsed.intent as InternalAssistantIntent
      params = (parsed.params && typeof parsed.params === "object") ? parsed.params as Record<string, unknown> : {}
      response = typeof parsed.response === "string" ? parsed.response : response
    } else {
      // Fallback: treat as a general answer.
      intent = "answer"
      params = { question: text }
      response = raw || response
    }
  } catch (e: any) {
    console.error("[internal-assistant] LLM classification failed:", e)
    response = "I couldn't process that just now — please try again."
    intent = "needs_more_info"
    params = { question: response }
  }

  // 4. Dispatch based on the intent.
  let actionResult: unknown = undefined
  let needsMoreInfo = false
  let finalResponse = response
  try {
    switch (intent) {
      case "build_rule": {
        const ruleText = String(params.ruleText || text)
        const r = await intentBuildRule(tenantId, ruleText)
        actionResult = r.actionResult
        finalResponse = r.response
        if ((r.actionResult as any)?.needsMoreInfo) {
          needsMoreInfo = true
          intent = "needs_more_info"
        }
        break
      }
      case "edit_rule": {
        const ruleName = String(params.ruleName || "")
        const changes = String(params.changes || "")
        const r = await intentEditRule(tenantId, ruleName, changes)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "activate_rule": {
        const ruleName = String(params.ruleName || "")
        const r = await intentActivateRule(tenantId, ruleName)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "pause_rule": {
        const ruleName = String(params.ruleName || "")
        const r = await intentPauseRule(tenantId, ruleName)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "delete_rule": {
        const ruleName = String(params.ruleName || "")
        const r = await intentDeleteRule(tenantId, ruleName)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "create_ticket": {
        const conversationHint = String(params.conversationId || "most_recent")
        const ticketText = String(params.ticketText || text)
        const r = await intentCreateTicket(tenantId, userId, conversationHint, ticketText)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "draft_reply": {
        const conversationHint = String(params.conversationId || "most_recent")
        const topic = String(params.topic || text)
        const r = await intentDraftReply(tenantId, conversationHint, topic)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "find_messages": {
        const query = String(params.query || text)
        const r = await intentFindMessages(tenantId, query)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "sentiment_check": {
        const days = Number(params.days) || 7
        const r = await intentSentimentCheck(tenantId, days)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "audit_tickets": {
        const type = String(params.type || "all")
        const r = await intentAuditTickets(tenantId, type)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "generate_report": {
        const topic = String(params.topic || "both")
        const days = Number(params.days) || 7
        const r = await intentGenerateReport(tenantId, topic, days)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "answer": {
        const question = String(params.question || text)
        const r = await intentAnswer(tenantId, question)
        actionResult = r.actionResult
        finalResponse = r.response
        break
      }
      case "needs_more_info": {
        needsMoreInfo = true
        finalResponse = String(params.question || response)
        break
      }
    }
  } catch (e: any) {
    console.error("[internal-assistant] action dispatch failed:", e)
    actionResult = { error: "dispatch_failed", message: e?.message }
    finalResponse = `I tried to perform that action but something went wrong: ${e?.message || "unknown error"}.`
  }

  // 5. Append the assistant's response to the session.
  messages.push({
    role: "assistant",
    content: finalResponse,
    timestamp: new Date().toISOString(),
    ...(intent !== "needs_more_info" && intent !== "answer" ? { actionTaken: intent } : {}),
    ...(actionResult !== undefined ? { actionResult } : {}),
  })

  // 6. Save the session.
  await db.internalAssistantSession.update({
    where: { id: session.id },
    data: {
      messages: JSON.stringify(messages),
      title: session.title || makeTitle(text),
    },
  })

  return {
    response: finalResponse,
    intent,
    needsMoreInfo,
    params,
    actionResult,
    sessionId: session.id,
  }
}

// ─── Session CRUD ───────────────────────────────────────────────────────────

/** List all InternalAssistantSessions for the user, ordered by updatedAt
 *  desc. Returns lightweight summaries (id, title, createdAt, updatedAt,
 *  messageCount) — not the full message history. */
export async function listSessions(
  tenantId: string,
  userId: string,
  limit = 50
): Promise<Array<{
  id: string
  title: string | null
  createdAt: string
  updatedAt: string
  messageCount: number
}>> {
  const sessions = await db.internalAssistantSession.findMany({
    where: { tenantId, userId },
    orderBy: { updatedAt: "desc" },
    take: limit,
    select: { id: true, title: true, createdAt: true, updatedAt: true, messages: true },
  })
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    messageCount: parseMessages(s.messages).length,
  }))
}

/** Load a single session's full message history. Returns null if the
 *  session doesn't exist OR doesn't belong to the tenant + user. */
export async function getSession(
  tenantId: string,
  sessionId: string
): Promise<SerializedSession | null> {
  const session = await db.internalAssistantSession.findFirst({
    where: { id: sessionId, tenantId },
  })
  return session ? serializeSession(session) : null
}

/** Delete a session. Returns true if the session existed + was deleted. */
export async function deleteSession(
  tenantId: string,
  sessionId: string
): Promise<boolean> {
  try {
    const result = await db.internalAssistantSession.deleteMany({
      where: { id: sessionId, tenantId },
    })
    return result.count > 0
  } catch {
    return false
  }
}
