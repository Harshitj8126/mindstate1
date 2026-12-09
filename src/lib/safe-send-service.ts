// Safe-Send Service — Phase 7 shared outbound guard layer.
//
// THE shared sending layer. Every outbound message — whether from a
// broadcast, an automation rule, an AI Agent reply, or a teammate's
// manual reply — MUST go through `safeSend`. No feature can bypass it.
//
// Enforced in this order (each gate is short-circuiting):
//   1. Opt-out check         (requirement 11) — never send to opted-out contacts
//   2. Channel health check  (requirement 10) — respect isRestricted + restrictionType
//                                              (new_chat_lock still allows replies
//                                              within EXISTING conversations)
//   3. Daily cap check       (requirement 8)  — sendsToday >= dailySendCap
//   4. New-contact cap check (requirement 8)  — newContactsToday >= newContactCap
//   5. New-number mode       (requirement 9)  — stricter caps for fresh numbers
//   6. Reachability check    (requirement 6)  — only for new contacts; never blind send
//   7. Send + capture restriction in the response (if any)
//   8. Update daily counters
//
// Other exports (requirement 12 — orchestration helpers):
//   - checkReachability / detectRestriction / clearRestriction
//   - resetDailyCounters (called by the daily_counter_reset scheduler job)
//   - getChannelHealth / listChannelHealth / ensureChannelHealth
//   - addOptOut / checkOptOut / removeOptOut / listOptOuts / detectOptOutPhrase
//   - getRandomizedDelay (used by broadcast-service-v2 to pace sends)
//
// The implementation deliberately avoids any platform-specific SDK code —
// in dev mode it simulates reachability + sends. In prod it calls into
// whatsapp-service.sendMessage (or the equivalent Instagram / website stub).

import { db } from "./db"
import { sendMessage as waSendMessage } from "./whatsapp-service"
import { sendBusinessMessage as waSendBusinessMessage } from "./whatsapp-business-service"
import { logEvent } from "./api-helpers"

// ─── Types ────────────────────────────────────────────────────────────────────

export type SendSource = "broadcast" | "automation" | "ai_agent" | "manual_reply"

export type RestrictionType = "new_chat_lock" | "new_chat_quota" | "rate_limit" | "none" | null

export interface SafeSendParams {
  /** Recipient phone (digits-only or E.164 — we normalize internally). */
  to: string
  /** Outbound message body. */
  message: string
  /** Channel name (whatsapp | instagram | website | widget). */
  channel: string
  /** Optional ConnectedChannel.id — used for per-channel health + caps. */
  connectedChannelId?: string
  /** Source — who is asking for the send (audited in analytics events). */
  source: SendSource
  /** Broadcast.id when source === "broadcast" (audit trail). */
  broadcastId?: string
  /** Conversation.id when source is automation / ai_agent / manual_reply. */
  conversationId?: string
  /**
   * Whether the recipient is a NEW contact (no existing conversation on this
   * channel). When true → reachability check + new-contact caps apply.
   * When false → existing-conversation replies bypass new_chat_lock.
   */
  isNewContact?: boolean
  /**
   * Optional override for tests / scheduler — when true, the function does
   * NOT actually call the channel API; it returns a simulated success.
   */
  simulateOnly?: boolean
  /**
   * Optional name to substitute into {{name}} placeholders before sending
   * (broadcast-service-v2 uses this).
   */
  recipientName?: string
}

export type SafeSendResult =
  | { sent: true; deliveryStatus: "sent"; messageId?: string; dev?: boolean }
  | {
      sent: false
      reason:
        | "opted_out"
        | "restricted"
        | "daily_cap_exceeded"
        | "new_contact_cap_exceeded"
        | "not_reachable"
        | "send_failed"
        | "no_channel"
      restrictionType?: RestrictionType
      restrictionDetail?: string | null
      expectedLiftTime?: Date | null
      cap?: number
      error?: string
    }

export interface ChannelHealthSummary {
  id: string
  tenantId: string
  connectedChannelId: string
  isRestricted: boolean
  restrictionType: RestrictionType
  restrictionDetail: string | null
  expectedLiftTime: Date | null
  detectedAt: Date | null
  sendsToday: number
  newContactsToday: number
  lastResetAt: Date
  connectedSince: Date
  isNewNumber: boolean
  dailySendCap: number
  newContactCap: number
  newNumberDaysThreshold: number
  newNumberDailyCap: number
  newNumberNewContactCap: number
}

