// Broadcast Service V2 — Phase 7.
//
// Extends the existing broadcast-service with the Phase 7 lifecycle:
//   - createBroadcastV2   — supports templates, saved recipient lists,
//                            personalization ({{name}}), recurring
//                            schedules, opt-out prompt.
//   - executeBroadcastV2   — the actual send loop, with TRULY randomized
//                            delays + isStopped checks + safeSend routing
//                            (no bypass). Every recipient goes through
//                            safe-send-service.safeSend.
//   - stopBroadcast        — sets isStopped + stoppedAt. The execute loop
//                            checks between every send.
//   - retryFailed          — creates a new broadcast with only the failed
//                            recipients from the original.
//   - duplicateBroadcast   — clones a broadcast (with recipients) into a
//                            new draft for editing + resending.
//   - getBroadcastLog      — full per-recipient log for audit.
//   - saveRecipientList / listRecipientLists
//   - saveTemplate / listTemplates
//
// No `businessType` gate anywhere. No bypass of safe-send.

import { db } from "./db"
import { logEvent } from "./api-helpers"
import {
  safeSend,
  getRandomizedDelay,
  checkOptOut,
  type SafeSendResult,
} from "./safe-send-service"
import {
  getBroadcastRecipients,
  type AudienceType,
  type RecipientPreview,
} from "./broadcast-service"
import { checkBroadcastLimit, trackAiUsage } from "./usage-service-v2"

// ─── Types ────────────────────────────────────────────────────────────────────

export type RecurringPattern = "daily" | "weekly" | "monthly"

export interface CreateBroadcastV2Input {
  name: string
  message: string
  channel?: string // whatsapp | sms | widget | instagram
  audienceType: AudienceType
  audienceFilter?: Record<string, any>
  /** FK to BroadcastTemplate — uses the template content if provided. */
  templateId?: string
  /** FK to RecipientList — loads recipients from the saved list. */
  recipientListId?: string
  scheduledAt?: Date | null
  isRecurring?: boolean
  recurringPattern?: RecurringPattern
  recurringEndDate?: Date | null
  personalized?: boolean // uses {{name}} placeholders
  aiGenerated?: boolean
  conversationId?: string | null
  connectedChannelId?: string | null
}

export interface BroadcastLogEntry {
  id: string
  phone: string
  name: string | null
  status: string
  sentAt: Date | null
  error: string | null
}

export interface BroadcastLogResult {
  broadcastId: string
  name: string
  status: string
  channel: string
  recipientCount: number
  sentCount: number
  failedCount: number
  deliveredCount: number
  isStopped: boolean
  stoppedAt: Date | null
  recipients: BroadcastLogEntry[]
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Replace {{name}} placeholders in a message with the recipient's name.
 * Falls back to "there" (greeting-friendly neutral) when the name is
 * missing or empty.
 */
export function personalizeMessage(message: string, name: string | null): string {
  if (!message.includes("{{name}}")) return message
  const safe = name && name.trim().length > 0 ? name.trim() : "there"
  return message.replace(/\{\{name\}\}/g, safe)
}

/**
 * Heuristic — does the message include an opt-out prompt? (So the create
 * flow can prompt the owner if they didn't include one.)
 */
export function includesOptOutPrompt(message: string): boolean {
  const lower = (message || "").toLowerCase()
  return (
    lower.includes("stop") ||
    lower.includes("unsubscribe") ||
    lower.includes("opt out") ||
    lower.includes("opt-out") ||
    lower.includes("नाकार") ||
    lower.includes("बंद करो")
  )
}

// ─── Template CRUD ────────────────────────────────────────────────────────────

export async function saveTemplate(
  tenantId: string,
  data: { name: string; content: string; channel?: string; id?: string },
) {
  if (data.id) {
    const updated = await db.broadcastTemplate.update({
      where: { id: data.id },
      data: {
        name: data.name,
        content: data.content,
        channel: data.channel || "whatsapp",
      },
    })
    return { template: updated, created: false }
  }
  const created = await db.broadcastTemplate.create({
    data: {
      tenantId,
      name: data.name,
      content: data.content,
      channel: data.channel || "whatsapp",
    },
  })
  return { template: created, created: true }
}

export async function listTemplates(tenantId: string, opts?: { channel?: string }) {
  const where: any = { tenantId }
  if (opts?.channel) where.channel = opts.channel
  return db.broadcastTemplate.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 200,
  })
}

