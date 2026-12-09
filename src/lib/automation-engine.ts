// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION RULES ENGINE
//
// THE single engine every later phase uses. Called whenever a new message
// arrives from ANY channel (WhatsApp webhook, Instagram webhook, website
// widget, or dashboard test message). Loads all enabled AutomationRule rows
// for the tenant in priority order, evaluates trigger + AND-combined
// conditions, and executes the matching actions.
//
// Six families: auto_reply, auto_ticket, auto_assign, auto_escalate,
// auto_flag, auto_notify. The family field is descriptive — the engine
// dispatches purely on the `actions` list. There is NO businessType gate:
// any tenant can create any kind of automation rule.
//
// Conflict resolution (per spec §"Conflict resolution"):
//   - For `reply` + `create_ticket` actions: skip when an earlier-priority
//     rule already produced the same action for this messageId. Guarantees
//     no duplicate replies + no duplicate tickets.
//   - For `flag` action: idempotent — re-flagging an already-flagged
//     message is a no-op.
//
// Chaining (auto_flag → auto_ticket):
//   - The flag action sets `Message.isFlagged = true`.
//   - Rules with `triggerType="message_flagged"` fire on the NEXT evaluation
//     cycle (a recursive evaluateRules call with event.type="message_flagged").
//   - The chain depth is capped at 1 (module-level guard) to prevent infinite
//     loops even if a misconfigured rule tries to re-flag the same message.
//
// Time handling:
//   - All time-of-day + business-hours checks use IST (UTC+5:30) — India is
//     the primary market per the vision doc. The tenant's Chatbot row holds
//     businessHoursStart/End (default "09:00"/"21:00").
//   - Tests can pass `nowOverride` in the event's context to simulate a
//     specific wall-clock time (e.g. 3 AM) without mocking the system clock.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { emitInboxEvent } from "./inbox-event-bus"
import { pickNextRoundRobinAssignee } from "./round-robin"

// ─── Types ──────────────────────────────────────────────────────────────────

/** The event that triggers rule evaluation. Passed by the message-ingestion
 *  call sites (query route, whatsapp-service, instagram-service) and by the
 *  scheduler (no_reply_within, business_hours). */
export interface AutomationEvent {
  /** message_received | message_flagged | conversation_assigned | ai_escalation
   *  (no_reply_within + business_hours are scheduler-driven — the scheduler
   *  constructs synthetic events with the right type + per-conversation
   *  details). */
  type:
    | "message_received"
    | "message_flagged"
    | "conversation_assigned"
    | "ai_escalation"
    | "no_reply_within"
    | "business_hours"
  conversationId?: string
  messageId?: string
  message?: string // the incoming customer message text
  channel?: string // whatsapp | widget | demo | instagram | whatsapp_qr
  connectedChannelId?: string
  customerPhone?: string
  customerIdentifierHash?: string
  /** Optional wall-clock override (for tests). When present, time-of-day
   *  + business-hours checks use this instead of Date.now(). */
  nowOverride?: Date
}

/** A single condition in a rule's `conditions` JSON array. AND-combined —
 *  ALL conditions must pass for the rule to fire. */
export interface AutomationCondition {
  type:
    | "keyword"
    | "channel"
    | "connected_channel"
    | "label"
    | "assigned_to"
    | "time_of_day"
    | "day_of_week"
    | "customer_has_label"
    | "message_is_flagged"
  /** value format depends on `type`:
   *  - keyword: comma-separated string OR string[] (any match wins)
   *  - channel: string ("whatsapp" | "widget" | "instagram" | "whatsapp_qr" | "demo")
   *  - connected_channel: connectedChannelId
   *  - label: label name
   *  - assigned_to: userId (or "unassigned")
   *  - time_of_day: "inside" | "outside" (relative to Chatbot business hours)
   *  - day_of_week: comma-separated day names OR string[] ("monday", "tuesday", ...)
   *  - customer_has_label: contact label name
   *  - message_is_flagged: "true" | "false" (default true)
   */
  value: string | string[]
}

/** A single action in a rule's `actions` JSON array. Executed in order. */
export interface AutomationAction {
  type:
    | "reply"
    | "create_ticket"
    | "assign"
    | "escalate"
    | "flag"
    | "notify"
    | "send_webhook"
    | "round_robin"
    | "send_to_connector"
  config: {
    /** reply: the reply text. */
    text?: string
    /** create_ticket: the ticket summary text. */
    ticketText?: string
    /** assign: the userId to assign to. */
    assigneeId?: string
    /** escalate: the teammate/userId to notify (optional). */
    notifyUserId?: string
    /** notify: the notification message text + optional userId to notify. */
    message?: string
    /** send_webhook: the URL + payload (Phase 3 stub — logged to ChannelEvent). */
    url?: string
    payload?: unknown
    /** round_robin: optional userIds to rotate through (default = all
     *  active teammates in the tenant). */
    userIds?: string[]
    /** ─── Phase 8 — send_to_connector ─────────────────────────────────────────
     *  Pushes the triggering ticket or conversation to an ExternalConnector.
     *  Required: connectorId (the ExternalConnector row id).
     *  Optional: entityType ("ticket" | "conversation", default inferred from
     *  event.conversationId presence). */
    connectorId?: string
    entityType?: "ticket" | "conversation"
  }
}

/** A parsed AutomationRule (JSON fields deserialized). */
export interface ParsedAutomationRule {
  id: string
  tenantId: string
  name: string
  description: string | null
  family: string
  enabled: boolean
  priority: number
  triggerType: string
  triggerConfig: Record<string, unknown>
  conditions: AutomationCondition[]
  actions: AutomationAction[]
  executionCount: number
  lastExecutedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** The summary returned by evaluateRules — exposed for callers + tests. */
export interface RuleEvaluationSummary {
  /** Number of rules that fired (passed trigger + conditions + executed ≥1 action). */
  fired: number
  /** Number of rules that were considered (enabled for this tenant). */
  considered: number
  /** Per-rule results — only includes rules that fired. */
  results: Array<{
    ruleId: string
    ruleName: string
    triggerType: string
    actions: Array<{
      type: string
      success: boolean
      skipped?: boolean
      reason?: string
      result?: unknown
      error?: string
    }>
  }>
  /** MessageIds that were newly flagged in this cycle (chained to next cycle). */
  newlyFlagged: string[]
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Normalize text for case-insensitive + punctuation-tolerant matching.
 * Lowercases + strips all punctuation + collapses whitespace. Used for
 * keyword matching so "Complaint!!!" matches "complaint".
 */
export function normalizeText(text: string): string {
  if (!text) return ""
  return text
    .toLowerCase()
    // Strip ALL punctuation — keep word chars + whitespace only.
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    // Collapse runs of whitespace.
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Parse a value that might be a string or string[] into a normalized string[].
 * Strings are split on commas + trimmed. Returns [] for empty values.
 */
function parseListValue(value: string | string[] | undefined): string[] {
  if (value === undefined || value === null) return []
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim().toLowerCase()).filter(Boolean)
  }
  return String(value)
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean)
}

/** Parse a Prisma AutomationRule row into a ParsedAutomationRule (JSON
 *  fields deserialized, defaults applied). Throws on malformed JSON. */
