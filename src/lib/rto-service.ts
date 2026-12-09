// src/lib/rto-service.ts
//
// ASSET marketplace RTO (Return To Origin) handling — Phase 2.
//
// Called by the Porter webhook `order.rto` event when a rider has failed 3
// delivery attempts and the goods are back at the store. The flow:
//
//   1. Porter marks the delivery as RTO (3 attempts failed — customer not
//      available at any of the 3 stops).
//   2. handleRto(orderId) runs:
//      a. Flip fulfillmentStatus → "rto", rtoStatus → "returned_to_store",
//         increment rtoAttempts on the MarketplaceOrder.
//      b. If prepaid (upi|card|netbanking): initiate a full refund via
//         returns-refunds-service.processRefund() (the consumer already
//         paid — they get their money back minus any Porter RTO charge
//         configured on the tenant, currently 0).
//      c. If COD: NO refund — the consumer never paid, the business loses
//         the Porter charge. We increment the consumer's RTO score (count
//         of RTOs in the last 90 days) and auto-disable COD for this
//         consumer if the score crosses the 3-RTO threshold.
//      d. Restore inventory (releaseStock on the linked cart).
//      e. Notify consumer + merchant.
//
// RTO scoring:
//   - getCustomerRtoScore(consumerId) — count of MarketplaceOrder rows for
//     this consumer with rtoStatus != null AND updatedAt within the last 90 days.
//   - shouldDisableCodForConsumer(consumerId) — true if score >= 3 (the consumer
//     has had 3+ RTOs in 90 days — they're a COD risk).
//   - autoDisableCodIfHighRto(consumerId) — checks + logs a flag (we don't
//     persist a flag on AssetConsumer in Phase 2; the COD gateway reads the
//     score live via shouldDisableCodForConsumer() at checkout time. Phase 4
//     will persist a `codDisabled` boolean for explicit admin overrides).
//
// All money in paise (Int) — no floats.

import { db } from "@/lib/db"
import { sendSms } from "@/lib/sms-service"
import { releaseStock } from "@/lib/cart-service"
import { processRefund } from "@/lib/returns-refunds-service"

const RTO_SCORE_WINDOW_DAYS = 90
const RTO_SCORE_THRESHOLD = 3
const PREPAID_METHODS = new Set(["upi", "card", "netbanking", "wallet"])

// ─── Handle RTO (called by Porter webhook order.rto) ─────────────────────────

export async function handleRto(orderId: string): Promise<{ ok: boolean; rtoStatus?: string; error?: string }> {
  const order = await db.marketplaceOrder.findUnique({ where: { id: orderId } })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.rtoStatus === "returned_to_store") {
    return { ok: true, rtoStatus: order.rtoStatus } // idempotent
  }

  const newRtoAttempts = (order.rtoAttempts || 0) + 1
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      fulfillmentStatus: "rto",
      rtoStatus: "returned_to_store",
      rtoAttempts: newRtoAttempts,
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "fulfillment",
      fromStatus: order.fulfillmentStatus,
      toStatus: "rto",
      reason: `rto_attempt_${newRtoAttempts}`,
      actorType: "webhook",
      metadata: JSON.stringify({ rtoAttempts: newRtoAttempts, porterRto: true }),
    },
  })

  // Update linked DeliveryOrder (increment rtoCount, mark cancelled)
  if (order.deliveryOrderId) {
    await db.deliveryOrder.update({
      where: { id: order.deliveryOrderId },
      data: {
        status: "cancelled",
        cancelledAt: new Date(),
        rtoCount: { increment: 1 },
      },
    }).catch((e: any) => console.error("[rto-service] update DeliveryOrder rtoCount failed:", e?.message))
  }

  // Refund handling based on payment method
  let refundAmountPaise = 0
  if (order.paymentMethod && PREPAID_METHODS.has(order.paymentMethod)) {
    // Prepaid → full refund (minus Porter RTO charge if configured — currently 0)
    refundAmountPaise = order.grandTotalPaise
    const refund = await processRefund({
      orderId: order.id,
      refundAmountPaise,
      refundType: "full",
      refundMethod: "source",
      reason: "rto_full_refund",
    }).catch((e: any) => {
      console.error(`[rto-service] processRefund for prepaid RTO on ${order.orderNumber} failed:`, e?.message)
      return null
    })
    if (refund) {
      await db.marketplaceOrder.update({
        where: { id: orderId },
        data: { rtoStatus: "refunded" },
      })
      await db.orderStatusHistory.create({
        data: {
          orderId,
          track: "payment",
          fromStatus: order.paymentStatus,
          toStatus: "refunded",
          reason: `rto_refund_processed:${refund.refundNumber}`,
          actorType: "system",
          metadata: JSON.stringify({ refundId: refund.id, amountPaise: refundAmountPaise }),
        },
      })
    }
  } else if (order.paymentMethod === "cod") {
    // COD → no refund. Increment consumer RTO score + auto-disable COD if high.
    if (order.consumerId) {
      await autoDisableCodIfHighRto(order.consumerId).catch((e: any) =>
        console.error(`[rto-service] autoDisableCodIfHighRto failed for ${order.consumerId}:`, e?.message),
      )
    }
  }

  // Restore inventory (release the reserved stock from the linked cart)
  if (order.cartId) {
    try { await releaseStock(order.cartId) } catch (e) { console.error("[rto-service] releaseStock failed:", e) }
  }

  // Notify consumer + merchant
  const phone = await loadOrderPhone(orderId)
  if (phone) {
    if (PREPAID_METHODS.has(order.paymentMethod || "")) {
      await sendSms(phone, `Your order ${order.orderNumber} was returned to the store (RTO). Refund of ₹${(refundAmountPaise / 100).toFixed(2)} has been initiated.`).catch(() => {})
    } else if (order.paymentMethod === "cod") {
      await sendSms(phone, `Your order ${order.orderNumber} was returned to the store (RTO). COD charges may apply.`).catch(() => {})
    }
  }
  console.log(`[rto-service:merchant] Order ${order.orderNumber} returned to store (RTO attempt #${newRtoAttempts}). Goods ready for restocking.`)

  return { ok: true, rtoStatus: order.rtoStatus || "returned_to_store" }
}

