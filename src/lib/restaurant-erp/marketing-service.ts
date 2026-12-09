// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Marketing Automation service.
// Wave 3 of the REST-AUDIT gap remediation (PRD v1.0 §13).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §13 — 8 marketing triggers + sentiment-gated suppression:
//
//   1. triggerCartAbandoned(tenantId, orderId)         — Trigger 1
//      PRD §13: "Still deciding? Your [items] are saved — want me to place the
//      order?" WhatsApp 10+ min after a "new" order is created.
//   2. triggerUsualOrderTime(tenantId)                  — Trigger 2
//      PRD §13: "Hey [Name], your usual [dish] time! Same order?" WhatsApp for
//      regular guests whose most common order hour matches the current hour.
//   3. triggerPostOrderFeedback(tenantId, orderId)     — Trigger 3
//      PRD §13: "How was your meal? Rate us ⭐ / Reorder in one tap" WhatsApp
//      30 min after order completion/dispatch. Creates RestFeedback (pending)
//      + schedules the send via ScheduledJob.
//   4. triggerSlowHourPush(tenantId, config)           — Trigger 4
//      PRD §13: slow-hour flash-discount push to opted-in nearby customers.
//   5. triggerLapsedWinback(tenantId, guestId, days)   — Trigger 5
//      PRD §13: 30-day "We miss you! 10% off" + 60-day "20% off + free dessert"
//      escalating-warmth winback.
//   6. triggerNewMenuAnnouncement(tenantId, itemId, seg) — Trigger 6
//      PRD §13: announce a new menu item / seasonal special to opted-in guests
//      matching past-order category. WhatsApp + Instagram (stub).
//   7. triggerBirthdayAnniversary(tenantId, guestId, occasion, date?) — Trigger 7
//      PRD §13: "Happy Birthday/Anniversary [Name]! 🎉 free dessert on us."
//   8. checkSentimentAndSuppress(tenantId, campaignId?) — Trigger 8
//      PRD §13: query last-7-day RestFeedback sentiment; if avg < -0.3 OR
//      > 3 negative-feedback rows → suppress + return reason. Caller checks
//      this before sending any scheduled promo.
//
//   Dispatcher:
//   runScheduledMarketingJobs(tenantId) — called by scheduler's
//      restaurant_marketing_sweep jobType. Runs the time-based triggers (1, 2,
//      3-scan, 5-scan) idempotently for the tenant.
//
// Architectural constraints (per REST-GAP-W3 build prompt):
//   - DO NOT modify the Prisma schema. Marketing sends are logged to the
//     existing CrmCommunicationLog table (channel, direction, subject, message,
//     templateUsed, status, agentId fields).
//   - Idempotency: each trigger checks CrmCommunicationLog for prior sends with
//     the same subject key within the trigger's idempotency window before
//     re-sending.
//   - Birthday/anniversary storage: PRD §13 spec'd birthday/anniv as a guest
//     profile field, but the schema can't be modified. The trigger accepts
//     (occasion, date) as parameters — the future UI will capture + persist
//     these elsewhere (e.g., notes JSON on RestGuestProfile). For now, the
//     trigger sends + enforces idempotency by querying CrmCommunicationLog
//     for previous birthday_offer sends to the same guest in the same year.
//   - All triggers use the existing whatsapp-service (dev-mode logs to stdout
//     when no Meta credentials are set).
//   - tenantId-based isolation: every query filters by tenantId.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { logEvent } from "@/lib/api-helpers"
import {
  deriveFavoriteItems,
  getGuestByPhone,
} from "@/lib/restaurant-erp/loyalty-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

/** Marketing channel — used in CrmCommunicationLog.channel. */
export type MarketingChannel = "whatsapp" | "instagram"

/** Slow-hour push config (Trigger 4). */
export interface SlowHourPushConfig {
  discountPct: number
  startHour: number // 0-23
  endHour: number // 0-23
  /** Segment filter — currently supports "delivery" / "dine_in" / "takeaway"
   *  / "all" (matches preferredChannel on RestGuestProfile). */
  segment: string
  /** Optional message override; defaults to a generated flash-discount msg. */
  message?: string
}

/** Sentiment-gated suppression result (Trigger 8). */
export interface SentimentSuppressResult {
  suppress: boolean
  reason: string | null
  avgSentiment: number | null
  negativeCount: number
  totalFeedback: number
  /** If suppress=true, this is the suggested action for the caller. */
  action: "pause_campaign" | "send_campaign"
  /** Optional scheduled-campaign identifier the caller passed through. */
  scheduledCampaignId?: string | null
}