export function parseRule(row: {
  id: string
  tenantId: string
  name: string
  description: string | null
  family: string
  enabled: boolean
  priority: number
  triggerType: string
  triggerConfig: string
  conditions: string | null
  actions: string
  executionCount: number
  lastExecutedAt: Date | null
  createdAt: Date
  updatedAt: Date
}): ParsedAutomationRule {
  let triggerConfig: Record<string, unknown> = {}
  try {
    triggerConfig = row.triggerConfig ? JSON.parse(row.triggerConfig) : {}
  } catch {
    triggerConfig = {}
  }
  let conditions: AutomationCondition[] = []
  if (row.conditions) {
    try {
      const parsed = JSON.parse(row.conditions)
      if (Array.isArray(parsed)) {
        conditions = parsed as AutomationCondition[]
      }
    } catch {
      conditions = []
    }
  }
  let actions: AutomationAction[] = []
  try {
    const parsed = row.actions ? JSON.parse(row.actions) : []
    if (Array.isArray(parsed)) {
      actions = parsed as AutomationAction[]
    }
  } catch {
    actions = []
  }
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    description: row.description,
    family: row.family,
    enabled: row.enabled,
    priority: row.priority,
    triggerType: row.triggerType,
    triggerConfig,
    conditions,
    actions,
    executionCount: row.executionCount,
    lastExecutedAt: row.lastExecutedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

// ─── Time helpers (IST = UTC+5:30) ──────────────────────────────────────────

/** Convert a Date to IST by shifting the UTC minutes. Returns the IST
 *  wall-clock as { hours, minutes, dayOfWeek } — 0=Sunday, 6=Saturday. */
function toIST(d: Date): { hours: number; minutes: number; dayOfWeek: number } {
  // IST = UTC + 5h30m
  const istMs = d.getTime() + (5 * 60 + 30) * 60 * 1000
  const ist = new Date(istMs)
  return {
    hours: ist.getUTCHours(),
    minutes: ist.getUTCMinutes(),
    dayOfWeek: ist.getUTCDay(),
  }
}

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]

/** Convert "HH:MM" 24-hour string to minutes-since-midnight. Returns NaN on
 *  malformed input. */
function parseHHMM(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim())
  if (!m) return NaN
  const h = parseInt(m[1], 10)
  const min = parseInt(m[2], 10)
  if (isNaN(h) || isNaN(min) || h < 0 || h > 23 || min < 0 || min > 59) return NaN
  return h * 60 + min
}

/**
 * Is the given tenant currently within their business hours (per the
 * Chatbot.businessHoursStart/End fields, evaluated in IST)?
 *
 * Boundary handling:
 *   - start == end → "always open" (e.g. 00:00 to 00:00 = 24h cycle).
 *   - start < end  → regular day window (e.g. 09:00 to 21:00).
 *   - start > end  → overnight window spanning midnight (e.g. 22:00 to 06:00).
 *
 * Returns true if within hours, false if outside. The "outside" case is the
 * one most automation rules key off (auto-reply outside business hours).
 */
export async function isWithinBusinessHours(
  tenantId: string,
  nowOverride?: Date,
): Promise<boolean> {
  const chatbot = await db.chatbot.findFirst({
    where: { tenantId, isActive: true },
    select: { businessHoursStart: true, businessHoursEnd: true },
  })
  // No chatbot → assume always-open (the rule shouldn't fire on "outside" then).
  if (!chatbot) return true
  return isWithinHours(chatbot.businessHoursStart, chatbot.businessHoursEnd, nowOverride ?? new Date())
}

function isWithinHours(startStr: string, endStr: string, now: Date): boolean {
  const start = parseHHMM(startStr)
  const end = parseHHMM(endStr)
  if (isNaN(start) || isNaN(end)) return true // malformed → assume open
  // start === end → always open
  if (start === end) return true
  const { hours, minutes } = toIST(now)
  const cur = hours * 60 + minutes
  if (start < end) {
    // Regular day window: open if cur ∈ [start, end).
    return cur >= start && cur < end
  }
  // Overnight window (start > end, e.g. 22:00 → 06:00 next day):
  // open if cur >= start (e.g. 23:00) OR cur < end (e.g. 03:00).
  return cur >= start || cur < end
}

// ─── Trigger matching ───────────────────────────────────────────────────────

/**
 * Does the rule's triggerType match the event? For keyword_match + pattern_match,
 * the triggerConfig also carries the keyword/pattern list — we check those
 * here so the rule's `conditions` array can be empty (or carry additional
 * AND-filters like channel/day_of_week).
 */
