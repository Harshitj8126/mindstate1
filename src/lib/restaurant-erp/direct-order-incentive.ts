// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Direct-order incentive service (Wave 5 — REST-GAP-W5).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §9 + §14.2 — direct-order incentive.
//
// When an aggregator order is completed, the system sends a WhatsApp to the
// customer promoting the direct-order channel (the restaurant's own WhatsApp
// or website), where the customer saves the aggregator commission (typically
// 20-30%). The restaurant can pass a portion of the savings to the customer
// as a discount code on their next direct order.
//
// Exports:
//   sendDirectOrderIncentive(tenantId, orderId) — sends the incentive message
//     after an aggregator order is completed. Logs to CrmCommunicationLog
//     with subject="direct_order_incentive:orderId=abc" (idempotent 30d).
//   getDirectOrderSavings(tenantId, orderAmount) — computes the commission
//     saved if the customer had ordered directly. Returns { commissionSaved,
//     potentialDiscountPct } so the checkout screen can show "You could have
//     saved ₹X by ordering directly."
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import type { AggregatorPlatform } from "./order-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface DirectOrderSavingsResult {
  /** Commission % the aggregator charges (from tenant.gstConfigJson
   *  .aggregatorCommissionPct[platform] — defaults to 25%). */
  commissionPct: number
  /** ₹ amount the aggregator would deduct as commission for this order. */
  commissionSaved: number
  /** The portion of the savings the restaurant passes to the customer as a
   *  direct-order discount (default 10% of the order amount). */
  potentialDiscountPct: number
  /** ₹ value of the potential discount. */
  potentialDiscountAmount: number
}

export interface SendIncentiveResult {
  sent: boolean
  recipient: string | null
  /** The commission % applied to this order (from the order's snapshot). */
  commissionPct: number
  /** The ₹ commission saved (commissionPct × order.totalAmount). */
  commissionSaved: number
  /** The discount code included in the message (DIRECT10 by default). */
  discountCode: string
  /** Whether the message was idempotently skipped (already sent within 30d). */
  skipped: boolean
  /** Why it was skipped (if applicable). */
  skipReason?: string
}

// ─── Constants ───────────────────────────────────────────────────────────────

/** Discount code offered to the customer for their next direct order. */
export const DIRECT_ORDER_DISCOUNT_CODE =
  process.env.DIRECT_ORDER_DISCOUNT_CODE || "DIRECT10"

/** Discount % the customer gets on their next direct order. */
export const DIRECT_ORDER_DISCOUNT_PCT = Number(
  process.env.DIRECT_ORDER_DISCOUNT_PCT || 10,
)

/** Idempotency window — re-sending the same incentive within this many days
 *  is skipped. */
const INCENTIVE_IDEMPOTENCY_DAYS = 30

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Get the per-platform commission pct from the tenant's gstConfigJson
 *  .aggregatorCommissionPct[platform]. Falls back to 25% (industry default
 *  per PRD §9). */
async function getCommissionPctForPlatform(
  tenantId: string,
  platform: AggregatorPlatform,
): Promise<number> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { gstConfigJson: true },
  })
  if (!tenant?.gstConfigJson) return 25
  const cfg = safeParseJson<Record<string, any>>(tenant.gstConfigJson, {})
  const rates = cfg.aggregatorCommissionPct
  if (rates && typeof rates === "object") {
    const r = rates[platform]
    if (typeof r === "number" && r >= 0 && r <= 100) return r
  }
  return 25
}

// ─── getDirectOrderSavings ───────────────────────────────────────────────────
/** Compute the commission the customer would save if they had ordered
 *  directly from the restaurant instead of via an aggregator. Used by the
 *  checkout screen to show "You could have saved ₹X by ordering directly."
 *
 *  Inputs:
 *    tenantId — for per-platform commission lookup
 *    orderAmount — the order's totalAmount (₹)
 *    platform — defaults to "zomato" (highest commission) — caller passes
 *      the order's aggregatorPlatform for an accurate computation.
 *
 *  Returns the commissionPct, commissionSaved, potentialDiscountPct + Amount. */
export async function getDirectOrderSavings(
  tenantId: string,
  orderAmount: number,
  platform: AggregatorPlatform = "zomato",
): Promise<ServiceResult<DirectOrderSavingsResult>> {
  const amount = Math.max(0, Number(orderAmount) || 0)
  const commissionPct = await getCommissionPctForPlatform(tenantId, platform)
  const commissionSaved = round2((amount * commissionPct) / 100)
  const potentialDiscountAmount = round2(
    (amount * DIRECT_ORDER_DISCOUNT_PCT) / 100,
  )
  return {
    success: true,
    data: {
      commissionPct,
      commissionSaved,
      potentialDiscountPct: DIRECT_ORDER_DISCOUNT_PCT,
      potentialDiscountAmount,
    },
  }
}