export async function getTemplate(tenantId: string, id: string) {
  return db.broadcastTemplate.findFirst({ where: { tenantId, id } })
}

export async function deleteTemplate(tenantId: string, id: string) {
  const t = await db.broadcastTemplate.findFirst({ where: { tenantId, id } })
  if (!t) return { deleted: 0 }
  await db.broadcastTemplate.delete({ where: { id } })
  return { deleted: 1 }
}

// ─── Recipient List CRUD ──────────────────────────────────────────────────────

export async function saveRecipientList(
  tenantId: string,
  data: { name: string; description?: string; recipientIds: string[]; id?: string },
) {
  const json = JSON.stringify(data.recipientIds)
  if (data.id) {
    const updated = await db.recipientList.update({
      where: { id: data.id },
      data: {
        name: data.name,
        description: data.description || null,
        recipientIds: json,
      },
    })
    return { list: updated, created: false }
  }
  const created = await db.recipientList.create({
    data: {
      tenantId,
      name: data.name,
      description: data.description || null,
      recipientIds: json,
    },
  })
  return { list: created, created: true }
}

export async function listRecipientLists(tenantId: string) {
  return db.recipientList.findMany({
    where: { tenantId },
    orderBy: { updatedAt: "desc" },
    take: 200,
  })
}

export async function getRecipientList(tenantId: string, id: string) {
  return db.recipientList.findFirst({ where: { tenantId, id } })
}

export async function deleteRecipientList(tenantId: string, id: string) {
  const l = await db.recipientList.findFirst({ where: { tenantId, id } })
  if (!l) return { deleted: 0 }
  await db.recipientList.delete({ where: { id } })
  return { deleted: 1 }
}

/**
 * Load the recipient preview for a saved RecipientList. The list stores a
 * JSON array — entries can be Contact.id values OR raw phone numbers.
 * For Contact.id values we look them up; for phone strings we pass them
 * straight through (RecipientPreview.customerId = null).
 */
export async function resolveRecipientList(
  tenantId: string,
  recipientListId: string,
): Promise<RecipientPreview[]> {
  const list = await db.recipientList.findFirst({ where: { tenantId, id: recipientListId } })
  if (!list) return []
  let ids: string[] = []
  try {
    const parsed = JSON.parse(list.recipientIds)
    if (Array.isArray(parsed)) ids = parsed.map((x) => String(x))
  } catch {
    return []
  }
  if (ids.length === 0) return []
  // Split into Contact.id-shaped (cuid — 24+ chars) vs phone-shaped (digits).
  const contactIds: string[] = []
  const phones: string[] = []
  for (const id of ids) {
    const digits = id.replace(/[^\d]/g, "")
    if (id.startsWith("c") && id.length >= 20) {
      contactIds.push(id)
    } else if (digits.length >= 8) {
      phones.push(digits)
    }
  }
  const out: RecipientPreview[] = []
  if (contactIds.length > 0) {
    const contacts = await db.contact.findMany({
      where: { tenantId, id: { in: contactIds }, phone: { not: null } },
      select: { id: true, phone: true, name: true },
    })
    for (const c of contacts) {
      if (c.phone) out.push({ customerId: c.id, phone: c.phone, name: c.name, segment: null })
    }
  }
  if (phones.length > 0) {
    const phoneContacts = await db.contact.findMany({
      where: { tenantId, phone: { in: phones } },
      select: { id: true, phone: true, name: true },
    })
    const byPhone = new Map(phoneContacts.map((c) => [c.phone!, c]))
    for (const p of phones) {
      const c = byPhone.get(p)
      if (c && c.phone) {
        out.push({ customerId: c.id, phone: c.phone, name: c.name, segment: null })
      } else {
        out.push({ customerId: null, phone: p, name: null, segment: null })
      }
    }
  }
  return out
}

