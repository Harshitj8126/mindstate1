// src/lib/bnpl-service.ts
//
// ASSET marketplace BNPL (Buy Now, Pay Later) — Phase 5.
//
// Eligible consumers can split an order's payment across multiple installments
// instead of paying upfront. The platform underwrites the risk based on the
// consumer's order history + RTO risk + account age.
//
// Eligibility rules:
//   - 5+ lifetime orders on the network
//   - No RTO in the last 30 days
//   - Account age > 30 days
//   - Order amount ≤ ₹10,000 (1000000 paise)
//
// When eligible, initiateBnplCheckout generates a BNPL reference + (in dev
// mode) auto-approves the order. The order is marked captured + paymentMethod
// set to "bnpl" so the merchant gets paid immediately while the consumer
// repays on the BNPL schedule (handleBnplRepayment stub).
//
// Dev mode: approval is mocked (no real credit bureau check, no real lender
// integration). Production would call a lender's BNPL API (e.g. Simpl,
// Lazypay, ZestMoney) and gate approval on the lender's response.
//
// All money in paise (Int).

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface BnplEligibilityResult {
  eligible: boolean
  reason?: string
  maxAmountPaise: number
  accountAgeDays: number
  totalOrders: number
  recentRtoCount: number
}

export interface BnplCheckoutResult {
  bnplReference: string
  approved: boolean
  razorpayOrderId?: string
  razorpayKey?: string
  error?: string
}

// ─── Constants ───────────────────────────────────────────────────────────────

const BNPL_MIN_ORDERS = 5
const BNPL_MAX_AMOUNT_PAISE = 10_00_000 // ₹10,000
const BNPL_MIN_ACCOUNT_AGE_DAYS = 30
const BNPL_RTO_LOOKBACK_DAYS = 30

// ─── checkBnplEligibility ────────────────────────────────────────────────────
export async function checkBnplEligibility(
  consumerId: string,
  amountPaise: number,
): Promise<BnplEligibilityResult> {
  const consumer = await db.assetConsumer.findUnique({
    where: { id: consumerId },
    select: { createdAt: true },
  })
  if (!consumer) {
    return {
      eligible: false,
      reason: "Consumer not found",
      maxAmountPaise: 0,
      accountAgeDays: 0,
      totalOrders: 0,
      recentRtoCount: 0,
    }
  }
  const accountAgeDays = Math.floor(
    (Date.now() - consumer.createdAt.getTime()) / (24 * 60 * 60 * 1000),
  )
  if (accountAgeDays < BNPL_MIN_ACCOUNT_AGE_DAYS) {
    return {
      eligible: false,
      reason: `Account must be at least ${BNPL_MIN_ACCOUNT_AGE_DAYS} days old (currently ${accountAgeDays})`,
      maxAmountPaise: 0,
      accountAgeDays,
      totalOrders: 0,
      recentRtoCount: 0,
    }
  }

  const rtoCutoff = new Date(Date.now() - BNPL_RTO_LOOKBACK_DAYS * 24 * 60 * 60 * 1000)
  const [totalOrders, recentRtoCount] = await Promise.all([
    db.marketplaceOrder.count({ where: { consumerId } }),
    db.marketplaceOrder.count({
      where: {
        consumerId,
        rtoStatus: { not: null },
        updatedAt: { gte: rtoCutoff },
      },
    }),
  ])

  if (totalOrders < BNPL_MIN_ORDERS) {
    return {
      eligible: false,
      reason: `Need at least ${BNPL_MIN_ORDERS} orders (currently ${totalOrders})`,
      maxAmountPaise: 0,
      accountAgeDays,
      totalOrders,
      recentRtoCount,
    }
  }
  if (recentRtoCount > 0) {
    return {
      eligible: false,
      reason: `${recentRtoCount} RTO in the last ${BNPL_RTO_LOOKBACK_DAYS} days — BNPL requires no recent RTOs`,
      maxAmountPaise: 0,
      accountAgeDays,
      totalOrders,
      recentRtoCount,
    }
  }
  if (amountPaise > BNPL_MAX_AMOUNT_PAISE) {
    return {
      eligible: false,
      reason: `Order amount exceeds BNPL max (₹${(BNPL_MAX_AMOUNT_PAISE / 100).toFixed(2)})`,
      maxAmountPaise: BNPL_MAX_AMOUNT_PAISE,
      accountAgeDays,
      totalOrders,
      recentRtoCount,
    }
  }

  return {
    eligible: true,
    maxAmountPaise: BNPL_MAX_AMOUNT_PAISE,
    accountAgeDays,
    totalOrders,
    recentRtoCount,
  }
}