// ─── sendDirectOrderIncentive ────────────────────────────────────────────────
/** After an aggregator order is completed, send a WhatsApp to the customer
 *  promoting the direct-order channel. Idempotent 30d per order — re-calls
 *  within that window are skipped.
 *
 *  Message:
 *    "Thanks for your order! Next time, order directly via our WhatsApp
 *    [link] or website [link] and save {X}% on commission — we pass the
 *    savings to you! Use code DIRECT10 for 10% off your next direct order."
 *
 *  The WhatsApp link is the tenant.whatsappNumber (prefixed with wa.me/);
 *  the website link is the tenant.gstConfigJson.onboarding.website or
 *  gstConfigJson.website (optional). Both fall back to empty strings.
 *
 *  Logs the send to CrmCommunicationLog with subject="direct_order_incentive:
 *  orderId=abc" so idempotency queries + the audit trail work. */
export async function sendDirectOrderIncentive(
  tenantId: string,
  orderId: string,
): Promise<ServiceResult<SendIncentiveResult>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true,
      orderNumber: true,
      customerPhone: true,
      customerName: true,
      totalAmount: true,
      channel: true,
      aggregatorPlatform: true,
      status: true,
      completedAt: true,
    },
  })
  if (!order) {
    return { success: false, error: "Order not found" }
  }
  if (order.channel !== "aggregator") {
    return {
      success: false,
      error: `Order ${order.orderNumber} is not an aggregator order (channel=${order.channel})`,
    }
  }
  if (!order.customerPhone) {
    return {
      success: false,
      error: "Order has no customerPhone — cannot send incentive",
    }
  }

  // Idempotency — check for a recent send (within 30d).
  const idempotencyCutoff = new Date(
    Date.now() - INCENTIVE_IDEMPOTENCY_DAYS * 24 * 60 * 60 * 1000,
  )
  const recent = await db.crmCommunicationLog.findFirst({
    where: {
      tenantId,
      agentId: "direct_order_incentive",
      subject: `direct_order_incentive:orderId=${orderId}`,
      createdAt: { gte: idempotencyCutoff },
    },
    select: { id: true },
  })
  if (recent) {
    return {
      success: true,
      data: {
        sent: false,
        recipient: order.customerPhone,
        commissionPct: 0,
        commissionSaved: 0,
        discountCode: DIRECT_ORDER_DISCOUNT_CODE,
        skipped: true,
        skipReason: `Already sent within ${INCENTIVE_IDEMPOTENCY_DAYS}d (idempotency)`,
      },
    }
  }

  // Compute the commission + savings.
  const platform = (order.aggregatorPlatform as AggregatorPlatform) || "zomato"
  const commissionPct = await getCommissionPctForPlatform(tenantId, platform)
  const commissionSaved = round2(
    (Number(order.totalAmount) * commissionPct) / 100,
  )

  // Resolve the direct-order channels from the tenant config.
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { whatsappNumber: true, gstConfigJson: true, name: true },
  })
  const waNumber = tenant?.whatsappNumber || ""
  const waLink = waNumber ? `wa.me/${waNumber.replace(/[^\d]/g, "")}` : ""
  const cfg = safeParseJson<Record<string, any>>(tenant?.gstConfigJson, {})
  const websiteLink: string =
    cfg?.onboarding?.website || cfg?.website || ""

  // Build the message.
  const restaurantName = tenant?.name || "us"
  const message =
    `Hi ${order.customerName || "Guest"}! Thanks for your order ${order.orderNumber}. ` +
    `Next time, order directly via our ${waLink ? `WhatsApp ${waLink}` : ""}` +
    `${waLink && websiteLink ? " or " : ""}${websiteLink ? `website ${websiteLink}` : ""}` +
    `${!waLink && !websiteLink ? "direct channel" : ""} ` +
    `and save ${commissionPct}% on commission — we pass the savings to you! ` +
    `Use code ${DIRECT_ORDER_DISCOUNT_CODE} for ${DIRECT_ORDER_DISCOUNT_PCT}% off your next direct order. ` +
    `— ${restaurantName}`

  // Send via WhatsApp (dev-mode logs).
  let sent = false
  try {
    const { sendMessage } = await import("@/lib/whatsapp-service")
    const result = await sendMessage(order.customerPhone, message)
    sent = Boolean(result.success)
  } catch (e: any) {
    console.warn(
      `[direct-order-incentive] WhatsApp send failed for order ${orderId}: ${e?.message || e}`,
    )
  }

  // Log the send to CrmCommunicationLog — the audit trail + idempotency.
  await db.crmCommunicationLog.create({
    data: {
      tenantId,
      channel: "whatsapp",
      direction: "outbound",
      subject: `direct_order_incentive:orderId=${orderId}`,
      message,
      templateUsed: "direct_order_incentive",
      status: sent ? "sent" : "failed",
      agentId: "direct_order_incentive",
    },
  })

  return {
    success: true,
    data: {
      sent,
      recipient: order.customerPhone,
      commissionPct,
      commissionSaved,
      discountCode: DIRECT_ORDER_DISCOUNT_CODE,
      skipped: false,
    },
  }
}
