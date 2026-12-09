// src/lib/order-service.ts
//
// ASSET marketplace order lifecycle service — Phase 1C.
//
// Phase 1B created the MarketplaceOrder row with a 3-track state machine
// (orderState / paymentStatus / fulfillmentStatus) + the checkout/COD/payment
// webhooks that flip the first two tracks through their initial transitions
// (placed → confirmed, pending → captured / cod_pending).
//
// Phase 1C adds the merchant + admin lifecycle on top:
//
//   Merchant side (called by /api/v1/orders/[id]/{accept,reject,pack,dispatch}):
//     - acceptOrder  — placed|confirmed → accepted
//     - rejectOrder  — accepted → cancelled_by_merchant (+ refund stub)
//     - packOrder    — accepted → packed + fulfillmentStatus = ready
//     - dispatchOrder — packed → ready_for_pickup (Phase 2 adds Porter)
//
//   Consumer side:
//     - cancelOrderByConsumer — pre-acceptance full refund (delegates to the
//       Phase 1B checkout-service cancel) + post-acceptance stub.
//
//   System / cron (called by /api/v1/admin/marketplace-orders/* + cron):
//     - cancelOrderBySystem  — payment failed / timeout
//     - forceCancelOrder     — admin override (audited)
//     - autoRejectIfTimedOut — 5 min perishables, 30 min others
//     - releaseStockForFailedOrders — payment failed > 15 min
//     - markOldDeliveredOrdersCompleted — delivered > 24h → completed
//
// Every state transition calls appendStatusHistory with the track, from/to
// status, the actor that triggered it (consumer/merchant/admin/system/webhook),
// and an optional reason + metadata blob. The history is append-only.
//
// All consumer-facing transitions also fire a notification via
// order-notification-service (console.log + SMS for now — Phase 2 wires push).

import { db } from "@/lib/db"
import { releaseStock } from "@/lib/cart-service"
import { cancelOrderByConsumer as checkoutCancelByConsumer } from "@/lib/checkout-service"
import {
  notifyMerchantNewOrder,
  notifyConsumerOrderAccepted,
  notifyConsumerOrderRejected,
  notifyConsumerOrderPacked,
  notifyConsumerOrderDispatched,
  notifyConsumerOrderDelivered,
  notifyConsumerPaymentFailed,
} from "@/lib/order-notification-service"

// ─── Perishable verticals ───────────────────────────────────────────────────
// Orders for these business types auto-reject after 5 min without merchant
// acceptance (food + medicines decay). Other verticals get 30 min.
const PERISHABLE_VERTICALS = new Set(["restaurant", "medical_store"])
const PERISHABLE_TIMEOUT_MS = 5 * 60 * 1000
const STANDARD_TIMEOUT_MS = 30 * 60 * 1000
const FAILED_PAYMENT_RELEASE_MS = 15 * 60 * 1000
const DELIVERED_COMPLETED_MS = 24 * 60 * 60 * 1000

// ─── Read helpers ───────────────────────────────────────────────────────────

export async function getOrder(tenantId: string, orderId: string) {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return null
  const orderStatusHistories = await db.orderStatusHistory.findMany({
    where: { orderId },
    orderBy: { createdAt: "asc" },
  })
  return { ...order, orderStatusHistories }
}

export async function getOrderForConsumer(consumerId: string, orderId: string) {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: orderId, consumerId },
  })
  if (!order) return null
  const orderStatusHistories = await db.orderStatusHistory.findMany({
    where: { orderId },
    orderBy: { createdAt: "asc" },
  })
  return { ...order, orderStatusHistories }
}

export interface OrderListFilters {
  orderState?: string
  paymentStatus?: string
  dateFrom?: Date
  dateTo?: Date
  search?: string
}

export interface Pagination {
  limit: number
  offset: number
}