// ─── initiateBnplCheckout ────────────────────────────────────────────────────
// Generates a BNPL reference for the order. In dev mode, auto-approves (the
// order is immediately captured + paymentMethod set to "bnpl"). In production,
// this would call the lender's API for a real approval decision + create a
// Razorpay order on the lender's account (the platform settles with the
// merchant immediately, the lender collects from the consumer).
export async function initiateBnplCheckout(orderId: string): Promise<BnplCheckoutResult> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { id: true, consumerId: true, grandTotalPaise: true, paymentMethod: true },
  })
  if (!order) {
    return { bnplReference: "", approved: false, error: "Order not found" }
  }
  if (!order.consumerId) {
    return { bnplReference: "", approved: false, error: "BNPL requires a logged-in consumer" }
  }
  if (order.paymentMethod && order.paymentMethod !== "bnpl") {
    return { bnplReference: "", approved: false, error: `Order already committed to ${order.paymentMethod}` }
  }

  const eligibility = await checkBnplEligibility(order.consumerId, order.grandTotalPaise)
  if (!eligibility.eligible) {
    return { bnplReference: "", approved: false, error: eligibility.reason }
  }

  // Generate a BNPL reference (deterministic stub — would be a lender-issued ID).
  const bnplReference = `BNPL-${Date.now().toString(36).toUpperCase()}-${order.id.slice(-6)}`

  // Dev mode: auto-approve + capture. Production would POST to the lender's
  // order-create endpoint here, then either approve or decline based on the
  // lender's response. We log the approval for audit.
  console.log(
    `[bnpl-service:dev] BNPL approved: ref=${bnplReference} order=${order.id} amount=₹${(order.grandTotalPaise / 100).toFixed(2)} (consumer has ${eligibility.totalOrders} orders, age ${eligibility.accountAgeDays}d)`,
  )

  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      paymentMethod: "bnpl",
      paymentGateway: "bnpl",
      paymentStatus: "captured",
      orderState: "confirmed",
      razorpayOrderId: bnplReference, // borrow the field for BNPL reference tracking
    },
  })

  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "payment",
      fromStatus: "pending",
      toStatus: "captured",
      actorType: "system",
      reason: `bnpl_approved:${bnplReference}`,
    },
  })

  return {
    bnplReference,
    approved: true,
  }
}

// ─── handleBnplApproval ───────────────────────────────────────────────────────
// Webhook handler for a real BNPL lender's approval notification. In dev mode
// this is a no-op (the auto-approval already happened in initiateBnplCheckout).
// In production, the lender POSTs back the approval and this function captures
// the order + records the BNPL reference.
export async function handleBnplApproval(
  orderId: string,
  bnplReference: string,
): Promise<{ ok: boolean; error?: string }> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { id: true, paymentStatus: true, paymentMethod: true },
  })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.paymentStatus === "captured" && order.paymentMethod === "bnpl") {
    // Already captured (likely via the dev-mode auto-approve in initiateBnplCheckout)
    return { ok: true }
  }
  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      paymentMethod: "bnpl",
      paymentGateway: "bnpl",
      paymentStatus: "captured",
      orderState: "confirmed",
      razorpayOrderId: bnplReference,
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "payment",
      fromStatus: order.paymentStatus,
      toStatus: "captured",
      actorType: "system",
      reason: `bnpl_lender_approval:${bnplReference}`,
    },
  })
  return { ok: true }
}

// ─── handleBnplRepayment ──────────────────────────────────────────────────────
// Records a repayment against a BNPL reference. The repayment schedule is
// owned by the lender (Simpl, Lazypay, etc.) — we just record the event in our
// ledger so the merchant dashboard can show "BNPL: repaid / pending".
//
// In dev mode this is a console.log stub (no real lender API call). Production
// would record a UniversalPayment ledger row with method="bnpl_repayment".
export async function handleBnplRepayment(
  bnplReference: string,
  amountPaise: number,
): Promise<{ ok: boolean; error?: string }> {
  console.log(
    `[bnpl-service:dev] Repayment recorded: ref=${bnplReference} amount=₹${(amountPaise / 100).toFixed(2)}`,
  )
  // Look up the order by razorpayOrderId == bnplReference.
  const order = await db.marketplaceOrder.findFirst({
    where: { razorpayOrderId: bnplReference, paymentMethod: "bnpl" },
    select: { id: true, tenantId: true, invoiceId: true },
  })
  if (!order) {
    console.warn(`[bnpl-service] Repayment for unknown reference ${bnplReference}`)
    return { ok: false, error: "Unknown BNPL reference" }
  }
  if (order.invoiceId) {
    await db.universalPayment.create({
      data: {
        tenantId: order.tenantId,
        invoiceId: order.invoiceId,
        amount: amountPaise / 100,
        method: "bnpl_repayment",
        status: "captured",
        referenceNumber: bnplReference,
        note: `BNPL repayment for order ${order.id}`,
      },
    })
  }
  return { ok: true }
}
