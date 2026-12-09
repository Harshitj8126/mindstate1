// Owner Command Parser — natural-language → structured intent + params → execute.
// Part of the AI Employee vision (Prompt 04).
//
// Strategy: hybrid two-stage parser.
//   1. Heuristic regex-based first pass — high confidence, no LLM latency.
//      Recognises Indian MSME owner verbs (send, remind, show, generate,
//      reorder, broadcast) with audience/segment/item/festival parameter
//      extraction tuned for English/Hinglish commands.
//   2. LLM fallback — if the heuristic parser returns `intent: "unknown"`
//      OR confidence < 0.5, route through z-ai-web-dev-sdk for natural
//      language understanding. The LLM is asked to return strict JSON.
//
// Examples:
//   "send today's special to all"               → broadcast / all / today's special
//   "remind all customers about Diwali offer"   → broadcast / all / Diwali offer
//   "show me customers who haven't visited in 30 days" → query / no_visit_30_days
//   "generate daily report"                     → insight / daily
//   "reorder Basmati rice"                      → reorder / Basmati rice
//   "send refill reminder to Priya"             → reminder / Priya / refill
//
// After parsing, executeCommand() routes to the right service:
//   - broadcast  → broadcast-service.createBroadcast (+ AI content gen if no message)
//   - reminder   → reminder-engine.checkAndDispatchReminders (and/or create custom rule)
//   - insight    → proactive-ai.generateDailyInsight
//   - reorder    → AiActionProposal (proposalType: reorder) — surfaces in approvals
//   - query      → customer-intelligence query (at-risk customers, no-visit 30d, etc.)
//
// logCommand() persists every parse + execution result in the OwnerCommand table
// so the owner has a full audit trail in the Owner Commands tab.

import ZAI from "z-ai-web-dev-sdk"
import { db } from "./db"
import { logEvent } from "./api-helpers"
import { createBroadcast } from "./broadcast-service"
import { generateDailyInsight, generateContent, generateRecommendations, type ContentType } from "./proactive-ai"
import { checkAndDispatchReminders } from "./reminder-engine"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

// ─── Types ──────────────────────────────────────────────────────────────────
// Task 54 / G-17: added 3 new intents — "campaign", "schedule", "recommendation".
// R7 Phase 2: added 9 new intents — settle_khaata, send_reminder,
// approve_proposal, reject_proposal, create_promotion, generate_report,
// staff_reminder, check_compliance, check_competitor.
export type CommandIntent =
  | "broadcast"
  | "reminder"
  | "insight"
  | "reorder"
  | "query"
  | "campaign"        // start a multi-day campaign sequence (G-17)
  | "schedule"        // schedule a job for a specific time (G-17)
  | "recommendation"  // generate product/service recommendations for a customer (G-17)
  // ─── R7 Phase 2 — owner-specific command intents (Phase 2 Step 4) ────────
  | "settle_khaata"        // "settle khaata for Priya", "collect dues from Anita"
  | "send_reminder"       // "remind Priya", "send reminder to Anita about her khaata"
  | "approve_proposal"    // "approve the Diwali promo", "approve proposal #3"
  | "reject_proposal"     // "reject the reorder", "reject proposal #2"
  | "create_promotion"    // "create promo", "festival promo", "20% discount campaign"
  | "generate_report"     // "generate report", "monthly report", "sales report"
  | "staff_reminder"     // "remind Rajesh about his 10am shift", "tell Anita about the meeting"
  | "check_compliance"   // "GST due", "FSSAI renewal", "compliance items"
  | "check_competitor"   // "competitor prices for rice", "market rates for cooking oil"
  | "create_invoice"     // "create an invoice for ₹5,000", "create invoice for Anita for ₹2,500"
  | "unknown"

export interface ParsedCommand {
  intent: CommandIntent
  params: Record<string, any>
  confidence: number                 // 0-1
  parserSource: "heuristic" | "llm"  // which stage produced this parse
}

export interface CommandExecutionResult {
  summary: string                    // human-readable result shown to owner
  data?: Record<string, any>          // structured payload (e.g. { proposalId })
}

export interface CommandContext {
  tenantId: string
  businessName: string
  businessType: string
  city: string | null
  userId: string
}

// ─── Public API ─────────────────────────────────────────────────────────────

// parseCommand(rawCommand) — heuristic-first, LLM fallback
export async function parseCommand(rawCommand: string): Promise<ParsedCommand> {
  const heuristic = parseHeuristic(rawCommand)
  if (heuristic.confidence >= 0.5 && heuristic.intent !== "unknown") {
    return heuristic
  }

  // LLM fallback — give it the raw command and ask for structured JSON
  try {
    const llmParsed = await parseWithLLM(rawCommand)
    if (llmParsed && llmParsed.confidence > heuristic.confidence) {
      return llmParsed
    }
  } catch (err) {
    console.error("[owner-command-parser] LLM fallback failed:", err)
  }

  // Last resort: return the heuristic result even if low-confidence
  return heuristic
}

// executeCommand(tenantId, parsedCommand) — routes to the right service
export async function executeCommand(
  ctx: CommandContext,
  parsed: ParsedCommand
): Promise<CommandExecutionResult> {
  switch (parsed.intent) {
    case "broadcast":
      return executeBroadcast(ctx, parsed.params)
    case "reminder":
      return executeReminder(ctx, parsed.params)
    case "insight":
      return executeInsight(ctx, parsed.params)
    case "reorder":
      return executeReorder(ctx, parsed.params)
    case "query":
      return executeQuery(ctx, parsed.params)
    case "campaign":
      return executeCampaign(ctx, parsed.params)
    case "schedule":
      return executeSchedule(ctx, parsed.params)
    case "recommendation":
      return executeRecommendation(ctx, parsed.params)
    // ─── R7 Phase 2 — owner-specific command intents ────────────────────────
    // These intents are passed through to R7's command handler, which uses
    // the Copilot tool executor + R7-specific autonomy tier enforcement.
    // The executor here returns a routing hint (not an actual execution) so
    // that the dashboard's OwnerCommand log captures the parse result, but
    // the real execution happens in R7's handleR7Command.
    case "settle_khaata":
      return executeSettleKhaata(ctx, parsed.params)
    case "send_reminder":
      return executeSendReminder(ctx, parsed.params)
    case "approve_proposal":
      return executeApproveProposal(ctx, parsed.params)
    case "reject_proposal":
      return executeRejectProposal(ctx, parsed.params)
    case "create_promotion":
      return executeCreatePromotion(ctx, parsed.params)
    case "generate_report":
      return executeGenerateReport(ctx, parsed.params)
    case "staff_reminder":
      return executeStaffReminder(ctx, parsed.params)
    case "check_compliance":
      return executeCheckCompliance(ctx, parsed.params)
    case "check_competitor":
      return executeCheckCompetitor(ctx, parsed.params)
    case "create_invoice":
      return executeCreateInvoice(ctx, parsed.params)
    default:
      return {
        summary:
          "I couldn't understand that command. Try: \"send today's special to all\", \"remind at-risk customers\", \"generate daily report\", \"reorder Basmati rice\", \"show customers who haven't visited in 30 days\", \"start a 5-day Diwali campaign for VIP\", \"schedule a reminder for tomorrow 9am\", \"show recommendations for Anita\", \"settle khaata for Priya\", \"approve the Diwali promo\", \"create a festival promo\", or \"generate a monthly report\".",
      }
  }
}