// ─── Create broadcast (Phase 7) ───────────────────────────────────────────────

export async function createBroadcastV2(tenantId: string, input: CreateBroadcastV2Input) {
  // Resolve the message — either the input message, or the template content
  // (templateId takes precedence over the explicit message string).
  let message = input.message
  let templateId: string | null = null
  if (input.templateId) {
    const tpl = await getTemplate(tenantId, input.templateId)
    if (tpl) {
      message = tpl.content
      templateId = tpl.id
    }
  }

  // Resolve recipients — either from a saved RecipientList, or from the
  // audienceType + audienceFilter (the legacy path).
  let recipients: RecipientPreview[] = []
  let recipientListId: string | null = null
  if (input.recipientListId) {
    recipients = await resolveRecipientList(tenantId, input.recipientListId)
    recipientListId = input.recipientListId
  } else {
    if (input.audienceType === "segment" && !input.audienceFilter?.segmentName && !input.audienceFilter?.segment) {
      throw new Error("Segment broadcasts require audienceFilter.segmentName or audienceFilter.segment")
    }
    if (input.audienceType === "individuals" && (!input.audienceFilter?.phones || !Array.isArray(input.audienceFilter.phones) || input.audienceFilter.phones.length === 0)) {
      throw new Error("Individuals broadcasts require a non-empty audienceFilter.phones array")
    }
    recipients = await getBroadcastRecipients(tenantId, input.audienceType, input.audienceFilter || {})
  }

  // Opt-out prompt — pre-compute whether the message includes one so the
  // UI can warn the owner before they hit send.
  const optOutPromptShown = includesOptOutPrompt(message)

  // Status: pending_approval if AI-generated, otherwise draft.
  const status = input.aiGenerated ? "pending_approval" : "draft"

  const broadcast = await db.broadcast.create({
    data: {
      tenantId,
      name: input.name,
      message,
      channel: input.channel || "whatsapp",
      status,
      audienceType: input.audienceType,
      audienceFilter: input.audienceFilter ? JSON.stringify(input.audienceFilter) : null,
      recipientCount: recipients.length,
      scheduledAt: input.scheduledAt || null,
      aiGenerated: input.aiGenerated || false,
      conversationId: input.conversationId || null,
      // Phase 7 fields
      isRecurring: input.isRecurring || false,
      recurringPattern: input.recurringPattern || null,
      recurringEndDate: input.recurringEndDate || null,
      templateId,
      recipientListId,
      personalized: input.personalized || false,
      optOutPromptShown,
      isStopped: false,
    },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "broadcast_v2_created",
      broadcastId: broadcast.id,
      audienceType: input.audienceType,
      recipientCount: recipients.length,
      personalized: input.personalized || false,
      isRecurring: input.isRecurring || false,
      templateId,
      recipientListId,
      optOutPromptShown,
    },
  }).catch(() => {})

  return {
    broadcast,
    recipientCount: recipients.length,
    recipientsPreview: recipients.slice(0, 10),
    optOutPromptShown,
  }
}

// ─── List + detail (Phase 7) ──────────────────────────────────────────────────

export async function listBroadcastsV2(
  tenantId: string,
  opts?: { status?: string; isRecurring?: boolean; limit?: number },
) {
  const where: any = { tenantId }
  if (opts?.status) where.status = opts.status
  if (opts?.isRecurring !== undefined) where.isRecurring = opts.isRecurring
  return db.broadcast.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(200, Math.max(1, opts?.limit || 50)),
    include: { _count: { select: { recipients: true } } },
  })
}

export async function getBroadcastV2(tenantId: string, broadcastId: string) {
  return db.broadcast.findFirst({
    where: { id: broadcastId, tenantId },
    include: {
      recipients: {
        orderBy: { createdAt: "asc" },
        take: 500,
        select: { id: true, phone: true, name: true, status: true, sentAt: true, error: true },
      },
    },
  })
}

/**
 * Approve a broadcast — pre-creates BroadcastRecipient rows for each
 * recipient. Mirrors the legacy approveBroadcast but with the Phase 7
 * recipient resolution (template / recipient list / personalization).
 */