function triggerMatches(
  triggerType: string,
  event: AutomationEvent,
  triggerConfig: Record<string, unknown>,
): { matches: boolean; details?: Record<string, unknown> } {
  switch (triggerType) {
    case "message_received":
      return { matches: event.type === "message_received" }
    case "message_flagged":
      return { matches: event.type === "message_flagged" }
    case "conversation_assigned":
      return { matches: event.type === "conversation_assigned" }
    case "ai_escalation":
      return { matches: event.type === "ai_escalation" }
    case "no_reply_within":
      // The scheduler constructs synthetic events with type="no_reply_within".
      return { matches: event.type === "no_reply_within" }
    case "business_hours":
      // The scheduler constructs synthetic events with type="business_hours".
      return { matches: event.type === "business_hours" }
    case "keyword_match": {
      // keyword_match fires on a message_received event AND requires the
      // message to contain at least one of the configured keywords.
      if (event.type !== "message_received" && event.type !== "message_flagged") {
        return { matches: false }
      }
      const keywords = parseListValue(triggerConfig.keywords as string | string[] | undefined)
      if (keywords.length === 0) return { matches: false }
      const text = normalizeText(event.message || "")
      if (!text) return { matches: false }
      const matched = keywords.find((k) => {
        const kw = normalizeText(k)
        if (!kw) return false
        // Word-boundary match for short keywords; substring for long phrases.
        if (kw.length <= 3) {
          return new RegExp(`\\b${escapeRegex(kw)}\\b`).test(text)
        }
        return text.includes(kw)
      })
      if (matched) {
        return { matches: true, details: { keyword: matched } }
      }
      return { matches: false }
    }
    case "pattern_match": {
      if (event.type !== "message_received" && event.type !== "message_flagged") {
        return { matches: false }
      }
      const patterns = parseListValue(triggerConfig.patterns as string | string[] | undefined)
      if (patterns.length === 0) return { matches: false }
      const text = event.message || ""
      if (!text) return { matches: false }
      for (const p of patterns) {
        try {
          if (new RegExp(p, "i").test(text)) {
            return { matches: true, details: { pattern: p } }
          }
        } catch {
          // Malformed regex — skip silently.
          continue
        }
      }
      return { matches: false }
    }
    default:
      return { matches: false }
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// ─── Condition evaluation ───────────────────────────────────────────────────

/**
 * Evaluate a single condition against the event. Returns true if the
 * condition passes. All conditions in a rule are AND-combined — ALL must
 * pass for the rule to fire.
 *
 * The `nowOverride` from the event is honored by time-based conditions so
 * tests can simulate a specific wall-clock time.
 */
export async function evaluateCondition(
  condition: AutomationCondition,
  event: AutomationEvent,
  tenantId: string,
): Promise<boolean> {
  switch (condition.type) {
    case "keyword": {
      const keywords = parseListValue(condition.value)
      if (keywords.length === 0) return true
      const text = normalizeText(event.message || "")
      if (!text) return false
      return keywords.some((k) => {
        const kw = normalizeText(k)
        if (!kw) return false
        if (kw.length <= 3) {
          return new RegExp(`\\b${escapeRegex(kw)}\\b`).test(text)
        }
        return text.includes(kw)
      })
    }
    case "channel": {
      const expected = typeof condition.value === "string" ? condition.value.trim().toLowerCase() : ""
      if (!expected) return true
      return (event.channel || "").toLowerCase() === expected
    }
    case "connected_channel": {
      const expected =
        typeof condition.value === "string" ? condition.value.trim().toLowerCase() : ""
      if (!expected) return true
      return (event.connectedChannelId || "").toLowerCase() === expected
    }
    case "label": {
      // Check if the conversation has a specific label (by name).
      if (!event.conversationId) return false
      const labelName =
        typeof condition.value === "string" ? condition.value.trim().toLowerCase() : ""
      if (!labelName) return true
      const link = await db.conversationLabelLink.findFirst({
        where: {
          conversationId: event.conversationId,
          label: { tenantId, name: { equals: labelName } },
        },
        select: { conversationId: true, labelId: true },
      })
      return !!link
    }
    case "assigned_to": {
      if (!event.conversationId) return false
      const value = typeof condition.value === "string" ? condition.value.trim() : ""
      if (!value) return true
      if (value.toLowerCase() === "unassigned") {
        const conv = await db.conversation.findUnique({
          where: { id: event.conversationId },
          select: { assignedTo: true },
        })
        return conv?.assignedTo === null
      }
      const conv = await db.conversation.findUnique({
        where: { id: event.conversationId },
        select: { assignedTo: true },
      })
      return conv?.assignedTo === value
    }
    case "time_of_day": {
      // value: "inside" | "outside" — relative to Chatbot business hours.
      const mode = typeof condition.value === "string" ? condition.value.trim().toLowerCase() : "inside"
      const within = await isWithinBusinessHours(tenantId, event.nowOverride)
      return mode === "outside" ? !within : within
    }
    case "day_of_week": {
      const days = parseListValue(condition.value)
      if (days.length === 0) return true
      const now = event.nowOverride ?? new Date()
      const { dayOfWeek } = toIST(now)
      const todayName = DAY_NAMES[dayOfWeek]
      return days.includes(todayName)
    }
    case "customer_has_label": {
      if (!event.customerIdentifierHash) return false
      const labelName =
        typeof condition.value === "string" ? condition.value.trim().toLowerCase() : ""
      if (!labelName) return true
      const contact = await db.contact.findUnique({
        where: { customerIdentifierHash: event.customerIdentifierHash },
        select: { id: true },
      })
      if (!contact) return false
      const link = await db.contactLabelLink.findFirst({
        where: {
          contactId: contact.id,
          label: { tenantId, name: { equals: labelName } },
        },
        select: { contactId: true, labelId: true },
      })
      return !!link
    }
    case "message_is_flagged": {
      if (!event.messageId) return false
      const want = typeof condition.value === "string" ? condition.value.trim().toLowerCase() : "true"
      const msg = await db.message.findUnique({
        where: { id: event.messageId },
        select: { isFlagged: true },
      })
      if (!msg) return false
      return want === "true" ? msg.isFlagged : !msg.isFlagged
    }
    default:
      return false
  }
}

// ─── Action execution ───────────────────────────────────────────────────────

export interface ActionResult {
  ok: boolean
  skipped?: boolean
  reason?: string
  details?: Record<string, unknown>
}

/**
 * Execute a single action. The action runs with SYSTEM privileges — there is
 * no AuthContext because automation fires from the message-ingestion pipeline
 * (whatsapp webhook, instagram webhook, query route) which has no user
 * session. The actions write directly to the DB + emit SSE events.
 *
 * The `alreadyDone` set carries action-types that have already been executed
 * for this message by higher-priority rules — used for conflict resolution
 * on `reply` + `create_ticket`.
 */
export async function executeAction(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
  alreadyDone: Set<string>,
): Promise<ActionResult> {
  // Conflict resolution: skip duplicate replies + tickets for the same message.
  if ((action.type === "reply" || action.type === "create_ticket") && event.messageId) {
    if (alreadyDone.has(`${action.type}:${event.messageId}`)) {
      return {
        ok: true,
        skipped: true,
        reason: `A higher-priority rule already executed ${action.type} for this message`,
      }
    }
  }

  try {
    switch (action.type) {
      case "reply":
        return await executeReply(tenantId, action, event)
      case "create_ticket":
        return await executeCreateTicket(tenantId, action, event)
      case "assign":
        return await executeAssign(tenantId, action, event)
      case "round_robin":
        return await executeRoundRobin(tenantId, action, event)
      case "escalate":
        return await executeEscalate(tenantId, action, event)
      case "flag":
        return await executeFlag(tenantId, action, event)
      case "notify":
        return await executeNotify(tenantId, action, event)
      case "send_webhook":
        return await executeSendWebhook(tenantId, action, event)
      case "send_to_connector":
        return await executeSendToConnector(tenantId, action, event)
      default:
        return { ok: false, reason: `Unknown action type: ${action.type}` }
    }
  } catch (e: any) {
    return { ok: false, reason: e?.message || String(e) }
  }
}

/** Reply: persist a Message with role=assistant, senderType=system,
 *  deliveryStatus=sent; emit new_message SSE; send via the real channel
 *  (WhatsApp Cloud API for whatsapp/whatsapp_qr channels). */
async function executeReply(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.conversationId) return { ok: false, reason: "conversationId required for reply" }
  const text = (action.config.text || "").trim()
  if (!text) return { ok: false, reason: "reply action requires config.text" }

  // Look up the conversation to know the channel + customerPhone.
  const conversation = await db.conversation.findUnique({
    where: { id: event.conversationId },
    select: { id: true, channel: true, connectedChannelId: true, customerIdentifierHash: true, messageCount: true },
  })
  if (!conversation) return { ok: false, reason: "conversation not found" }

  // Persist the assistant reply.
  const message = await db.message.create({
    data: {
      conversationId: conversation.id,
      role: "assistant",
      content: text,
      senderType: "system",
      deliveryStatus: "sent",
      knowledgeSource: "automation",
    },
  })
  await db.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: new Date(), messageCount: { increment: 1 } },
  })

  // Emit a new_message SSE event so any open inbox clients see the auto-reply.
  emitInboxEvent(tenantId, {
    type: "new_message",
    conversationId: conversation.id,
    message: {
      id: message.id,
      role: message.role,
      content: message.content,
      senderType: message.senderType,
      senderUserId: null,
      senderName: "Automation",
      deliveryStatus: message.deliveryStatus,
      createdAt: message.createdAt.toISOString(),
    },
  })

  // ─── Phase 8 — emit message.created event for the automation reply ──────
  ;(async () => {
    try {
      const { emitEvent } = await import("./event-emitter")
      await emitEvent(tenantId, "message.created", {
        message: {
          id: message.id,
          conversationId: conversation.id,
          role: message.role,
          content: message.content,
          senderType: message.senderType,
          deliveryStatus: message.deliveryStatus,
          createdAt: message.createdAt.toISOString(),
        },
        conversation: {
          id: conversation.id,
          channel: conversation.channel,
        },
        source: "automation",
      })
    } catch (e: any) {
      console.error("[automation-engine] emitEvent message.created (reply) failed:", e?.message || e)
    }
  })()

  // Send via the real channel if we can. WhatsApp → whatsapp-service.sendMessage.
  // Instagram → Phase 3 stub (logs to ChannelEvent; Phase 2 already has the
  // outbound stub). Widget → no outbound (the customer polls the conversation).
  //
  // ─── Phase 7 — Safe-send routing (requirement 12 — no bypass) ──────────────
  // Every outbound message MUST go through safe-send-service.safeSend.
  // The shared layer enforces opt-out, channel restriction, daily caps,
  // new-contact caps, new-number mode, and reachability checks. If
  // safeSend returns { sent: false }, we DO NOT call whatsapp-service
  // directly — the send is dropped with the reason logged.
  let sentViaChannel = false
  let safeSendBlocked: { reason: string; detail?: string } | null = null
  const channel = conversation.channel || event.channel
  if ((channel === "whatsapp" || channel === "whatsapp_qr") && event.customerPhone) {
    try {
      const { safeSend } = await import("./safe-send-service")
      const result = await safeSend(tenantId, {
        to: event.customerPhone,
        message: text,
        channel: "whatsapp",
        source: "automation",
        conversationId: conversation.id,
        // Replies within an existing conversation — the existing-conversation
        // carve-out for new_chat_lock applies. isNewContact=false.
        isNewContact: false,
        ...(conversation.connectedChannelId ? { connectedChannelId: conversation.connectedChannelId } : {}),
      })
      if (result.sent) {
        sentViaChannel = true
      } else {
        safeSendBlocked = {
          reason: result.reason,
          detail:
            result.reason === "restricted" ? result.restrictionDetail || result.restrictionType || "" : "",
        }
        console.warn(
          `[automation] reply blocked by safe-send (reason=${result.reason}) to ${event.customerPhone}`,
        )
      }
    } catch (e) {
      // Don't fail the whole action if the channel send fails — the message
      // is already persisted + emitted to the inbox. Log + continue.
      console.error("[automation] reply safe-send failed:", e)
    }
  }

  return {
    ok: true,
    details: {
      messageId: message.id,
      sentViaChannel,
      ...(safeSendBlocked ? { safeSendBlocked } : {}),
    },
  }
}