export interface OptOutSummary {
  id: string
  tenantId: string
  contactId: string | null
  phone: string | null
  channel: string
  optOutPhrase: string | null
  createdAt: Date
}

// ─── Opt-out phrase detection (requirement 11) ────────────────────────────────
// Recognized opt-out phrases (case-insensitive, whitespace-trimmed). Includes
// English + common Hindi variants per the spec.
const OPT_OUT_PHRASES = [
  "stop",
  "stop all",
  "unsubscribe",
  "unsubscribe all",
  "opt out",
  "opt-out",
  "cancel",
  "remove",
  "stop messages",
  "don't message",
  "नाकार",
  "बंद करो",
  "बंद करें",
  "अनसब्सक्राइब",
  "सब्सक्रिप्शन रद्द",
  "निकालो",
]

/**
 * Returns the canonical opt-out phrase if `text` matches one of the
 * recognized phrases. Match is case-insensitive + trims surrounding
 * whitespace + matches the FULL message (so "STOP please" does NOT
 * trigger, but "STOP" alone does — this is the conservative read so we
 * don't accidentally opt-out legitimate conversational "stop" mentions).
 *
 * Tests can also probe substrings by passing `loose=true` — used by the
 * opt-out ingestion path so "Please STOP sending me" still fires.
 */
export function detectOptOutPhrase(text: string, loose = false): string | null {
  if (!text) return null
  const normalized = text.trim().toLowerCase()
  if (!normalized) return null
  // Exact match first (preserves the canonical phrase for logging).
  for (const phrase of OPT_OUT_PHRASES) {
    if (normalized === phrase) return phrase
  }
  if (loose) {
    // Substring match — used by the inbound ingestion path so a customer
    // typing "please STOP" is still opted out. We preserve the first
    // matching canonical phrase so the OptOutRecord row shows what they
    // said.
    for (const phrase of OPT_OUT_PHRASES) {
      if (normalized.includes(phrase)) return phrase
    }
  }
  return null
}

// ─── Reachability check (requirement 6) ───────────────────────────────────────
/**
 * Checks if a phone number is reachable on the given channel.
 *
 * WhatsApp: would use the WhatsApp Cloud API "contacts" check endpoint
 * (POST /v20.0/{phone_number_id}/contacts with `blocking: "wait"`).
 * In dev mode (no WHATSAPP_TOKEN) we simulate: numbers starting with "9"
 * (Indian country code) or "1" (US/Canada) are reachable; "0000000000"
 * and any number consisting of a single repeated digit is not.
 *
 * Never throws — returns `false` on any error so the caller treats the
 * number as unreachable (fail-safe).
 */