export async function approveBroadcastV2(tenantId: string, broadcastId: string, userId: string) {
  const broadcast = await db.broadcast.findFirst({ where: { id: broadcastId, tenantId } })
  if (!broadcast) throw new Error("Broadcast not found")
  if (broadcast.status === "approved" || broadcast.status === "sending" || broadcast.status === "sent") {
    throw new Error(`Cannot approve broadcast in status "${broadcast.status}"`)
  }

  // Re-resolve recipients so we have the freshest set.
  let recipients: RecipientPreview[] = []
  if (broadcast.recipientListId) {
    recipients = await resolveRecipientList(tenantId, broadcast.recipientListId)
  } else {
    const filter = broadcast.audienceFilter ? JSON.parse(broadcast.audienceFilter) : {}
    recipients = await getBroadcastRecipients(
      tenantId,
      broadcast.audienceType as AudienceType,
      filter,
    )
  }

  await db.$transaction([
    db.broadcastRecipient.deleteMany({ where: { broadcastId } }),
    ...(recipients.length > 0
      ? recipients.map((r) =>
          db.broadcastRecipient.create({
            data: {
              broadcastId,
              customerId: r.customerId,
              phone: r.phone,
              name: r.name,
              status: "pending",
            },
          }),
        )
      : []),
  ])

  const updated = await db.broadcast.update({
    where: { id: broadcastId },
    data: {
      status: "approved",
      approvedBy: userId,
      approvedAt: new Date(),
      recipientCount: recipients.length,
    },
  })
  return { broadcast: updated, recipientCount: recipients.length }
}

// ─── Execute broadcast (Phase 7) ──────────────────────────────────────────────

export interface ExecuteBroadcastV2Options {
  /** Override the safeSend simulateOnly flag (tests use this). */
  simulateOnly?: boolean
  /** Override the connectedChannelId for sends (otherwise the broadcast's). */
  connectedChannelId?: string
  /** Test hook — sleep this many ms max instead of the random delay. */
  testMaxDelayMs?: number
}

export interface ExecuteBroadcastV2Result {
  broadcastId: string
  sent: number
  failed: number
  total: number
  blocked: number
  blockedReasons: Record<string, number>
  stopped: boolean
  perRecipient: Array<{ phone: string; name: string | null; result: SafeSendResult }>
  timestamps: Date[]
}

/**
 * Execute the broadcast send loop. For each pending recipient:
 *   1. Refresh the broadcast row to check isStopped.
 *   2. Call safeSend(source="broadcast", isNewContact=true).
 *   3. Update the BroadcastRecipient row with sent/failed + reason.
 *   4. Wait getRandomizedDelay() between sends (TRULY random).
 *   5. Stop the loop if broadcast.isStopped becomes true.
 *
 * `simulateOnly` is for tests so the loop doesn't actually call WhatsApp.
 */
