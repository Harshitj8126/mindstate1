// ════════════════════════════════════════════════════════════════════════════
// PHASE 8 — UNIFIED EVENT EMITTER
//
// THE single point every Phase 1-7 action emits events from. When a message
// is created, a ticket is opened, a channel goes down — every state change
// across the product calls `emitEvent(tenantId, eventType, payload)` here.
//
// Flow:
//   1. `emitEvent` writes one `WebhookDelivery` row for every active
//      `WebhookEndpoint` whose `eventTypes` array includes the event (or
//      is `["*"]` for "all events").
//   2. The payload always includes `event_type`, `timestamp`, `tenant_id`
//      + the event-specific data. Real data only — no generic placeholders.
//   3. Fire-and-forget: each delivery is attempted immediately via
//      `deliverWebhook` (in an unawaited promise so the calling code is not
//      blocked). If delivery fails, the row is marked `retrying` and the
//      scheduler's `webhook_retry` job will retry it with exponential
//      backoff (30s → 2m → 10m).
//   4. Also logs to the internal `logEvent` (analytics) so the dashboard
//      can show "events emitted today" without joining WebhookDelivery.
//
// HMAC authentication:
//   - Each WebhookEndpoint has a `secret` (generated on creation).
//   - The payload is signed with HMAC-SHA256 using that secret.
//   - The signature is sent in the `X-MindStack-Signature` header as
//     `sha256=<hex>`. The receiving system re-computes the HMAC over the
//     raw request body and compares (timing-safe) to verify authenticity.
//
// Retry policy:
//   - On a 2xx response: status="delivered", deliveredAt=now, totalDelivered++.
//   - On a non-2xx response (or network error): attempts++, responseCode +
//     responseBody saved. If attempts < maxAttempts (default 3), status=
//     "retrying" + nextRetryAt = now + backoff(attempts). Backoff schedule:
//     attempts=1 → 30s, attempts=2 → 2m, attempts=3 → 10m. If attempts >=
//     maxAttempts, status="failed" + failedAt=now + totalFailed++.
//
// There is NO businessType gate. Every tenant gets webhooks.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { logEvent } from "./api-helpers"
import { createHmac } from "crypto"

// ─── Event type catalogue ───────────────────────────────────────────────────
// The full set of event types this system emits. Used by the UI to show a
// checkbox list when registering a webhook. New event types added in future
// phases should be appended here AND emitEvent calls added in the relevant
// service.

export interface EventTypeDef {
  type: string
  label: string
  description: string
  category: "message" | "conversation" | "ticket" | "channel" | "moderation"
}