/** create_ticket: Phase 6 — persists as a real Ticket row via the
 *  ticket-service. Carries the source message, sender, channel,
 *  conversation. The ticket is structurally indistinguishable from a
 *  human-created one (same fields, same list appearance) — only the
 *  `sourceType` field distinguishes "automation" from "manual".
 *
 *  Phase 3 originally stored these as PrivateNotes with a `[TICKET]` prefix
 *  because the Ticket model didn't exist yet. Phase 6 replaces that stub
 *  with the real Ticket model so all ticket sources (manual, reaction,
 *  automation, ai_agent) live in one table. */
async function executeCreateTicket(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.conversationId) return { ok: false, reason: "conversationId required for create_ticket" }
  const text = (action.config.ticketText || action.config.text || "").trim()
  if (!text) return { ok: false, reason: "create_ticket requires config.ticketText or config.text" }

  // Look up the source message + conversation to carry sender/channel on
  // the ticket.
  const conversation = await db.conversation.findUnique({
    where: { id: event.conversationId },
    select: { id: true, channel: true, customerIdentifierHash: true, connectedChannelId: true, contactId: true },
  })
  if (!conversation) return { ok: false, reason: "conversation not found" }

  const sourceMessage = event.messageId
    ? await db.message.findUnique({
        where: { id: event.messageId },
        select: { id: true, content: true, createdAt: true },
      })
    : null

  try {
    const { createTicket } = await import("./ticket-service")
    const ticket = await createTicket(tenantId, {
      title: text,
      description: sourceMessage ? sourceMessage.content : null,
      conversationId: conversation.id,
      messageId: sourceMessage?.id || null,
      channel: conversation.channel,
      connectedChannelId: conversation.connectedChannelId,
      contactId: conversation.contactId,
      sourceType: "automation",
      createdBy: null,
      createdByName: "Automation",
    })

    // Emit a conversation_update SSE event with subtype=ticket_created so
    // the inbox UI can render a "ticket created" badge on the conversation.
    emitInboxEvent(tenantId, {
      type: "conversation_update",
      conversationId: conversation.id,
      update: {
        subtype: "ticket_created",
        ticket: {
          id: ticket.id,
          ticketNumber: ticket.ticketNumber,
          text,
          sourceMessageId: sourceMessage?.id || null,
          channel: conversation.channel,
          createdAt: ticket.createdAt,
        },
      },
    })

    return {
      ok: true,
      details: { ticketId: ticket.id, ticketNumber: ticket.ticketNumber },
    }
  } catch (e: any) {
    return { ok: false, reason: e?.message || "ticket creation failed" }
  }
}

function truncate(s: string, n: number): string {
  if (!s) return ""
  return s.length > n ? s.slice(0, n) + "…" : s
}

/** assign: assign the conversation to a specific teammate (by userId). */
async function executeAssign(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.conversationId) return { ok: false, reason: "conversationId required for assign" }
  const assigneeId = action.config.assigneeId
  if (!assigneeId) return { ok: false, reason: "assign requires config.assigneeId" }

  // Validate assignee is an active teammate in the tenant.
  const u = await db.user.findFirst({
    where: { id: assigneeId, tenantId, isActive: true },
    select: { id: true, name: true, email: true },
  })
  if (!u) return { ok: false, reason: "assignee not found or inactive" }

  const updated = await db.conversation.update({
    where: { id: event.conversationId },
    data: {
      assignedTo: u.id,
      assignedAt: new Date(),
      assignedBy: null, // system assignment — no human assigner
    },
    include: { assignedToUser: { select: { id: true, name: true, email: true } } },
  })

  emitInboxEvent(tenantId, {
    type: "conversation_update",
    conversationId: event.conversationId,
    update: {
      subtype: "assigned",
      assignedTo: updated.assignedTo,
      assignedToName: updated.assignedToUser?.name || updated.assignedToUser?.email || null,
      assignedBy: null,
    },
  })

  return {
    ok: true,
    details: { assignedTo: u.id, assignedToName: u.name || u.email },
  }
}

/** round_robin: pick the next teammate in rotation. Phase 9 implementation
 *  delegates to src/lib/round-robin.ts so the same availability + scope
 *  filtering is applied to the automation engine AND the manual inbox
 *  round-robin button. */
async function executeRoundRobin(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.conversationId) return { ok: false, reason: "conversationId required for round_robin" }

  const current = await db.conversation.findUnique({
    where: { id: event.conversationId },
    select: { assignedTo: true },
  })

  const result = await pickNextRoundRobinAssignee({
    tenantId,
    conversationId: event.conversationId,
    allowedUserIds: Array.isArray(action.config.userIds) ? action.config.userIds : null,
    currentAssigneeId: current?.assignedTo ?? null,
  })

  if (!result.ok || !result.chosen) {
    return {
      ok: false,
      reason: result.reason || "no_eligible_teammates",
      details: {
        considered: result.considered,
        skippedAway: result.skippedAway,
        skippedScope: result.skippedScope,
        skippedInactive: result.skippedInactive,
      },
    }
  }

  const next = result.chosen
  const updated = await db.conversation.update({
    where: { id: event.conversationId },
    data: {
      assignedTo: next.id,
      assignedAt: new Date(),
      assignedBy: null,
    },
    include: { assignedToUser: { select: { id: true, name: true, email: true } } },
  })

  emitInboxEvent(tenantId, {
    type: "conversation_update",
    conversationId: event.conversationId,
    update: {
      subtype: "assigned",
      assignedTo: updated.assignedTo,
      assignedToName: updated.assignedToUser?.name || updated.assignedToUser?.email || null,
      assignedBy: null,
      roundRobin: true,
    },
  })

  return {
    ok: true,
    details: {
      assignedTo: next.id,
      assignedToName: next.name || next.email,
      considered: result.considered,
      skippedAway: result.skippedAway,
      skippedScope: result.skippedScope,
    },
  }
}