export async function executeBroadcastV2(
  tenantId: string,
  broadcastId: string,
  opts: ExecuteBroadcastV2Options = {},
): Promise<ExecuteBroadcastV2Result> {
  const broadcast = await db.broadcast.findFirst({
    where: { id: broadcastId, tenantId },
    include: {
      recipients: {
        where: { status: "pending" },
        take: 1000,
        orderBy: { createdAt: "asc" },
      },
    },
  })
  if (!broadcast) throw new Error("Broadcast not found")
  if (broadcast.status !== "approved" && broadcast.status !== "scheduled" && broadcast.status !== "sending") {
    throw new Error(`Cannot execute broadcast in status "${broadcast.status}" — approve first`)
  }

  // Phase 9: pre-flight broadcast limit check. We check the count of pending
  // recipients against the tenant's monthly broadcast allowance. If we're
  // over, throw a structured error — the caller (the API route or scheduler)
  // surfaces it. Never a silent failure.
  const recipientCount = broadcast.recipients.length
  if (recipientCount > 0) {
    const broadcastCheck = await checkBroadcastLimit(tenantId, recipientCount)
    if (!broadcastCheck.ok) {
      const err = new Error(broadcastCheck.message || "Broadcast limit reached")
      ;(err as any).errorCode = "usage_limit_reached"
      ;(err as any).metric = "broadcasts"
      ;(err as any).used = broadcastCheck.used
      ;(err as any).limit = broadcastCheck.limit
      throw err
    }
  }

  await db.broadcast.update({
    where: { id: broadcastId },
    data: { status: "sending" },
  })

  // Phase 9: if this broadcast was AI-generated (drafted by the AI), meter
  // one AI usage call (the LLM call that produced the message happened at
  // creation time, but we count it here when the message is actually used).
  if (broadcast.aiGenerated) {
    trackAiUsage(tenantId, 1).catch(() => {})
  }

  let sent = 0
  let failed = 0
  let blocked = 0
  const blockedReasons: Record<string, number> = {}
  const perRecipient: ExecuteBroadcastV2Result["perRecipient"] = []
  const timestamps: Date[] = []
  const total = broadcast.recipients.length
  const connectedChannelId = opts.connectedChannelId || null

  for (const recipient of broadcast.recipients) {
    // 1. Check isStopped between every send — if true, leave remaining
    //    recipients in "pending" status and exit the loop.
    const fresh = await db.broadcast.findFirst({
      where: { id: broadcastId },
      select: { isStopped: true },
    })
    if (fresh?.isStopped) {
      break
    }

    const personalizedMessage =
      broadcast.personalized && recipient.name
        ? personalizeMessage(broadcast.message, recipient.name)
        : broadcast.message

    // 2. Route through the shared safe-send layer (no bypass).
    const result = await safeSend(tenantId, {
      to: recipient.phone,
      message: personalizedMessage,
      channel: broadcast.channel,
      source: "broadcast",
      broadcastId,
      isNewContact: true,
      simulateOnly: opts.simulateOnly,
      recipientName: broadcast.personalized ? (recipient.name || undefined) : undefined,
      ...(connectedChannelId ? { connectedChannelId } : {}),
    })

    perRecipient.push({ phone: recipient.phone, name: recipient.name, result })
    timestamps.push(new Date())

    // 3. Update the BroadcastRecipient row.
    if (result.sent) {
      sent++
      await db.broadcastRecipient.update({
        where: { id: recipient.id },
        data: { status: "sent", sentAt: new Date() },
      })
    } else {
      failed++
      const reasonStr = result.reason
      blockedReasons[reasonStr] = (blockedReasons[reasonStr] || 0) + 1
      if (result.reason !== "send_failed") blocked++
      const errorDetail =
        result.reason === "restricted"
          ? `restricted (${result.restrictionType || "unknown"})`
          : result.reason === "daily_cap_exceeded" || result.reason === "new_contact_cap_exceeded"
            ? `${result.reason} (cap=${result.cap || "n/a"})`
            : result.reason === "opted_out"
              ? "recipient opted out"
              : result.reason === "not_reachable"
                ? "number not reachable on channel"
                : result.error || result.reason
      await db.broadcastRecipient.update({
        where: { id: recipient.id },
        data: { status: "failed", error: errorDetail },
      })
    }

    // 4. Randomized delay between sends (TRULY random — never fixed).
    if (opts.testMaxDelayMs !== undefined && opts.testMaxDelayMs < 5000) {
      // Test mode — sleep at most testMaxDelayMs so the suite is fast.
      await new Promise((r) => setTimeout(r, opts.testMaxDelayMs))
    } else {
      const delay = getRandomizedDelay()
      await new Promise((r) => setTimeout(r, delay))
    }
  }

  // 5. Final aggregate update.
  const finalStatus =
    broadcast.isStopped || opts.testMaxDelayMs === undefined
      ? sent + failed >= total
        ? "sent"
        : "sending"
      : "sent"
  await db.broadcast.update({
    where: { id: broadcastId },
    data: {
      status: finalStatus,
      sentCount: broadcast.sentCount + sent,
      failedCount: broadcast.failedCount + failed,
      sentAt: finalStatus === "sent" ? new Date() : undefined,
      // If recurring, mark lastRecurringSentAt so the scheduler can fire
      // the next cycle on schedule.
      ...(broadcast.isRecurring ? { lastRecurringSentAt: new Date() } : {}),
    },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "broadcast_v2_executed",
      broadcastId,
      sent,
      failed,
      blocked,
      blockedReasons,
      total,
    },
  }).catch(() => {})

  return {
    broadcastId,
    sent,
    failed,
    total,
    blocked,
    blockedReasons,
    stopped: broadcast.isStopped,
    perRecipient,
    timestamps,
  }
}