// ─── Get consumer RTO score (count of RTOs in last 90 days) ──────────────────

export async function getCustomerRtoScore(consumerId: string): Promise<number> {
  const cutoff = new Date(Date.now() - RTO_SCORE_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  return db.marketplaceOrder.count({
    where: {
      consumerId,
      rtoStatus: { not: null },
      updatedAt: { gte: cutoff },
    },
  })
}

// ─── Should COD be disabled for this consumer? ──────────────────────────────
// True if RTO score >= 3 in the last 90 days. The checkout flow checks this
// before allowing the consumer to select COD as a payment method.

export async function shouldDisableCodForConsumer(consumerId: string): Promise<boolean> {
  const score = await getCustomerRtoScore(consumerId)
  return score >= RTO_SCORE_THRESHOLD
}

// ─── Auto-disable COD if high RTO ────────────────────────────────────────────
// Called after each RTO event. We don't persist a `codDisabled` flag on
// AssetConsumer in Phase 2 (the checkout flow checks the live score via
// shouldDisableCodForConsumer instead). We log the threshold crossing so
// admins can see it in the dev log; Phase 4 adds a persisted flag + admin UI.

export async function autoDisableCodIfHighRto(consumerId: string): Promise<{ disabled: boolean; score: number }> {
  const score = await getCustomerRtoScore(consumerId)
  const disabled = score >= RTO_SCORE_THRESHOLD
  if (disabled) {
    console.log(`[rto-service] Consumer ${consumerId} RTO score ${score} ≥ ${RTO_SCORE_THRESHOLD} — COD auto-disabled (live check at checkout)`)
  }
  return { disabled, score }
}

// ─── Helper: load consumer phone from order snapshot ─────────────────────────

async function loadOrderPhone(orderId: string): Promise<string | null> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { customerSnapshotJson: true },
  })
  if (!order) return null
  try {
    const snap = JSON.parse(order.customerSnapshotJson || "{}")
    return snap?.phone || null
  } catch { return null }
}

// ═══════════════════════════════════════════════════════════════════════════
// Phase 4 — Enhanced RTO risk scoring (0-100)
// ═══════════════════════════════════════════════════════════════════════════
// Replaces the legacy binary "score >= 3 → block COD" with a continuous 0-100
// risk score + a category (low/medium/high). The breakdown lets the merchant
// + admin understand WHY a consumer is flagged — the components are:
//
//   base                   : 0 (we start from neutral)
//   rtoInLast90Days        : +30 per RTO in last 90 days (uses getCustomerRtoScore)
//   rtoInLast30Days        : +20 per RTO in last 30 days (recent RTOS weighted more)
//   noPrepaidOrders        : +10 if consumer has ONLY COD orders (no prepaid history)
//   accountAgeDays         : +5 if account created < 7 days ago (new account risk)
//   phoneRecentlyChanged   : +15 if AssetConsumer.updatedAt > createdAt + 0 AND
//                            updatedAt within last 30 days (phone recently changed)
//
// Total capped at 100. Category:
//   low      : score < 30  → COD allowed, no extra verification
//   medium   : 30 ≤ score ≤ 60 → COD allowed but require OTP (already done) + flag
//   high     : score > 60  → COD blocked, must pay online
// ═══════════════════════════════════════════════════════════════════════════

