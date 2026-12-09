// src/lib/proof-of-delivery-service.ts
//
// ASSET marketplace proof-of-delivery service — Phase 2.
//
// Closes the gap between "out_for_delivery" and "delivered": every
// MarketplaceOrder needs a verifiable proof-of-delivery step before we flip
// orderState → delivered. We use a 4-digit OTP that the rider reads from the
// consumer's phone (or the consumer hands to the rider) and submits via the
// Porter webhook `order.delivered` event (or the merchant manual entry path).
//
// The OTP is generated when createPorterDeliveryForMarketplaceOrder runs and
// stored on the order + sent to the consumer via SMS. The rider collects the
// OTP from the consumer at the door, and the Porter webhook (or merchant
// manual entry) calls markDelivered(orderId, "otp", { otp }) which:
//   1. Verifies the OTP matches order.deliveryOtp + has not expired
//   2. Flips orderState → delivered + fulfillmentStatus → delivered
//   3. Computes returnWindowEndsAt = deliveredAt + (policy.returnWindowDays * 24h)
//   4. Updates the linked DeliveryOrder with status=delivered + proof-of-delivery data
//   5. Appends 2 OrderStatusHistory rows (order track + fulfillment track)
//   6. Notifies consumer + merchant (SMS stub via order-notification-service)
//
// Signature / photo / manual verification methods are also supported for
// edge cases (no phone, broken SMS gateway) — manual is admin-only and is
// flagged in the metadata so audits can spot non-OTP deliveries.
//
// All money in paise (Int) — not used here but the convention holds.

import { db } from "@/lib/db"
import { sendSms } from "@/lib/sms-service"
import {
  notifyConsumerOrderDelivered,
} from "@/lib/order-notification-service"

// ─── OTP generation ──────────────────────────────────────────────────────────
// 4-digit numeric OTP. crypto.randomInt gives a uniform distribution across
// [0, 9999] — padStart to keep the leading zeros (the OTP can start with 0).

export function generateDeliveryOtp(): string {
  // Use Web Crypto's getRandomValues in edge runtimes; Node's crypto in
  // server. Both are available — pick whichever is global.
  const g: any = globalThis as any
  let n: number
  if (typeof g.crypto?.randomInt === "function") {
    n = g.crypto.randomInt(0, 10000)
  } else if (typeof g.crypto?.getRandomValues === "function") {
    const buf = new Uint16Array(1)
    g.crypto.getRandomValues(buf)
    n = buf[0] % 10000
  } else {
    n = Math.floor(Math.random() * 10000)
  }
  return String(n).padStart(4, "0")
}

// ─── Send the delivery OTP to the consumer ──────────────────────────────────
// Reads the order, sends an SMS with the OTP to the customer snapshot phone.
// The OTP must already be stored on the order (set by
// createPorterDeliveryForMarketplaceOrder). Returns { sent: false, reason }
// if no OTP / no phone; { sent: true } otherwise (dev-mode SMS always succeeds).

export async function sendDeliveryOtp(orderId: string): Promise<{ sent: boolean; reason?: string }> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { id: true, orderNumber: true, deliveryOtp: true, customerSnapshotJson: true },
  })
  if (!order) return { sent: false, reason: "Order not found" }
  if (!order.deliveryOtp) return { sent: false, reason: "No delivery OTP set on order" }
  let phone: string | null = null
  try {
    const snap = JSON.parse(order.customerSnapshotJson || "{}")
    phone = snap?.phone || null
  } catch { /* ignore */ }
  if (!phone) return { sent: false, reason: "No consumer phone on snapshot" }
  const msg = `Your ASSET delivery OTP for order ${order.orderNumber} is ${order.deliveryOtp}. Share it with the rider to confirm delivery. Valid for 24 hours.`
  const res = await sendSms(phone, msg).catch(() => null)
  if (!res || !res.ok) return { sent: false, reason: res?.error || "SMS send failed" }
  return { sent: true }
}

// ─── Verify the delivery OTP ─────────────────────────────────────────────────
// Called by the Porter webhook `order.delivered` handler (or the merchant
// manual entry API). Returns { verified: false, reason } if the OTP doesn't
// match, no OTP is set, or the OTP has expired (deliveryOtpExpiresAt < now).
// On success, returns { verified: true, expiresAt? }.

export async function verifyDeliveryOtp(
  orderId: string,
  otp: string,
): Promise<{ verified: boolean; reason?: string; expiresAt?: Date | null }> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { deliveryOtp: true, deliveryOtpExpiresAt: true },
  })
  if (!order) return { verified: false, reason: "Order not found" }
  if (!order.deliveryOtp) return { verified: false, reason: "No delivery OTP set on order" }
  if (order.deliveryOtpExpiresAt && order.deliveryOtpExpiresAt.getTime() < Date.now()) {
    return { verified: false, reason: "Delivery OTP has expired", expiresAt: order.deliveryOtpExpiresAt }
  }
  if (order.deliveryOtp !== otp) return { verified: false, reason: "OTP does not match" }
  return { verified: true, expiresAt: order.deliveryOtpExpiresAt }
}