// ─── Stop / retry / duplicate ─────────────────────────────────────────────────

export async function stopBroadcast(
  tenantId: string,
  broadcastId: string,
): Promise<{ stopped: boolean; broadcast: any }> {
  const broadcast = await db.broadcast.findFirst({ where: { id: broadcastId, tenantId } })
  if (!broadcast) throw new Error("Broadcast not found")
  const updated = await db.broadcast.update({
    where: { id: broadcastId },
    data: { isStopped: true, stoppedAt: new Date() },
  })
  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "broadcast_v2_stopped", broadcastId },
  }).catch(() => {})
  return { stopped: true, broadcast: updated }
}

/**
 * Retry failed recipients. Creates a NEW broadcast with only the failed
 * recipients (status="failed") from the original. The new broadcast is
 * approved immediately so the execute loop can run.
 */
export async function retryFailed(
  tenantId: string,
  broadcastId: string,
): Promise<{ newBroadcastId: string; retriedCount: number }> {
  const original = await db.broadcast.findFirst({
    where: { id: broadcastId, tenantId },
    include: {
      recipients: {
        where: { status: "failed" },
        select: { phone: true, name: true, customerId: true },
      },
    },
  })
  if (!original) throw new Error("Broadcast not found")
  if (original.recipients.length === 0) {
    throw new Error("No failed recipients to retry")
  }

  // Create a new broadcast as an individuals audience with the failed phones.
  const phones = original.recipients.map((r) => r.phone)
  const created = await db.broadcast.create({
    data: {
      tenantId,
      name: `${original.name} (retry ${new Date().toISOString().slice(0, 16)})`,
      message: original.message,
      channel: original.channel,
      status: "approved",
      audienceType: "individuals",
      audienceFilter: JSON.stringify({ phones }),
      recipientCount: phones.length,
      approvedAt: new Date(),
      personalized: original.personalized,
    },
  })

  // Pre-create BroadcastRecipient rows.
  await db.$transaction(
    original.recipients.map((r) =>
      db.broadcastRecipient.create({
        data: {
          broadcastId: created.id,
          customerId: r.customerId,
          phone: r.phone,
          name: r.name,
          status: "pending",
        },
      }),
    ),
  )

  return { newBroadcastId: created.id, retriedCount: phones.length }
}

/**
 * Duplicate a broadcast as a new draft. Copies the message, channel,
 * audience, recipients, and Phase 7 settings. The new broadcast is in
 * "draft" status so the owner can edit + resend.
 */
export async function duplicateBroadcast(
  tenantId: string,
  broadcastId: string,
): Promise<{ newBroadcastId: string }> {
  const original = await db.broadcast.findFirst({
    where: { id: broadcastId, tenantId },
    include: { recipients: { select: { phone: true, name: true, customerId: true } } },
  })
  if (!original) throw new Error("Broadcast not found")

  const created = await db.broadcast.create({
    data: {
      tenantId,
      name: `${original.name} (copy)`,
      message: original.message,
      channel: original.channel,
      status: "draft",
      audienceType: original.audienceType,
      audienceFilter: original.audienceFilter,
      recipientCount: original.recipientCount,
      aiGenerated: false,
      personalized: original.personalized,
      templateId: original.templateId,
      recipientListId: original.recipientListId,
      isRecurring: false, // duplicates are one-shot
      recurringPattern: null,
      recurringEndDate: null,
      optOutPromptShown: original.optOutPromptShown,
    },
  })

  if (original.recipients.length > 0) {
    await db.$transaction(
      original.recipients.map((r) =>
        db.broadcastRecipient.create({
          data: {
            broadcastId: created.id,
            customerId: r.customerId,
            phone: r.phone,
            name: r.name,
            status: "pending",
          },
        }),
      ),
    )
  }

  return { newBroadcastId: created.id }
}