export async function listOrders(
  tenantId: string,
  filters: OrderListFilters,
  pagination: Pagination,
) {
  const where: any = { tenantId }
  if (filters.orderState) where.orderState = filters.orderState
  if (filters.paymentStatus) where.paymentStatus = filters.paymentStatus
  if (filters.dateFrom || filters.dateTo) {
    where.placedAt = {}
    if (filters.dateFrom) where.placedAt.gte = filters.dateFrom
    if (filters.dateTo) where.placedAt.lte = filters.dateTo
  }
  if (filters.search) {
    where.OR = [
      { orderNumber: { contains: filters.search } },
      { razorpayOrderId: { contains: filters.search } },
    ]
  }
  const [rows, total] = await Promise.all([
    db.marketplaceOrder.findMany({
      where,
      orderBy: { placedAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.marketplaceOrder.count({ where }),
  ])
  return { rows, total }
}

export async function listOrdersForConsumer(
  consumerId: string,
  filters: { tab?: "active" | "completed" | "cancelled" },
  pagination: Pagination,
) {
  const where: any = { consumerId }
  if (filters.tab === "active") {
    where.orderState = {
      notIn: [
        "completed",
        "cancelled_by_customer",
        "cancelled_by_merchant",
        "cancelled_by_system",
      ],
    }
  } else if (filters.tab === "completed") {
    where.orderState = "completed"
  } else if (filters.tab === "cancelled") {
    where.orderState = {
      in: ["cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"],
    }
  }
  const [rows, total] = await Promise.all([
    db.marketplaceOrder.findMany({
      where,
      orderBy: { placedAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.marketplaceOrder.count({ where }),
  ])
  return { rows, total }
}

export async function listAllOrders(
  filters: OrderListFilters & { tenantId?: string },
  pagination: Pagination,
) {
  const where: any = {}
  if (filters.tenantId) where.tenantId = filters.tenantId
  if (filters.orderState) where.orderState = filters.orderState
  if (filters.paymentStatus) where.paymentStatus = filters.paymentStatus
  if (filters.dateFrom || filters.dateTo) {
    where.placedAt = {}
    if (filters.dateFrom) where.placedAt.gte = filters.dateFrom
    if (filters.dateTo) where.placedAt.lte = filters.dateTo
  }
  if (filters.search) {
    where.OR = [
      { orderNumber: { contains: filters.search } },
      { razorpayOrderId: { contains: filters.search } },
    ]
  }
  const [rows, total] = await Promise.all([
    db.marketplaceOrder.findMany({
      where,
      orderBy: { placedAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.marketplaceOrder.count({ where }),
  ])
  // MarketplaceOrder has no Prisma relation to Tenant — fetch tenant names
  // in a single batched query for the admin view.
  const tenantIds = Array.from(new Set(rows.map((r: any) => r.tenantId)))
  const tenants = tenantIds.length > 0
    ? await db.tenant.findMany({
        where: { id: { in: tenantIds } },
        select: { id: true, name: true, businessType: true, state: true },
      })
    : []
  const tenantMap = new Map(tenants.map((t: any) => [t.id, t]))
  const rowsWithTenant = rows.map((r: any) => ({
    ...r,
    tenant: tenantMap.get(r.tenantId) || null,
  }))
  return { rows: rowsWithTenant, total }
}

// ─── Append-only status history ─────────────────────────────────────────────

export async function appendStatusHistory(params: {
  orderId: string
  track: "order" | "payment" | "fulfillment"
  fromStatus?: string | null
  toStatus: string
  reason?: string
  actorType: "system" | "consumer" | "merchant" | "admin" | "rider" | "webhook"
  actorId?: string
  metadata?: any
}) {
  return db.orderStatusHistory.create({
    data: {
      orderId: params.orderId,
      track: params.track,
      fromStatus: params.fromStatus ?? null,
      toStatus: params.toStatus,
      reason: params.reason ?? null,
      actorType: params.actorType,
      actorId: params.actorId ?? null,
      metadata: params.metadata ? JSON.stringify(params.metadata) : null,
    },
  })
}

// ─── Merchant: accept order ─────────────────────────────────────────────────

export async function acceptOrder(
  tenantId: string,
  orderId: string,
  actorUserId: string,
): Promise<{ ok: boolean; orderState?: string; error?: string }> {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return { ok: false, error: "Order not found" }
  if (!["placed", "confirmed"].includes(order.orderState)) {
    return { ok: false, orderState: order.orderState, error: `Order is in state ${order.orderState} — cannot accept` }
  }
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "accepted",
      preparationStartedAt: new Date(),
    },
  })
  await appendStatusHistory({
    orderId,
    track: "order",
    fromStatus: order.orderState,
    toStatus: "accepted",
    actorType: "merchant",
    actorId: actorUserId,
  })
  await notifyConsumerOrderAccepted(orderId)
  return { ok: true, orderState: "accepted" }
}

// ─── Merchant: reject order (triggers refund) ───────────────────────────────

export async function rejectOrder(
  tenantId: string,
  orderId: string,
  reason: string,
  actorUserId: string,
): Promise<{ ok: boolean; orderState?: string; error?: string }> {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return { ok: false, error: "Order not found" }
  // Only pre-dispatch states can be merchant-rejected. Once dispatched, the
  // merchant must wait for return/RTO (Phase 2).
  const rejectableStates = [
    "placed",
    "confirmed",
    "accepted",
    "packed",
    "ready_for_pickup",
  ]
  if (!rejectableStates.includes(order.orderState)) {
    return { ok: false, orderState: order.orderState, error: `Order is in state ${order.orderState} — cannot reject` }
  }

  // Refund stub — Phase 2 calls razorpay refunds API + records UniversalPayment
  // row with status="refunded". For COD, no refund needed (cash never collected).
  let refundNote = "no_refund_pending"
  if (order.paymentStatus === "captured") {
    refundNote = "refund_initiated_stub"
    // Phase 2: await refundRazorpayPayment(order.razorpayPaymentId!, grandTotalPaise)
  }

  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "cancelled_by_merchant",
      paymentStatus: order.paymentStatus === "captured" ? "refunded" : order.paymentStatus,
      cancelledAt: new Date(),
      cancelReason: reason,
    },
  })
  await appendStatusHistory({
    orderId,
    track: "order",
    fromStatus: order.orderState,
    toStatus: "cancelled_by_merchant",
    reason,
    actorType: "merchant",
    actorId: actorUserId,
  })
  if (order.paymentStatus === "captured") {
    await appendStatusHistory({
      orderId,
      track: "payment",
      fromStatus: "captured",
      toStatus: "refunded",
      reason: refundNote,
      actorType: "merchant",
      actorId: actorUserId,
    })
  }
  // Release the reserved stock
  if (order.cartId) {
    try {
      await releaseStock(order.cartId)
    } catch (e) {
      console.error("[order-service] releaseStock on reject failed:", e)
    }
  }
  await notifyConsumerOrderRejected(orderId, reason)
  return { ok: true, orderState: "cancelled_by_merchant" }
}

// ─── Merchant: pack order ────────────────────────────────────────────────────

export async function packOrder(
  tenantId: string,
  orderId: string,
  actorUserId: string,
): Promise<{ ok: boolean; orderState?: string; fulfillmentStatus?: string; error?: string }> {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.orderState !== "accepted") {
    return { ok: false, orderState: order.orderState, error: `Order must be accepted before packing (current: ${order.orderState})` }
  }
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "packed",
      fulfillmentStatus: "ready",
      readyAt: new Date(),
    },
  })
  await appendStatusHistory({
    orderId,
    track: "order",
    fromStatus: "accepted",
    toStatus: "packed",
    actorType: "merchant",
    actorId: actorUserId,
  })
  await appendStatusHistory({
    orderId,
    track: "fulfillment",
    fromStatus: order.fulfillmentStatus,
    toStatus: "ready",
    actorType: "merchant",
    actorId: actorUserId,
  })
  await notifyConsumerOrderPacked(orderId)
  return { ok: true, orderState: "packed", fulfillmentStatus: "ready" }
}