/** escalate: set conversation.escalated=true + create a PrivateNote
 *  notification for the configured person/team. */
async function executeEscalate(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.conversationId) return { ok: false, reason: "conversationId required for escalate" }

  // Mark the conversation as escalated.
  await db.conversation.update({
    where: { id: event.conversationId },
    data: { escalated: true },
  })

  emitInboxEvent(tenantId, {
    type: "conversation_update",
    conversationId: event.conversationId,
    update: { subtype: "escalated", escalated: true },
  })

  // Optional: notify a specific teammate via a PrivateNote.
  let noteId: string | null = null
  const notifyUserId = action.config.notifyUserId
  const message = (action.config.message || "Conversation escalated by automation rule").trim()
  if (event.conversationId) {
    const note = await db.privateNote.create({
      data: {
        tenantId,
        conversationId: event.conversationId,
        authorId: null,
        authorName: "Automation",
        content: `[NOTIFICATION][ESCALATION] ${message}${notifyUserId ? ` → userId ${notifyUserId}` : ""}`,
      },
    })
    noteId = note.id
  }

  return {
    ok: true,
    details: { escalated: true, noteId, notifyUserId: notifyUserId || null },
  }
}

/** flag: set Message.isFlagged=true + apply a "🚩 Flagged" ConversationLabel
 *  to the conversation. Idempotent — re-flagging an already-flagged message
 *  is a no-op. Returns the messageId that was newly flagged so the engine
 *  can chain it to the next evaluation cycle. */
async function executeFlag(
  tenantId: string,
  _action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.messageId) return { ok: false, reason: "messageId required for flag" }
  if (!event.conversationId) return { ok: false, reason: "conversationId required for flag" }

  // Idempotent: check current state.
  const msg = await db.message.findUnique({
    where: { id: event.messageId },
    select: { id: true, isFlagged: true },
  })
  if (!msg) return { ok: false, reason: "message not found" }
  if (msg.isFlagged) {
    return { ok: true, skipped: true, reason: "message already flagged" }
  }

  // Set the flag on the message.
  await db.message.update({
    where: { id: event.messageId },
    data: { isFlagged: true },
  })

  // Apply a "🚩 Flagged" ConversationLabel to the conversation — idempotent
  // via upsert on the unique (conversationId, labelId) constraint. Get or
  // create the label first (per-tenant unique on name).
  const flagLabelName = "🚩 Flagged"
  let label = await db.conversationLabel.findFirst({
    where: { tenantId, name: flagLabelName },
    select: { id: true },
  })
  if (!label) {
    label = await db.conversationLabel.create({
      data: { tenantId, name: flagLabelName, color: "#dc2626" },
    })
  }
  await db.conversationLabelLink.upsert({
    where: { conversationId_labelId: { conversationId: event.conversationId, labelId: label.id } },
    update: {},
    create: { conversationId: event.conversationId, labelId: label.id, assignedBy: null },
  })

  emitInboxEvent(tenantId, {
    type: "conversation_update",
    conversationId: event.conversationId,
    update: { subtype: "message_flagged", messageId: event.messageId, label: { id: label.id, name: flagLabelName } },
  })

  // ─── Phase 8 — emit message.flagged event ──────────────────────────────────
  ;(async () => {
    try {
      const { emitEvent } = await import("./event-emitter")
      await emitEvent(tenantId, "message.flagged", {
        messageId: event.messageId,
        conversationId: event.conversationId,
        labelId: label.id,
      })
    } catch (e: any) {
      console.error("[automation-engine] emitEvent message.flagged failed:", e?.message || e)
    }
  })()

  return {
    ok: true,
    details: { messageId: event.messageId, labelId: label.id, newlyFlagged: true },
  }
}

/** notify: create a PrivateNote with content="[NOTIFICATION] <message>" +
 *  authorName="Automation". Optionally @-mention a specific teammate via
 *  config.notifyUserId (the userId is appended to the note content). */
async function executeNotify(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  if (!event.conversationId) return { ok: false, reason: "conversationId required for notify" }
  const message = (action.config.message || action.config.text || "").trim()
  if (!message) return { ok: false, reason: "notify requires config.message" }

  const notifyUserId = action.config.notifyUserId
  const noteContent = `[NOTIFICATION] ${message}${notifyUserId ? ` → userId ${notifyUserId}` : ""}`

  const note = await db.privateNote.create({
    data: {
      tenantId,
      conversationId: event.conversationId,
      authorId: null,
      authorName: "Automation",
      content: noteContent,
    },
  })

  emitInboxEvent(tenantId, {
    type: "conversation_update",
    conversationId: event.conversationId,
    update: {
      subtype: "note_added",
      note: {
        id: note.id,
        authorId: null,
        authorName: "Automation",
        content: note.content,
        createdAt: note.createdAt.toISOString(),
      },
    },
  })

  return {
    ok: true,
    details: { noteId: note.id, notifyUserId: notifyUserId || null },
  }
}

/** send_webhook: Phase 3 stub — log to ChannelEvent with
 *  eventType="automation_webhook". Phase 8 will wire the actual outbound
 *  HTTP POST. */
async function executeSendWebhook(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  const url = action.config.url || "(unspecified)"
  const payload = action.config.payload ?? null
  // Find any connected channel for the tenant to attach the event to.
  const channel = await db.connectedChannel.findFirst({
    where: { tenantId },
    select: { id: true, type: true },
  })
  await db.channelEvent.create({
    data: {
      tenantId,
      connectedChannelId: channel?.id || null,
      channelType: channel?.type || "website",
      eventType: "automation_webhook",
      eventData: JSON.stringify({
        url,
        payload,
        conversationId: event.conversationId || null,
        messageId: event.messageId || null,
      }),
    },
  })
  return {
    ok: true,
    details: { url, logged: true, channelId: channel?.id || null },
  }
}

/** ─── Phase 8 — send_to_connector ─────────────────────────────────────────────
 *  Push the triggering ticket or conversation to an ExternalConnector.
 *  The connector's config determines where the data goes (CRM / helpdesk /
 *  spreadsheet / generic webhook URL).
 *
 *  Resolution:
 *    - If action.config.entityType === "ticket", OR if there's no
 *      conversationId but there's a ticket linked to the message (via
 *      create_ticket chain): push the ticket. Requires the action to be
 *      called from a ticket context — we look up the latest ticket for the
 *      conversation.
 *    - Otherwise push the conversation (default — works for any message
 *      trigger).
 *  Failures (connector not found / not active / push error) return
 *  { ok: false } so the AutomationRuleExecution row records the failure.
 */