/** Dispatcher summary. */
export interface MarketingSweepResult {
  cartAbandonedChecked: number
  cartAbandonedSent: number
  cartAbandonedSkipped: number
  usualOrderTimeSent: number
  usualOrderTimeSkipped: number
  postOrderFeedbackScheduled: number
  postOrderFeedbackSkipped: number
  lapsedWinback30Scheduled: number
  lapsedWinback60Scheduled: number
  lapsedWinbackSkipped: number
  errors: string[]
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** PRD §13 Trigger 1 — cart abandoned threshold (10 min). */
const CART_ABANDONED_MINUTES = 10

/** Idempotency windows (in days) per trigger. */
const IDEMPOTENCY_24H_MS = 24 * 60 * 60 * 1000
const IDEMPOTENCY_30D_MS = 30 * 24 * 60 * 60 * 1000

/** Sentiment suppression thresholds (PRD §13 Trigger 8). */
const SENTIMENT_AVG_THRESHOLD = -0.3
const SENTIMENT_NEG_COUNT_THRESHOLD = 3
const SENTIMENT_WINDOW_DAYS = 7

/** Lapsed-winback day markers (PRD §13 Trigger 5). */
const LAPSED_30_DAYS = 30
const LAPSED_60_DAYS = 60
/** Tolerance window for "lastVisitAt is ~N days ago" — we scan a 1-day window
 *  on each side so the dispatcher catches the trigger on the day it fires. */
const LAPSED_SCAN_TOLERANCE_DAYS = 1

/** Post-order feedback delay (Trigger 3) — 30 min after completion. */
const POST_ORDER_FEEDBACK_DELAY_MIN = 30

/** Subject prefixes used for idempotency queries on CrmCommunicationLog. */
const SUBJECT = {
  cartAbandoned: "cart_abandoned",
  usualOrderTime: "usual_order_time",
  postOrderFeedback: "post_order_feedback",
  slowHourPush: "slow_hour_push",
  lapsedWinback: "lapsed_winback",
  newMenuAnnouncement: "new_menu_announcement",
  birthdayOffer: "birthday_offer",
} as const

// ─── Helpers ─────────────────────────────────────────────────────────────────

function parseJSON<T = any>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

/** Format a short item-list summary for the cart-abandoned message:
 *  "Paneer Tikka, Biryani, Naan" or "Paneer Tikka + 2 more" if >3 distinct. */
function summarizeItems(
  items: Array<{ name: string; quantity: number }>,
): string {
  if (items.length === 0) return "your order"
  const distinctNames = [...new Set(items.map((i) => i.name))]
  if (distinctNames.length <= 3) return distinctNames.join(", ")
  return `${distinctNames.slice(0, 2).join(", ")} + ${distinctNames.length - 2} more`
}

/** Returns true if the guest's `marketingOptIn` flag is true (default). */
function isOptedIn(guest: { marketingOptIn: boolean | null }): boolean {
  return guest.marketingOptIn !== false
}

/** Build a subject key for idempotency — colon-delimited so we can prefix-match
 *  on "subject_prefix:" to find all prior sends for a trigger. */
function buildSubject(prefix: string, parts: Record<string, string | number>): string {
  const tail = Object.entries(parts)
    .map(([k, v]) => `${k}=${k === "year" ? v : String(v)}`)
    .join(":")
  return tail ? `${prefix}:${tail}` : prefix
}

// ─── CrmCommunicationLog helpers ──────────────────────────────────────────────

/** Log a marketing send to CrmCommunicationLog. Always succeeds (best-effort).
 *  Returns the row id (or null on failure). */
async function logMarketingSend(params: {
  tenantId: string
  channel: MarketingChannel
  subject: string
  message: string
  templateUsed?: string
  status?: string
  recipient?: string
}): Promise<string | null> {
  try {
    const row = await db.crmCommunicationLog.create({
      data: {
        tenantId: params.tenantId,
        channel: params.channel,
        direction: "outbound",
        subject: params.subject,
        message: params.message,
        templateUsed: params.templateUsed ?? null,
        status: params.status ?? "sent",
        agentId: "marketing_service",
      },
    })
    return row.id
  } catch (e) {
    console.error("[marketing] failed to log send:", e)
    return null
  }
}

/** Idempotency check — has a send with this subject been logged within `windowMs`?
 *  Matches by exact subject (caller includes guestId/orderId/year in subject). */
async function hasRecentSend(
  tenantId: string,
  subject: string,
  windowMs: number,
): Promise<boolean> {
  const since = new Date(Date.now() - windowMs)
  const count = await db.crmCommunicationLog.count({
    where: {
      tenantId,
      subject,
      createdAt: { gte: since },
    },
  })
  return count > 0
}

/** Count prior sends for a subject prefix (used by idempotency for
 *  birthday/anniversary — we want "any send for this guest+occasion+year"). */
async function countSendsBySubjectPrefix(
  tenantId: string,
  subjectPrefix: string,
  since: Date,
): Promise<number> {
  // Prisma doesn't have a native startsWith on String filter for count, so we
  // fetch a small slice + filter in JS. The volume per guest+year is tiny.
  const rows = await db.crmCommunicationLog.findMany({
    where: {
      tenantId,
      subject: { startsWith: subjectPrefix },
      createdAt: { gte: since },
    },
    select: { id: true },
    take: 100,
  })
  return rows.length
}

// ─── Trigger 1: Cart abandoned ───────────────────────────────────────────────
/**
 * PRD §13 Trigger 1. Sends a WhatsApp follow-up for an order that has been
 * "new" (created but not confirmed) for > 10 minutes.
 *
 * Idempotency: 24h per order.
 *
 * Returns the message text + send metadata (so callers / tests can verify
 * without parsing CrmCommunicationLog).
 */
export async function triggerCartAbandoned(
  tenantId: string,
  orderId: string,
): Promise<
  ServiceResult<{
    sent: boolean
    message: string
    recipient: string | null
    logId: string | null
    skipped: boolean
    reason?: string
  }>
> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      placedAt: true,
      customerPhone: true,
      customerName: true,
      items: true,
    },
  })
  if (!order) {
    return { success: false, error: "Order not found" }
  }
  if (order.status !== "new") {
    return {
      success: false,
      error: `Order is in status "${order.status}" — cart-abandoned trigger only fires on "new"`,
    }
  }

  const minutesSincePlaced = (Date.now() - order.placedAt.getTime()) / (60 * 1000)
  if (minutesSincePlaced < CART_ABANDONED_MINUTES) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: `Order placed ${minutesSincePlaced.toFixed(1)} min ago — needs ${CART_ABANDONED_MINUTES}+ min`,
      },
    }
  }

  if (!order.customerPhone) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: "Order has no customerPhone — cannot send WhatsApp",
      },
    }
  }

  // Idempotency — 24h per order
  const subject = buildSubject(SUBJECT.cartAbandoned, { orderId })
  if (await hasRecentSend(tenantId, subject, IDEMPOTENCY_24H_MS)) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: "Cart-abandoned message already sent within 24h for this order",
      },
    }
  }

  // Build the message
  const items = parseJSON<
    Array<{ name: string; quantity: number }>
  >(order.items, [])
  const itemSummary = summarizeItems(items)
  const greeting = order.customerName ? `Hi ${order.customerName}, ` : "Hi! "
  const message =
    `${greeting}Still deciding? Your ${itemSummary} are saved — ` +
    `want me to place the order? Reply YES to confirm or CANCEL.`

  // Send via WhatsApp (dev-mode logs to stdout when no Meta credentials)
  const sendResult = await sendMessage(order.customerPhone, message)
  if (!sendResult.success) {
    return {
      success: false,
      error: sendResult.error || "WhatsApp send failed",
    }
  }

  const logId = await logMarketingSend({
    tenantId,
    channel: "whatsapp",
    subject,
    message,
    status: "sent",
    recipient: order.customerPhone,
  })

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_cart_abandoned",
    properties: {
      orderId: order.id,
      orderNumber: order.orderNumber,
      recipient: order.customerPhone,
      messageId: sendResult.messageId,
      logId,
    },
  }).catch(() => {})

  return {
    success: true,
    data: {
      sent: true,
      message,
      recipient: order.customerPhone,
      logId,
      skipped: false,
    },
  }
}

// ─── Trigger 2: Usual order time ──────────────────────────────────────────────
/**
 * PRD §13 Trigger 2. For each guest with preferredChannel set + >= 3 past
 * orders, computes the most common order hour. If the current hour matches
 * AND the guest hasn't ordered today, send: "Hey [Name], your usual [favorite
 * item] time! Same order?".
 *
 * Idempotency: 1 send per guest per day (subject includes guestId + ISO date).
 *
 * Returns a per-guest result list (so callers / tests can verify which guests
 * were targeted).
 */
export async function triggerUsualOrderTime(
  tenantId: string,
  opts?: { now?: Date },
): Promise<
  ServiceResult<{
    sent: number
    skipped: number
    details: Array<{
      guestId: string
      guestName: string | null
      usualHour: number
      favoriteItem: string | null
      sent: boolean
      reason?: string
    }>
  }>