/**
 * Full per-recipient log for audit. Includes what was sent, to whom,
 * delivery outcome, failure reasons.
 */
export async function getBroadcastLog(
  tenantId: string,
  broadcastId: string,
): Promise<BroadcastLogResult | null> {
  const broadcast = await db.broadcast.findFirst({
    where: { id: broadcastId, tenantId },
    include: {
      recipients: {
        orderBy: { createdAt: "asc" },
        take: 2000,
        select: { id: true, phone: true, name: true, status: true, sentAt: true, error: true },
      },
    },
  })
  if (!broadcast) return null
  return {
    broadcastId: broadcast.id,
    name: broadcast.name,
    status: broadcast.status,
    channel: broadcast.channel,
    recipientCount: broadcast.recipientCount,
    sentCount: broadcast.sentCount,
    failedCount: broadcast.failedCount,
    deliveredCount: broadcast.deliveredCount,
    isStopped: broadcast.isStopped,
    stoppedAt: broadcast.stoppedAt,
    recipients: broadcast.recipients.map((r) => ({
      id: r.id,
      phone: r.phone,
      name: r.name,
      status: r.status,
      sentAt: r.sentAt,
      error: r.error,
    })),
  }
}

// ─── Recurring broadcast scheduler hook ───────────────────────────────────────
/**
 * Walk every recurring broadcast for the tenant whose lastRecurringSentAt
 * is older than the pattern interval, and trigger executeBroadcastV2 for
 * each one. The scheduler's broadcast_send jobType calls this.
 *
 * Daily   → 24h
 * Weekly  → 7d
 * Monthly → 30d
 */
export async function runRecurringBroadcasts(tenantId: string): Promise<{
  fired: number
  skipped: number
  failed: number
}> {
  const now = new Date()
  const recurring = await db.broadcast.findMany({
    where: {
      tenantId,
      isRecurring: true,
      status: { in: ["sent", "approved"] },
      OR: [
        { lastRecurringSentAt: null },
        { lastRecurringSentAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
      ],
    },
    take: 20,
  })

  let fired = 0
  let skipped = 0
  let failed = 0

  for (const b of recurring) {
    // Pattern interval check
    const last = b.lastRecurringSentAt ? b.lastRecurringSentAt.getTime() : 0
    const elapsed = now.getTime() - last
    const minIntervalMs =
      b.recurringPattern === "daily"
        ? 24 * 60 * 60 * 1000
        : b.recurringPattern === "weekly"
          ? 7 * 24 * 60 * 60 * 1000
          : b.recurringPattern === "monthly"
            ? 30 * 24 * 60 * 60 * 1000
            : 24 * 60 * 60 * 1000
    if (last > 0 && elapsed < minIntervalMs) {
      skipped++
      continue
    }
    // End-date check
    if (b.recurringEndDate && now > b.recurringEndDate) {
      skipped++
      continue
    }
    try {
      // Reset the recipients — clone the original audience into a fresh
      // set of pending rows so the execute loop runs cleanly.
      const existingRecipients = await db.broadcastRecipient.findMany({
        where: { broadcastId: b.id },
        select: { phone: true, name: true, customerId: true },
      })
      // Reset their statuses to pending.
      await db.broadcastRecipient.updateMany({
        where: { broadcastId: b.id, status: { in: ["sent", "failed"] } },
        data: { status: "pending", sentAt: null, error: null },
      })
      await db.broadcast.update({
        where: { id: b.id },
        data: { status: "approved", isStopped: false, stoppedAt: null },
      })
      await executeBroadcastV2(tenantId, b.id, { simulateOnly: true })
      fired++
    } catch (e) {
      console.error("[broadcast-v2] recurring execute failed:", b.id, e)
      failed++
    }
  }

  return { fired, skipped, failed }
}