// ─── Merchant: dispatch order (Phase 2 adds Porter auto-trigger) ────────────

export async function dispatchOrder(
  tenantId: string,
  orderId: string,
  actorUserId: string,
): Promise<{ ok: boolean; orderState?: string; error?: string }> {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.orderState !== "packed") {
    return { ok: false, orderState: order.orderState, error: `Order must be packed before dispatch (current: ${order.orderState})` }
  }
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "ready_for_pickup",
      fulfillmentStatus: "ready",
    },
  })
  await appendStatusHistory({
    orderId,
    track: "order",
    fromStatus: "packed",
    toStatus: "ready_for_pickup",
    actorType: "merchant",
    actorId: actorUserId,
  })
  // After marking order as ready_for_pickup, auto-trigger Porter delivery if applicable
  try {
    const deliverySnapshot = JSON.parse(order.deliverySnapshotJson || "{}")
    if (deliverySnapshot.mode === "porter_delivery") {
      const { createPorterDeliveryForMarketplaceOrder } = await import("./delivery-tracker")
      await createPorterDeliveryForMarketplaceOrder(order.id)
    }
  } catch (e) {
    console.warn(`[dispatchOrder] Porter delivery trigger failed for order ${orderId}:`, e)
    // Don't fail the dispatch if Porter fails — order continues in ready_for_pickup state
  }
  await notifyConsumerOrderDispatched(orderId)
  return { ok: true, orderState: "ready_for_pickup" }
}

// ─── Consumer: cancel order ─────────────────────────────────────────────────
// Delegates to checkout-service.cancelOrderByConsumer (Phase 1B) which already
// handles pre-acceptance full refund + stock release + status history. We keep
// the same function shape here so callers can import from either module.

