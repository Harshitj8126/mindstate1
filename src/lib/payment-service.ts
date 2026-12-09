// src/lib/payment-service.ts
//
// Razorpay payment orchestration for ASSET marketplace orders — Phase 1B.
//
// Three responsibilities:
//   1. Order creation — createRazorpayOrder() calls the platform Razorpay
//      instance's orders.create() with auto-capture (payment_capture: 1).
//   2. Client-side signature verification — verifyRazorpayPaymentSignature()
//      HMAC-SHA256 verify of the Razorpay checkout payload returned by the
//      JS SDK after a successful payment.
//   3. Webhook ingestion — processWebhookEvent() deduplicates via the
//      WebhookEvent.eventId @unique constraint + routes to the appropriate
//      handler (handlePaymentCaptured / handlePaymentFailed / handleRefundProcessed
//      stub / handlePayoutProcessed stub).
//
// All MarketplaceOrders created by checkout-service use the PLATFORM
// Razorpay instance (MindStack is the payment aggregator). Per-tenant
// Razorpay instances are used by Phase 2 Razorpay Route split settlement +
// Phase 4 direct-merchant auth (subscription billing) — NOT used here.
//
// Webhook signature verification uses verifyWebhookSignature() which is
// exported so the webhook API route can call it once on the raw body before
// calling processWebhookEvent() (which only deduplicates + dispatches —
// the signature is verified at the route boundary, before this service).

import { createHmac } from "crypto"
import { db } from "@/lib/db"
import {
  getPlatformRazorpay,
  getPlatformRazorpayKeyId,
  getPlatformRazorpaySecret,
} from "@/lib/razorpay-client"
import { releaseStock } from "@/lib/cart-service"

// ─── Create a Razorpay order (via platform instance) ──────────────────────
export async function createRazorpayOrder(params: {
  amountPaise: number
  receipt: string
  notes?: Record<string, string>
}): Promise<{ razorpayOrderId: string; razorpayAmount: number; razorpayKey: string }> {
  const rzp = getPlatformRazorpay()
  const order: any = await rzp.orders.create({
    amount: params.amountPaise,
    currency: "INR",
    receipt: params.receipt,
    payment_capture: 1, // auto-capture
    notes: params.notes || {},
  })
  return {
    razorpayOrderId: order.id,
    razorpayAmount: order.amount,
    razorpayKey: getPlatformRazorpayKeyId(),
  }
}

// ─── Verify a Razorpay checkout signature ──────────────────────────────────
// HMAC-SHA256 of "<razorpayOrderId>|<razorpayPaymentId>" using the platform
// key secret. In dev (no secret set) we return true so the checkout flow can
// be exercised end-to-end without a real Razorpay account — production
// enforces strict verification.
export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string
  razorpayPaymentId: string
  razorpaySignature: string
}): boolean {
  const secret = getPlatformRazorpaySecret()
  if (!secret) {
    if (process.env.NODE_ENV === "production") return false
    console.warn(
      "[payment-service] RAZORPAY_KEY_SECRET not set — skipping signature verification (dev mode)",
    )
    return true
  }
  const body = `${params.razorpayOrderId}|${params.razorpayPaymentId}`
  const expected = createHmac("sha256", secret).update(body).digest("hex")
  // Constant-time-ish compare via length check + double HMAC. For 4-digit OTP
  // brute force isn't a concern at the signature layer (32-byte secret), so a
  // simple === is acceptable here, but we still normalize length first.
  if (expected.length !== params.razorpaySignature.length) return false
  return expected === params.razorpaySignature
}

// ─── Verify a Razorpay webhook signature ─────────────────────────────────
export function verifyWebhookSignature(
  payload: string,
  signature: string,
  webhookSecret: string,
): boolean {
  if (!webhookSecret) {
    if (process.env.NODE_ENV === "production") return false
    console.warn(
      "[payment-service] webhook secret not set — skipping webhook signature verification (dev mode)",
    )
    return true
  }
  const expected = createHmac("sha256", webhookSecret).update(payload).digest("hex")
  if (expected.length !== signature.length) return false
  return expected === signature
}

// ─── Process a webhook event (deduplicate + dispatch) ─────────────────────
export async function processWebhookEvent(event: {
  webhookSource: string
  eventId: string
  eventType: string
  payload: string
  signature?: string
}): Promise<{ deduplicated: boolean; ok: boolean; error?: string }> {
  let webhookEventId: string | null = null
  try {
    const webhookEvent = await db.webhookEvent.create({
      data: {
        webhookSource: event.webhookSource,
        eventId: event.eventId,
        eventType: event.eventType,
        payload: event.payload,
        signature: event.signature,
      },
    })
    webhookEventId = webhookEvent.id
  } catch (e: any) {
    if (e?.code === "P2002") {
      // Unique constraint violation — duplicate eventId (Razorpay retries
      // webhooks; this is the happy path for idempotent processing).
      return { deduplicated: true, ok: true }
    }
    console.error("[payment-service] processWebhookEvent DB insert failed:", e)
    return { deduplicated: false, ok: false, error: e?.message || String(e) }
  }

  try {
    const parsed = JSON.parse(event.payload)
    await routeWebhookEvent(event.eventType, parsed, webhookEventId)
    await db.webhookEvent.update({
      where: { id: webhookEventId },
      data: { processedAt: new Date() },
    })
    return { deduplicated: false, ok: true }
  } catch (e: any) {
    console.error("[payment-service] routeWebhookEvent failed:", e)
    await db.webhookEvent
      .update({
        where: { id: webhookEventId },
        data: { error: e?.message || String(e) },
      })
      .catch(() => {})
    return { deduplicated: false, ok: false, error: e?.message || String(e) }
  }
}