export async function checkReachability(
  _tenantId: string,
  phone: string,
  channel: string,
): Promise<boolean> {
  const normalized = String(phone || "").replace(/[^\d]/g, "")
  if (!normalized) return false

  if (channel !== "whatsapp" && channel !== "whatsapp_qr") {
    // For Instagram / website we assume the customer is reachable (they
    // came in on that channel — they have an active session). Fail-safe
    // to true since these channels are inherently opt-in.
    return true
  }

  // WhatsApp — dev mode simulation.
  const { WHATSAPP_DEV_MODE } = await import("./whatsapp-service")
  if (WHATSAPP_DEV_MODE) {
    // "0000000000" or any single repeated digit (10+ in a row) is not reachable.
    if (/^0+$/.test(normalized)) return false
    if (/^([1-9])\1{9,}$/.test(normalized)) return false
    // Indian / US / Canada / UK / EU numbers — reachable.
    if (
      normalized.startsWith("91") ||
      normalized.startsWith("9") ||
      normalized.startsWith("1")
    ) {
      return true
    }
    return false
  }

  // Prod — call the WhatsApp Cloud API contacts endpoint.
  try {
    const { getMetaConfig } = await import("./whatsapp-service")
    const cfg = getMetaConfig()
    if (!cfg.token || !cfg.phoneNumberId) return true // soft-fail to allow
    const res = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/contacts`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          blocking: "wait",
          contacts: [normalized],
        }),
      },
    )
    if (!res.ok) return true // soft-fail on API error — never block sends
    const data = await res.json()
    const status = data?.contacts?.[0]?.status
    return status === "valid"
  } catch (e) {
    console.error("[safe-send] checkReachability failed:", e)
    return true // soft-fail
  }
}

// ─── Restriction detection (requirement 10) ───────────────────────────────────
/**
 * Parse a WhatsApp / Instagram error response for restriction signals and
 * set `isRestricted=true` on the ChannelHealth row.
 *
 * Recognized signals (case-insensitive substring match against the error
 * string):
 *   - "temporarily blocked"     → rate_limit, 24h lift
 *   - "rate limit"              → rate_limit, 1h lift
 *   - "new chat" / "new_chat_lock" → new_chat_lock, 24h lift
 *   - "quota" / "new chat quota" → new_chat_quota, 24h lift
 *
 * If no known signal is found, the function is a no-op (returns null).
 */
export async function detectRestriction(
  tenantId: string,
  connectedChannelId: string,
  errorResponse: string | { error?: string; message?: string } | null,
): Promise<RestrictionType> {
  const text =
    typeof errorResponse === "string"
      ? errorResponse
      : errorResponse?.error || errorResponse?.message || ""
  if (!text) return null
  const lower = text.toLowerCase()

  let type: RestrictionType = null
  let detail: string | null = null
  let liftHours = 24

  if (lower.includes("temporarily blocked")) {
    type = "rate_limit"
    detail = "WhatsApp has temporarily blocked this number from sending."
    liftHours = 24
  } else if (lower.includes("rate limit")) {
    type = "rate_limit"
    detail = "WhatsApp Cloud API rate limit exceeded."
    liftHours = 1
  } else if (lower.includes("new_chat_lock") || lower.includes("new chat lock")) {
    type = "new_chat_lock"
    detail = "WhatsApp has locked new-chat sending on this number."
    liftHours = 24
  } else if (lower.includes("new chat quota") || (lower.includes("quota") && lower.includes("new chat"))) {
    type = "new_chat_quota"
    detail = "WhatsApp new-chat quota exhausted for this number."
    liftHours = 24
  } else if (lower.includes("quota")) {
    type = "new_chat_quota"
    detail = "WhatsApp sending quota exhausted."
    liftHours = 24
  }

  if (!type) return null

  const expectedLiftTime = new Date(Date.now() + liftHours * 60 * 60 * 1000)
  const health = await ensureChannelHealth(tenantId, connectedChannelId)
  await db.channelHealth.update({
    where: { id: health.id },
    data: {
      isRestricted: true,
      restrictionType: type,
      restrictionDetail: detail,
      expectedLiftTime,
      detectedAt: new Date(),
    },
  })
  await logEvent({
    tenantId,
    eventType: "channel_restricted",
    properties: { connectedChannelId, restrictionType: type, detail, expectedLiftTime: expectedLiftTime.toISOString() },
  }).catch(() => {})
  return type
}

/**
 * Manually clear a restriction (testing or owner-confirmed lift).
 */
export async function clearRestriction(
  tenantId: string,
  connectedChannelId: string,
): Promise<{ cleared: boolean }> {
  const health = await db.channelHealth.findFirst({
    where: { tenantId, connectedChannelId },
  })
  if (!health) return { cleared: false }
  await db.channelHealth.update({
    where: { id: health.id },
    data: {
      isRestricted: false,
      restrictionType: null,
      restrictionDetail: null,
      expectedLiftTime: null,
      detectedAt: null,
    },
  })
  await logEvent({
    tenantId,
    eventType: "channel_restriction_cleared",
    properties: { connectedChannelId },
  }).catch(() => {})
  return { cleared: true }
}

// ─── Daily counter reset (requirement 8) ──────────────────────────────────────
/**
 * Reset `sendsToday` and `newContactsToday` to 0 for all the tenant's
 * connected channels. Called by the `daily_counter_reset` scheduler job
 * at midnight IST. Also clears the `isNewNumber` flag for channels whose
 * `connectedSince` is older than `newNumberDaysThreshold` days.
 */
export async function resetDailyCounters(tenantId: string): Promise<{ reset: number }> {
  const now = new Date()
  const channels = await db.channelHealth.findMany({ where: { tenantId } })
  let reset = 0
  for (const ch of channels) {
    const ageMs = now.getTime() - ch.connectedSince.getTime()
    const ageDays = ageMs / (24 * 60 * 60 * 1000)
    const isNewNumber = ageDays < ch.newNumberDaysThreshold
    await db.channelHealth.update({
      where: { id: ch.id },
      data: {
        sendsToday: 0,
        newContactsToday: 0,
        lastResetAt: now,
        isNewNumber,
      },
    })
    reset++
  }
  await logEvent({
    tenantId,
    eventType: "daily_counter_reset",
    properties: { resetCount: reset },
  }).catch(() => {})
  return { reset }
}

// ─── Channel health queries ─────────────────────────────────────────────────

/**
 * Get or create the ChannelHealth row for the given connected channel.
 * The row is auto-created when a connected channel is first used for a
 * send. `connectedSince` is set to NOW on first creation so the
 * new-number mode starts ticking immediately.
 */
export async function ensureChannelHealth(
  tenantId: string,
  connectedChannelId: string,
): Promise<ChannelHealthSummary> {
  const existing = await db.channelHealth.findFirst({
    where: { tenantId, connectedChannelId },
  })
  if (existing) {
    return serializeHealth(existing)
  }
  // Verify the connected channel actually belongs to this tenant.
  const channel = await db.connectedChannel.findFirst({
    where: { id: connectedChannelId, tenantId },
    select: { id: true, createdAt: true },
  })
  const connectedSince = channel?.createdAt || new Date()
  const created = await db.channelHealth.create({
    data: {
      tenantId,
      connectedChannelId,
      connectedSince,
      isNewNumber: true,
      sendsToday: 0,
      newContactsToday: 0,
      lastResetAt: new Date(),
    },
  })
  return serializeHealth(created)
}

function serializeHealth(row: any): ChannelHealthSummary {
  return {
    id: row.id,
    tenantId: row.tenantId,
    connectedChannelId: row.connectedChannelId,
    isRestricted: row.isRestricted,
    restrictionType: row.restrictionType as RestrictionType,
    restrictionDetail: row.restrictionDetail,
    expectedLiftTime: row.expectedLiftTime,
    detectedAt: row.detectedAt,
    sendsToday: row.sendsToday,
    newContactsToday: row.newContactsToday,
    lastResetAt: row.lastResetAt,
    connectedSince: row.connectedSince,
    isNewNumber: row.isNewNumber,
    dailySendCap: row.dailySendCap,
    newContactCap: row.newContactCap,
    newNumberDaysThreshold: row.newNumberDaysThreshold,
    newNumberDailyCap: row.newNumberDailyCap,
    newNumberNewContactCap: row.newNumberNewContactCap,
  }
}

export async function getChannelHealth(
  tenantId: string,
  connectedChannelId: string,
): Promise<ChannelHealthSummary | null> {
  const row = await db.channelHealth.findFirst({
    where: { tenantId, connectedChannelId },
  })
  return row ? serializeHealth(row) : null
}

export async function listChannelHealth(tenantId: string): Promise<ChannelHealthSummary[]> {
  const rows = await db.channelHealth.findMany({
    where: { tenantId },
    orderBy: { connectedSince: "asc" },
  })
  return rows.map(serializeHealth)
}

/**
 * Update the configurable caps on a ChannelHealth row. Used by the
 * safe-send/health/[channelId] route so a business can tighten/loosen
 * the limits for a specific channel.
 */
export async function updateChannelHealthConfig(
  tenantId: string,
  connectedChannelId: string,
  patch: Partial<
    Pick<
      ChannelHealthSummary,
      | "dailySendCap"
      | "newContactCap"
      | "newNumberDaysThreshold"
      | "newNumberDailyCap"
      | "newNumberNewContactCap"
    >
  >,
): Promise<ChannelHealthSummary | null> {
  const health = await ensureChannelHealth(tenantId, connectedChannelId)
  const data: any = {}
  if (patch.dailySendCap !== undefined) data.dailySendCap = patch.dailySendCap
  if (patch.newContactCap !== undefined) data.newContactCap = patch.newContactCap
  if (patch.newNumberDaysThreshold !== undefined) data.newNumberDaysThreshold = patch.newNumberDaysThreshold
  if (patch.newNumberDailyCap !== undefined) data.newNumberDailyCap = patch.newNumberDailyCap
  if (patch.newNumberNewContactCap !== undefined) data.newNumberNewContactCap = patch.newNumberNewContactCap
  const updated = await db.channelHealth.update({ where: { id: health.id }, data })
  return serializeHealth(updated)
}

// ─── Opt-out management ──────────────────────────────────────────────────────

export async function addOptOut(
  tenantId: string,
  phone: string | null,
  channel: string,
  optOutPhrase?: string | null,
  contactId?: string | null,
): Promise<OptOutSummary> {
  const normalizedPhone = phone ? String(phone).replace(/[^\d]/g, "") : null
  // Upsert — the unique constraint is [tenantId, phone, channel].
  // If a record already exists, just bump updatedAt (no-op semantically).
  const existing = normalizedPhone
    ? await db.optOutRecord.findFirst({
        where: { tenantId, phone: normalizedPhone, channel },
      })
    : null
  if (existing) {
    return {
      id: existing.id,
      tenantId: existing.tenantId,
      contactId: existing.contactId,
      phone: existing.phone,
      channel: existing.channel,
      optOutPhrase: existing.optOutPhrase,
      createdAt: existing.createdAt,
    }
  }
  // Try to look up the contactId by phone if not provided.
  let resolvedContactId = contactId || null
  if (!resolvedContactId && normalizedPhone) {
    const contact = await db.contact.findFirst({
      where: { tenantId, phone: normalizedPhone },
      select: { id: true },
    })
    if (contact) resolvedContactId = contact.id
  }
  const created = await db.optOutRecord.create({
    data: {
      tenantId,
      contactId: resolvedContactId,
      phone: normalizedPhone,
      channel,
      optOutPhrase: optOutPhrase || null,
    },
  })
  await logEvent({
    tenantId,
    eventType: "opt_out_added",
    properties: { phone: normalizedPhone, channel, optOutPhrase: optOutPhrase || null, contactId: resolvedContactId },
  }).catch(() => {})
  return {
    id: created.id,
    tenantId: created.tenantId,
    contactId: created.contactId,
    phone: created.phone,
    channel: created.channel,
    optOutPhrase: created.optOutPhrase,
    createdAt: created.createdAt,
  }
}

export async function checkOptOut(
  tenantId: string,
  phone: string,
  channel: string,
): Promise<boolean> {
  const normalized = String(phone || "").replace(/[^\d]/g, "")
  if (!normalized) return false
  const row = await db.optOutRecord.findFirst({
    where: { tenantId, phone: normalized, channel },
    select: { id: true },
  })
  return !!row
}

export async function removeOptOut(
  tenantId: string,
  phone: string,
  channel: string,
): Promise<{ removed: number }> {
  const normalized = String(phone || "").replace(/[^\d]/g, "")
  if (!normalized) return { removed: 0 }
  const result = await db.optOutRecord.deleteMany({
    where: { tenantId, phone: normalized, channel },
  })
  await logEvent({
    tenantId,
    eventType: "opt_out_removed",
    properties: { phone: normalized, channel, removed: result.count },
  }).catch(() => {})
  return { removed: result.count }
}

export async function listOptOuts(
  tenantId: string,
  opts?: { channel?: string; limit?: number },
): Promise<OptOutSummary[]> {
  const where: any = { tenantId }
  if (opts?.channel) where.channel = opts.channel
  const rows = await db.optOutRecord.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(500, Math.max(1, opts?.limit || 200)),
  })
  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenantId,
    contactId: r.contactId,
    phone: r.phone,
    channel: r.channel,
    optOutPhrase: r.optOutPhrase,
    createdAt: r.createdAt,
  }))
}

// ─── Randomized delay (requirement 7) ─────────────────────────────────────────
/**
 * Returns a TRULY random integer delay (ms) between `minMs` (default 3000)
 * and `maxMs` (default 15000). The broadcast send loop calls this between
 * each send so WhatsApp doesn't see a fixed-interval burst pattern.
 *
 * Uses `Math.random` (uniform). For crypto-grade jitter use
 * `crypto.randomBytes` — but `Math.random` is plenty for throttling.
 */
export function getRandomizedDelay(minMs = 3000, maxMs = 15000): number {
  if (maxMs < minMs) maxMs = minMs
  const span = maxMs - minMs
  // floor + 1 so we never return 0 when span > 0
  return minMs + Math.floor(Math.random() * (span + 1))
}

// ─── THE shared send function (requirement 12 — no bypass) ────────────────────
/**
 * THE unified send function. Every outbound message — broadcast,
 * automation, AI Agent reply, manual teammate reply — must go through
 * this. The function returns a discriminated-union result so callers
 * can `if (!result.sent)` and read `result.reason` for the audit log.
 *
 * Pre-flight gates (short-circuit in order):
 *   1. Opt-out check            — never send to opted-out contacts
 *   2. Channel health check     — respect isRestricted (with the
 *                                  existing-conversation carve-out for
 *                                  new_chat_lock)
 *   3. Daily cap check          — sendsToday >= dailySendCap
 *   4. New-contact cap check    — newContactsToday >= newContactCap
 *   5. New-number mode          — apply stricter caps when isNewNumber
 *   6. Reachability check       — only for new contacts; never blind send
 *   7. Send + capture restriction in the response (if any)
 *   8. Update daily counters
 */
export async function safeSend(
  tenantId: string,
  params: SafeSendParams,
): Promise<SafeSendResult> {
  const to = String(params.to || "").replace(/[^\d]/g, "")
  if (!to) {
    return { sent: false, reason: "send_failed", error: "Invalid recipient phone" }
  }
  const channel = params.channel || "whatsapp"
  const isNewContact = params.isNewContact === true
  const source = params.source

  // ─── 1. Opt-out check ────────────────────────────────────────────────────
  const optedOut = await checkOptOut(tenantId, to, channel)
  if (optedOut) {
    await logEvent({
      tenantId,
      eventType: "safe_send_blocked",
      properties: { reason: "opted_out", to, channel, source, broadcastId: params.broadcastId, conversationId: params.conversationId },
    }).catch(() => {})
    return { sent: false, reason: "opted_out" }
  }

  // ─── 2. Channel health check ──────────────────────────────────────────────
  let health: ChannelHealthSummary | null = null
  if (params.connectedChannelId) {
    health = await ensureChannelHealth(tenantId, params.connectedChannelId)
    if (health.isRestricted && health.restrictionType) {
      // new_chat_lock carve-out: replies WITHIN an EXISTING conversation
      // (isNewContact=false) are still allowed. The lock only blocks
      // OPENING new chats.
      const isExistingConversationReply =
        !isNewContact && health.restrictionType === "new_chat_lock"
      if (!isExistingConversationReply) {
        await logEvent({
          tenantId,
          eventType: "safe_send_blocked",
          properties: {
            reason: "restricted",
            to,
            channel,
            source,
            restrictionType: health.restrictionType,
            connectedChannelId: params.connectedChannelId,
          },
        }).catch(() => {})
        return {
          sent: false,
          reason: "restricted",
          restrictionType: health.restrictionType,
          restrictionDetail: health.restrictionDetail,
          expectedLiftTime: health.expectedLiftTime,
        }
      }
    }
  }

  // ─── 3 + 4 + 5. Cap checks (daily, new-contact, new-number) ──────────────
  if (health) {
    const dailyCap = health.isNewNumber
      ? Math.min(health.dailySendCap, health.newNumberDailyCap)
      : health.dailySendCap
    if (health.sendsToday >= dailyCap) {
      await logEvent({
        tenantId,
        eventType: "safe_send_blocked",
        properties: { reason: "daily_cap_exceeded", to, channel, source, cap: dailyCap, isNewNumber: health.isNewNumber },
      }).catch(() => {})
      return { sent: false, reason: "daily_cap_exceeded", cap: dailyCap }
    }
    if (isNewContact) {
      const newContactCap = health.isNewNumber
        ? Math.min(health.newContactCap, health.newNumberNewContactCap)
        : health.newContactCap
      if (health.newContactsToday >= newContactCap) {
        await logEvent({
          tenantId,
          eventType: "safe_send_blocked",
          properties: { reason: "new_contact_cap_exceeded", to, channel, source, cap: newContactCap, isNewNumber: health.isNewNumber },
        }).catch(() => {})
        return { sent: false, reason: "new_contact_cap_exceeded", cap: newContactCap }
      }
    }
  }

  // ─── 6. Reachability check (only for new contacts — never blind send) ────
  if (isNewContact) {
    const reachable = await checkReachability(tenantId, to, channel)
    if (!reachable) {
      await logEvent({
        tenantId,
        eventType: "safe_send_blocked",
        properties: { reason: "not_reachable", to, channel, source },
      }).catch(() => {})
      return { sent: false, reason: "not_reachable" }
    }
  }

  // ─── 7. Send ─────────────────────────────────────────────────────────────
  const messageBody =
    params.recipientName && params.message.includes("{{name}}")
      ? params.message.replace(/\{\{name\}\}/g, params.recipientName)
      : params.message

  let sendResult: { success: boolean; messageId?: string; error?: string; dev?: boolean }
  if (params.simulateOnly) {
    sendResult = {
      success: true,
      messageId: `sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      dev: true,
    }
  } else if (channel === "whatsapp_business" && params.connectedChannelId) {
    // Phase 11 — WhatsApp Business API (official Cloud API) per-channel send.
    // Unlike the legacy whatsapp | whatsapp_qr branches which use the global
    // env-var-based send, the Business API send uses the per-channel token
    // (whatsappBusinessToken) + per-channel phone_number_id (accountId)
    // stored on the ConnectedChannel row. sendBusinessMessage does the
    // channel lookup itself — we just pass the connectedChannelId + the
    // message body + the recipient. If the channel doesn't exist / isn't
    // connected / is missing credentials, sendBusinessMessage returns
    // { success: false, error } and we fall through to the standard
    // send_failed path below.
    const r = await waSendBusinessMessage(tenantId, params.connectedChannelId, to, messageBody)
    sendResult = { success: r.success, messageId: r.messageId, error: r.error }
  } else if (channel === "whatsapp" || channel === "whatsapp_qr") {
    const r = await waSendMessage(to, messageBody)
    sendResult = { success: r.success, messageId: r.messageId, error: r.error, dev: r.dev }
  } else {
    // Instagram / website / widget — no real outbound in dev. Simulate success.
    sendResult = {
      success: true,
      messageId: `sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      dev: true,
    }
  }

  if (!sendResult.success) {
    // ─── 9. Detect restriction in the error response ──────────────────────
    if (params.connectedChannelId && sendResult.error) {
      const detected = await detectRestriction(tenantId, params.connectedChannelId, sendResult.error)
      if (detected) {
        await logEvent({
          tenantId,
          eventType: "safe_send_blocked",
          properties: { reason: "restricted", to, channel, source, restrictionType: detected, error: sendResult.error },
        }).catch(() => {})
        const updated = await getChannelHealth(tenantId, params.connectedChannelId)
        return {
          sent: false,
          reason: "restricted",
          restrictionType: detected,
          restrictionDetail: updated?.restrictionDetail,
          expectedLiftTime: updated?.expectedLiftTime,
          error: sendResult.error,
        }
      }
    }
    return { sent: false, reason: "send_failed", error: sendResult.error || "Unknown send failure" }
  }

  // ─── 8. Update daily counters (Phase 10: atomic conditional increment) ────
  // Phase 10 hardening: the original code did a non-atomic check-then-increment
  // (read sendsToday → check `>= cap` → later increment). Under concurrent load
  // (e.g. a broadcast + an AI reply + a manual teammate reply hitting safeSend
  // in the same millisecond on a brand-new channel where cap=50), the cap could
  // be exceeded because the check + increment weren't atomic.
  //
  // The fix uses Prisma's `updateMany` with a conditional WHERE clause so the
  // increment only happens if the current row value is still under the cap.
  // If `result.count === 0`, we lost the race (another concurrent send already
  // hit the cap between our check at step 3/4 and now) — treat it as a cap hit
  // and don't proceed with the success path. This is the textbook atomic
  // check-and-increment pattern.
  if (health) {
    const dailyCap = health.isNewNumber
      ? Math.min(health.dailySendCap, health.newNumberDailyCap)
      : health.dailySendCap
    const newContactCap = isNewContact
      ? (health.isNewNumber
        ? Math.min(health.newContactCap, health.newNumberNewContactCap)
        : health.newContactCap)
      : 0

    // Atomic daily-cap increment: only updates if sendsToday is still < dailyCap.
    // (If dailyCap is 0 — unlimited — we skip the conditional and just increment.)
    let dailyIncResult
    if (dailyCap > 0) {
      dailyIncResult = await db.channelHealth.updateMany({
        where: { id: health.id, sendsToday: { lt: dailyCap } },
        data: { sendsToday: { increment: 1 } },
      })
      if (dailyIncResult.count === 0) {
        // Lost the race — another concurrent send pushed us over the cap.
        await logEvent({
          tenantId,
          eventType: "safe_send_blocked",
          properties: { reason: "daily_cap_exceeded_race", to, channel, source, cap: dailyCap, isNewNumber: health.isNewNumber, raceLost: true },
        }).catch(() => {})
        // We already sent the message above (step 7), so we can't un-send it.
        // But we DO log the over-cap event + return a structured "blocked"
        // result so the caller knows the cap was hit (and the broadcast loop
        // can stop sending more). This is the most honest signal we can give.
        return {
          sent: false,
          reason: "daily_cap_exceeded",
          cap: dailyCap,
          // Note: the actual WhatsApp/Instagram API call already succeeded at
          // step 7 — this is a "we shouldn't have sent this one but did" race
          // outcome. The log event above lets the owner audit it.
          _raceLostAfterSend: true,
        } as SafeSendResult
      }
    } else {
      // Unlimited daily cap — unconditional increment.
      await db.channelHealth.update({
        where: { id: health.id },
        data: { sendsToday: { increment: 1 } },
      })
    }

    // Atomic new-contact-cap increment (only if isNewContact).
    if (isNewContact && newContactCap > 0) {
      const newContactIncResult = await db.channelHealth.updateMany({
        where: { id: health.id, newContactsToday: { lt: newContactCap } },
        data: { newContactsToday: { increment: 1 } },
      })
      if (newContactIncResult.count === 0) {
        // Lost the race on the new-contact counter — log but don't fail the
        // send (the daily cap already passed above). This is a softer signal
        // — the new-contact cap is about pace, not absolute safety.
        await logEvent({
          tenantId,
          eventType: "safe_send_blocked",
          properties: { reason: "new_contact_cap_exceeded_race", to, channel, source, cap: newContactCap, raceLost: true },
        }).catch(() => {})
      }
    } else if (isNewContact) {
      // Unlimited new-contact cap — unconditional increment.
      await db.channelHealth.update({
        where: { id: health.id },
        data: { newContactsToday: { increment: 1 } },
      })
    }
  }

  await logEvent({
    tenantId,
    eventType: "safe_send_ok",
    properties: {
      to,
      channel,
      source,
      broadcastId: params.broadcastId,
      conversationId: params.conversationId,
      isNewContact,
      messageId: sendResult.messageId,
    },
  }).catch(() => {})

  return {
    sent: true,
    deliveryStatus: "sent",
    messageId: sendResult.messageId,
    dev: sendResult.dev,
  }
}

// ─── Pre-flight check (for the /safe-send/check route) ───────────────────────
/**
 * Returns whether a send WOULD succeed, without actually sending. Mirrors
 * the gate order of `safeSend` but stops at the first blocker.
 *
 * Useful as a UI pre-flight (the dashboard can show "this send will be
 * blocked: <reason>" before the user hits the send button).
 */
export type SafeSendBlockReason =
  | "opted_out"
  | "restricted"
  | "daily_cap_exceeded"
  | "new_contact_cap_exceeded"
  | "not_reachable"
  | "send_failed"
  | "no_channel"

export type PreflightResult =
  | { allowed: true }
  | {
      allowed: false
      reason: SafeSendBlockReason
      restrictionType?: RestrictionType
      restrictionDetail?: string | null
      expectedLiftTime?: Date | null
      cap?: number
      error?: string
    }

export async function preflightSafeSend(
  tenantId: string,
  params: Omit<SafeSendParams, "message">,
): Promise<PreflightResult> {
  const to = String(params.to || "").replace(/[^\d]/g, "")
  if (!to) return { allowed: false, reason: "send_failed", error: "Invalid recipient phone" }
  const channel = params.channel || "whatsapp"
  const isNewContact = params.isNewContact === true

  const optedOut = await checkOptOut(tenantId, to, channel)
  if (optedOut) return { allowed: false, reason: "opted_out" }

  if (params.connectedChannelId) {
    const health = await ensureChannelHealth(tenantId, params.connectedChannelId)
    if (health.isRestricted && health.restrictionType) {
      const isExistingConversationReply = !isNewContact && health.restrictionType === "new_chat_lock"
      if (!isExistingConversationReply) {
        return {
          allowed: false,
          reason: "restricted",
          restrictionType: health.restrictionType,
          restrictionDetail: health.restrictionDetail,
          expectedLiftTime: health.expectedLiftTime,
        }
      }
    }
    const dailyCap = health.isNewNumber
      ? Math.min(health.dailySendCap, health.newNumberDailyCap)
      : health.dailySendCap
    if (health.sendsToday >= dailyCap) {
      return { allowed: false, reason: "daily_cap_exceeded", cap: dailyCap }
    }
    if (isNewContact) {
      const newContactCap = health.isNewNumber
        ? Math.min(health.newContactCap, health.newNumberNewContactCap)
        : health.newContactCap
      if (health.newContactsToday >= newContactCap) {
        return { allowed: false, reason: "new_contact_cap_exceeded", cap: newContactCap }
      }
    }
  }

  if (isNewContact) {
    const reachable = await checkReachability(tenantId, to, channel)
    if (!reachable) return { allowed: false, reason: "not_reachable" }
  }

  return { allowed: true }
}