// logCommand(tenantId, rawCommand, parsed, result) — stores in OwnerCommand table
export async function logCommand(
  tenantId: string,
  rawCommand: string,
  parsed: ParsedCommand,
  result: CommandExecutionResult | null,
  status: "parsed" | "executing" | "completed" | "failed" = "completed"
): Promise<void> {
  try {
    await db.ownerCommand.create({
      data: {
        tenantId,
        rawCommand,
        parsedIntent: parsed.intent,
        parsedParams: JSON.stringify({ ...parsed.params, _confidence: parsed.confidence, _source: parsed.parserSource }),
        status,
        result: result?.summary ?? null,
      },
    })
  } catch (e) {
    console.error("[owner-command-parser] logCommand failed:", e)
  }
}

// ─── Heuristic parser ─────────────────────────────────────────────────────
// Tuned for Indian MSME owner commands. Maps raw NL → structured intent + params.
// This is fast (no LLM call) and handles the 80% common case.
function parseHeuristic(raw: string): ParsedCommand {
  const text = raw.toLowerCase().trim()

  // ─── Broadcast intents ────────────────────────────────────────────────────
  // "send today's special to all"
  // "send Diwali greeting with 20% off to all"
  // "remind all customers about Diwali offer" → broadcast (it's about sending promo)
  // Note: "remind X about Y" where X is a person + the message contains staff
  // keywords (shift/staff/etc.) is handled by staff_reminder below. Also
  // settle_khaata / send_reminder / approve_proposal / reject_proposal /
  // create_promotion / generate_report / create_invoice / check_compliance /
  // check_competitor patterns are excluded here so their more specific
  // heuristics win.
  const isStaffReminder = /\b(shift|staff|employee|worker|faculty|stylist|technician)\b/.test(text)
  const isR7Specific = /\b(settle|approve\s+the|reject\s+the|approve\s+proposal|reject\s+proposal|festival\s+promo|\d+\s*%\s*discount|generate\s+a?\s*report|monthly\s+report|weekly\s+report|annual\s+report|sales\s+report|profit\s+report|gst\s+report|tds\s+report|invoice\s+for|create\s+an?\s+invoice|competitor\s+prices|market\s+rates|GST\s+due|FSSAI\s+renewal)\b/.test(text)
  if ((/^(send|broadcast|message|wa|whatsapp)\b/.test(text) || /\bremind.*\babout\b/.test(text)) &&
      !isStaffReminder && !isR7Specific) {
    const audience = extractAudience(text)
    const contentType = detectContentType(text, raw)
    const festivalName = extractFestivalName(raw)
    const itemName = extractItemName(raw)
    const price = extractPrice(raw)
    const offer = extractOffer(raw)
    const customerName = extractCustomerName(raw)

    const params: Record<string, any> = {
      audience: audience.audience,
      segment: audience.segment,
      contentType,
    }
    if (itemName) params.itemName = itemName
    if (price !== null) params.price = price
    if (festivalName) params.festivalName = festivalName
    if (offer) params.offer = offer
    if (customerName) params.customerName = customerName

    // If "remind X about Y" → it's actually a reminder intent for a specific person
    if (/^remind\b/.test(text) && customerName) {
      return {
        intent: "reminder",
        params: { customer: customerName, type: "refill", content: itemName || offer || festivalName },
        confidence: 0.85,
        parserSource: "heuristic",
      }
    }

    return {
      intent: "broadcast",
      params,
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Reminder intents ────────────────────────────────────────────────────
  // "send refill reminder to Priya"
  // "remind at-risk customers to come back"
  // Note: messages with staff keywords (shift/staff/employee/etc.) are
  // handled by the staff_reminder heuristic in the R7 Phase 2 block BELOW
  // (we exclude them here so the more specific staff_reminder intent wins).
  if (/\b(remind|reminder|refill|win[-\s]?back|follow[-\s]?up|service due|expir)\b/.test(text) &&
      !/\b(shift|staff|employee|worker|faculty|stylist|technician)\b/.test(text)) {
    const customer = extractCustomerName(raw)
    const audience = extractAudience(text)
    const type = /refill/.test(text) ? "refill"
      : /service due|service/.test(text) ? "service"
      : /expir/.test(text) ? "expiry"
      : /win[-\s]?back|come back/.test(text) ? "winback"
      : /follow[-\s]?up/.test(text) ? "followup"
      : "general"
    return {
      intent: "reminder",
      params: customer
        ? { customer, type }
        : { audience: audience.audience, segment: audience.segment, type },
      confidence: 0.8,
      parserSource: "heuristic",
    }
  }

  // ─── Insight / report intents ────────────────────────────────────────────
  // "generate daily report"
  // "show me today's sales insight"
  // "how did we do today?"
  // Note: messages with explicit report-type qualifiers (monthly/weekly/
  // annual/sales/profit/gst/tds report) are handled by the generate_report
  // heuristic in the R7 Phase 2 block below (we exclude them here so the
  // more specific generate_report intent wins).
  if (/\b(generate|insight|report|daily report|summary|how.*did.*do|sales.*today|revenue.*today|yesterday'?s?)\b/.test(text) &&
      !/\b(monthly|weekly|annual|sales|profit|gst|tds)\s+report\b/.test(text)) {
    const type = /weekly/.test(text) ? "weekly"
      : /monthly/.test(text) ? "monthly"
      : "daily"
    const period = /yesterday/.test(text) ? "yesterday"
      : /last week/.test(text) ? "last_week"
      : /this week/.test(text) ? "this_week"
      : /last month/.test(text) ? "last_month"
      : /this month/.test(text) ? "this_month"
      : "today"
    return {
      intent: "insight",
      params: { type, period },
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Reorder / inventory intents ────────────────────────────────────────
  // "reorder Basmati rice"
  // "restock milk"
  if (/\b(reorder|restock|low stock|order more|buy more|replenish)\b/.test(text)) {
    // Capture the item name after the verb
    const itemMatch = raw.match(/(?:reorder|restock|replenish|order more|buy more)\s+(.+?)\s*$/i)
    const item = itemMatch ? itemMatch[1].trim() : null
    return {
      intent: "reorder",
      params: item ? { item } : {},
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Query intents ────────────────────────────────────────────────────────
  // "show me customers who haven't visited in 30 days"
  // "show at-risk customers"
  // "list vip customers"
  if (/\b(show|list|find|get|display|view)\b/.test(text) && /\b(customer|patient|client|lead|contact)/.test(text)) {
    const filter = /30\s*days|haven'?t visited/i.test(text) ? "no_visit_30_days"
      : /60\s*days/i.test(text) ? "no_visit_60_days"
      : /90\s*days/i.test(text) ? "no_visit_90_days"
      : /at[-\s]?risk/.test(text) ? "at_risk"
      : /churn/.test(text) ? "churned"
      : /vip/.test(text) ? "vip"
      : /new/.test(text) ? "new"
      : /regular/.test(text) ? "regular"
      : "all"
    return {
      intent: "query",
      params: { filter },
      confidence: 0.8,
      parserSource: "heuristic",
    }
  }

  // ─── Campaign intents (Task 54 / G-17) ───────────────────────────────────
  // "start a 5-day Diwali campaign for all VIP customers"
  // "launch a 7-day Holi campaign for at-risk customers"
  // "run a 3-day monsoon campaign"
  if (/\b(campaign|drip|sequence|multi[-\s]?step)\b/.test(text) || /\b\d+\s*[-]?\s*day\s+(campaign|drip)\b/.test(text)) {
    const durationMatch = raw.match(/(\d+)\s*[-]?\s*day/i)
    const duration = durationMatch ? parseInt(durationMatch[1], 10) : 5
    const festivalName = extractFestivalName(raw)
    const audience = extractAudience(text)
    const offer = extractOffer(raw)
    const customerName = extractCustomerName(raw)
    const params: Record<string, any> = {
      duration,
      audience: audience.audience,
      segment: audience.segment,
      festivalName,
      offer,
    }
    if (customerName) params.customerName = customerName
    return {
      intent: "campaign",
      params,
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Schedule intents (Task 54 / G-17) ───────────────────────────────────
  // "schedule a reminder for tomorrow 9am"
  // "schedule a broadcast for next Monday 10am"
  // "schedule the daily insight at 8am"
  if (/\bschedule\b/.test(text) || /\bat\s+\d{1,2}\s*(?:am|pm)?\b/.test(text)) {
    // Time parsing: "9am", "10 AM", "9:30", "09:30 PM"
    const timeMatch = raw.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|AM|PM)?\b/)
    let hour = 9
    let minute = 0
    if (timeMatch) {
      hour = parseInt(timeMatch[1], 10)
      if (timeMatch[2]) minute = parseInt(timeMatch[2], 10)
      if (timeMatch[3]) {
        const meridiem = timeMatch[3].toLowerCase()
        if (meridiem === "pm" && hour < 12) hour += 12
        if (meridiem === "am" && hour === 12) hour = 0
      }
    }
    // Date parsing: "tomorrow", "today", "next Monday", "Monday", specific date
    let targetDate: Date | null = null
    if (/\btomorrow\b/.test(text)) {
      targetDate = new Date(Date.now() + 24 * 60 * 60 * 1000)
    } else if (/\btoday\b/.test(text)) {
      targetDate = new Date()
    } else if (/\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(text)) {
      targetDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // ~next week, simplified
    } else if (/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(text)) {
      targetDate = new Date(Date.now() + 24 * 60 * 60 * 1000)
    }

    // Action to schedule
    const action = /reminder|remind/.test(text) ? "reminder"
      : /broadcast|send|whatsapp/.test(text) ? "broadcast"
      : /insight|report|summary|briefing/.test(text) ? "insight"
      : /reorder|restock/.test(text) ? "reorder"
      : "reminder"

    return {
      intent: "schedule",
      params: {
        action,
        hour,
        minute,
        targetDate: targetDate ? targetDate.toISOString() : null,
      },
      confidence: 0.8,
      parserSource: "heuristic",
    }
  }

  // ─── Recommendation intents (Task 54 / G-17) ────────────────────────────
  // "show me product recommendations for Anita"
  // "generate recommendations for Priya"
  // "what should I recommend to Rahul?"
  if (/\b(recommend|recommendation|suggest|suggestions?|what\s+should\s+i\s+(?:recommend|suggest|upsell))\b/.test(text)) {
    const customerName = extractCustomerName(raw) || extractCustomerNameAlt(raw)
    return {
      intent: "recommendation",
      params: customerName ? { customer: customerName } : { audience: "all" },
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── R7 Phase 2 — owner-specific command intents (Step 4) ────────────────
  //
  // These are added per the R7 Phase 2 Prompt §Step 4. They cover the gap
  // between the original 5 intents (broadcast/reminder/insight/reorder/query)
  // and the broader set R7 needs for owner-level command parsing.

  // ─── Settle khaata ──────────────────────────────────────────────────────
  // "settle khaata for Priya"
  // "collect dues from Anita"
  // "settle Priya's khaata"
  // "pay off Anita's dues"
  if (/\b(settle|collect\s+dues|pay\s+off|clear\s+(?:khaata|dues|balance))\b/.test(text) ||
      /\bpay\s+khaata\b/.test(text)) {
    const customerName = extractCustomerName(raw) || extractCustomerNameAlt(raw)
    return {
      intent: "settle_khaata",
      params: customerName ? { customer: customerName } : {},
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Send reminder (single customer) ───────────────────────────────────
  // "send reminder to Priya"
  // "remind Anita about her khaata"
  // "remind Priya"  (single customer — "reminder" intent above handles audience)
  // Note: messages with staff keywords (shift/staff/etc.) are handled by the
  // staff_reminder heuristic below — exclude them here so staff_reminder wins.
  if ((/^(send\s+reminder\s+to|remind)\s+([A-Z][a-z]+)/.test(text) ||
      /\bremind\s+(.+?)\s+about\b/.test(text)) &&
      !/\b(shift|staff|employee|worker|faculty|stylist|technician)\b/.test(text)) {
    const customerName = extractCustomerName(raw) || extractCustomerNameAlt(raw)
    return {
      intent: "send_reminder",
      params: customerName ? { customer: customerName } : {},
      confidence: 0.8,
      parserSource: "heuristic",
    }
  }

  // ─── Approve proposal ──────────────────────────────────────────────────
  // "approve the Diwali promo"
  // "approve proposal #3"
  // "approve the reorder"
  if (/\bapprove\b/.test(text) && /\b(promo|promotion|proposal|reorder|broadcast|campaign|discount|#\d+)\b/.test(text)) {
    // Extract the proposal title from "approve the {X}" or "approve {X}"
    const titleMatch = raw.match(/approve\s+(?:the\s+)?(.+?)\s*$/i)
    const target = titleMatch ? titleMatch[1].trim() : null
    return {
      intent: "approve_proposal",
      params: target ? { target } : {},
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Reject proposal ───────────────────────────────────────────────────
  // "reject the reorder"
  // "reject proposal #2"
  // "decline the Diwali promo"
  if (/\b(reject|decline)\b/.test(text) && /\b(promo|promotion|proposal|reorder|broadcast|campaign|discount|#\d+)\b/.test(text)) {
    const titleMatch = raw.match(/(?:reject|decline)\s+(?:the\s+)?(.+?)\s*$/i)
    const target = titleMatch ? titleMatch[1].trim() : null
    return {
      intent: "reject_proposal",
      params: target ? { target } : {},
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Create promotion ─────────────────────────────────────────────────
  // "create a promo"
  // "festival promo"
  // "20% discount campaign"
  // "run a Diwali discount"
  if (/\b(create|run|launch|start)\s+(a\s+)?(promo|promotion|discount|festival\s+promo)\b/.test(text) ||
      /\bfestival\s+promo\b/.test(text) ||
      /\b\d+\s*%\s*discount\b/.test(text)) {
    const festivalName = extractFestivalName(raw)
    const offer = extractOffer(raw)
    const params: Record<string, any> = {}
    if (festivalName) params.festivalName = festivalName
    if (offer) params.offer = offer
    return {
      intent: "create_promotion",
      params,
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Generate report ─────────────────────────────────────────────────
  // "generate a report"
  // "monthly report"
  // "sales report"
  // "weekly report"
  if (/\b(generate|create|build|export)\s+(a\s+)?(report|summary|statement)\b/.test(text) ||
      /\b(monthly|weekly|daily|annual|sales|profit|gst|tds)\s+report\b/.test(text)) {
    const reportType = /monthly/.test(text) ? "monthly"
      : /weekly/.test(text) ? "weekly"
      : /daily/.test(text) ? "daily"
      : /annual/.test(text) ? "annual"
      : /sales/.test(text) ? "sales"
      : /profit/.test(text) ? "profit"
      : /gst/.test(text) ? "gst"
      : /tds/.test(text) ? "tds"
      : "general"
    return {
      intent: "generate_report",
      params: { type: reportType },
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Staff reminder ─────────────────────────────────────────────────
  // "remind Rajesh about his 10am shift"
  // "tell Anita about the meeting"
  // "send a staff reminder to Rajesh"
  if (/\b(staff|shift|employee|worker|faculty|stylist|technician)\b/.test(text) &&
      /\b(remind|tell|notify|inform)\b/.test(text)) {
    const staffName = extractCustomerName(raw) || extractCustomerNameAlt(raw)
    const shiftMatch = raw.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*shift\b/i)
    return {
      intent: "staff_reminder",
      params: {
        staffName: staffName || null,
        shiftTime: shiftMatch ? shiftMatch[1] : null,
      },
      confidence: 0.8,
      parserSource: "heuristic",
    }
  }

  // ─── Check compliance ───────────────────────────────────────────────
  // "GST due"
  // "FSSAI renewal"
  // "compliance items"
  // "is my license expiring"
  if (/\b(gst|fssai|tds|license|compliance|renewal|registration|return|filing)\b/.test(text) &&
      /\b(due|expire|expiring|pending|status|file|filing|renewal)\b/.test(text)) {
    const complianceType = /gst/.test(text) ? "gst"
      : /fssai/.test(text) ? "fssai"
      : /tds/.test(text) ? "tds"
      : /license/.test(text) ? "license"
      : /return/.test(text) ? "return"
      : /renewal/.test(text) ? "renewal"
      : "general"
    return {
      intent: "check_compliance",
      params: { type: complianceType },
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Check competitor ───────────────────────────────────────────────
  // "competitor prices for rice"
  // "what are other salons charging"
  // "market rates for cooking oil"
  if (/\b(competitor|competitors|other\s+(?:stores|salons|shops|businesses?|kirana))\b/.test(text) ||
      /\bmarket\s+(?:rates?|prices?)\b/.test(text) ||
      /\b(what\s+are\s+others|competitor\s+prices?)\b/.test(text)) {
    const itemMatch = raw.match(/(?:for|on)\s+(.+?)\s*$/i)
    const item = itemMatch ? itemMatch[1].trim() : null
    return {
      intent: "check_competitor",
      params: item ? { item } : {},
      confidence: 0.8,
      parserSource: "heuristic",
    }
  }

  // ─── Create invoice ─────────────────────────────────────────────────
  // "create an invoice for ₹5,000"
  // "create invoice for Anita for ₹2,500"
  // "generate an invoice for 10000"
  if (/\b(create|generate|make|issue)\s+(an?\s+)?invoice\b/.test(text) ||
      /\binvoice\s+for\s+(?:₹|rs\.?|inr)?\s*\d+/i.test(text)) {
    const amountMatch = raw.match(/(?:₹|rs\.?|inr)?\s*(\d[\d,]*)/i)
    const amount = amountMatch ? parseFloat(amountMatch[1].replace(/,/g, "")) : null
    const customerName = extractCustomerName(raw) || extractCustomerNameAlt(raw)
    return {
      intent: "create_invoice",
      params: {
        amount,
        customer: customerName || null,
      },
      confidence: 0.85,
      parserSource: "heuristic",
    }
  }

  // ─── Fallback: unknown ────────────────────────────────────────────────────
  return {
    intent: "unknown",
    params: { raw },
    confidence: 0.0,
    parserSource: "heuristic",
  }
}

// ─── LLM fallback ──────────────────────────────────────────────────────────
// Asks z-ai-web-dev-sdk to return strict JSON matching ParsedCommand shape.
async function parseWithLLM(raw: string): Promise<ParsedCommand | null> {
  const prompt = `You are a natural-language command parser for an Indian small-business AI Employee platform.
Given a business owner's natural-language command, classify it into ONE of these intents:
- "broadcast"        — send a message/offer/greeting to a customer audience
- "reminder"          — send a reminder to a customer audience (refill, service due, win-back)
- "insight"           — generate a report or business insight (daily/weekly/monthly)
- "reorder"           — restock an item
- "query"             — query the customer database (at-risk, no-visit-30d, VIP, etc.)
- "campaign"          — start a multi-day campaign/drip sequence (e.g. "5-day Diwali campaign for VIP")
- "schedule"          — schedule a job for a specific time (e.g. "schedule a reminder for tomorrow 9am")
- "recommendation"    — generate product/service recommendations for a customer (e.g. "recommendations for Anita")
- "settle_khaata"     — settle a specific customer's outstanding khaata balance (e.g. "settle khaata for Priya")
- "send_reminder"     — send a reminder to a SINGLE customer (not an audience) (e.g. "remind Priya")
- "approve_proposal"  — approve a pending AI Action Proposal (e.g. "approve the Diwali promo")
- "reject_proposal"   — reject a pending AI Action Proposal (e.g. "reject the reorder")
- "create_promotion"  — create a new promotion/discount campaign (e.g. "create a Diwali promo")
- "generate_report"   — generate a structured report (e.g. "monthly sales report")
- "staff_reminder"    — send a reminder to a STAFF member about their shift/meeting (e.g. "remind Rajesh about his 10am shift")
- "check_compliance"  — check compliance deadlines (GST, FSSAI, TDS) (e.g. "GST due date")
- "check_competitor"  — check competitor prices or market rates (e.g. "competitor prices for rice")
- "create_invoice"    — create an invoice for a customer (e.g. "create an invoice for ₹5,000")
- "unknown"           — could not parse

Also extract relevant params:
- audience: "all" | "segment" (default "all")
- segment: "vip" | "regular" | "at_risk" | "churned" | "new" | null
- contentType: "daily_special" | "festival_greeting" | "birthday" | "promo"
- itemName, price (number), festivalName, offer, customer (name)
- type (for reminders): "refill" | "service" | "expiry" | "winback" | "followup"
- period: "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month"
- filter (for queries): "no_visit_30_days" | "no_visit_60_days" | "no_visit_90_days" | "at_risk" | "churned" | "vip" | "new" | "regular" | "all"
- item (for reorder): the item name
- duration (for campaign): number of days (e.g. 5)
- hour, minute (for schedule): target time (24-hour format; e.g. 9, 0 for 9 AM; 14, 30 for 2:30 PM)
- targetDate (for schedule): ISO string if "tomorrow"/"today"/"next Monday"/etc.
- action (for schedule): "reminder" | "broadcast" | "insight" | "reorder"
- target (for approve/reject_proposal): the proposal title or reference (e.g. "Diwali promo", "#3")
- type (for generate_report): "monthly" | "weekly" | "daily" | "sales" | "profit" | "gst" | "tds" | "general"
- staffName (for staff_reminder): the staff member's name
- amount (for create_invoice): the invoice amount in rupees

Owner's command: "${raw}"

Respond with ONLY a JSON object of shape:
{ "intent": "...", "params": { ... }, "confidence": 0.0-1.0 }
No markdown, no explanation, just JSON.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a command parser. Respond with ONLY valid JSON, no markdown, no commentary." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const responseText = completion.choices[0]?.message?.content || "{}"
    // Extract the JSON object (the LLM may wrap in code fences despite instructions)
    const jsonMatch = responseText.match(/\{[\s\S]*\}/)
    const jsonStr = jsonMatch ? jsonMatch[0] : responseText
    const parsed = JSON.parse(jsonStr) as { intent: CommandIntent; params: Record<string, any>; confidence?: number }
    if (!parsed.intent) return null
    return {
      intent: parsed.intent,
      params: parsed.params || {},
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.7,
      parserSource: "llm",
    }
  } catch (err) {
    console.error("[owner-command-parser] LLM parse failed:", err)
    return null
  }
}

// ─── Executor implementations ─────────────────────────────────────────────

async function executeBroadcast(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const audienceType = (params.audience === "segment" ? "segment" : "all") as "all" | "segment"
  const audienceFilter = audienceType === "segment"
    ? { segmentName: params.segment || "vip" }
    : undefined

  // Determine message — if owner provided one in params.message, use it; else generate via AI
  let message: string | undefined = typeof params.message === "string" ? params.message : undefined
  let generatedContent: Awaited<ReturnType<typeof generateContent>> | null = null
  if (!message || message.length < 10) {
    const contentType = (params.contentType || "promo") as ContentType
    generatedContent = await generateContent({
      tenantId: ctx.tenantId,
      businessName: ctx.businessName,
      businessType: ctx.businessType,
      city: ctx.city ?? undefined,
      contentType,
      payload: {
        itemName: params.itemName,
        price: params.price,
        festivalName: params.festivalName,
        promoTitle: params.message,
        offer: params.offer,
      },
    })
    message = generatedContent.message
  }

  const finalMessage: string = message || "Owner broadcast message"
  const name = params.itemName
    ? `${params.itemName} broadcast`
    : params.festivalName
      ? `${params.festivalName} greeting`
      : params.offer
        ? `Promo: ${String(params.offer).slice(0, 30)}`
        : "Owner broadcast"

  const result = await createBroadcast(ctx.tenantId, {
    name,
    message: finalMessage,
    audienceType,
    audienceFilter,
    aiGenerated: !!generatedContent,
  })

  return {
    summary: `AI-generated broadcast "${result.broadcast.name}" created with ${result.recipientCount} recipient${result.recipientCount === 1 ? "" : "s"}. Status: ${result.broadcast.status}. Review and approve to send — see the Broadcasts tab or Approvals tab.`,
    data: {
      broadcastId: result.broadcast.id,
      recipientCount: result.recipientCount,
      message: finalMessage,
    },
  }
}

async function executeReminder(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  // If a specific customer was named, look them up and queue a targeted reminder
  if (params.customer) {
    // Try to find the customer by name (SQLite doesn't support mode:insensitive — use lowercased contains)
    const customer = await db.customer.findFirst({
      where: {
        tenantId: ctx.tenantId,
        name: { contains: params.customer },
      },
      select: { id: true, name: true, phone: true, segment: true },
    })
    if (!customer) {
      return {
        summary: `I couldn't find a customer named "${params.customer}". Try the full name or check the CRM tab.`,
      }
    }

    // Build the reminder message
    const message = params.type === "refill"
      ? `Hi ${customer.name || "there"}, your refill is due. Reply to confirm or call us at ${ctx.businessName}.`
      : params.type === "service"
        ? `Hi ${customer.name || "there"}, your service is due. Book a slot by replying to this message. — ${ctx.businessName}`
        : `Hi ${customer.name || "there"}, this is a reminder from ${ctx.businessName}. Reply to know more.`

    // Ensure an idempotent "manual_reminder" rule exists for this tenant — this
    // rule represents owner-issued one-off reminders (vs rule-engine-driven ones).
    let manualRule = await db.reminderRule.findFirst({
      where: { tenantId: ctx.tenantId, name: "Owner One-off Reminder" },
    })
    if (!manualRule) {
      manualRule = await db.reminderRule.create({
        data: {
          tenantId: ctx.tenantId,
          name: "Owner One-off Reminder",
          industryType: ctx.businessType,
          triggerType: "behavior_based",
          triggerConfig: JSON.stringify({ source: "owner_command" }),
          messageTemplate: message,
          channel: "whatsapp",
          isActive: true,
        },
      })
    }

    // Create the reminder dispatch linked to the manual rule
    const dispatch = await db.reminderDispatch.create({
      data: {
        reminderRuleId: manualRule.id,
        tenantId: ctx.tenantId,
        customerId: customer.id,
        customerName: customer.name || "",
        customerPhone: customer.phone || "",
        message,
        scheduledAt: new Date(),
        status: "pending",
      },
    })

    return {
      summary: `Reminder queued for ${customer.name} (${customer.phone || "no phone on file"}). It will be dispatched in the next proactive cycle. Reminder type: ${params.type || "general"}.`,
      data: { dispatchId: dispatch.id, customerId: customer.id },
    }
  }

  // Audience-level reminder: run the proactive reminder check (will match reminder rules)
  const result = await checkAndDispatchReminders(ctx.tenantId)
  return {
    summary: `Reminder cycle executed — ${result.checked} rules checked, ${result.created} new reminder dispatches queued. Audience: ${params.audience || "all matching rules"}. Type filter: ${params.type || "all"}. Dispatch happens in the next proactive send cycle.`,
    data: result,
  }
}

async function executeInsight(ctx: CommandContext, _params: Record<string, any>): Promise<CommandExecutionResult> {
  const report = await generateDailyInsight(ctx.tenantId)
  return {
    summary: `Daily insight generated for period ${report.period}. Best seller, customer trends, inventory alerts, and one actionable recommendation are in the Smart Insights tab.`,
    data: { reportId: report.reportId, period: report.period },
  }
}

async function executeReorder(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  // Create an AiActionProposal for the reorder — surfaces in the Approvals tab
  const item = params.item || "the item"
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId: ctx.tenantId,
      proposalType: "reorder",
      title: `Reorder ${item}`,
      description: `AI Employee flagged "${item}" for reorder based on the owner's command. Approve to add to the purchase order list.`,
      actionData: JSON.stringify({ item, source: "owner_command" }),
      status: "pending",
      autonomyTier: 2,
      priority: "medium",
    },
  })

  await logEvent({
    tenantId: ctx.tenantId,
    eventType: "session_started",
    properties: { action: "ai_reorder_proposal_created", item, proposalId: proposal.id },
  }).catch(() => {})

  return {
    summary: `Reorder proposal for "${item}" created. Approve it in the Approvals tab to add to the purchase list.`,
    data: { proposalId: proposal.id, item },
  }
}

async function executeQuery(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const filter = params.filter || "all"

  const where: any = { tenantId: ctx.tenantId, phone: { not: null } }
  const now = new Date()
  const daysAgo30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const daysAgo60 = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000)
  const daysAgo90 = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000)

  let description = ""
  if (filter === "no_visit_30_days") {
    where.lastVisitAt = { lt: daysAgo30 }
    description = "haven't visited in 30+ days"
  } else if (filter === "no_visit_60_days") {
    where.lastVisitAt = { lt: daysAgo60 }
    description = "haven't visited in 60+ days"
  } else if (filter === "no_visit_90_days") {
    where.lastVisitAt = { lt: daysAgo90 }
    description = "haven't visited in 90+ days"
  } else if (filter === "at_risk") {
    where.churnRiskScore = { gte: 50 }
    description = "are at-risk (churn risk ≥ 50)"
  } else if (filter === "churned") {
    where.segment = "churned"
    description = "are marked as churned"
  } else if (filter === "vip") {
    where.segment = "vip"
    description = "are VIP customers"
  } else if (filter === "new") {
    where.segment = "new"
    description = "are new customers"
  } else if (filter === "regular") {
    where.segment = "regular"
    description = "are regular customers"
  } else {
    description = "are all customers"
  }

  const customers = await db.customer.findMany({
    where,
    select: {
      id: true, name: true, phone: true, segment: true,
      lastVisitAt: true, churnRiskScore: true, lifetimeValue: true,
    },
    orderBy: { lastVisitAt: "asc" },
    take: 100,
  })

  return {
    summary: `Found ${customers.length} customer${customers.length === 1 ? "" : "s"} who ${description}. View them in the CRM tab.`,
    data: {
      filter,
      count: customers.length,
      customers: customers.slice(0, 20).map((c) => ({
        id: c.id, name: c.name, phone: c.phone, segment: c.segment,
        lastVisitAt: c.lastVisitAt?.toISOString() ?? null,
        churnRiskScore: c.churnRiskScore,
      })),
    },
  }
}

// ─── Campaign executor (Task 54 / G-17) ────────────────────────────────────
// Creates a CampaignSequence AiActionProposal for the owner's approval. The
// proposal stores: campaignName, duration (days), audience/segment, offer,
// festivalName (if any), and a per-day message schedule (generated via AI in
// the proposal's actionData). The actual CampaignSequence Prisma model is a
// P09 deliverable — for now we represent the campaign as an AiActionProposal
// with proposalType:"campaign" so it surfaces in the Approvals tab.
async function executeCampaign(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const duration = Math.max(1, Math.min(30, Number(params.duration) || 5)) // cap 1-30 days
  const festivalName = params.festivalName || null
  const audienceType = params.audience === "segment" ? "segment" : "all"
  const segmentName = params.segment || null
  const offer = params.offer || null
  const campaignName = festivalName
    ? `${festivalName} ${duration}-day campaign`
    : offer
      ? `Campaign: ${String(offer).slice(0, 40)}`
      : `Multi-day campaign (${duration} days)`

  // Build a per-day broadcast skeleton — the marketer will fill in actual copy
  // at approval time. The AI also generates a high-level content plan.
  const dayPlan: Array<{ day: number; theme: string; contentType: ContentType }> = []
  for (let i = 1; i <= duration; i++) {
    let theme = `Day ${i}: teaser / awareness`
    let contentType: ContentType = "promo"
    if (i === 1) { theme = `Day 1: teaser — build curiosity`; contentType = "promo" }
    else if (i === Math.ceil(duration / 2)) { theme = `Day ${i}: mid-campaign — main offer reveal`; contentType = festivalName ? "festival_greeting" : "promo" }
    else if (i === duration) { theme = `Day ${i}: last-day urgency — final call`; contentType = "promo" }
    else if (i === duration - 1) { theme = `Day ${i}: penultimate — scarcity reminder`; contentType = "promo" }
    else { theme = `Day ${i}: value-building — testimonial / use case`; contentType = "promo" }
    dayPlan.push({ day: i, theme, contentType })
  }

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId: ctx.tenantId,
      proposalType: "campaign",
      title: campaignName,
      description: `Owner-triggered ${duration}-day ${festivalName ? `${festivalName} ` : ""}campaign targeting ${audienceType === "segment" ? `segment "${segmentName}"` : "all opted-in customers"}${offer ? ` with offer "${offer}"` : ""}. The Marketer role will generate per-day broadcast copy at approval time.`,
      actionData: JSON.stringify({
        campaignName,
        duration,
        audienceType,
        segmentName,
        festivalName,
        offer,
        dayPlan,
        source: "owner_command",
      }),
      status: "pending",
      autonomyTier: 2,
      priority: "high",
    },
  })

  await logEvent({
    tenantId: ctx.tenantId,
    eventType: "session_started",
    properties: { action: "ai_campaign_proposal_created", campaignName, duration, proposalId: proposal.id },
  }).catch(() => {})

  return {
    summary: `${duration}-day campaign "${campaignName}" created as a proposal (audience: ${audienceType === "segment" ? segmentName : "all"}${offer ? `, offer: ${offer}` : ""}). The Marketer role will generate per-day broadcast copy when you approve it in the Approvals tab. ${dayPlan.length} day-by-day themes prepared.`,
    data: {
      proposalId: proposal.id,
      campaignName,
      duration,
      dayPlan,
    },
  }
}

// ─── Schedule executor (Task 54 / G-17) ────────────────────────────────────
// Creates a ScheduledJob row that the (forthcoming P05) scheduler mini-service
// will pick up at nextRunAt. Until P05 lands, the job is stored for manual
// dispatch via /api/v1/proactive/run.
async function executeSchedule(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const action = params.action || "reminder"
  const hour = typeof params.hour === "number" ? params.hour : 9
  const minute = typeof params.minute === "number" ? params.minute : 0

  // Compute nextRunAt — if a target date is provided, use that day at hour:minute;
  // otherwise default to "tomorrow at hour:minute".
  let nextRunAt: Date
  if (params.targetDate) {
    nextRunAt = new Date(params.targetDate)
    nextRunAt.setHours(hour, minute, 0, 0)
  } else {
    nextRunAt = new Date()
    nextRunAt.setDate(nextRunAt.getDate() + 1)
    nextRunAt.setHours(hour, minute, 0, 0)
  }

  // Map action → jobType (matches ScheduledJob.jobType values in prisma schema)
  const jobTypeMap: Record<string, string> = {
    reminder: "reminder_dispatch",
    broadcast: "broadcast_send",
    insight: "report_generate",
    reorder: "reorder_check",
  }
  const jobType = jobTypeMap[action] || "reminder_dispatch"

  // Cron pattern (e.g. "0 9 * * *" = 9 AM daily). For one-off scheduled jobs,
  // we store the cron pattern for repeat-use but nextRunAt drives the actual
  // first execution.
  const cronPattern = `${minute} ${hour} * * *`

  const config = JSON.stringify({
    action,
    source: "owner_command",
    oneOff: !params.targetDate ? false : true,
  })

  const job = await db.scheduledJob.create({
    data: {
      tenantId: ctx.tenantId,
      jobType,
      cronPattern,
      config,
      nextRunAt,
      isActive: true,
    },
  })

  await logEvent({
    tenantId: ctx.tenantId,
    eventType: "session_started",
    properties: { action: "ai_scheduled_job_created", jobType, nextRunAt: nextRunAt.toISOString(), jobId: job.id },
  }).catch(() => {})

  return {
    summary: `Scheduled ${action} job for ${nextRunAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} (${cronPattern} cron). It will be dispatched automatically by the scheduler service. View in the Daily Ops tab.`,
    data: { jobId: job.id, jobType, nextRunAt: nextRunAt.toISOString(), cronPattern },
  }
}

// ─── Recommendation executor (Task 54 / G-17) ──────────────────────────────
// Looks up the named customer, then calls proactive-ai.generateRecommendations()
// to produce 1-3 personalised recommendations. Returns a summary the owner can
// review, and the proposals are stored as AiActionProposals for approval.
async function executeRecommendation(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  // If a specific customer name was provided, look them up
  let customerId: string | null = null
  let customerName: string | null = null
  if (params.customer) {
    const customer = await db.customer.findFirst({
      where: {
        tenantId: ctx.tenantId,
        name: { contains: params.customer },
      },
      select: { id: true, name: true, segment: true, lifetimeValue: true, churnRiskScore: true },
    })
    if (!customer) {
      return {
        summary: `I couldn't find a customer named "${params.customer}" to generate recommendations for. Try the full name or check the CRM tab.`,
      }
    }
    customerId = customer.id
    customerName = customer.name
  } else {
    // Audience-level — pick the top at-risk customer to demo on
    const customer = await db.customer.findFirst({
      where: { tenantId: ctx.tenantId, phone: { not: null } },
      orderBy: { churnRiskScore: "desc" },
      select: { id: true, name: true },
    })
    if (!customer) {
      return { summary: "No customers found in your CRM. Capture some customer orders first, then ask me to recommend products." }
    }
    customerId = customer.id
    customerName = customer.name
  }

  // Call the proactive AI to generate 1-3 recommendations (also stores proposals)
  const result = await generateRecommendations(ctx.tenantId, customerId!)

  return {
    summary: `Generated ${result.recommendations.length} personalised recommendation${result.recommendations.length === 1 ? "" : "s"} for ${customerName} (segment: ${result.segment}). Each is stored as an AiActionProposal in the Approvals tab — review and approve the ones you want to send on WhatsApp.`,
    data: {
      customerId: result.customerId,
      customerName: result.customerName,
      segment: result.segment,
      recommendations: result.recommendations,
    },
  }
}

// ─── Helper extractors ─────────────────────────────────────────────────────
function extractAudience(text: string): { audience: string; segment: string | null } {
  const m = text.match(/\bto (all|everyone|customers?|contacts?|vip|loyal|whatsapp group)\b/)
  if (!m) return { audience: "all", segment: null }
  const a = m[1]
  if (a === "vip") return { audience: "segment", segment: "vip" }
  if (a === "loyal") return { audience: "segment", segment: "regular" }
  return { audience: "all", segment: null }
}

function detectContentType(text: string, raw: string): string {
  if (/\b(festival|diwali|holi|eid|christmas|onam|pongal|navratri|new year|republic|independence)\b/.test(text)) {
    return "festival_greeting"
  }
  if (/\bbirthday\b|\bb'day\b|\bbday\b/.test(text)) {
    return "birthday"
  }
  if (/today'?s? special|daily special/.test(text)) {
    return "daily_special"
  }
  if (/\bpromo\b|\boffer\b|\bdeal\b|\bdiscount\b/.test(text)) {
    return "promo"
  }
  // If the raw text mentions an item + price, treat as daily_special
  if (/₹\s*\d+|rs\.?\s*\d+/.test(raw)) {
    return "daily_special"
  }
  return "promo"
}

function extractFestivalName(raw: string): string | null {
  const m = raw.match(/\b(diwali|holi|eid|christmas|onam|pongal|navratri|new year|republic day|independence day|ganesh chaturthi|janmashtami|ramzan|muharram|raksha bandhan|rakhi)\b/i)
  return m ? capitalize(m[1]) : null
}

function extractItemName(raw: string): string | null {
  // Capture text between "special"/"item"/"dish" and a price or "to"
  const m = raw.match(/(?:special|dish|item|deal)[::\s]+([^,]+?)(?:\s+₹?\s*\d+|\s+to\b|$)/i)
  if (m) return m[1].trim()
  // "send <X> to all" pattern
  const m2 = raw.match(/^(?:send|broadcast|message)\s+(?:today'?s\s+)?(.+?)\s+to\b/i)
  if (m2) {
    const candidate = m2[1].trim()
    // Skip if it's just "special" or "greeting" without an actual item name
    if (candidate.length > 2 && !/^(special|greeting|message|offer|promo)$/i.test(candidate)) {
      return candidate
    }
  }
  return null
}

function extractPrice(raw: string): number | null {
  const m = raw.match(/₹\s*(\d+)|rs\.?\s*(\d+)/i)
  if (!m) return null
  return Number(m[1] || m[2])
}

function extractOffer(raw: string): string | null {
  const m = raw.match(/\b(\d+%\s*off|\bfree\b|buy \d+ get \d+|flat \d+ off|save ₹?\s*\d+)\b/i)
  return m ? m[1] : null
}

function extractCustomerName(raw: string): string | null {
  // "to Priya" or "remind Priya" — capture a capitalized name after "to"/"remind"
  const m = raw.match(/\b(?:to|remind|for)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/)
  return m ? m[1] : null
}

// extractCustomerNameAlt — captures a capitalized name after "for" or at the
// end of "recommendations for Anita" (Task 54 / G-17 — recommendation intent).
function extractCustomerNameAlt(raw: string): string | null {
  // "recommendations for Anita" / "recommend to Rahul" / "suggest for Priya"
  const m = raw.match(/\b(?:for|to|with)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/)
  return m ? m[1] : null
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
}

// ─── R7 Phase 2 — owner-specific command executors ─────────────────────────
//
// These executors delegate the actual work to R7's command handler (which
// enforces autonomy tiers, PII redaction, and the Copilot tool executor).
// The dashboard's OwnerCommand log captures the parse + routing result here;
// the real action (settle khaata, send reminder, approve proposal, etc.) is
// performed by R7's handleR7Command when the owner issues the command via
// WhatsApp. This separation lets us reuse the same parser for both the
// dashboard (which logs the command) + R7 (which executes via WhatsApp).

async function executeSettleKhaata(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const customer = params.customer || params.target
  if (!customer) {
    return { summary: "Please specify which customer's khaata to settle (e.g. \"settle khaata for Priya\")." }
  }
  // Find the customer + verify they have an outstanding balance
  try {
    const c = await db.customer.findFirst({
      where: { tenantId: ctx.tenantId, name: { contains: customer }, khaataBalance: { gt: 0 } },
      select: { id: true, name: true, khaataBalance: true },
    })
    if (!c) {
      return { summary: `No customer named "${customer}" with an outstanding khaata balance was found.` }
    }
    // Delegate to the khaata settle service directly (autonomy tier enforced by R7 when invoked via WhatsApp)
    const { settleDue } = await import("./kirana-customer-ledger")
    const result = await settleDue(ctx.tenantId, c.id, c.khaataBalance, "upi", `Owner command: settle khaata for ${c.name}`)
    return {
      summary: `✅ Khaata settled for ${c.name}. Amount: ₹${c.khaataBalance.toFixed(2)}. New balance: ₹${result.newBalance.toFixed(2)}.`,
      data: { customerId: c.id, settledAmount: c.khaataBalance, newBalance: result.newBalance },
    }
  } catch (err: any) {
    return { summary: `I couldn't settle the khaata: ${String(err?.message || err).slice(0, 100)}` }
  }
}

async function executeSendReminder(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const customer = params.customer || params.target
  if (!customer) {
    return { summary: "Please specify who to remind (e.g. \"remind Priya about her khaata\")." }
  }
  try {
    const c = await db.customer.findFirst({
      where: { tenantId: ctx.tenantId, name: { contains: customer } },
      select: { id: true, name: true, phone: true, khaataBalance: true },
    })
    if (!c) {
      return { summary: `No customer named "${customer}" was found.` }
    }
    if (!c.phone) {
      return { summary: `${c.name || customer} doesn't have a phone number on file.` }
    }
    const { sendSingleKhataReminder } = await import("./kirana/khata-reminder-service")
    const result = await sendSingleKhataReminder(ctx.tenantId, c.id)
    if (result.sent) {
      return { summary: `✅ Reminder sent to ${c.name}.`, data: { customerId: c.id } }
    }
    return { summary: `I couldn't send the reminder: ${result.error || result.message}` }
  } catch (err: any) {
    return { summary: `I couldn't send the reminder: ${String(err?.message || err).slice(0, 100)}` }
  }
}

async function executeApproveProposal(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const target = params.target
  try {
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 10,
    })
    if (proposals.length === 0) {
      return { summary: "No pending proposals to approve." }
    }
    let proposal = proposals[0]
    if (target) {
      const matched = proposals.find((p) =>
        p.title.toLowerCase().includes(target.toLowerCase()) ||
        (p.description || "").toLowerCase().includes(target.toLowerCase()),
      )
      if (matched) proposal = matched
    }
    const { approveActionProposal } = await import("./ai-employee-proactive-service")
    const result = await approveActionProposal(ctx.tenantId, proposal.id, ctx.userId)
    if (result.ok) {
      return { summary: `✅ Approved: ${proposal.title}. Executing now.`, data: { proposalId: proposal.id } }
    }
    return { summary: `I couldn't approve the proposal: ${result.error}` }
  } catch (err: any) {
    return { summary: `I couldn't approve the proposal: ${String(err?.message || err).slice(0, 100)}` }
  }
}

async function executeRejectProposal(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const target = params.target
  const reason = params.reason || "Rejected by owner"
  try {
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 10,
    })
    if (proposals.length === 0) {
      return { summary: "No pending proposals to reject." }
    }
    let proposal = proposals[0]
    if (target) {
      const matched = proposals.find((p) =>
        p.title.toLowerCase().includes(target.toLowerCase()) ||
        (p.description || "").toLowerCase().includes(target.toLowerCase()),
      )
      if (matched) proposal = matched
    }
    const { rejectActionProposal } = await import("./ai-employee-proactive-service")
    const result = await rejectActionProposal(ctx.tenantId, proposal.id, ctx.userId, reason)
    if (result.ok) {
      return { summary: `❌ Rejected: ${proposal.title}.`, data: { proposalId: proposal.id } }
    }
    return { summary: `I couldn't reject the proposal: ${result.error}` }
  } catch (err: any) {
    return { summary: `I couldn't reject the proposal: ${String(err?.message || err).slice(0, 100)}` }
  }
}

async function executeCreatePromotion(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  // Create a promotion proposal — needs owner approval (autonomy=approve)
  try {
    const festivalName = params.festivalName
    const offer = params.offer
    const title = festivalName ? `Festival promo: ${festivalName}` : "Festival promo (from owner command)"
    const description = offer
      ? `Owner requested a promo with offer: ${offer}${festivalName ? ` for ${festivalName}` : ""}`
      : "Owner requested a festival promo (details to be filled in by the marketing team)"
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "campaign",
        title,
        description,
        actionData: JSON.stringify({
          source: "owner_command_parser",
          type: "festival_promo",
          festivalName,
          offer,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })
    return {
      summary: `I've created a promotion proposal${festivalName ? ` for ${festivalName}` : ""}. Review it in the dashboard → Pending Proposals, or reply "approve" to proceed.`,
    }
  } catch (err: any) {
    return { summary: `I couldn't create the promotion: ${String(err?.message || err).slice(0, 100)}` }
  }
}

async function executeGenerateReport(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const reportType = params.type || "general"
  // Use the existing InsightReport model — generate a basic report
  try {
    const now = new Date()
    const period = reportType === "monthly"
      ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
      : reportType === "weekly"
      ? `${now.getFullYear()}-W${getWeekNumber(now)}`
      : now.toISOString().slice(0, 10)

    // Aggregate basic metrics
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const orders = await db.orderEvent.findMany({
      where: { tenantId: ctx.tenantId, createdAt: { gte: startOfMonth }, status: { not: "cancelled" } },
      select: { totalAmount: true, items: true },
    })
    const revenue = orders.reduce((s, o) => s + o.totalAmount, 0)

    const content = `${reportType.toUpperCase()} report for ${ctx.businessName} — period ${period}:\n\n` +
      `Revenue: ₹${revenue.toFixed(2)}\n` +
      `Orders: ${orders.length}\n` +
      `Average order value: ${orders.length > 0 ? `₹${(revenue / orders.length).toFixed(2)}` : "—"}\n\n` +
      `Full analytics are available in the dashboard → Reports tab.`

    await db.insightReport.create({
      data: {
        tenantId: ctx.tenantId,
        reportType,
        content,
        metrics: JSON.stringify({ revenue, orders: orders.length }),
        highlights: JSON.stringify([]),
        period,
      },
    })

    return {
      summary: `✅ ${reportType} report generated for period ${period}. Revenue: ₹${revenue.toFixed(2)} across ${orders.length} orders. Saved to the Reports tab.`,
      data: { reportType, period, revenue, orderCount: orders.length },
    }
  } catch (err: any) {
    return { summary: `I couldn't generate the report: ${String(err?.message || err).slice(0, 100)}` }
  }
}

async function executeStaffReminder(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const staffName = params.staffName
  const shiftTime = params.shiftTime
  if (!staffName) {
    return { summary: "Please specify which staff member to remind (e.g. \"remind Rajesh about his 10am shift\")." }
  }
  // Note: actual staff lookup + WhatsApp send is per-vertical (SalonStaff, RestStaffShift, CoachFaculty).
  // For now, log the intent — R7's staff handler (Phase 5) will execute it.
  return {
    summary: `I'll remind ${staffName}${shiftTime ? ` about the ${shiftTime} shift` : ""}. Staff notifications are fully wired after Phase 5 (Staff Management). The reminder is logged in the Owner Commands tab.`,
  }
}

async function executeCheckCompliance(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const complianceType = params.type || "general"
  // Compute GST due date (GSTR-3B due on the 20th of each month)
  const now = new Date()
  const gstDue = new Date(now.getFullYear(), now.getMonth(), 20)
  if (gstDue < now) gstDue.setMonth(gstDue.getMonth() + 1)
  const daysUntil = Math.ceil((gstDue.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))

  if (complianceType === "gst") {
    return {
      summary: `📋 GST (GSTR-3B) is due on ${gstDue.toLocaleDateString("en-IN")} (in ${daysUntil} days). ${daysUntil <= 7 ? "⚠️ Due soon — please file before the deadline." : "You have time. I'll remind you 3 days before."}`,
    }
  }
  return {
    summary: `📋 Compliance check:\n• GST (GSTR-3B) due: ${gstDue.toLocaleDateString("en-IN")} (in ${daysUntil} days)\n• FSSAI / Trade License / TDS — check the dashboard → Compliance tab for full status.`,
  }
}

async function executeCheckCompetitor(ctx: CommandContext, _params: Record<string, any>): Promise<CommandExecutionResult> {
  // Competitor pricing requires web search (Phase 5)
  return {
    summary: "I can monitor competitor prices + market trends after Phase 5 (Compliance + Competitor monitoring) is complete. For now, check the dashboard → Market Insights tab for any manual entries.",
  }
}

async function executeCreateInvoice(ctx: CommandContext, params: Record<string, any>): Promise<CommandExecutionResult> {
  const amount = params.amount
  const customerName = params.customer
  if (!amount || amount <= 0) {
    return { summary: "Please specify the invoice amount (e.g. \"create an invoice for ₹5,000\")." }
  }
  // Create an AiActionProposal — invoice creation always requires owner approval
  // (financial + legally-binding GST document). The owner reviews + approves
  // via the dashboard or R7's "approve" reply.
  try {
    let customer: any = null
    if (customerName) {
      customer = await db.customer.findFirst({
        where: { tenantId: ctx.tenantId, name: { contains: customerName } },
        select: { id: true, name: true, phone: true },
      })
    }
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "invoice",
        title: `Invoice for ₹${amount.toFixed(2)}${customerName ? ` (${customerName})` : ""}`,
        description: `Owner requested: create an invoice for ₹${amount.toFixed(2)}`,
        actionData: JSON.stringify({ source: "owner_command", amount, customerName, customerId: customer?.id }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })
    return {
      summary: `I've prepared an invoice proposal for ₹${amount.toFixed(2)}${customerName ? ` for ${customerName}` : ""}. Review + approve in the dashboard → Pending Proposals.`,
    }
  } catch (err: any) {
    return { summary: `I couldn't create the invoice: ${String(err?.message || err).slice(0, 100)}` }
  }
}

// Helper for ISO week number
function getWeekNumber(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - dayNum + 3)
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4))
  return 1 + Math.round(((date.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
}