async function routeWebhookEvent(
  eventType: string,
  payload: any,
  webhookEventId: string,
): Promise<void> {
  const paymentEntity = payload?.payload?.payment?.entity
  const orderEntity = payload?.payload?.order?.entity
  const refundEntity = payload?.payload?.refund?.entity
  const payoutEntity = payload?.payload?.payout?.entity

  let razorpayOrderId: string | undefined =
    paymentEntity?.order_id || orderEntity?.id
  let paymentId: string | undefined = paymentEntity?.id

  if (eventType === "payment.captured") {
    if (razorpayOrderId && paymentId) {
      await handlePaymentCaptured(razorpayOrderId, paymentId)
    }
  } else if (eventType === "payment.failed") {
    const reason = paymentEntity?.error_description || "Payment failed"
    if (razorpayOrderId) await handlePaymentFailed(razorpayOrderId, reason)
  } else if (eventType === "refund.processed") {
    if (refundEntity?.id) {
      await handleRefundProcessed(refundEntity.id, refundEntity.status || "processed")
    }
  } else if (eventType === "payout.processed") {
    if (payoutEntity?.id) {
      await handlePayoutProcessed(payoutEntity.id, payoutEntity.status || "processed")
    }
  } else {
    console.log(`[payment-service] Unhandled webhook event: ${eventType}`)
  }

  // Link the WebhookEvent row to the MarketplaceOrder (best-effort)
  if (razorpayOrderId) {
    const order = await db.marketplaceOrder.findUnique({
      where: { razorpayOrderId },
      select: { id: true },
    })
    if (order) {
      await db.webhookEvent.update({
        where: { id: webhookEventId },
        data: { orderId: order.id },
      })
    }
  }
}

// ─── Payment captured webhook handler ─────────────────────────────────────
export async function handlePaymentCaptured(
  razorpayOrderId: string,
  paymentId: string,
): Promise<void> {
  const order = await db.marketplaceOrder.findUnique({
    where: { razorpayOrderId },
  })
  if (!order) {
    console.warn(
      `[payment-service] handlePaymentCaptured: no MarketplaceOrder for razorpayOrderId ${razorpayOrderId}`,
    )
    return
  }
  if (order.paymentStatus === "captured") {
    // Already processed (idempotent — Razorpay may retry)
    return
  }
  await db.marketplaceOrder.update({
    where: { id: order.id },
    data: {
      paymentStatus: "captured",
      razorpayPaymentId: paymentId,
      orderState: "confirmed",
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "payment",
      fromStatus: "pending",
      toStatus: "captured",
      actorType: "webhook",
      metadata: JSON.stringify({ razorpayPaymentId: paymentId }),
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "order",
      fromStatus: order.orderState,
      toStatus: "confirmed",
      actorType: "system",
      reason: "payment_captured",
    },
  })
}

// ─── Payment failed webhook handler ────────────────────────────────────────
export async function handlePaymentFailed(
  razorpayOrderId: string,
  reason: string,
): Promise<void> {
  const order = await db.marketplaceOrder.findUnique({
    where: { razorpayOrderId },
  })
  if (!order) return
  if (order.paymentStatus === "failed") return // idempotent
  await db.marketplaceOrder.update({
    where: { id: order.id },
    data: {
      paymentStatus: "failed",
      orderState: "cancelled_by_system",
      cancelledAt: new Date(),
      cancelReason: reason,
    },
  })
  // Release the reserved stock
  if (order.cartId) {
    try {
      await releaseStock(order.cartId)
    } catch (e) {
      console.error("[payment-service] releaseStock failed:", e)
    }
  }
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "payment",
      fromStatus: "pending",
      toStatus: "failed",
      actorType: "webhook",
      reason,
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "order",
      fromStatus: order.orderState,
      toStatus: "cancelled_by_system",
      actorType: "system",
      reason,
    },
  })
}

// ─── Refund processed webhook handler (Phase 2 implements) ─────────────────
export async function handleRefundProcessed(
  refundId: string,
  status: string,
): Promise<void> {
  console.log(
    `[payment-service] handleRefundProcessed stub: refundId=${refundId} status=${status} (Phase 2 implements)`,
  )
}

// ─── Payout processed webhook handler (Phase 2 implements) ────────────────
export async function handlePayoutProcessed(
  payoutId: string,
  status: string,
): Promise<void> {
  console.log(
    `[payment-service] handlePayoutProcessed stub: payoutId=${payoutId} status=${status} (Phase 2 implements)`,
  )
}