async function executeSendToConnector(
  tenantId: string,
  action: AutomationAction,
  event: AutomationEvent,
): Promise<ActionResult> {
  const connectorId = action.config.connectorId
  if (!connectorId) {
    return { ok: false, reason: "send_to_connector requires config.connectorId" }
  }
  if (!event.conversationId) {
    return { ok: false, reason: "send_to_connector requires event.conversationId" }
  }

  try {
    const {
      pushTicketObjectToConnector,
      pushConversationObjectToConnector,
    } = await import("./connector-service")

    const entityType = action.config.entityType || "conversation"
    if (entityType === "ticket") {
      // Look up the most recent ticket linked to this conversation.
      const ticket = await db.ticket.findFirst({
        where: { tenantId, conversationId: event.conversationId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          ticketNumber: true,
          title: true,
          description: true,
          status: true,
          priority: true,
          channel: true,
          contactId: true,
        },
      })
      if (!ticket) {
        return { ok: false, reason: "no ticket found for this conversation" }
      }
      const result = await pushTicketObjectToConnector(tenantId, connectorId, ticket)
      return {
        ok: result.ok,
        details: {
          connectorId,
          entityType: "ticket",
          ticketId: ticket.id,
          responseCode: result.responseCode,
          error: result.error,
        },
        reason: result.ok ? undefined : result.error || "push failed",
      }
    }
    // Default: push the conversation.
    const conversation = await db.conversation.findUnique({
      where: { id: event.conversationId },
      select: { id: true, channel: true, sessionId: true, messageCount: true, escalated: true },
    })
    if (!conversation) {
      return { ok: false, reason: "conversation not found" }
    }
    const result = await pushConversationObjectToConnector(tenantId, connectorId, conversation)
    return {
      ok: result.ok,
      details: {
        connectorId,
        entityType: "conversation",
        conversationId: conversation.id,
        responseCode: result.responseCode,
        error: result.error,
      },
      reason: result.ok ? undefined : result.error || "push failed",
    }
  } catch (e: any) {
    return { ok: false, reason: e?.message || String(e) }
  }
}

// ─── THE MAIN ENTRY POINT ───────────────────────────────────────────────────

/**
 * THE main entry point for the automation engine. Called whenever a new
 * message arrives (from any channel — WhatsApp webhook, Instagram webhook,
 * website widget, dashboard test). Also called by the scheduler with
 * synthetic events for no_reply_within + business_hours transitions.
 *
 * Flow:
 *   1. Load all enabled AutomationRule rows for the tenant, ordered by
 *      priority ASC.
 *   2. For each rule, check if triggerType matches the event.
 *   3. If trigger matches, evaluate ALL conditions (AND logic). If ALL
 *      conditions pass, execute ALL actions.
 *   4. Create an AutomationRuleExecution row for each fired action.
 *   5. Increment executionCount + set lastExecutedAt.
 *   6. Conflict resolution: reply + create_ticket actions check the
 *      alreadyDone set; flag is idempotent.
 *   7. Chaining: if any message was newly flagged, recursively call
 *      evaluateRules with event.type="message_flagged" for that message
 *      (one level deep — chainDepth guard prevents infinite loops).
 *   8. Return a summary of what fired + what actions were taken.
 */
export async function evaluateRules(
  tenantId: string,
  event: AutomationEvent,
  options: { chainDepth?: number } = {},
): Promise<RuleEvaluationSummary> {
  const chainDepth = options.chainDepth ?? 0
  const rules = await db.automationRule.findMany({
    where: { tenantId, enabled: true },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  })

  const parsedRules = rules.map(parseRule)
  const results: RuleEvaluationSummary["results"] = []
  const alreadyDone = new Set<string>()
  const newlyFlagged: string[] = []
  let fired = 0

  for (const rule of parsedRules) {
    // 1. Trigger match.
    const triggerResult = triggerMatches(rule.triggerType, event, rule.triggerConfig)
    if (!triggerResult.matches) continue

    // 2. Conditions (AND).
    let allConditionsPass = true
    if (rule.conditions.length > 0) {
      for (const cond of rule.conditions) {
        try {
          const ok = await evaluateCondition(cond, event, tenantId)
          if (!ok) {
            allConditionsPass = false
            break
          }
        } catch (e) {
          // A condition evaluation error = condition fails (defensive).
          console.error(`[automation] condition eval failed for rule ${rule.id}:`, e)
          allConditionsPass = false
          break
        }
      }
    }
    if (!allConditionsPass) continue

    // 3. Execute actions.
    fired++
    const actionResults: RuleEvaluationSummary["results"][number]["actions"] = []
    let anyActionSucceeded = false

    for (const action of rule.actions) {
      const result = await executeAction(tenantId, action, event, alreadyDone)
      actionResults.push({
        type: action.type,
        success: result.ok,
        skipped: result.skipped,
        reason: result.reason,
        result: result.details,
        error: result.ok ? undefined : result.reason,
      })

      if (result.ok && !result.skipped) {
        anyActionSucceeded = true
        // Track conflict-resolution state.
        if ((action.type === "reply" || action.type === "create_ticket") && event.messageId) {
          alreadyDone.add(`${action.type}:${event.messageId}`)
        }
        // Track newly-flagged messages for chaining.
        if (action.type === "flag" && event.messageId && result.details?.newlyFlagged) {
          newlyFlagged.push(event.messageId)
        }
      }

      // Persist an AutomationRuleExecution row for every action attempt
      // (success OR failure OR skip) so the audit log captures everything.
      try {
        await db.automationRuleExecution.create({
          data: {
            tenantId,
            ruleId: rule.id,
            ruleName: rule.name,
            conversationId: event.conversationId || null,
            messageId: event.messageId || null,
            triggerType: rule.triggerType,
            triggerDetails: triggerResult.details ? JSON.stringify(triggerResult.details) : null,
            actionType: action.type,
            actionResult: JSON.stringify(result),
            success: result.ok,
            errorMessage: result.ok ? null : result.reason || undefined,
          },
        })
      } catch (e) {
        console.error("[automation] failed to persist execution row:", e)
      }
    }

    // 4. Bump rule execution count + lastExecutedAt if any action succeeded.
    if (anyActionSucceeded) {
      try {
        await db.automationRule.update({
          where: { id: rule.id },
          data: {
            executionCount: { increment: 1 },
            lastExecutedAt: new Date(),
          },
        })
      } catch (e) {
        console.error(`[automation] failed to bump executionCount for rule ${rule.id}:`, e)
      }
    }

    results.push({
      ruleId: rule.id,
      ruleName: rule.name,
      triggerType: rule.triggerType,
      actions: actionResults,
    })
  }

  // 5. Chaining: for each newly-flagged message, recursively evaluate with
  //    event.type="message_flagged". Only one level deep — prevents infinite
  //    loops even if a misconfigured rule tries to re-flag.
  if (chainDepth === 0 && newlyFlagged.length > 0) {
    for (const msgId of newlyFlagged) {
      try {
        await evaluateRules(
          tenantId,
          {
            ...event,
            type: "message_flagged",
            messageId: msgId,
          },
          { chainDepth: chainDepth + 1 },
        )
      } catch (e) {
        console.error("[automation] chain evaluation failed:", e)
      }
    }
  }

  return {
    fired,
    considered: parsedRules.length,
    results,
    newlyFlagged,
  }
}

// ─── Scheduler entry points ─────────────────────────────────────────────────