> {
  const now = opts?.now ?? new Date()
  const currentHour = now.getHours()

  // Guests with preferredChannel set + >= 3 visits. preferredChannel is the
  // PRD §13 marker that the guest is reachable on WhatsApp.
  const guests = await db.restGuestProfile.findMany({
    where: {
      tenantId,
      preferredChannel: { not: null },
      visitCount: { gte: 3 },
      marketingOptIn: { not: false },
    },
    select: {
      id: true,
      name: true,
      phone: true,
      preferredChannel: true,
    },
  })

  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const todayEnd = new Date(todayStart)
  todayEnd.setDate(todayEnd.getDate() + 1)
  const todayKey = todayStart.toISOString().slice(0, 10) // YYYY-MM-DD

  let sent = 0
  let skipped = 0
  const details: Array<{
    guestId: string
    guestName: string | null
    usualHour: number
    favoriteItem: string | null
    sent: boolean
    reason?: string
  }> = []

  for (const guest of guests) {
    if (!guest.phone) {
      skipped++
      details.push({
        guestId: guest.id,
        guestName: guest.name,
        usualHour: -1,
        favoriteItem: null,
        sent: false,
        reason: "no phone",
      })
      continue
    }

    // Compute most common order hour from this guest's order history.
    const orders = await db.restOrder.findMany({
      where: { tenantId, customerPhone: guest.phone },
      select: { placedAt: true },
      take: 200,
    })
    if (orders.length < 3) {
      skipped++
      details.push({
        guestId: guest.id,
        guestName: guest.name,
        usualHour: -1,
        favoriteItem: null,
        sent: false,
        reason: "insufficient order history",
      })
      continue
    }

    const hourCounts = new Map<number, number>()
    for (const o of orders) {
      const h = o.placedAt.getHours()
      hourCounts.set(h, (hourCounts.get(h) ?? 0) + 1)
    }
    let usualHour = -1
    let maxCount = 0
    for (const [h, c] of hourCounts) {
      if (c > maxCount) {
        maxCount = c
        usualHour = h
      }
    }
    if (usualHour !== currentHour) {
      skipped++
      details.push({
        guestId: guest.id,
        guestName: guest.name,
        usualHour,
        favoriteItem: null,
        sent: false,
        reason: `usual hour ${usualHour} != current ${currentHour}`,
      })
      continue
    }

    // Has the guest already ordered today?
    const todays = await db.restOrder.findFirst({
      where: {
        tenantId,
        customerPhone: guest.phone,
        placedAt: { gte: todayStart, lt: todayEnd },
      },
      select: { id: true },
    })
    if (todays) {
      skipped++
      details.push({
        guestId: guest.id,
        guestName: guest.name,
        usualHour,
        favoriteItem: null,
        sent: false,
        reason: "already ordered today",
      })
      continue
    }

    // Idempotency — 1 per guest per day
    const subject = buildSubject(SUBJECT.usualOrderTime, {
      guestId: guest.id,
      date: todayKey,
    })
    if (await hasRecentSend(tenantId, subject, 24 * 60 * 60 * 1000)) {
      skipped++
      details.push({
        guestId: guest.id,
        guestName: guest.name,
        usualHour,
        favoriteItem: null,
        sent: false,
        reason: "already sent today for this guest",
      })
      continue
    }

    // Derive favorite item name (uses loyalty-service)
    let favoriteItemName: string | null = null
    const favRes = await deriveFavoriteItems(tenantId, guest.id)
    if (favRes.success && favRes.data.favorites.length > 0) {
      favoriteItemName = favRes.data.favorites[0].name
    }

    const greetingName = guest.name ?? "friend"
    const itemPhrase = favoriteItemName
      ? `your usual ${favoriteItemName}`
      : "your usual order"
    const message =
      `Hey ${greetingName}, ${itemPhrase} time! Same order? ` +
      `Reply with your order and we'll get it started. 🍽️`

    const sendResult = await sendMessage(guest.phone, message)
    if (!sendResult.success) {
      skipped++
      details.push({
        guestId: guest.id,
        guestName: guest.name,
        usualHour,
        favoriteItem: favoriteItemName,
        sent: false,
        reason: sendResult.error || "WhatsApp send failed",
      })
      continue
    }

    await logMarketingSend({
      tenantId,
      channel: "whatsapp",
      subject,
      message,
      status: "sent",
      recipient: guest.phone,
    })
    sent++
    details.push({
      guestId: guest.id,
      guestName: guest.name,
      usualHour,
      favoriteItem: favoriteItemName,
      sent: true,
    })
  }

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_usual_order_time_sweep",
    properties: {
      currentHour,
      guestsScanned: guests.length,
      sent,
      skipped,
    },
  }).catch(() => {})

  return { success: true, data: { sent, skipped, details } }
}

// ─── Trigger 3: Post-order feedback ──────────────────────────────────────────
/**
 * PRD §13 Trigger 3. Schedules a feedback-request WhatsApp to fire 30 min
 * after the order's completion/dispatch. If the order completed > 30 min ago,
 * the message is sent immediately (and a no-op ScheduledJob is NOT created).
 *
 * Side effects:
 *   - If sendImmediate=true (order already 30+ min past completion): creates
 *     a RestFeedback row (rating=0 pending) + sends the WhatsApp + logs.
 *   - Otherwise: creates a ScheduledJob (jobType="restaurant_post_order_feedback",
 *     config={orderId}, nextRunAt=completedAt+30min). The scheduler dispatches
 *     the job to sendPostOrderFeedbackMessage(), which actually sends + creates
 *     the RestFeedback row.
 *
 * Idempotency: 1 send per order (lifetime). Caller can safely retry.
 */
export async function triggerPostOrderFeedback(
  tenantId: string,
  orderId: string,
): Promise<
  ServiceResult<{
    scheduled: boolean
    sentImmediately: boolean
    feedbackId?: string
    scheduledJobId?: string
    message?: string
    nextRunAt?: Date
    reason?: string
  }>
> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      completedAt: true,
      dispatchedAt: true,
      placedAt: true,
      channel: true,
      customerPhone: true,
      customerName: true,
    },
  })
  if (!order) {
    return { success: false, error: "Order not found" }
  }

  const completionAt = order.completedAt ?? order.dispatchedAt
  if (!completionAt) {
    return {
      success: false,
      error: `Order has no completedAt/dispatchedAt — current status "${order.status}"`,
    }
  }

  // Idempotency: have we already scheduled or sent feedback for this order?
  const subject = buildSubject(SUBJECT.postOrderFeedback, { orderId: order.id })
  if (await hasRecentSend(tenantId, subject, 365 * 24 * 60 * 60 * 1000)) {
    return {
      success: true,
      data: {
        scheduled: false,
        sentImmediately: false,
        reason: "Feedback already sent for this order",
      },
    }
  }

  // Also check for an existing ScheduledJob to avoid duplicates.
  const existingJob = await db.scheduledJob.findFirst({
    where: {
      tenantId,
      jobType: "restaurant_post_order_feedback",
      config: { contains: order.id },
    },
    select: { id: true },
  })
  if (existingJob) {
    return {
      success: true,
      data: {
        scheduled: false,
        sentImmediately: false,
        reason: "Feedback already scheduled for this order",
      },
    }
  }

  const minutesSinceCompletion = (Date.now() - completionAt.getTime()) / (60 * 1000)
  if (minutesSinceCompletion >= POST_ORDER_FEEDBACK_DELAY_MIN) {
    // Send immediately — order is already past the 30-min mark.
    const result = await sendPostOrderFeedbackMessage(tenantId, order.id)
    if (!result.success) {
      return { success: false, error: result.error }
    }
    return {
      success: true,
      data: {
        scheduled: false,
        sentImmediately: true,
        feedbackId: result.data.feedbackId,
        message: result.data.message,
      },
    }
  }

  // Schedule a ScheduledJob to fire 30 min after completion.
  const nextRunAt = new Date(
    completionAt.getTime() + POST_ORDER_FEEDBACK_DELAY_MIN * 60 * 1000,
  )
  const job = await db.scheduledJob.create({
    data: {
      tenantId,
      jobType: "restaurant_post_order_feedback",
      cronPattern: "once",
      config: JSON.stringify({ orderId: order.id }),
      nextRunAt,
      isActive: true,
    },
  })

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_post_order_feedback_scheduled",
    properties: {
      orderId: order.id,
      orderNumber: order.orderNumber,
      scheduledJobId: job.id,
      nextRunAt: nextRunAt.toISOString(),
    },
  }).catch(() => {})

  return {
    success: true,
    data: {
      scheduled: true,
      sentImmediately: false,
      scheduledJobId: job.id,
      nextRunAt,
    },
  }
}

/**
 * Actually send the post-order feedback WhatsApp + create the RestFeedback row.
 * Called by the scheduler dispatch (jobType="restaurant_post_order_feedback").
 * Safe to call directly for testing.
 */
export async function sendPostOrderFeedbackMessage(
  tenantId: string,
  orderId: string,
): Promise<
  ServiceResult<{ feedbackId: string; message: string; recipient: string | null }>
> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true,
      orderNumber: true,
      customerPhone: true,
      customerName: true,
    },
  })
  if (!order) {
    return { success: false, error: "Order not found" }
  }

  // Create the RestFeedback row (rating=0 — pending the customer's reply).
  // The customer's reply will update the rating + sentiment.
  const feedback = await db.restFeedback.create({
    data: {
      tenantId,
      orderId: order.id,
      rating: 0, // 0 = pending — customer hasn't replied yet
      comments: null,
      sentimentScore: null,
      sentimentLabel: null,
      needsFollowup: false,
      followupStatus: "pending",
    },
  })

  const greetingName = order.customerName ? `Hi ${order.customerName}, ` : "Hi! "
  const message =
    `${greetingName}How was your meal? Rate us ⭐1-⭐5 by replying.\n` +
    `Reorder in one tap — just reply REORDER and we'll start your usual. 🙏`

  const recipient = order.customerPhone ?? null
  if (recipient) {
    const sendResult = await sendMessage(recipient, message)
    if (!sendResult.success) {
      return { success: false, error: sendResult.error || "WhatsApp send failed" }
    }
  }

  const subject = buildSubject(SUBJECT.postOrderFeedback, { orderId: order.id })
  await logMarketingSend({
    tenantId,
    channel: "whatsapp",
    subject,
    message,
    status: recipient ? "sent" : "skipped_no_recipient",
    recipient: recipient ?? undefined,
  })

  return {
    success: true,
    data: { feedbackId: feedback.id, message, recipient },
  }
}

// ─── Trigger 4: Slow-hour push ───────────────────────────────────────────────
/**
 * PRD §13 Trigger 4. Owner-configured flash-discount push to opted-in nearby
 * customers during slow hours. The `segment` field on the config selects the
 * audience — currently supports "delivery" / "dine_in" / "takeaway" / "all"
 * (matched against RestGuestProfile.preferredChannel; "all" = no channel
 * filter).
 *
 * Sends only if the current hour is within [startHour, endHour). If the
 * current hour is outside the window, the function returns {sent: 0, skipped}
 * with the reason.
 *
 * Idempotency: 1 send per guest per (config signature) per day — the subject
 * encodes the config signature (discountPct:startHour:endHour:segment:date).
 */
export async function triggerSlowHourPush(
  tenantId: string,
  config: SlowHourPushConfig,
  opts?: { now?: Date }
): Promise<
  ServiceResult<{
    sent: number
    skipped: number
    inWindow: boolean
    details: Array<{ guestId: string; sent: boolean; reason?: string }>
  }>
> {
  const now = opts?.now ?? new Date()
  const currentHour = now.getHours()
  const inWindow = currentHour >= config.startHour && currentHour < config.endHour

  if (!inWindow) {
    return {
      success: true,
      data: {
        sent: 0,
        skipped: 0,
        inWindow: false,
        details: [],
      },
    }
  }

  // Build the audience filter
  const where: any = {
    tenantId,
    marketingOptIn: { not: false },
  }
  if (config.segment !== "all") {
    where.preferredChannel = config.segment
  }
  // Opted-in + has a phone to send to
  const guests = await db.restGuestProfile.findMany({
    where,
    select: { id: true, name: true, phone: true, preferredChannel: true },
  })

  const todayKey = now.toISOString().slice(0, 10)
  const sigKey = `${config.discountPct}:${config.startHour}:${config.endHour}:${config.segment}`
  const subjectPrefix = `${SUBJECT.slowHourPush}:${sigKey}`
  const message =
    config.message ??
    `⚡ Flash offer! ${config.discountPct}% off your next order today only ` +
    `(${config.startHour}:00–${config.endHour}:00). ` +
    `Reply ORDER to claim. Limited slots.`

  let sent = 0
  let skipped = 0
  const details: Array<{ guestId: string; sent: boolean; reason?: string }> = []

  for (const guest of guests) {
    if (!guest.phone) {
      skipped++
      details.push({ guestId: guest.id, sent: false, reason: "no phone" })
      continue
    }
    // Idempotency — 1 per guest per day per config signature
    const subject = `${subjectPrefix}:${guest.id}:${todayKey}`
    if (await hasRecentSend(tenantId, subject, 24 * 60 * 60 * 1000)) {
      skipped++
      details.push({
        guestId: guest.id,
        sent: false,
        reason: "already sent today for this config",
      })
      continue
    }
    const sendResult = await sendMessage(guest.phone, message)
    if (!sendResult.success) {
      skipped++
      details.push({
        guestId: guest.id,
        sent: false,
        reason: sendResult.error || "WhatsApp send failed",
      })
      continue
    }
    await logMarketingSend({
      tenantId,
      channel: "whatsapp",
      subject,
      message,
      status: "sent",
      recipient: guest.phone,
    })
    sent++
    details.push({ guestId: guest.id, sent: true })
  }

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_slow_hour_push",
    properties: {
      discountPct: config.discountPct,
      startHour: config.startHour,
      endHour: config.endHour,
      segment: config.segment,
      sent,
      skipped,
      guestsScanned: guests.length,
    },
  }).catch(() => {})

  return {
    success: true,
    data: { sent, skipped, inWindow, details },
  }
}

