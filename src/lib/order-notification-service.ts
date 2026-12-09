// src/lib/order-notification-service.ts
//
// ASSET marketplace order notification service — Phase 1C → Phase 2 wired.
//
// Each function fetches the order from DB, formats a human-readable message,
// console.logs it for server-side audit, and then tries to actually deliver
// the notification via every available channel:
//   1. SMS via `sms-service.sendSms` to the customer snapshot phone
//      (dev-mode console.log if no MSG91_API_KEY).
//   2. Consumer push via FCM (consumer-push-service.sendConsumerPushNotification)
//      — looks up active AssetConsumerPushSubscription rows for the
//      MarketplaceOrder.consumerId and sends an FCM multicast.
//      (dev-mode console.log if firebase-admin isn't configured).
//   3. For merchant notifications: merchant push via push-service.sendPushNotification
//      — looks up PushSubscription rows for the tenant's dashboard users
//      (the dashboard's web push subscription).
//
// Every delivery is wrapped in try/catch — a notification failure MUST NEVER
// break the main order flow (accept/pack/dispatch etc.). console.log remains
// the universal fallback so the audit trail is intact even when no channel
// is configured.

import { db } from "@/lib/db"
import { sendSms } from "@/lib/sms-service"
import { sendConsumerPushNotification } from "@/lib/consumer-push-service"
import { sendPushNotification } from "@/lib/push-service"

// ─── Helpers ───────────────────────────────────────────────────────────────

async function loadOrder(orderId: string) {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      orderNumber: true,
      tenantId: true,
      grandTotalPaise: true,
      customerSnapshotJson: true,
      paymentStatus: true,
      orderState: true,
      // Phase 2: pull the consumerId + storefrontId so we can target push.
      consumerId: true,
      storefrontId: true,
    },
  })
  return order
}

function fmtAmount(paise: number): string {
  return (paise / 100).toFixed(2)
}

function customerPhone(order: { customerSnapshotJson: string }): string | null {
  try {
    const snap = JSON.parse(order.customerSnapshotJson)
    return snap?.phone || null
  } catch {
    return null
  }
}

function customerName(order: { customerSnapshotJson: string }): string {
  try {
    const snap = JSON.parse(order.customerSnapshotJson)
    return snap?.name || snap?.phone || "Customer"
  } catch {
    return "Customer"
  }
}

/**
 * Send a push notification to the consumer who placed the order (if any).
 * Looks up the AssetConsumerPushSubscription rows for the order's consumerId.
 * Silently no-ops when the order has no consumerId (e.g. guest checkout) or
 * when firebase-admin isn't configured (dev mode — sendConsumerPushNotification
 * logs to console and returns simulated success).
 */
async function pushConsumer(orderId: string, title: string, body: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order || !order.consumerId) return
    await sendConsumerPushNotification([order.consumerId], {
      notification: { title, body },
      data: { orderId: order.id, orderNumber: order.orderNumber, type: "order_update" },
      android: { channelId: "orders", priority: "high" },
    }, { logLabel: "order-notify:consumer", quiet: true })
  } catch (e: any) {
    console.warn(`[order-notify:consumer] push failed for ${orderId}:`, e?.message || e)
  }
}

/**
 * Send a web push notification to the merchant's dashboard users.
 * push-service.sendPushNotification already handles notification preferences,
 * the NotificationLog insert, and the dev-mode console.log fallback.
 */
async function pushMerchant(tenantId: string, title: string, body: string): Promise<void> {
  try {
    await sendPushNotification(tenantId, {
      title,
      body,
      tag: "new_order",
      url: "/dashboard?subTab=orders",
    })
  } catch (e: any) {
    console.warn(`[order-notify:merchant] push failed for tenant ${tenantId}:`, e?.message || e)
  }
}

// ─── Merchant-facing ────────────────────────────────────────────────────────

export async function notifyMerchantNewOrder(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `New order ${order.orderNumber} from ${customerName(order)} — ₹${fmtAmount(order.grandTotalPaise)}`
    console.log(`[order-notify:merchant] ${msg}`)
    // Phase 2 — real push: looks up all PushSubscription rows for the
    // tenant's dashboard users and sends via push-service. The push-service
    // also writes a NotificationLog row (for the dashboard notification
    // inbox) + handles dev-mode console.log fallback.
    await pushMerchant(order.tenantId, "New order", msg)
  } catch (e: any) {
    console.warn(`[order-notify:merchant] notifyMerchantNewOrder failed for ${orderId}:`, e?.message || e)
  }
}

// ─── Consumer-facing ────────────────────────────────────────────────────────

export async function notifyConsumerOrderConfirmed(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Your order ${order.orderNumber} is confirmed. Total: ₹${fmtAmount(order.grandTotalPaise)}`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Order confirmed", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerOrderConfirmed failed for ${orderId}:`, e?.message || e)
  }
}

export async function notifyConsumerOrderAccepted(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Merchant accepted your order ${order.orderNumber}`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Order accepted", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerOrderAccepted failed for ${orderId}:`, e?.message || e)
  }
}

export async function notifyConsumerOrderRejected(
  orderId: string,
  reason: string,
): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Order ${order.orderNumber} rejected: ${reason}. Refund initiated.`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Order rejected", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerOrderRejected failed for ${orderId}:`, e?.message || e)
  }
}

export async function notifyConsumerOrderPacked(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Your order ${order.orderNumber} is packed and ready`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Order packed", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerOrderPacked failed for ${orderId}:`, e?.message || e)
  }
}

export async function notifyConsumerOrderDispatched(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Your order ${order.orderNumber} has been dispatched`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Order dispatched", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerOrderDispatched failed for ${orderId}:`, e?.message || e)
  }
}

export async function notifyConsumerOrderDelivered(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Your order ${order.orderNumber} has been delivered. Rate your order.`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Order delivered", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerOrderDelivered failed for ${orderId}:`, e?.message || e)
  }
}

export async function notifyConsumerPaymentFailed(orderId: string): Promise<void> {
  try {
    const order = await loadOrder(orderId)
    if (!order) return
    const msg = `Payment for order ${order.orderNumber} failed. Please retry.`
    console.log(`[order-notify:consumer] ${msg}`)
    const phone = customerPhone(order)
    if (phone) await sendSms(phone, msg).catch(() => {})
    await pushConsumer(orderId, "Payment failed", msg)
  } catch (e: any) {
    console.warn(`[order-notify:consumer] notifyConsumerPaymentFailed failed for ${orderId}:`, e?.message || e)
  }
}