export interface RtoRiskBreakdown {
  base: number
  rtoInLast90Days: number
  rtoInLast30Days: number
  noPrepaidOrders: number
  accountAgeDays: number
  phoneRecentlyChanged: number
}

export interface RtoRiskScore {
  score: number
  category: "low" | "medium" | "high"
  breakdown: RtoRiskBreakdown
}

const RTO_SCORE_30D_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const RTO_SCORE_7D_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

// ─── getRtoRiskScore ─────────────────────────────────────────────────────────
// Computes the 0-100 risk score + per-component breakdown for a consumer.
// All DB lookups are batched into Promise.all so this is a single round-trip
// for the four counts we need (90d RTO, 30d RTO, prepaid order count, total
// order count) + the consumer row itself.
export async function getRtoRiskScore(consumerId: string): Promise<RtoRiskScore> {
  const now = new Date()
  const cutoff90d = new Date(now.getTime() - RTO_SCORE_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const cutoff30d = new Date(now.getTime() - RTO_SCORE_30D_WINDOW_MS)

  // Batch all the independent DB lookups.
  const [rtoCount90d, rtoCount30d, prepaidOrders, allOrders, consumer] = await Promise.all([
    db.marketplaceOrder.count({
      where: {
        consumerId,
        rtoStatus: { not: null },
        updatedAt: { gte: cutoff90d },
      },
    }),
    db.marketplaceOrder.count({
      where: {
        consumerId,
        rtoStatus: { not: null },
        updatedAt: { gte: cutoff30d },
      },
    }),
    db.marketplaceOrder.count({
      where: {
        consumerId,
        paymentMethod: { in: ["upi", "card", "netbanking", "wallet"] },
      },
    }),
    db.marketplaceOrder.count({ where: { consumerId } }),
    db.assetConsumer.findUnique({
      where: { id: consumerId },
      select: { createdAt: true, updatedAt: true },
    }),
  ])

  const breakdown: RtoRiskBreakdown = {
    base: 0,
    rtoInLast90Days: rtoCount90d * 30,
    rtoInLast30Days: rtoCount30d * 20,
    noPrepaidOrders: allOrders > 0 && prepaidOrders === 0 ? 10 : 0,
    accountAgeDays:
      consumer && now.getTime() - consumer.createdAt.getTime() < RTO_SCORE_7D_WINDOW_MS
        ? 5
        : 0,
    phoneRecentlyChanged:
      consumer &&
      consumer.updatedAt.getTime() !== consumer.createdAt.getTime() &&
      now.getTime() - consumer.updatedAt.getTime() < RTO_SCORE_30D_WINDOW_MS
        ? 15
        : 0,
  }

  const rawScore =
    breakdown.base +
    breakdown.rtoInLast90Days +
    breakdown.rtoInLast30Days +
    breakdown.noPrepaidOrders +
    breakdown.accountAgeDays +
    breakdown.phoneRecentlyChanged
  const score = Math.min(100, rawScore)
  const category = score < 30 ? "low" : score <= 60 ? "medium" : "high"

  return { score, category, breakdown }
}

// ─── getRtoRiskCategory ─────────────────────────────────────────────────────
// Pure helper — maps a 0-100 score to its risk category. Used by callers that
// cache the score and need to re-derive the category without re-querying.
export async function getRtoRiskCategory(score: number): Promise<"low" | "medium" | "high"> {
  if (score < 30) return "low"
  if (score <= 60) return "medium"
  return "high"
}

// ─── shouldRequirePrepaid ────────────────────────────────────────────────────
// True if the consumer's RTO risk is "high" — the checkout flow should
// refuse COD and require an online payment method. This is the strict gate
// that blocks new accounts with multiple recent RTOs from gaming COD.
export async function shouldRequirePrepaid(consumerId: string): Promise<boolean> {
  const risk = await getRtoRiskScore(consumerId)
  return risk.category === "high"
}

// ─── shouldRequireAdditionalVerification ────────────────────────────────────
// True if the consumer's RTO risk is "medium" OR "high". For medium-risk
// consumers we don't block COD outright (they can still place orders) but we
// flag the order for additional scrutiny — typically an extra OTP step at
// delivery (the COD flow already does OTP, so this is a no-op flag today).
export async function shouldRequireAdditionalVerification(consumerId: string): Promise<boolean> {
  const risk = await getRtoRiskScore(consumerId)
  return risk.category === "medium" || risk.category === "high"
}

// ─── getRtoRiskBreakdown ─────────────────────────────────────────────────────
// Convenience wrapper used by the admin dashboard "consumer risk" view —
// returns the score, category, and full breakdown in one call.
export async function getRtoRiskBreakdown(
  consumerId: string,
): Promise<{ score: number; category: string; breakdown: RtoRiskBreakdown }> {
  const risk = await getRtoRiskScore(consumerId)
  return { score: risk.score, category: risk.category, breakdown: risk.breakdown }
}