// ─── Trigger 5: Lapsed winback ───────────────────────────────────────────────
/**
 * PRD §13 Trigger 5. Send an escalating-warmth winback offer to a guest whose
 * lastVisitAt is `daysLapsed` days ago.
 *
 *   daysLapsed = 30 → "We miss you! Here's 10% off your next order."
 *   daysLapsed = 60 → "It's been a while — 20% off + free dessert on your next visit."
 *   (other values get a generic "We miss you! Here's a special offer." message.)
 *
 * Idempotency: 1 send per (guestId, daysLapsed) per 30-day window. The subject
 * encodes guestId + daysLapsed so the 30-day and 60-day sends don't conflict.
 *
 * The dispatcher (runScheduledMarketingJobs) creates ScheduledJob rows for
 * guests whose lastVisitAt is ~30 or ~60 days ago; the scheduler dispatch calls
 * this function with config={guestId, daysLapsed}.
 */
export async function triggerLapsedWinback(
  tenantId: string,
  guestId: string,
  daysLapsed: number,
): Promise<
  ServiceResult<{
    sent: boolean
    message: string
    recipient: string | null
    logId: string | null
    skipped: boolean
    reason?: string
  }>
> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
    select: { id: true, name: true, phone: true, lastVisitAt: true, marketingOptIn: true },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }
  if (!isOptedIn(guest)) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: "guest has marketingOptIn=false",
      },
    }
  }
  if (!guest.phone) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: "guest has no phone",
      },
    }
  }

  // Idempotency — 30-day per (guest, daysLapsed)
  const subject = buildSubject(SUBJECT.lapsedWinback, { guestId, daysLapsed })
  if (await hasRecentSend(tenantId, subject, IDEMPOTENCY_30D_MS)) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: `Lapsed-winback (${daysLapsed}d) already sent within 30 days for this guest`,
      },
    }
  }

  const greetingName = guest.name ?? "friend"
  let message: string
  if (daysLapsed === LAPSED_30_DAYS) {
    message =
      `We miss you, ${greetingName}! Here's 10% off your next order. ` +
      `Reply CLAIM to lock in your code. 🍽️`
  } else if (daysLapsed === LAPSED_60_DAYS) {
    message =
      `It's been a while, ${greetingName} — 20% off + free dessert on your next visit. ` +
      `Reply CLAIM and we'll save your seat. 🎉`
  } else {
    message =
      `We miss you, ${greetingName}! Here's a special offer on your next order. ` +
      `Reply CLAIM to lock in your code. 🍽️`
  }

  const sendResult = await sendMessage(guest.phone, message)
  if (!sendResult.success) {
    return { success: false, error: sendResult.error || "WhatsApp send failed" }
  }

  const logId = await logMarketingSend({
    tenantId,
    channel: "whatsapp",
    subject,
    message,
    status: "sent",
    recipient: guest.phone,
  })

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_lapsed_winback",
    properties: {
      guestId,
      daysLapsed,
      recipient: guest.phone,
      logId,
    },
  }).catch(() => {})

  return {
    success: true,
    data: { sent: true, message, recipient: guest.phone, logId, skipped: false },
  }
}

// ─── Trigger 6: New menu announcement ────────────────────────────────────────
/**
 * PRD §13 Trigger 6. Announce a new menu item / seasonal special to opted-in
 * guests who have ordered items in the same category in the past. WhatsApp
 * (primary) + Instagram (stub — log only).
 *
 * `segment` is an optional free-form filter (e.g., "all", "delivery",
 * "dine_in") matched against preferredChannel. Default "all".
 *
 * Idempotency: 1 send per (menuItem, guest) per 14-day window. The subject
 * encodes menuItemId + guestId so re-announcements to the same guest don't
 * fire twice within 2 weeks.
 */
export async function triggerNewMenuAnnouncement(
  tenantId: string,
  menuItemId: string,
  segment: string = "all",
): Promise<
  ServiceResult<{
    sent: number
    skipped: number
    instagramStub: boolean
    details: Array<{ guestId: string; sent: boolean; reason?: string }>
  }>
> {
  const menuItem = await db.restMenuItem.findFirst({
    where: { id: menuItemId, tenantId },
    select: { id: true, name: true, category: true, isSpecial: true },
  })
  if (!menuItem) {
    return { success: false, error: "Menu item not found" }
  }

  // Find opted-in guests who have ordered items in the same category before.
  // Step 1: find menu items in the same category.
  const sameCategoryItems = await db.restMenuItem.findMany({
    where: { tenantId, category: menuItem.category },
    select: { id: true, name: true },
  })
  const sameCategoryIds = new Set(sameCategoryItems.map((i) => i.id))
  const sameCategoryNames = sameCategoryItems.map((i) => i.name)

  // Step 2: scan all orders (in last 90 days) for items in this category.
  // We pull the items JSON for each order + match menuItemIds against the set.
  // For tenants with many orders this is O(orders × items) — acceptable for the
  // marketing sweep volume (announcements are infrequent).
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const recentOrders = await db.restOrder.findMany({
    where: { tenantId, placedAt: { gte: since } },
    select: { customerPhone: true, items: true },
    take: 5000,
  })
  const phonesMatching = new Set<string>()
  for (const o of recentOrders) {
    const items = parseJSON<Array<{ menuItemId: string }>>(o.items, [])
    if (!items || !o.customerPhone) continue
    if (items.some((it) => sameCategoryIds.has(it.menuItemId))) {
      phonesMatching.add(o.customerPhone)
    }
  }
  if (phonesMatching.size === 0) {
    return {
      success: true,
      data: { sent: 0, skipped: 0, instagramStub: true, details: [] },
    }
  }

  // Step 3: load guest profiles for the matching phones, filtered by segment.
  const guestWhere: any = {
    tenantId,
    phone: { in: [...phonesMatching] },
    marketingOptIn: { not: false },
  }
  if (segment !== "all") guestWhere.preferredChannel = segment
  const guests = await db.restGuestProfile.findMany({
    where: guestWhere,
    select: { id: true, name: true, phone: true },
  })

  const subjectPrefix = `${SUBJECT.newMenuAnnouncement}:${menuItemId}`
  const isSpecial = menuItem.isSpecial ? "✨ Today's special: " : "New on our menu: "
  const message =
    `${isSpecial}${menuItem.name}! ` +
    `You've ordered ${sameCategoryNames.slice(0, 2).join(" or ")} before — we think you'll love this one. ` +
    `Reply ORDER to add it to your next order.`

  let sent = 0
  let skipped = 0
  const details: Array<{ guestId: string; sent: boolean; reason?: string }> = []

  for (const guest of guests) {
    if (!guest.phone) {
      skipped++
      details.push({ guestId: guest.id, sent: false, reason: "no phone" })
      continue
    }
    // Idempotency — 14-day per (menuItem, guest)
    const subject = `${subjectPrefix}:${guest.id}`
    if (await hasRecentSend(tenantId, subject, 14 * 24 * 60 * 60 * 1000)) {
      skipped++
      details.push({
        guestId: guest.id,
        sent: false,
        reason: "already announced to this guest in last 14d",
      })
      continue
    }
    const sendResult = await sendMessage(guest.phone, message)
    if (!sendResult.success) {
      skipped++
      details.push({
        guestId: guest.id,
        sent: false,
        reason: sendResult.error || "WhatsApp send failed",
      })
      continue
    }
    await logMarketingSend({
      tenantId,
      channel: "whatsapp",
      subject,
      message,
      status: "sent",
      recipient: guest.phone,
    })
    sent++
    details.push({ guestId: guest.id, sent: true })
  }

  // Instagram announcement — STUB (PRD §13: WhatsApp OR Instagram).
  // Log intent to CrmCommunicationLog with channel="instagram" so the
  // marketing dashboard can show "Instagram pending" + a future IG adapter
  // can pick it up.
  try {
    await db.crmCommunicationLog.create({
      data: {
        tenantId,
        channel: "instagram",
        direction: "outbound",
        subject: `${SUBJECT.newMenuAnnouncement}:instagram:${menuItemId}`,
        message,
        templateUsed: null,
        status: "stub_pending",
        agentId: "marketing_service",
      },
    })
  } catch (e) {
    console.error("[marketing] failed to log instagram stub:", e)
  }

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_new_menu_announcement",
    properties: {
      menuItemId,
      menuItemName: menuItem.name,
      category: menuItem.category,
      segment,
      sent,
      skipped,
    },
  }).catch(() => {})

  return {
    success: true,
    data: { sent, skipped, instagramStub: true, details },
  }
}