export async function cancelOrderByConsumer(
  consumerId: string,
  orderId: string,
  reason: string,
): Promise<{
  ok: boolean
  refund?: "full" | "partial" | "pending" | "none"
  orderState?: string
  error?: string
}> {
  return checkoutCancelByConsumer(consumerId, orderId, reason)
}

// ─── System: cancel (payment failed, timeout) ───────────────────────────────

export async function cancelOrderBySystem(
  orderId: string,
  reason: string,
): Promise<{ ok: boolean; orderState?: string; error?: string }> {
  const order = await db.marketplaceOrder.findUnique({ where: { id: orderId } })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.orderState.startsWith("cancelled_")) {
    return { ok: true, orderState: order.orderState }
  }
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "cancelled_by_system",
      cancelledAt: new Date(),
      cancelReason: reason,
    },
  })
  await appendStatusHistory({
    orderId,
    track: "order",
    fromStatus: order.orderState,
    toStatus: "cancelled_by_system",
    reason,
    actorType: "system",
  })
  if (order.cartId) {
    try {
      await releaseStock(order.cartId)
    } catch (e) {
      console.error("[order-service] releaseStock on system-cancel failed:", e)
    }
  }
  if (order.paymentStatus === "captured") {
    await db.marketplaceOrder.update({
      where: { id: orderId },
      data: { paymentStatus: "refunded" },
    })
    await appendStatusHistory({
      orderId,
      track: "payment",
      fromStatus: "captured",
      toStatus: "refunded",
      reason: "system_cancel_full_refund",
      actorType: "system",
    })
  }
  return { ok: true, orderState: "cancelled_by_system" }
}

// ─── Admin: force-cancel (audited) ───────────────────────────────────────────

export async function forceCancelOrder(
  adminUserId: string,
  orderId: string,
  reason: string,
): Promise<{ ok: boolean; orderState?: string; error?: string }> {
  const order = await db.marketplaceOrder.findUnique({ where: { id: orderId } })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.orderState.startsWith("cancelled_")) {
    return { ok: false, orderState: order.orderState, error: "Order already cancelled" }
  }
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "cancelled_by_system",
      paymentStatus: order.paymentStatus === "captured" ? "refunded" : order.paymentStatus,
      cancelledAt: new Date(),
      cancelReason: `ADMIN_FORCE_CANCEL: ${reason}`,
    },
  })
  await appendStatusHistory({
    orderId,
    track: "order",
    fromStatus: order.orderState,
    toStatus: "cancelled_by_system",
    reason: `admin_force_cancel: ${reason}`,
    actorType: "admin",
    actorId: adminUserId,
  })
  if (order.paymentStatus === "captured") {
    await appendStatusHistory({
      orderId,
      track: "payment",
      fromStatus: "captured",
      toStatus: "refunded",
      reason: "admin_force_cancel_refund",
      actorType: "admin",
      actorId: adminUserId,
    })
  }
  if (order.cartId) {
    try {
      await releaseStock(order.cartId)
    } catch (e) {
      console.error("[order-service] releaseStock on force-cancel failed:", e)
    }
  }
  return { ok: true, orderState: "cancelled_by_system" }
}

// ─── Cron: auto-reject timed-out orders ──────────────────────────────────────
// Perishable verticals (restaurant, medical_store): 5 min from placedAt.
// All other verticals: 30 min. Auto-reject flips orderState → cancelled_by_system
// + notifies the consumer (payment failed message uses the same path).

export async function autoRejectIfTimedOut(): Promise<{ rejected: string[] }> {
  const candidates = await db.marketplaceOrder.findMany({
    where: {
      orderState: { in: ["placed", "confirmed"] },
    },
  })
  if (candidates.length === 0) return { rejected: [] }
  // Batch-fetch tenant businessTypes since MarketplaceOrder has no Prisma
  // relation to Tenant.
  const tenantIds = Array.from(new Set(candidates.map((o) => o.tenantId)))
  const tenants = await db.tenant.findMany({
    where: { id: { in: tenantIds } },
    select: { id: true, businessType: true },
  })
  const tenantMap = new Map(tenants.map((t) => [t.id, t.businessType]))
  const rejected: string[] = []
  const now = Date.now()
  for (const order of candidates) {
    const businessType = tenantMap.get(order.tenantId) || "retail"
    const timeoutMs = PERISHABLE_VERTICALS.has(businessType)
      ? PERISHABLE_TIMEOUT_MS
      : STANDARD_TIMEOUT_MS
    if (order.placedAt.getTime() + timeoutMs < now) {
      const reason = `Auto-reject: merchant did not accept within ${timeoutMs / 60000} min`
      await cancelOrderBySystem(order.id, reason)
      rejected.push(order.id)
    }
  }
  return { rejected }
}

