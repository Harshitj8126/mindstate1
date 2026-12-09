// ai-agent-router.ts — Phase A: LLM-powered intent classifier for owner NL commands.
//
// Maps owner NL → one of 12 intent categories + extracts parameters.
// Handles single-intent commands + multiStep commands (separated by " + " or " and ").
// Supports Hinglish ("aaj ki sales dikhao") + Hindi (Devanagari: "आज की सेल्स दिखाओ").
//
// Used by: src/lib/ai-agent.ts (the orchestrator).
// Returns: RouterResult with intent + params + optional clarifyingQuestion.

import { createChatWithRetry } from "./ai"

// ─── Types ──────────────────────────────────────────────────────────────────

export type OwnerIntent =
  | "sales_query"
  | "customer_query"
  | "inventory_query"
  | "marketing_action"
  | "order_action"
  | "ticket_action"
  | "rule_action"
  | "ai_employee_action"
  | "customer_outreach"
  | "report_request"
  | "directive_set"
  | "needs_more_info"

export interface RouterResult {
  intent: OwnerIntent
  params: Record<string, any>
  confidence: number
  clarifyingQuestion?: string
  multiStep?: OwnerIntent[]
}

// ─── Public API ─────────────────────────────────────────────────────────────

export async function classifyOwnerIntent(
  tenantId: string,
  command: string,
  conversationHistory?: { role: string; content: string }[]
): Promise<RouterResult> {
  const trimmed = command.trim()
  if (!trimmed) {
    return { intent: "needs_more_info", params: {}, confidence: 1, clarifyingQuestion: "What would you like me to help with? Try 'today's sales' or 'top 3 customers'." }
  }

  // Step 1: Fast regex pre-classifier for common patterns.
  // This avoids an LLM call for simple unambiguous commands (saves cost + latency).
  const fast = fastClassify(trimmed)
  if (fast) return fast

  // Step 2: Detect multiStep (commands separated by " + " or " and " or " और " or " व ")
  const multi = detectMultiStep(trimmed)
  if (multi.length > 1) {
    // Classify each sub-command separately + return a multiStep result
    const intents: OwnerIntent[] = []
    const allParams: Record<string, any> = {}
    for (const sub of multi) {
      const subResult = await classifySingleIntent(tenantId, sub, conversationHistory)
      if (subResult.intent === "needs_more_info") {
        return { intent: "needs_more_info", params: subResult.params, confidence: subResult.confidence, clarifyingQuestion: subResult.clarifyingQuestion }
      }
      intents.push(subResult.intent)
      Object.assign(allParams, subResult.params)
    }
    // Use the first intent as the "primary" for routing
    return { intent: intents[0], params: { subSteps: multi, subIntents: intents, ...allParams }, confidence: 0.9, multiStep: intents }
  }

  // Step 3: Single intent via LLM
  return classifySingleIntent(tenantId, trimmed, conversationHistory)
}

// ─── Fast regex pre-classifier ──────────────────────────────────────────────