// ─── Trigger 7: Birthday / anniversary ───────────────────────────────────────
/**
 * PRD §13 Trigger 7. Send a personalized birthday/anniversary offer to a guest.
 * Because the schema can't be modified (no `birthday` column on
 * RestGuestProfile), the occasion + date are accepted as parameters — the
 * future UI will capture + persist these elsewhere (e.g., notes JSON on the
 * guest profile).
 *
 * Idempotency: 1 send per (guest, occasion) per calendar YEAR. The subject
 * encodes guestId + occasion + year (e.g., "birthday_offer:guestId=abc:
 * occasion=birthday:year=2026") — queries with prefix match to detect any
 * send for this guest+occasion in this year.
 *
 * The date parameter is informational — it's used to derive the year for
 * idempotency. If omitted, the current year is used.
 */
export async function triggerBirthdayAnniversary(
  tenantId: string,
  guestId: string,
  occasion: "birthday" | "anniversary",
  date?: string | Date,
): Promise<
  ServiceResult<{
    sent: boolean
    message: string
    recipient: string | null
    logId: string | null
    skipped: boolean
    reason?: string
    year: number
  }>
> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
    select: { id: true, name: true, phone: true, marketingOptIn: true },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }
  if (!isOptedIn(guest)) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: "guest has marketingOptIn=false",
        year: date ? new Date(date).getFullYear() : new Date().getFullYear(),
      },
    }
  }
  if (!guest.phone) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: "guest has no phone",
        year: date ? new Date(date).getFullYear() : new Date().getFullYear(),
      },
    }
  }

  const dateObj = date ? (date instanceof Date ? date : new Date(date)) : new Date()
  const year = dateObj.getFullYear()

  // Idempotency — 1 send per (guest, occasion) per year
  const yearStart = new Date(year, 0, 1, 0, 0, 0, 0)
  const subjectPrefix = `${SUBJECT.birthdayOffer}:guestId=${guestId}:occasion=${occasion}`
  const priorCount = await countSendsBySubjectPrefix(tenantId, subjectPrefix, yearStart)
  if (priorCount > 0) {
    return {
      success: true,
      data: {
        sent: false,
        message: "",
        recipient: null,
        logId: null,
        skipped: true,
        reason: `${occasion} offer already sent to this guest in ${year}`,
        year,
      },
    }
  }

  const greetingName = guest.name ?? "friend"
  const occasionWord =
    occasion === "birthday" ? "Birthday" : "Anniversary"
  const message =
    `Happy ${occasionWord}, ${greetingName}! 🎉 Here's a free dessert on us — ` +
    `come celebrate with us this week. Reply CELEBRATE to reserve your table. 🍰`

  const sendResult = await sendMessage(guest.phone, message)
  if (!sendResult.success) {
    return { success: false, error: sendResult.error || "WhatsApp send failed" }
  }

  // Subject includes the year for idempotency
  const subject = `${subjectPrefix}:year=${year}`
  const logId = await logMarketingSend({
    tenantId,
    channel: "whatsapp",
    subject,
    message,
    status: "sent",
    recipient: guest.phone,
  })

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_birthday_offer",
    properties: {
      guestId,
      occasion,
      year,
      recipient: guest.phone,
      logId,
    },
  }).catch(() => {})

  return {
    success: true,
    data: { sent: true, message, recipient: guest.phone, logId, skipped: false, year },
  }
}

// ─── Trigger 8: Sentiment-gated suppression ─────────────────────────────────
/**
 * PRD §13 Trigger 8. Query RestFeedback rows from the last 7 days, compute the
 * average sentimentScore + count of negative-feedback rows. If the average is
 * < -0.3 OR there are > 3 negative rows, return {suppress: true, reason: ...}.
 *
 * The caller (a scheduled campaign, the marketing dashboard, or any trigger
 * that's about to send a promotional message) checks this before sending. If
 * suppress=true, the campaign is paused + the owner is notified.
 *
 * `scheduledCampaignId` is an optional pass-through — if the caller is a
 * scheduled campaign, it's echoed back in the result for traceability.
 */