/**
 * Sweep all conversations for the tenant where the last message was from a
 * customer AND no reply was sent within the configured duration AND a rule
 * with triggerType="no_reply_within" + matching duration exists.
 *
 * Called by the scheduler's `automation_evaluator` jobType (every 1 minute).
 * For each matching conversation, fires the rule's actions by constructing
 * a synthetic event with type="no_reply_within".
 *
 * Tests can pass `nowOverride` to simulate the wall-clock time (e.g. set
 * the conversation's lastMessageAt to 2 minutes ago + nowOverride=now to
 * fire a 1-minute no_reply rule).
 */
export async function evaluateNoReplyRules(
  tenantId: string,
  nowOverride?: Date,
): Promise<{ swept: number; fired: number }> {
  const now = nowOverride ?? new Date()
  // Find all enabled no_reply_within rules for the tenant.
  const rules = await db.automationRule.findMany({
    where: { tenantId, enabled: true, triggerType: "no_reply_within" },
  })
  if (rules.length === 0) return { swept: 0, fired: 0 }

  const parsedRules = rules.map(parseRule)
  // Collect the set of unique durations (in minutes) configured across all
  // no_reply_within rules — we sweep each duration once.
  const durations = new Set<number>()
  for (const r of parsedRules) {
    const m = Number(r.triggerConfig.minutes ?? r.triggerConfig.minutesAfter ?? null)
    if (!isNaN(m) && m > 0) durations.add(m)
  }
  if (durations.size === 0) return { swept: 0, fired: 0 }

  let swept = 0
  let fired = 0

  for (const minutes of Array.from(durations)) {
    const cutoff = new Date(now.getTime() - minutes * 60 * 1000)
    // Find conversations where the most recent message is from a customer
    // (role="user") AND was sent at or before the cutoff AND no assistant
    // reply has been sent since. We do this by:
    //   1. Find the latest user message on each conversation with
    //      lastMessageAt <= cutoff.
    //   2. Confirm no assistant message with createdAt > that user message's
    //      createdAt exists on the same conversation.
    //
    // SQLite-friendly approach: fetch candidate conversations + their latest
    // messages in a small bounded query (the tenant's last 200 conversations).
    const conversations = await db.conversation.findMany({
      where: {
        tenantId,
        lastMessageAt: { lte: cutoff },
        // Skip already-escalated conversations — they've been handled.
        escalated: false,
      },
      orderBy: { lastMessageAt: "desc" },
      take: 200,
      select: { id: true, lastMessageAt: true, channel: true, customerIdentifierHash: true, connectedChannelId: true },
    })

    for (const conv of conversations) {
      // Last message on this conversation — check it's a user message.
      const lastMsg = await db.message.findFirst({
        where: { conversationId: conv.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, role: true, content: true, createdAt: true, isFlagged: true },
      })
      if (!lastMsg || lastMsg.role !== "user") continue
      // Already past the cutoff (lastMessageAt <= cutoff)? Yes — confirmed
      // by the query. Now check no assistant message came after the user msg.
      const replyAfter = await db.message.findFirst({
        where: {
          conversationId: conv.id,
          role: "assistant",
          createdAt: { gt: lastMsg.createdAt },
        },
        select: { id: true },
      })
      if (replyAfter) continue // already replied — skip

      // Find matching rules for this duration.
      const matching = parsedRules.filter((r) => {
        const m = Number(r.triggerConfig.minutes ?? r.triggerConfig.minutesAfter ?? null)
        return !isNaN(m) && m === minutes
      })
      if (matching.length === 0) continue

      swept++
      for (const rule of matching) {
        const event: AutomationEvent = {
          type: "no_reply_within",
          conversationId: conv.id,
          messageId: lastMsg.id,
          message: lastMsg.content,
          channel: conv.channel,
          connectedChannelId: conv.connectedChannelId || undefined,
          customerIdentifierHash: conv.customerIdentifierHash,
          nowOverride: now,
        }
        // Evaluate conditions (e.g. channel filter) + execute actions.
        // We bypass the triggerType check here (we know it's no_reply_within)
        // — call evaluateCondition directly + executeAction for each rule.
        let allConditionsPass = true
        for (const cond of rule.conditions) {
          try {
            const ok = await evaluateCondition(cond, event, tenantId)
            if (!ok) {
              allConditionsPass = false
              break
            }
          } catch {
            allConditionsPass = false
            break
          }
        }
        if (!allConditionsPass) continue

        const alreadyDone = new Set<string>()
        for (const action of rule.actions) {
          const result = await executeAction(tenantId, action, event, alreadyDone)
          if (result.ok && !result.skipped) {
            if (action.type === "reply" || action.type === "create_ticket") {
              alreadyDone.add(`${action.type}:${event.messageId}`)
            }
          }
          try {
            await db.automationRuleExecution.create({
              data: {
                tenantId,
                ruleId: rule.id,
                ruleName: rule.name,
                conversationId: conv.id,
                messageId: lastMsg.id,
                triggerType: "no_reply_within",
                triggerDetails: JSON.stringify({ minutes }),
                actionType: action.type,
                actionResult: JSON.stringify(result),
                success: result.ok,
                errorMessage: result.ok ? null : result.reason || undefined,
              },
            })
          } catch (e) {
            console.error("[automation] failed to persist no_reply execution row:", e)
          }
        }
        fired++
        try {
          await db.automationRule.update({
            where: { id: rule.id },
            data: { executionCount: { increment: 1 }, lastExecutedAt: new Date() },
          })
        } catch {}
      }
    }
  }

  return { swept, fired }
}

/**
 * Sweep all rules with triggerType="business_hours" + triggerConfig.mode=
 * "outside". If the tenant is currently outside business hours, fire the
 * rule's actions on every conversation that received a customer message in
 * the last 24h AND hasn't already been auto-replied outside hours.
 *
 * For Phase 3 we use a simple per-conversation model: if the most recent
 * message is from a customer + we're outside hours + the rule hasn't fired
 * for this conversation in the last hour, fire it. The "last hour" dedup
 * prevents the rule from re-firing every minute the scheduler ticks.
 *
 * Tests can pass `nowOverride` to simulate a specific wall-clock time.
 */