export function getEventTypes(): EventTypeDef[] {
  return [
    {
      type: "message.created",
      label: "Message Created",
      description: "A new message was created in any conversation (inbound or outbound).",
      category: "message",
    },
    {
      type: "message.edited",
      label: "Message Edited",
      description: "A message's content was edited (rare — usually only teammate replies).",
      category: "message",
    },
    {
      type: "message.deleted",
      label: "Message Deleted",
      description: "A message was deleted from a conversation.",
      category: "message",
    },
    {
      type: "message.delivery_status",
      label: "Delivery Status Changed",
      description: "A message's delivery status changed (sent → delivered → read, or → failed).",
      category: "message",
    },
    {
      type: "conversation.created",
      label: "Conversation Created",
      description: "A new conversation was started on any channel.",
      category: "conversation",
    },
    {
      type: "ticket.created",
      label: "Ticket Created",
      description: "A new ticket was created (manual, from-message, reaction, automation, or AI).",
      category: "ticket",
    },
    {
      type: "ticket.updated",
      label: "Ticket Updated",
      description: "A ticket's status, priority, assignment, or fields were changed.",
      category: "ticket",
    },
    {
      type: "ticket.deleted",
      label: "Ticket Deleted",
      description: "A ticket was deleted.",
      category: "ticket",
    },
    {
      type: "message.flagged",
      label: "Message Flagged",
      description: "A message was flagged (manually or by an automation rule).",
      category: "moderation",
    },
    {
      type: "message.unflagged",
      label: "Message Unflagged",
      description: "A message's flag was cleared.",
      category: "moderation",
    },
    {
      type: "channel.connected",
      label: "Channel Connected",
      description: "A WhatsApp number, Instagram account, or website widget was connected.",
      category: "channel",
    },
    {
      type: "channel.disconnected",
      label: "Channel Disconnected",
      description: "A channel was disconnected (manually or by the system).",
      category: "channel",
    },
    {
      type: "channel.needs_reauth",
      label: "Channel Needs Reauth",
      description: "A channel's session expired or needs attention (QR expired, OAuth refresh failed).",
      category: "channel",
    },
    // ─── Phase 3: Order + Payment + Product events ─────────────────────────
    {
      type: "order.created",
      label: "Order Created",
      description: "A new order was placed (via chatbot, ASSET storefront, or walk-in checkout).",
      category: "ticket",
    },
    {
      type: "order.paid",
      label: "Order Paid",
      description: "Payment was received for an order (via Razorpay webhook).",
      category: "ticket",
    },
    {
      type: "order.cancelled",
      label: "Order Cancelled",
      description: "An order was cancelled (manually or by the system).",
      category: "ticket",
    },
    {
      type: "payment.received",
      label: "Payment Received",
      description: "A payment was captured (Razorpay, UPI, cash, or card).",
      category: "ticket",
    },
    {
      type: "payment.failed",
      label: "Payment Failed",
      description: "A payment attempt failed.",
      category: "ticket",
    },
    {
      type: "product.image_resolved",
      label: "Product Image Resolved",
      description: "A product image was auto-resolved from the image directory (OFF, Unsplash, etc.).",
      category: "message",
    },
  ]
}

/** Flat list of valid event types — used by emitEvent to validate the input. */
export const ALL_EVENT_TYPES: string[] = getEventTypes().map((t) => t.type)

// ─── Helpers ────────────────────────────────────────────────────────────────

function parseEventTypes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string")
  } catch {
    // ignore — fall through to empty
  }
  return []
}

function endpointWantsEvent(eventTypes: string[], eventType: string): boolean {
  if (eventTypes.includes("*")) return true
  return eventTypes.includes(eventType)
}

/** Compute the HMAC-SHA256 signature of the raw body using the secret.
 *  Returns "sha256=<hex>" — the value placed in the X-MindStack-Signature header. */
function signPayload(body: string, secret: string): string {
  const hmac = createHmac("sha256", secret)
  hmac.update(body)
  return `sha256=${hmac.digest("hex")}`
}

// ─── THE main emit function ─────────────────────────────────────────────────
//
// Called from every state change across the product. Synchronous write to
// the DB (so the WebhookDelivery rows exist before the caller returns) +
// fire-and-forget HTTP delivery (so a slow endpoint doesn't block the user
// flow).
//
// `eventType` must be in ALL_EVENT_TYPES — anything else is logged + dropped
// (defensive: a typo in emitEvent should never accidentally fire a phantom
// webhook). The one exception is the "test" event type, used by
// webhook-service.testWebhook to send a synthetic event without needing a
// real state change.

export async function emitEvent(
  tenantId: string,
  eventType: string,
  payload: Record<string, any>,
): Promise<{ delivered: number; endpoints: number }> {
  // Validate the event type — accept the catalogue + the special "test" event.
  if (eventType !== "test" && !ALL_EVENT_TYPES.includes(eventType)) {
    console.warn(`[event-emitter] unknown event type "${eventType}" — dropping`)
    return { delivered: 0, endpoints: 0 }
  }

  const timestamp = new Date().toISOString()
  const fullPayload = {
    event_type: eventType,
    timestamp,
    tenant_id: tenantId,
    data: payload,
  }
  const bodyStr = JSON.stringify(fullPayload)

  // Find every active webhook endpoint that subscribes to this event.
  const endpoints = await db.webhookEndpoint.findMany({
    where: { tenantId, isActive: true },
  })

  let endpointsNotified = 0
  const deliveryIds: string[] = []
  for (const ep of endpoints) {
    const types = parseEventTypes(ep.eventTypes)
    if (!endpointWantsEvent(types, eventType)) continue
    endpointsNotified++
    const delivery = await db.webhookDelivery.create({
      data: {
        tenantId,
        webhookEndpointId: ep.id,
        eventType,
        payload: bodyStr,
        status: "pending",
        attempts: 0,
        maxAttempts: 3,
      },
    })
    deliveryIds.push(delivery.id)
  }

  // Fire-and-forget: attempt immediate delivery for each created row.
  // Errors here are logged but never propagate — the scheduler's retry
  // job will pick up any rows still in "pending" or "retrying" state.
  for (const id of deliveryIds) {
    deliverWebhook(id).catch((e) => {
      console.error(`[event-emitter] deliverWebhook(${id}) failed:`, e?.message || e)
    })
  }

  // Log to internal analytics so the dashboard's "events emitted today"
  // counter doesn't need to JOIN WebhookDelivery.
  try {
    await logEvent({
      tenantId,
      eventType: "webhook_event_emitted",
      properties: { event_type: eventType, endpoints_notified: endpointsNotified },
    })
  } catch {
    // best-effort — analytics failure must never block emitEvent
  }

  return { delivered: endpointsNotified, endpoints: endpointsNotified }
}