function fastClassify(command: string): RouterResult | null {
  const lower = command.toLowerCase()

  // Persona/tone overrides — fast-classified (e.g. "be more casual", "use Hindi")
  // These don't fit the directive catch-all (no "never/stop/always") so detect them first.
  if (/\b(be more|use more|speak more|always be|be less|be (casual|formal|friendly|professional|polite|humble|warm|direct|concise|terse))\b/i.test(lower) ||
      /\b(casual|formal|friendly|professional|polite|warm|direct|concise|terse|humble)\b/i.test(lower) &&
      !/\b(never|stop|always|don'?t|do not)\b/i.test(lower)) {
    let category = "tone"
    if (/\b(hindi|hinglish|english|tamil|telugu|marathi|kannada|bengali|gujarati|punjabi)\b/i.test(lower)) {
      category = "language"
    } else if (/\b(formal|professional|polite|respectful)\b/i.test(lower)) {
      category = "formality"
    } else if (/\b(short|concise|terse|brief|detailed|verbose|format|bullet|paragraph)\b/i.test(lower)) {
      category = "formatting"
    }
    return {
      intent: "directive_set",
      params: { directive: command, category, isHardLimit: false },
      confidence: 0.85,
    }
  }

  // Directive patterns (catch these early — they create rules)
  // e.g. "never send whatsapp after 9 PM", "be more casual", "stop sending whatsapp after 9 PM"
  if (/\b(never|stop|always|don'?t|do not)\b/i.test(lower) && /\b(after|before|to|whatsapp|sms|customer|all|sending|send)\b/i.test(lower)) {
    if (/\b(casual|formal|friendly|professional|tone|style|speak)\b/i.test(lower)) {
      return {
        intent: "directive_set",
        params: { directive: command, category: "tone", isHardLimit: false },
        confidence: 0.85,
      }
    }
    if (/\b(after\s+\d|before\s+\d|\d+\s*(pm|am))\b/i.test(lower) || /\b\d{1,2}:\d{2}\b/i.test(lower)) {
      // Time-based restriction
      const timeMatch = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(pm|am)|(\d{1,2}):(\d{2})/i)
      let hour = 21, minute = 0
      if (timeMatch) {
        if (timeMatch[4] && timeMatch[5]) {
          hour = parseInt(timeMatch[4])
          minute = parseInt(timeMatch[5])
        } else if (timeMatch[1]) {
          hour = parseInt(timeMatch[1])
          minute = timeMatch[2] ? parseInt(timeMatch[2]) : 0
          if (timeMatch[3]?.toLowerCase() === "pm" && hour < 12) hour += 12
          if (timeMatch[3]?.toLowerCase() === "am" && hour === 12) hour = 0
        }
      }
      const timeStr = `${hour.toString().padStart(2, "0")}:${minute.toString().padStart(2, "0")}`
      const isWhatsApp = /\bwhatsapp\b/i.test(lower)
      const isAfter = /\bafter\b/i.test(lower)
      const isBefore = /\bbefore\b/i.test(lower)
      const ruleKey = isAfter ? "noWhatsAppAfter" : isBefore ? "noWhatsAppBefore" : "noWhatsAppAfter"
      return {
        intent: "directive_set",
        params: {
          directive: command,
          category: "time_restriction",
          isHardLimit: true,
          rule: { [ruleKey]: timeStr },
        },
        confidence: 0.85,
      }
    }
  }

  // Sales query: "today's sales", "this week's revenue", "top 3 products today", "compare this month vs last month"
  if (/\b(sales|revenue|sales total|today'?s sales|this week|this month|last month|top \d+ products?|compare.*vs|compare.*this.*last)\b/i.test(lower) ||
      /\b(aaj ki sales|sales dikhao|kitni sales|kitna kamaya)\b/i.test(lower) ||
      /आज की सेल्स|सेल्स दिखाओ/.test(command)) {
    let timeRange: "today" | "yesterday" | "this_week" | "this_month" | "last_month" | "custom" = "today"
    if (/\byesterday\b/i.test(lower)) timeRange = "yesterday"
    else if (/\bthis week\b/i.test(lower)) timeRange = "this_week"
    else if (/\blast month\b/i.test(lower)) timeRange = "last_month"
    else if (/\bthis month\b/i.test(lower)) timeRange = "this_month"
    const limitMatch = lower.match(/top (\d+)/)
    const isCompare = /\bcompare\b/i.test(lower)
    return {
      intent: "sales_query",
      params: { timeRange, limit: limitMatch ? parseInt(limitMatch[1]) : 5, isCompare },
      confidence: 0.9,
    }
  }

  // Customer query: "top 5 customers by LTV", "customers who haven't bought in 30 days", "Gold tier"
  if (/\b(top \d+ customers|customers? who|customers? who haven'?t|customers? inactive|by ltv|gold tier|silver tier|platinum tier|dormant)\b/i.test(lower) ||
      /\b(top \d+ customers jo|customers jo \d+ din se|kitne din se nahi aaye)\b/i.test(lower)) {
    const limitMatch = lower.match(/top (\d+)/)
    const daysMatch = lower.match(/(\d+)\s*days?/) || lower.match(/(\d+)\s*din/i)
    const tierMatch = lower.match(/\b(gold|silver|platinum|bronze)\s*tier/i)
    return {
      intent: "customer_query",
      params: {
        filter: tierMatch ? "by_tier" : daysMatch ? "no_purchase_days" : "top_by_ltv",
        days: daysMatch ? parseInt(daysMatch[1]) : undefined,
        limit: limitMatch ? parseInt(limitMatch[1]) : 5,
        tier: tierMatch ? tierMatch[1].charAt(0).toUpperCase() + tierMatch[1].slice(1) : undefined,
      },
      confidence: 0.9,
    }
  }

  // Inventory query: "low stock", "expiring items", "reorder needed"
  if (/\b(low stock|reorder|expiring|expiry|out of stock|stock check)\b/i.test(lower) ||
      /\b(low stock items?|reorder needed)\b/i.test(lower)) {
    const daysMatch = lower.match(/(\d+)\s*days?/)
    const categoryMatch = lower.match(/\bfor\s+(\w+)\s+category/) || lower.match(/\b(\w+)\s+category/)
    return {
      intent: "inventory_query",
      params: {
        filter: /\bexpiring\b/i.test(lower) ? "expiring" : /\breorder\b/i.test(lower) ? "reorder_needed" : "low_stock",
        daysAhead: daysMatch ? parseInt(daysMatch[1]) : 30,
        category: categoryMatch ? categoryMatch[1] : undefined,
      },
      confidence: 0.9,
    }
  }

  // AI Employee action: "run R3 now", "what did R5 do today", "activate R4"
  if (/\b(run|activate|tick)\s+r[1-7]\b/i.test(lower) || /\bwhat did r[1-7] do\b/i.test(lower) ||
      /\bR3 abhi chalao|R3 chalao|R[1-7] (chalao|chalaye|run karo)\b/i.test(lower)) {
    const roleIdMatch = lower.match(/\bR([1-7])\b/i)  // i flag — matches "r3" or "R3"
    const roleId = roleIdMatch ? `R${roleIdMatch[1]}` : "R7"
    const isQuery = /\bwhat did\b/i.test(lower) || /\b(kaun|kya)\s+se\s+(kiya|kiya)\b/i.test(lower)
    const isActivate = /\bactivate\b/i.test(lower)
    return {
      intent: "ai_employee_action",
      params: {
        roleId,
        action: isQuery ? "log_query" : isActivate ? "activate" : "tick_now",
      },
      confidence: 0.9,
    }
  }

  // Rule action: "build rule when X", "pause rule Y", "activate rule Z"
  if (/\b(build rule|create rule|when customer asks for|build a rule|new rule)\b/i.test(lower) ||
      /\b(pause|activate|delete)\s+(the\s+)?rule\b/i.test(lower)) {
    const isActivate = /\bactivate\b/i.test(lower)
    const isPause = /\bpause\b/i.test(lower)
    const isDelete = /\bdelete\b/i.test(lower)
    const ruleNameMatch = lower.match(/rule\s+(?:named\s+|called\s+)?['""']?([^'"""\s,]+)['""']?/i) || lower.match(/rule\s+(\w+)/i)
    if (isActivate || isPause || isDelete) {
      return {
        intent: "rule_action",
        params: {
          action: isActivate ? "activate" : isPause ? "pause" : "delete",
          ruleName: ruleNameMatch ? ruleNameMatch[1] : undefined,
        },
        confidence: 0.9,
      }
    }
    return {
      intent: "rule_action",
      params: {
        action: "build",
        ruleText: command,
      },
      confidence: 0.85,
    }
  }

  // Ticket action: "create ticket", "find unassigned tickets"
  if (/\b(create ticket|find unassigned|audit tickets|find stale|find duplicate)\b/i.test(lower)) {
    const isAudit = /\b(find unassigned|audit|find stale|find duplicate)\b/i.test(lower)
    return {
      intent: "ticket_action",
      params: {
        action: isAudit ? "audit" : "create",
        filter: isAudit ? (lower.includes("unassigned") ? "unassigned" : lower.includes("stale") ? "stale" : lower.includes("duplicate") ? "duplicates" : "all") : undefined,
      },
      confidence: 0.85,
    }
  }

  // Report request: "weekly report", "monthly report", "tax summary"
  if (/\b(weekly report|monthly report|tax summary|monthly tax|weekly summary|monthly summary)\b/i.test(lower)) {
    return {
      intent: "report_request",
      params: {
        period: /\bmonthly\b/i.test(lower) || /\btax\b/i.test(lower) ? "monthly" : "weekly",
        type: /\btax\b/i.test(lower) ? "tax_summary" : "general",
      },
      confidence: 0.9,
    }
  }

  // Customer outreach: "remind X about Y", "win-back 5 customers who haven't bought in 30 days"
  if (/\b(remind|win-?back|follow up|reach out to|call|message|whatsapp)\b/i.test(lower) && /\b(customer|anita|rahul|him|her|them|customers? who)\b/i.test(lower)) {
    const nameMatch = lower.match(/\bremind\s+(\w+)\b/i) || lower.match(/\bwhatsapp\s+(\w+)\b/i) || lower.match(/\bmessage\s+(\w+)\b/i)
    const daysMatch = lower.match(/(\d+)\s*days?/) || lower.match(/(\d+)\s*din/i)
    const limitMatch = lower.match(/(\d+)\s+customers?/)
    return {
      intent: "customer_outreach",
      params: {
        customerName: nameMatch ? nameMatch[1] : undefined,
        action: "draft_outreach",
        days: daysMatch ? parseInt(daysMatch[1]) : 30,
        limit: limitMatch ? parseInt(limitMatch[1]) : 5,
        channel: /\bwhatsapp\b/i.test(lower) ? "whatsapp" : /\bsms\b/i.test(lower) ? "sms" : "whatsapp",
      },
      confidence: 0.85,
    }
  }

  // Marketing action: "create whatsapp broadcast", "create asset promo"
  if (/\b(create|send|launch)\s+(whatsapp\s+)?(broadcast|campaign|asset\s+promo|promotion)\b/i.test(lower) ||
      /\b(diwali offer|festival offer|festival promo|create promo)\b/i.test(lower)) {
    return {
      intent: "marketing_action",
      params: {
        action: /\basset\b/i.test(lower) ? "asset_promo" : "whatsapp_broadcast",
        theme: /\bdiwali\b/i.test(lower) ? "Diwali" : undefined,
      },
      confidence: 0.85,
    }
  }

  // Order action: "place order with supplier", "create invoice for X"
  if (/\b(place order|create invoice|create po|create purchase order|order \d+\s*kg)\b/i.test(lower)) {
    return {
      intent: "order_action",
      params: {
        action: /\binvoice\b/i.test(lower) ? "invoice" : "purchase_order",
      },
      confidence: 0.85,
    }
  }

  // Not fast-classifiable → LLM
  return null
}

// ─── Multi-step detector ─────────────────────────────────────────────────────

function detectMultiStep(command: string): string[] {
  // Split on " + " or " and " or " और " or " व " (but not inside quotes)
  // Trivial split for now — the LLM will handle complex cases
  const parts = command.split(/\s*\+\s*|\s+and\s+|\s+और\s+|\s+व\s+/i)
  return parts.map((p) => p.trim()).filter((p) => p.length > 0)
}

// ─── LLM-based single intent classifier ──────────────────────────────────────

async function classifySingleIntent(
  tenantId: string,
  command: string,
  conversationHistory?: { role: string; content: string }[]
): Promise<RouterResult> {
  const systemPrompt = `You are an intent classifier for the MindStack AI Copilot. You receive an owner's natural-language command and must classify it into exactly ONE of these 12 intents:

1. sales_query — owner wants sales/revenue data. Examples: "today's sales", "this week's revenue", "top 3 products today", "compare this month vs last month", "aaj ki sales dikhao"
2. customer_query — owner wants customer data. Examples: "top 5 customers by LTV", "customers who haven't bought in 30 days", "Gold tier customers", "top 5 customers jo 30 din se nahi aaye"
3. inventory_query — owner wants stock data. Examples: "low stock items", "expiring drugs in 60 days", "reorder needed for AC category"
4. marketing_action — owner wants to create a broadcast/promo. Examples: "create WhatsApp broadcast for Diwali", "create ASSET promo for AC service"
5. order_action — owner wants to place an order or create an invoice. Examples: "place order with supplier for 50kg rice", "create invoice for Anita for AC service"
6. ticket_action — owner wants to create/find/audit tickets. Examples: "create ticket on conversation XYZ", "find unassigned tickets", "audit tickets"
7. rule_action — owner wants to build/edit/activate/pause/delete an automation rule. Examples: "build rule when customer asks for refund, reply with policy", "pause rule named 'diwali promo'"
8. ai_employee_action — owner wants to run/query/activate an AI Employee. Examples: "run R3 now", "what did R5 do today?", "activate R4 Marketer", "R3 abhi chalao"
9. customer_outreach — owner wants to reach out to a customer. Examples: "remind Anita about her AC service", "win-back 5 customers who haven't bought in 60 days"
10. report_request — owner wants a periodic report. Examples: "weekly report", "monthly tax summary"
11. directive_set — owner is setting a directive (a rule the AI must follow). Examples: "never send WhatsApp after 9 PM", "be more casual", "stop sending WhatsApp after 9 PM"
12. needs_more_info — the command is ambiguous. Ask a clarifying question.

Respond with a SINGLE JSON object — no markdown, no prose before/after. The shape is:

{
  "intent": "<one of the 12 intents above>",
  "params": { ... intent-specific parameters ... },
  "confidence": <number between 0 and 1>,
  "clarifyingQuestion": "<if intent=needs_more_info, a specific clarifying question>"
}

# Intent-specific params

- sales_query:           { "timeRange": "today" | "yesterday" | "this_week" | "this_month" | "last_month" | "custom", "limit": <number, default 5>, "isCompare": <boolean, true if asking for comparison> }
- customer_query:        { "filter": "no_purchase_days" | "top_by_ltv" | "by_tier" | "all", "days": <number, for no_purchase_days>, "limit": <number, default 5>, "tier": "Gold" | "Silver" | "Platinum" | "Bronze" }
- inventory_query:       { "filter": "low_stock" | "expiring" | "reorder_needed" | "all", "category": <optional category name>, "daysAhead": <number, default 30, for expiring filter> }
- marketing_action:     { "action": "whatsapp_broadcast" | "asset_promo", "theme": <optional e.g. "Diwali">, "targetSegment": <optional> }
- order_action:          { "action": "purchase_order" | "invoice", "supplierName": <optional>, "customerName": <optional>, "items": <optional array> }
- ticket_action:         { "action": "create" | "audit", "filter": "stale" | "unassigned" | "duplicates" | "all" (for audit), "ticketText": <for create> }
- rule_action:           { "action": "build" | "edit" | "activate" | "pause" | "delete", "ruleName": <name, for edit/activate/pause/delete>, "ruleText": <full text, for build>, "changes": <for edit> }
- ai_employee_action:    { "roleId": "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7", "action": "tick_now" | "log_query" | "activate" }
- customer_outreach:     { "customerName": <optional, if owner named a specific customer>, "action": "draft_outreach", "days": <number, default 30, for win-back>, "limit": <number, default 5>, "channel": "whatsapp" | "sms" | "asset_push" }
- report_request:        { "period": "weekly" | "monthly" | "tax_summary", "type": "general" | "tax_summary" }
- directive_set:         { "directive": "<full owner text>", "category": "time_restriction" | "customer_handling" | "upsell" | "frequency_cap" | "scope_limit" | "persona" | "other", "isHardLimit": <boolean>, "rule": <structured rule JSON — ALWAYS try to extract. Examples: "never send WhatsApp after 9 PM" → {"noWhatsAppAfter":"21:00"}, "never recommend competitors" → {"noCompetitorRecommendations":true}, "always greet by name" → {"alwaysGreetByName":true}, "max 2 messages per day" → {"maxMessagesPerDay":2}> }
- needs_more_info:       { "question": "<a specific clarifying question>" }

# Rules

1. Handle Hinglish ("aaj ki sales dikhao" → sales_query) + Hindi (Devanagari: "आज की सेल्स दिखाओ" → sales_query) the same as English.
2. If the command references a specific customer by name (Anita, Rahul, etc.), set customerName to that name.
3. If confidence < 0.6, classify as needs_more_info with a specific clarifying question.
4. For directive_set, ALWAYS try to extract a structured rule (e.g. "never send WhatsApp after 9 PM" → { "category": "time_restriction", "isHardLimit": true, "rule": { "noWhatsAppAfter": "21:00" } }).
5. The "params" field must include ALL relevant parameters — do not omit any.
6. Keep "intent" lowercase with underscores (sales_query, not SalesQuery).`

  const messages: any[] = [
    { role: "system", content: systemPrompt },
    ...(conversationHistory?.slice(-4) || []).map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.content,
    })),
    { role: "user", content: command },
  ]

  try {
    const completion = await createChatWithRetry({
      messages,
      temperature: 0,
      max_tokens: 800,
      thinking: { type: "disabled" },
    })

    const content = completion.choices?.[0]?.message?.content || ""
    // Strip markdown fences if present
    const jsonStr = content.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim()
    const parsed = JSON.parse(jsonStr)
    return {
      intent: parsed.intent as OwnerIntent,
      params: parsed.params || {},
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.7,
      clarifyingQuestion: parsed.clarifyingQuestion || (parsed.intent === "needs_more_info" ? parsed.params?.question : undefined),
    }
  } catch (err: any) {
    console.error("[ai-agent-router] LLM classification failed:", err?.message || err)
    // Fallback: needs_more_info with a generic clarifying question
    return {
      intent: "needs_more_info",
      params: {},
      confidence: 0,
      clarifyingQuestion: "I'm not sure I understood that. Could you rephrase? Try 'today's sales', 'top 3 customers', or 'low stock items'.",
    }
  }
}