export async function evaluateBusinessHoursRules(
  tenantId: string,
  nowOverride?: Date,
): Promise<{ fired: number }> {
  const now = nowOverride ?? new Date()
  const rules = await db.automationRule.findMany({
    where: { tenantId, enabled: true, triggerType: "business_hours" },
  })
  if (rules.length === 0) return { fired: 0 }

  const parsedRules = rules.map(parseRule)
  const within = await isWithinBusinessHours(tenantId, now)

  let totalFired = 0
  for (const rule of parsedRules) {
    const mode = String(rule.triggerConfig.mode || "outside").toLowerCase()
    const shouldFire = mode === "outside" ? !within : within
    if (!shouldFire) continue

    // For Phase 3, the business_hours trigger fires on the most recent
    // inbound conversation that needs an auto-reply outside hours. We sweep
    // conversations where the last message is from a customer + no reply
    // has been sent in the last 1 hour (dedup).
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000)
    const conversations = await db.conversation.findMany({
      where: {
        tenantId,
        lastMessageAt: { gte: oneHourAgo },
        escalated: false,
      },
      orderBy: { lastMessageAt: "desc" },
      take: 50,
      select: { id: true, lastMessageAt: true, channel: true, customerIdentifierHash: true, connectedChannelId: true },
    })

    for (const conv of conversations) {
      const lastMsg = await db.message.findFirst({
        where: { conversationId: conv.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, role: true, content: true, createdAt: true },
      })
      if (!lastMsg || lastMsg.role !== "user") continue
      // Dedup: skip if the rule already fired on this conversation in the
      // last hour (check AutomationRuleExecution).
      const recentFired = await db.automationRuleExecution.findFirst({
        where: {
          tenantId,
          ruleId: rule.id,
          conversationId: conv.id,
          createdAt: { gte: oneHourAgo },
          success: true,
        },
        select: { id: true },
      })
      if (recentFired) continue

      const event: AutomationEvent = {
        type: "business_hours",
        conversationId: conv.id,
        messageId: lastMsg.id,
        message: lastMsg.content,
        channel: conv.channel,
        connectedChannelId: conv.connectedChannelId || undefined,
        customerIdentifierHash: conv.customerIdentifierHash,
        nowOverride: now,
      }
      // Evaluate AND conditions.
      let allConditionsPass = true
      for (const cond of rule.conditions) {
        try {
          const ok = await evaluateCondition(cond, event, tenantId)
          if (!ok) {
            allConditionsPass = false
            break
          }
        } catch {
          allConditionsPass = false
          break
        }
      }
      if (!allConditionsPass) continue

      const alreadyDone = new Set<string>()
      for (const action of rule.actions) {
        const result = await executeAction(tenantId, action, event, alreadyDone)
        if (result.ok && !result.skipped && (action.type === "reply" || action.type === "create_ticket")) {
          alreadyDone.add(`${action.type}:${event.messageId}`)
        }
        try {
          await db.automationRuleExecution.create({
            data: {
              tenantId,
              ruleId: rule.id,
              ruleName: rule.name,
              conversationId: conv.id,
              messageId: lastMsg.id,
              triggerType: "business_hours",
              triggerDetails: JSON.stringify({ mode, within }),
              actionType: action.type,
              actionResult: JSON.stringify(result),
              success: result.ok,
              errorMessage: result.ok ? null : result.reason || undefined,
            },
          })
        } catch (e) {
          console.error("[automation] failed to persist business_hours execution row:", e)
        }
      }
      totalFired++
      try {
        await db.automationRule.update({
          where: { id: rule.id },
          data: { executionCount: { increment: 1 }, lastExecutedAt: new Date() },
        })
      } catch {}
    }
  }

  return { fired: totalFired }
}

// ─── Rule summary (plain-English) ───────────────────────────────────────────

/**
 * Generate a plain-English summary of a rule. Used by the UI to show rules
 * as human-readable summaries, not raw JSON. Examples:
 *   - "When a message is received containing 'complaint' or 'issue',
 *      automatically create a ticket."
 *   - "When a message is received outside business hours, reply with
 *      'Sorry, we're closed — we'll get back to you tomorrow.'"
 *   - "When a new message is received, assign round-robin to a teammate."
 */
export function generateRuleSummary(rule: ParsedAutomationRule): string {
  const triggerPhrase = summarizeTrigger(rule)
  const conditionPhrase = summarizeConditions(rule)
  const actionPhrase = summarizeActions(rule)

  const parts = [triggerPhrase]
  if (conditionPhrase) parts.push(conditionPhrase)
  parts.push(actionPhrase)
  return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim()
}

function summarizeTrigger(rule: ParsedAutomationRule): string {
  switch (rule.triggerType) {
    case "message_received":
      return "When a new message is received"
    case "message_flagged":
      return "When a message is flagged"
    case "conversation_assigned":
      return "When a conversation is assigned"
    case "no_reply_within": {
      const m = Number(rule.triggerConfig.minutes ?? 0)
      return `When no reply is sent within ${m} minute${m === 1 ? "" : "s"} of a customer message`
    }
    case "business_hours": {
      const mode = String(rule.triggerConfig.mode || "outside").toLowerCase()
      return mode === "outside"
        ? "When a message is received outside business hours"
        : "When a message is received during business hours"
    }
    case "keyword_match": {
      const kws = parseListValue(rule.triggerConfig.keywords as string | string[] | undefined)
      if (kws.length === 0) return "When a message is received"
      const quoted = kws.map((k) => `'${k}'`).join(" or ")
      return `When a message is received containing ${quoted}`
    }
    case "pattern_match": {
      const pats = parseListValue(rule.triggerConfig.patterns as string | string[] | undefined)
      if (pats.length === 0) return "When a message matches a pattern"
      return `When a message matches the pattern ${pats.map((p) => `'${p}'`).join(" or ")}`
    }
    case "ai_escalation":
      return "When the chatbot escalates a conversation"
    default:
      return "When the trigger fires"
  }
}

function summarizeConditions(rule: ParsedAutomationRule): string {
  if (!rule.conditions || rule.conditions.length === 0) return ""
  const parts: string[] = []
  for (const cond of rule.conditions) {
    switch (cond.type) {
      case "keyword": {
        const kws = parseListValue(cond.value)
        if (kws.length > 0) parts.push(`contains ${kws.map((k) => `'${k}'`).join(" or ")}`)
        break
      }
      case "channel": {
        const v = typeof cond.value === "string" ? cond.value : ""
        if (v) parts.push(`from the ${v} channel`)
        break
      }
      case "connected_channel": {
        const v = typeof cond.value === "string" ? cond.value : ""
        if (v) parts.push(`from the connected channel ${v}`)
        break
      }
      case "label": {
        const v = typeof cond.value === "string" ? cond.value : ""
        if (v) parts.push(`with label '${v}'`)
        break
      }
      case "assigned_to": {
        const v = typeof cond.value === "string" ? cond.value : ""
        if (v === "unassigned") parts.push("that is unassigned")
        else if (v) parts.push(`assigned to user ${v}`)
        break
      }
      case "time_of_day": {
        const v = typeof cond.value === "string" ? cond.value.toLowerCase() : ""
        parts.push(v === "outside" ? "outside business hours" : "during business hours")
        break
      }
      case "day_of_week": {
        const days = parseListValue(cond.value)
        if (days.length > 0) parts.push(`on ${days.join(", ")}`)
        break
      }
      case "customer_has_label": {
        const v = typeof cond.value === "string" ? cond.value : ""
        if (v) parts.push(`where the customer has label '${v}'`)
        break
      }
      case "message_is_flagged":
        parts.push("that is flagged")
        break
    }
  }
  if (parts.length === 0) return ""
  if (parts.length === 1) return ` and ${parts[0]}`
  return ` and ${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
}

function summarizeActions(rule: ParsedAutomationRule): string {
  if (!rule.actions || rule.actions.length === 0) return "do nothing"
  const parts = rule.actions.map((a) => {
    switch (a.type) {
      case "reply":
        return `reply with "${truncate(a.config.text || "(no text)", 80)}"`
      case "create_ticket":
        return `create a ticket (${truncate(a.config.ticketText || a.config.text || "ticket", 60)})`
      case "assign":
        return `assign to user ${a.config.assigneeId || "(unspecified)"}`
      case "round_robin":
        return "assign round-robin to a teammate"
      case "escalate":
        return "escalate the conversation"
      case "flag":
        return "flag the message"
      case "notify":
        return `notify the team (${truncate(a.config.message || a.config.text || "notification", 60)})`
      case "send_webhook":
        return `fire a webhook to ${a.config.url || "(unspecified)"}`
      default:
        return a.type
    }
  })
  // Lowercase the first letter + join with commas + "and".
  const joined =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
  return `automatically ${joined}.`
}