// ─── Mark order as delivered (the canonical "delivered" transition) ─────────
// This is the ONLY place orderState flips from out_for_delivery → delivered.
// It is called by:
//   - Porter webhook `order.delivered` event (verificationMethod="otp")
//   - Merchant manual entry in the dashboard (verificationMethod="manual" — admin audit)
//   - Photo/signature proof flows (verificationMethod="photo" | "signature")
//
// Steps:
//   1. If verificationMethod === "otp", call verifyDeliveryOtp; throw on mismatch
//   2. Update MarketplaceOrder: orderState=delivered, fulfillmentStatus=delivered,
//      deliveredAt=now, returnWindowEndsAt=deliveredAt + returnWindowDays * 24h
//      (returnWindowDays read from refundPolicySnapshotJson, default 7 if missing)
//   3. Update the linked DeliveryOrder: status=delivered, deliveredAt=now,
//      proofOfDeliveryMethod, proofOfDeliveryData (JSON)
//   4. Append 2 OrderStatusHistory rows (order track + fulfillment track)
//   5. Notify consumer (SMS) + merchant (console.log)

export async function markDelivered(
  orderId: string,
  verificationMethod: "otp" | "signature" | "photo" | "manual",
  verificationData?: any,
): Promise<{ ok: boolean; orderState?: string; error?: string }> {
  const order = await db.marketplaceOrder.findUnique({ where: { id: orderId } })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.orderState === "delivered" || order.orderState === "completed") {
    return { ok: true, orderState: order.orderState } // idempotent
  }
  if (!["out_for_delivery", "ready_for_pickup", "packed"].includes(order.orderState)) {
    return { ok: false, orderState: order.orderState, error: `Cannot deliver from state ${order.orderState}` }
  }

  // OTP verification (the default path — Porter webhook)
  if (verificationMethod === "otp") {
    const otp = verificationData?.otp
    if (!otp) return { ok: false, error: "OTP required for verificationMethod=otp" }
    const v = await verifyDeliveryOtp(orderId, otp)
    if (!v.verified) return { ok: false, error: v.reason || "OTP verification failed" }
  }

  // Compute return window end from refund policy snapshot
  const returnWindowEndsAt = computeReturnWindowEndsAt(order)

  const now = new Date()
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      orderState: "delivered",
      fulfillmentStatus: "delivered",
      deliveredAt: now,
      returnWindowEndsAt,
    },
  })

  // Update linked DeliveryOrder (proof of delivery fields)
  if (order.deliveryOrderId) {
    await db.deliveryOrder.update({
      where: { id: order.deliveryOrderId },
      data: {
        status: "delivered",
        deliveredAt: now,
        proofOfDeliveryMethod: verificationMethod,
        proofOfDeliveryData: verificationData ? JSON.stringify(verificationData) : null,
      },
    }).catch((e: any) => console.error("[proof-of-delivery] update DeliveryOrder failed:", e?.message))
  }

  // Append 2 status history rows (order + fulfillment tracks)
  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "order",
      fromStatus: order.orderState,
      toStatus: "delivered",
      reason: `proof_of_delivery_${verificationMethod}`,
      actorType: verificationMethod === "manual" ? "admin" : "rider",
      metadata: JSON.stringify({ verificationMethod, ...(verificationData || {}) }),
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "fulfillment",
      fromStatus: order.fulfillmentStatus,
      toStatus: "delivered",
      reason: `proof_of_delivery_${verificationMethod}`,
      actorType: verificationMethod === "manual" ? "admin" : "rider",
      metadata: JSON.stringify({ verificationMethod, ...(verificationData || {}) }),
    },
  })

  // Notify consumer + merchant
  await notifyConsumerOrderDelivered(orderId).catch(() => {})
  console.log(`[proof-of-delivery:merchant] Order ${order.orderNumber} delivered to consumer (${verificationMethod})`)

  return { ok: true, orderState: "delivered" }
}

// ─── Compute return window end from refund policy snapshot ──────────────────
// Reads refundPolicySnapshotJson (set at order time by checkout-service). Falls
// back to a 7-day window if the snapshot is missing or malformed — this is the
// consumer-friendly default per Consumer Protection (E-Commerce) Rules 2020.
// If the snapshot has returnWindowDays = 0 (no_refund archetype), the window
// ends at deliveredAt (i.e. no returns allowed).

export function computeReturnWindowEndsAt(order: {
  deliveredAt?: Date | null
  refundPolicySnapshotJson?: string | null
  itemsSnapshotJson?: string | null
}): Date {
  const deliveredAt = order.deliveredAt || new Date()
  let returnWindowDays = 7 // consumer-friendly default
  try {
    const snap = order.refundPolicySnapshotJson ? JSON.parse(order.refundPolicySnapshotJson) : null
    if (snap && typeof snap.returnWindowDays === "number") {
      returnWindowDays = snap.returnWindowDays
    } else if (order.itemsSnapshotJson) {
      // If items have per-listing policy snapshots, take the max (most generous)
      const items = JSON.parse(order.itemsSnapshotJson)
      if (Array.isArray(items)) {
        const daysList = items
          .map((it: any) => it?.refundPolicySnapshot?.returnWindowDays)
          .filter((d: any) => typeof d === "number")
        if (daysList.length > 0) returnWindowDays = Math.max(...daysList)
      }
    }
  } catch { /* ignore parse errors, use default */ }
  return new Date(deliveredAt.getTime() + returnWindowDays * 24 * 60 * 60 * 1000)
}