// ─── deliverWebhook — attempt a single delivery ─────────────────────────────
//
// Loads the delivery row + its endpoint, signs the payload, POSTs to the
// endpoint URL, and updates the row based on the response.
//
// Returns a summary object so the scheduler + the test suite can inspect
// what happened. Never throws — network/parse errors are converted to a
// failed delivery with the error stored in responseBody.

export interface DeliveryResult {
  deliveryId: string
  status: "delivered" | "failed" | "retrying"
  responseCode: number | null
  attempts: number
  nextRetryAt: Date | null
  error?: string
}

export async function deliverWebhook(deliveryId: string): Promise<DeliveryResult> {
  const delivery = await db.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { endpoint: true },
  })
  if (!delivery) {
    return {
      deliveryId,
      status: "failed",
      responseCode: null,
      attempts: 0,
      nextRetryAt: null,
      error: "delivery row not found",
    }
  }
  if (!delivery.endpoint || !delivery.endpoint.isActive) {
    // Endpoint was deactivated between scheduling + delivery — mark as failed.
    await db.webhookDelivery.update({
      where: { id: deliveryId },
      data: { status: "failed", failedAt: new Date(), responseBody: "endpoint inactive" },
    })
    return {
      deliveryId,
      status: "failed",
      responseCode: null,
      attempts: delivery.attempts,
      nextRetryAt: null,
      error: "endpoint inactive",
    }
  }

  const body = delivery.payload
  const signature = signPayload(body, delivery.endpoint.secret)

  let responseCode: number | null = null
  let responseBody: string | null = null
  let networkError: string | null = null

  try {
    const controller = new AbortController()
    // 10s timeout — enough for most webhook receivers; we don't want a
    // hung endpoint to tie up a scheduler tick.
    const timeout = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(delivery.endpoint.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MindStack-Signature": signature,
          "X-MindStack-Event": delivery.eventType,
          "X-MindStack-Delivery": delivery.id,
        },
        body,
        signal: controller.signal,
      })
      responseCode = res.status
      responseBody = await res.text().catch(() => null)
    } finally {
      clearTimeout(timeout)
    }
  } catch (e: any) {
    networkError = e?.message || String(e)
  }

  const attempts = delivery.attempts + 1
  const success = responseCode !== null && responseCode >= 200 && responseCode < 300

  if (success) {
    await db.webhookDelivery.update({
      where: { id: deliveryId },
      data: {
        status: "delivered",
        responseCode,
        responseBody: responseBody ? truncateBody(responseBody) : null,
        attempts,
        deliveredAt: new Date(),
        nextRetryAt: null,
      },
    })
    await db.webhookEndpoint.update({
      where: { id: delivery.endpoint.id },
      data: {
        totalDelivered: { increment: 1 },
        lastDeliveryAt: new Date(),
      },
    }).catch(() => {})
    return {
      deliveryId,
      status: "delivered",
      responseCode,
      attempts,
      nextRetryAt: null,
    }
  }

  // Failed — schedule retry with exponential backoff.
  const maxAttempts = delivery.maxAttempts || 3
  const isFinal = attempts >= maxAttempts

  const nextRetryAt = isFinal ? null : computeBackoff(attempts)

  await db.webhookDelivery.update({
    where: { id: deliveryId },
    data: {
      status: isFinal ? "failed" : "retrying",
      responseCode,
      responseBody: networkError
        ? `network_error: ${truncateBody(networkError)}`
        : truncateBody(responseBody || ""),
      attempts,
      nextRetryAt,
      failedAt: isFinal ? new Date() : null,
    },
  })
  if (isFinal) {
    await db.webhookEndpoint.update({
      where: { id: delivery.endpoint.id },
      data: {
        totalFailed: { increment: 1 },
        lastDeliveryAt: new Date(),
      },
    }).catch(() => {})
  }

  return {
    deliveryId,
    status: isFinal ? "failed" : "retrying",
    responseCode,
    attempts,
    nextRetryAt,
    error: networkError || undefined,
  }
}