export async function checkSentimentAndSuppress(
  tenantId: string,
  scheduledCampaignId?: string | null,
): Promise<SentimentSuppressResult> {
  const since = new Date(
    Date.now() - SENTIMENT_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  )
  const feedbacks = await db.restFeedback.findMany({
    where: { tenantId, createdAt: { gte: since } },
    select: { sentimentScore: true, sentimentLabel: true },
  })

  const totalFeedback = feedbacks.length
  const scored = feedbacks.filter(
    (f) => f.sentimentScore !== null && f.sentimentScore !== undefined,
  )
  const avgSentiment =
    scored.length > 0
      ? scored.reduce((s, f) => s + (f.sentimentScore as number), 0) / scored.length
      : null
  const negativeCount = feedbacks.filter(
    (f) => f.sentimentLabel === "negative",
  ).length

  let suppress = false
  let reason: string | null = null
  if (avgSentiment !== null && avgSentiment < SENTIMENT_AVG_THRESHOLD) {
    suppress = true
    reason =
      `Recent sentiment is trending negative — pausing promotional campaigns ` +
      `(avg sentiment ${avgSentiment.toFixed(2)} < ${SENTIMENT_AVG_THRESHOLD} over last ${SENTIMENT_WINDOW_DAYS}d)`
  } else if (negativeCount > SENTIMENT_NEG_COUNT_THRESHOLD) {
    suppress = true
    reason =
      `Recent sentiment is trending negative — pausing promotional campaigns ` +
      `(${negativeCount} negative-feedback rows in last ${SENTIMENT_WINDOW_DAYS}d > threshold of ${SENTIMENT_NEG_COUNT_THRESHOLD})`
  }

  // If suppress=true, log an analytics event so the owner sees the pause.
  if (suppress) {
    await logEvent({
      tenantId,
      eventType: "restaurant_marketing_suppressed",
      properties: {
        reason,
        avgSentiment,
        negativeCount,
        totalFeedback,
        scheduledCampaignId: scheduledCampaignId ?? null,
      },
    }).catch(() => {})
  }

  return {
    suppress,
    reason,
    avgSentiment,
    negativeCount,
    totalFeedback,
    action: suppress ? "pause_campaign" : "send_campaign",
    scheduledCampaignId: scheduledCampaignId ?? null,
  }
}

// ─── Dispatcher: runScheduledMarketingJobs ──────────────────────────────────
/**
 * PRD §13 dispatcher. Called by the scheduler's `restaurant_marketing_sweep`
 * jobType. Runs the time-based triggers (1, 2, 3-scan, 5-scan) idempotently
 * for the tenant.
 *
 *   - Trigger 2 (usual order time): runs the full guest sweep.
 *   - Trigger 1 (cart abandoned): scans for "new" orders placed > 10 min ago
 *     that don't yet have a CrmCommunicationLog row — calls triggerCartAbandoned.
 *   - Trigger 3 (post-order feedback): scans for "completed"/"dispatched"
 *     orders that don't yet have a feedback ScheduledJob — schedules via
 *     triggerPostOrderFeedback.
 *   - Trigger 5 (lapsed winback): scans for guests whose lastVisitAt is
 *     ~30 or ~60 days ago (within a tolerance window) and doesn't yet have a
 *     winback job — creates a ScheduledJob for the scheduler to dispatch.
 *
 * Triggers 4 (slow-hour push), 6 (new menu), 7 (birthday) are owner-initiated
 * (or scheduled per-event) — NOT swept here. Trigger 8 (sentiment suppression)
 * is checked by the caller right before a send — also NOT swept here.
 *
 * Trigger 7 (birthday) cannot be auto-swept because the schema has no
 * birthday/anniversary date column — the owner sets these via the API route,
 * which immediately calls triggerBirthdayAnniversary + schedules the next
 * year's run.
 *
 * All operations are idempotent — safe to call repeatedly within a cron tick.
 */