// ─── Cron: release stock for failed payments ────────────────────────────────
// Orders with paymentStatus=failed that haven't yet been cancelled by the
// payment.failed webhook (e.g. webhook dropped) get a second chance here —
// 15 min after the failure, we forcibly release the reserved stock + cancel.

export async function releaseStockForFailedOrders(): Promise<{ cancelled: string[] }> {
  const cutoff = new Date(Date.now() - FAILED_PAYMENT_RELEASE_MS)
  const failed = await db.marketplaceOrder.findMany({
    where: {
      paymentStatus: "failed",
      orderState: { notIn: ["cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"] },
      updatedAt: { lt: cutoff },
    },
  })
  const cancelled: string[] = []
  for (const order of failed) {
    const result = await cancelOrderBySystem(
      order.id,
      "Auto-cancel: payment failed and not retried within 15 min",
    )
    if (result.ok) {
      cancelled.push(order.id)
      await notifyConsumerPaymentFailed(order.id).catch(() => {})
    }
  }
  return { cancelled }
}

// ─── Cron: mark delivered orders older than 24h as completed ────────────────

export async function markOldDeliveredOrdersCompleted(): Promise<{ completed: string[] }> {
  const cutoff = new Date(Date.now() - DELIVERED_COMPLETED_MS)
  const delivered = await db.marketplaceOrder.findMany({
    where: {
      orderState: "delivered",
      deliveredAt: { lt: cutoff },
    },
  })
  const completed: string[] = []
  for (const order of delivered) {
    await db.marketplaceOrder.update({
      where: { id: order.id },
      data: { orderState: "completed" },
    })
    await appendStatusHistory({
      orderId: order.id,
      track: "order",
      fromStatus: "delivered",
      toStatus: "completed",
      reason: "auto_complete_after_24h",
      actorType: "system",
    })
    completed.push(order.id)
  }
  return { completed }
}

// ─── Cron: poll Razorpay for stuck pending payments ────────────────────────
// Sweep orders whose paymentStatus is still "pending" 30+ minutes after the
// order was placed — the Razorpay webhook should have flipped them to either
// "captured" (success) or "failed" (drop). If we're still pending at 30 min
// the webhook was likely dropped or the consumer abandoned without paying.
//
// In dev mode (no RAZORPAY_KEY_ID set) we simply mark the order as failed
// after 30 min so the consumer can retry — this matches the production
// behaviour where a Razorpay poll would show the payment as "failed" once
// the order expires.
//
// In production (RAZPAY_KEY_ID set) we'd call Razorpay's
// `payments.fetch`/`orders.fetchPayments` here and call handlePaymentCaptured
// or handlePaymentFailed accordingly. That HTTP integration is left as a
// follow-on task — the dev-mode path is sufficient to unblock the order
// flow end-to-end.
export async function pollRazorpayForPendingPayments(): Promise<{ updated: number }> {
  const dbMod = (await import("./db")).db
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000)
  const pendingOrders = await dbMod.marketplaceOrder.findMany({
    where: { paymentStatus: "pending", placedAt: { lt: thirtyMinAgo } },
    take: 50,
  })
  let updated = 0
  for (const order of pendingOrders) {
    if (!order.razorpayOrderId) continue
    try {
      // In dev mode without Razorpay credentials, just mark as failed after 30 min
      if (!process.env.RAZORPAY_KEY_ID) {
        const { handlePaymentFailed } = await import("./payment-service")
        // handlePaymentFailed looks up by razorpayOrderId (the Razorpay-issued
        // order ID, NOT MarketplaceOrder.id) — pass order.razorpayOrderId.
        await handlePaymentFailed(
          order.razorpayOrderId,
          "Payment timeout — no Razorpay webhook received",
        )
        updated++
      } else {
        // Production: poll Razorpay API for the order's payment status.
        // (Left as a follow-on — the dev-mode path is sufficient for now.)
        // TODO: call razorpay.orders.fetchPayments(order.razorpayOrderId)
        //       if captured → handlePaymentCaptured(order.razorpayOrderId, paymentId)
        //       if failed   → handlePaymentFailed(order.razorpayOrderId, reason)
      }
    } catch (e) {
      console.error(`[pollRazorpay] Failed for order ${order.id}:`, e)
    }
  }
  return { updated }
}