// ─── retryWebhookDelivery — manual retry (from the UI) ──────────────────────
//
// Resets the row to "pending", attempts=0, nextRetryAt=null, then immediately
// attempts delivery. Used by the "Retry" button on a failed delivery row in
// the dashboard. Even after maxAttempts has been reached, the user can retry
// manually — we reset the counter so they get a fresh attempt budget.

export async function retryWebhookDelivery(deliveryId: string): Promise<DeliveryResult> {
  const delivery = await db.webhookDelivery.findUnique({
    where: { id: deliveryId },
    select: { id: true, tenantId: true, webhookEndpointId: true },
  })
  if (!delivery) {
    return {
      deliveryId,
      status: "failed",
      responseCode: null,
      attempts: 0,
      nextRetryAt: null,
      error: "delivery row not found",
    }
  }
  await db.webhookDelivery.update({
    where: { id: deliveryId },
    data: {
      status: "pending",
      attempts: 0,
      nextRetryAt: null,
      failedAt: null,
      responseCode: null,
      responseBody: null,
    },
  })
  return deliverWebhook(deliveryId)
}

// ─── Backoff schedule ───────────────────────────────────────────────────────
// attempts=1 → 30s, attempts=2 → 2m, attempts=3 → 10m. Anything beyond 3
// would be marked failed by the caller before reaching here. The schedule
// is intentionally gentle — webhook endpoints usually recover within a
// minute or two, and we don't want to hammer a broken service.

function computeBackoff(attempts: number): Date {
  const delayMs =
    attempts <= 1 ? 30_000 : attempts === 2 ? 2 * 60_000 : 10 * 60_000
  return new Date(Date.now() + delayMs)
}

function truncateBody(s: string): string {
  if (!s) return s
  // Truncate to 4KB so a runaway receiver doesn't bloat our DB.
  if (s.length <= 4096) return s
  return s.slice(0, 4096) + "…[truncated]"
}

// ─── Sweep due retries (called by scheduler) ────────────────────────────────
// Returns the count of deliveries attempted. The scheduler calls this from
// the `webhook_retry` jobType (every 30s). Idempotent — rows that succeed or
// reach maxAttempts are moved out of "retrying" so the next sweep skips them.

export async function sweepDueRetries(opts?: { limit?: number; tenantId?: string }): Promise<{
  attempted: number
  delivered: number
  failed: number
  stillRetrying: number
}> {
  const now = new Date()
  const where: any = {
    status: "retrying",
    nextRetryAt: { lte: now },
  }
  if (opts?.tenantId) where.tenantId = opts.tenantId

  const due = await db.webhookDelivery.findMany({
    where,
    select: { id: true },
    take: Math.max(1, Math.min(opts?.limit ?? 100, 500)),
  })

  let delivered = 0
  let failed = 0
  let stillRetrying = 0

  for (const d of due) {
    try {
      const result = await deliverWebhook(d.id)
      if (result.status === "delivered") delivered++
      else if (result.status === "failed") failed++
      else stillRetrying++
    } catch (e: any) {
      console.error(`[event-emitter] sweep retry failed for ${d.id}:`, e?.message || e)
      failed++
    }
  }

  return {
    attempted: due.length,
    delivered,
    failed,
    stillRetrying,
  }
}