export async function runScheduledMarketingJobs(
  tenantId: string,
): Promise<ServiceResult<MarketingSweepResult>> {
  const errors: string[] = []
  let cartAbandonedChecked = 0
  let cartAbandonedSent = 0
  let cartAbandonedSkipped = 0
  let usualOrderTimeSent = 0
  let usualOrderTimeSkipped = 0
  let postOrderFeedbackScheduled = 0
  let postOrderFeedbackSkipped = 0
  let lapsedWinback30Scheduled = 0
  let lapsedWinback60Scheduled = 0
  let lapsedWinbackSkipped = 0

  // ── Trigger 2: usual order time ─────────────────────────────────────────
  try {
    const r = await triggerUsualOrderTime(tenantId)
    if (r.success) {
      usualOrderTimeSent = r.data.sent
      usualOrderTimeSkipped = r.data.skipped
    } else {
      errors.push(`usual_order_time: ${r.error}`)
    }
  } catch (e: any) {
    errors.push(`usual_order_time: ${e?.message || String(e)}`)
  }

  // ── Trigger 1: cart abandoned — scan "new" orders > 10 min old ──────────
  try {
    const cutoff = new Date(Date.now() - CART_ABANDONED_MINUTES * 60 * 1000)
    const newOrders = await db.restOrder.findMany({
      where: {
        tenantId,
        status: "new",
        placedAt: { lte: cutoff },
      },
      select: { id: true, placedAt: true },
      take: 100,
    })
    cartAbandonedChecked = newOrders.length
    for (const o of newOrders) {
      try {
        const r = await triggerCartAbandoned(tenantId, o.id)
        if (r.success) {
          if (r.data.sent) cartAbandonedSent++
          else cartAbandonedSkipped++
        } else {
          errors.push(`cart_abandoned:${o.id}: ${r.error}`)
          cartAbandonedSkipped++
        }
      } catch (e: any) {
        errors.push(`cart_abandoned:${o.id}: ${e?.message || String(e)}`)
        cartAbandonedSkipped++
      }
    }
  } catch (e: any) {
    errors.push(`cart_abandoned_scan: ${e?.message || String(e)}`)
  }

  // ── Trigger 3: post-order feedback — scan completed orders without a job ─
  try {
    // Orders completed in the last 24h that don't yet have a feedback job.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const completed = await db.restOrder.findMany({
      where: {
        tenantId,
        status: { in: ["completed", "dispatched"] },
        OR: [
          { completedAt: { gte: since } },
          { dispatchedAt: { gte: since } },
        ],
      },
      select: { id: true },
      take: 200,
    })

    // For each, check if a ScheduledJob already exists. Use a single query
    // to fetch existing job configs to avoid N+1.
    const existingJobs = await db.scheduledJob.findMany({
      where: {
        tenantId,
        jobType: "restaurant_post_order_feedback",
      },
      select: { config: true },
    })
    const scheduledOrderIds = new Set<string>()
    for (const j of existingJobs) {
      if (j.config) {
        try {
          const cfg = JSON.parse(j.config) as { orderId?: string }
          if (cfg.orderId) scheduledOrderIds.add(cfg.orderId)
        } catch {
          // ignore
        }
      }
    }

    for (const o of completed) {
      if (scheduledOrderIds.has(o.id)) {
        postOrderFeedbackSkipped++
        continue
      }
      try {
        const r = await triggerPostOrderFeedback(tenantId, o.id)
        if (r.success && (r.data.scheduled || r.data.sentImmediately)) {
          postOrderFeedbackScheduled++
        } else {
          postOrderFeedbackSkipped++
        }
      } catch (e: any) {
        errors.push(`post_order_feedback:${o.id}: ${e?.message || String(e)}`)
        postOrderFeedbackSkipped++
      }
    }
  } catch (e: any) {
    errors.push(`post_order_feedback_scan: ${e?.message || String(e)}`)
  }

  // ── Trigger 5: lapsed winback — scan guests with lastVisitAt ~30 / ~60 d ─
  try {
    const now = Date.now()
    const dayMs = 24 * 60 * 60 * 1000
    const win30Start = new Date(
      now - (LAPSED_30_DAYS + LAPSED_SCAN_TOLERANCE_DAYS) * dayMs,
    )
    const win30End = new Date(
      now - (LAPSED_30_DAYS - LAPSED_SCAN_TOLERANCE_DAYS) * dayMs,
    )
    const win60Start = new Date(
      now - (LAPSED_60_DAYS + LAPSED_SCAN_TOLERANCE_DAYS) * dayMs,
    )
    const win60End = new Date(
      now - (LAPSED_60_DAYS - LAPSED_SCAN_TOLERANCE_DAYS) * dayMs,
    )

    // Guests whose lastVisitAt falls in the 30-day or 60-day window
    const [g30, g60] = await Promise.all([
      db.restGuestProfile.findMany({
        where: {
          tenantId,
          marketingOptIn: { not: false },
          phone: { not: null },
          lastVisitAt: { gte: win30Start, lte: win30End },
        },
        select: { id: true },
      }),
      db.restGuestProfile.findMany({
        where: {
          tenantId,
          marketingOptIn: { not: false },
          phone: { not: null },
          lastVisitAt: { gte: win60Start, lte: win60End },
        },
        select: { id: true },
      }),
    ])

    // Idempotency: skip guests who already have a winback job (any daysLapsed).
    const existingWinbackJobs = await db.scheduledJob.findMany({
      where: {
        tenantId,
        jobType: "restaurant_lapsed_winback",
      },
      select: { config: true },
    })
    const scheduledGuestIds = new Set<string>()
    for (const j of existingWinbackJobs) {
      if (j.config) {
        try {
          const cfg = JSON.parse(j.config) as { guestId?: string }
          if (cfg.guestId) scheduledGuestIds.add(cfg.guestId)
        } catch {
          // ignore
        }
      }
    }

    const scheduleWinback = async (guestId: string, daysLapsed: number): Promise<void> => {
      if (scheduledGuestIds.has(guestId)) {
        lapsedWinbackSkipped++
        return
      }
      // Also short-circuit: if a CrmCommunicationLog row already exists for
      // this (guestId, daysLapsed) within 30d, don't schedule.
      const subject = buildSubject(SUBJECT.lapsedWinback, { guestId, daysLapsed })
      if (await hasRecentSend(tenantId, subject, IDEMPOTENCY_30D_MS)) {
        lapsedWinbackSkipped++
        return
      }
      await db.scheduledJob.create({
        data: {
          tenantId,
          jobType: "restaurant_lapsed_winback",
          cronPattern: "once",
          config: JSON.stringify({ guestId, daysLapsed }),
          nextRunAt: new Date(),
          isActive: true,
        },
      })
      scheduledGuestIds.add(guestId)
      if (daysLapsed === LAPSED_30_DAYS) lapsedWinback30Scheduled++
      else if (daysLapsed === LAPSED_60_DAYS) lapsedWinback60Scheduled++
    }

    for (const g of g30) {
      try {
        await scheduleWinback(g.id, LAPSED_30_DAYS)
      } catch (e: any) {
        errors.push(`lapsed_winback_30:${g.id}: ${e?.message || String(e)}`)
        lapsedWinbackSkipped++
      }
    }
    for (const g of g60) {
      try {
        await scheduleWinback(g.id, LAPSED_60_DAYS)
      } catch (e: any) {
        errors.push(`lapsed_winback_60:${g.id}: ${e?.message || String(e)}`)
        lapsedWinbackSkipped++
      }
    }
  } catch (e: any) {
    errors.push(`lapsed_winback_scan: ${e?.message || String(e)}`)
  }

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_sweep",
    properties: {
      cartAbandonedChecked,
      cartAbandonedSent,
      cartAbandonedSkipped,
      usualOrderTimeSent,
      usualOrderTimeSkipped,
      postOrderFeedbackScheduled,
      postOrderFeedbackSkipped,
      lapsedWinback30Scheduled,
      lapsedWinback60Scheduled,
      lapsedWinbackSkipped,
      errors,
    },
  }).catch(() => {})

  return {
    success: true,
    data: {
      cartAbandonedChecked,
      cartAbandonedSent,
      cartAbandonedSkipped,
      usualOrderTimeSent,
      usualOrderTimeSkipped,
      postOrderFeedbackScheduled,
      postOrderFeedbackSkipped,
      lapsedWinback30Scheduled,
      lapsedWinback60Scheduled,
      lapsedWinbackSkipped,
      errors,
    },
  }
}

// ─── Convenience: scheduleBirthdayForNextYear ───────────────────────────────
/**
 * Helper for the birthday-offer API route. Sends the current-year birthday
 * message (idempotent — returns skipped if already sent) AND schedules a
 * ScheduledJob to fire on the same month/day next year, so the owner doesn't
 * need to re-configure the trigger annually.
 */
export async function scheduleBirthdayForNextYear(
  tenantId: string,
  guestId: string,
  occasion: "birthday" | "anniversary",
  date: string | Date,
): Promise<
  ServiceResult<{
    sent: boolean
    scheduledJobId: string | null
    nextRunAt: Date
    message?: string
    skipped?: boolean
    reason?: string
  }>
> {
  // Send this year (if not already)
  const sendRes = await triggerBirthdayAnniversary(tenantId, guestId, occasion, date)
  if (!sendRes.success) {
    return { success: false, error: sendRes.error }
  }

  // Schedule for next year — same month/day, next year.
  const dateObj = date instanceof Date ? date : new Date(date)
  const nextYear = dateObj.getFullYear() + 1
  const nextRunAt = new Date(nextYear, dateObj.getMonth(), dateObj.getDate(), 10, 0, 0, 0)
  // Idempotency: don't double-schedule for the same guest+occasion+nextYear.
  const existingJob = await db.scheduledJob.findFirst({
    where: {
      tenantId,
      jobType: "restaurant_birthday_offer",
      config: { contains: guestId },
    },
    select: { id: true, nextRunAt: true },
  })
  let scheduledJobId: string | null = null
  if (!existingJob || existingJob.nextRunAt?.getTime() !== nextRunAt.getTime()) {
    const job = await db.scheduledJob.create({
      data: {
        tenantId,
        jobType: "restaurant_birthday_offer",
        cronPattern: "once",
        config: JSON.stringify({
          guestId,
          occasion,
          date: nextRunAt.toISOString(),
        }),
        nextRunAt,
        isActive: true,
      },
    })
    scheduledJobId = job.id
  } else {
    scheduledJobId = existingJob.id
  }

  return {
    success: true,
    data: {
      sent: sendRes.data.sent,
      scheduledJobId,
      nextRunAt,
      message: sendRes.data.message,
      skipped: sendRes.data.skipped,
      reason: sendRes.data.reason,
    },
  }
}

// ─── Re-exports for callers (loyalty-service shortcuts) ─────────────────────
// These keep the marketing-service self-contained for callers that need to
// look up a guest before calling a trigger.
export { getGuestByPhone, deriveFavoriteItems }
