// src/lib/loyalty-marketplace-service.ts
//
// ASSET marketplace cross-tenant loyalty engine — Phase 5.
//
// A consumer's loyalty tier is computed PER TENANT (per-store) by counting
// their order history at that tenant + summing their lifetime spend there:
//
//   tier      | min orders OR min totalSpent
//   ─────────────────────────────────────────────
//   bronze    | 0 (default for new consumers)
//   silver    | 11 orders OR ₹10,000+
//   gold      | 31 orders OR ₹30,000+
//   platinum  | 101 orders OR ₹100,000+
//
// Both thresholds use OR — the consumer advances to a tier as soon as they
// cross EITHER the order-count or the spend threshold (whichever comes first).
//
// Per-tier checkout discount (auto-applied on cart subtotal after coupon):
//   bronze     → 0%
//   silver     → 2%
//   gold       → 5%
//   platinum   → 10%
//
// Loyalty points: 1 point per ₹100 spent, earned on order completion. 1 point
// = ₹1 redemption value, applied as a UniversalPayment with method="loyalty".
//
// All money in paise (Int). Stored in Customer.loyaltyPointsBalance (per-tenant
// customer record — the consumer's phone identifies them at the tenant).
// Cross-tenant (universal) loyalty is out of scope; the Customer model is
// per-tenant by design so the consumer's loyalty at store A is independent
// from their loyalty at store B.

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type LoyaltyTier = "bronze" | "silver" | "gold" | "platinum"

export interface LoyaltyTierInfo {
  tier: LoyaltyTier
  totalSpentPaise: number
  totalOrders: number
  nextTier: LoyaltyTier | null
  nextTierThresholdPaise: number | null
  progressToNextTierPct: number
}

export interface LoyaltyLedgerEntry {
  id: string
  type: "earn" | "redeem"
  points: number
  reason: string
  referenceType: string | null
  referenceId: string | null
  createdAt: Date
}

// ─── Tier thresholds ──────────────────────────────────────────────────────────

interface TierThreshold {
  orders: number
  spendPaise: number
}

const TIER_THRESHOLDS: Record<Exclude<LoyaltyTier, "bronze">, TierThreshold> = {
  silver: { orders: 11, spendPaise: 10_00_000 },
  gold: { orders: 31, spendPaise: 30_00_000 },
  platinum: { orders: 101, spendPaise: 1_00_00_000 },
}

const TIER_DISCOUNT_PCT: Record<LoyaltyTier, number> = {
  bronze: 0,
  silver: 2,
  gold: 5,
  platinum: 10,
}

const TIER_ORDER: LoyaltyTier[] = ["bronze", "silver", "gold", "platinum"]

// ─── getConsumerLoyaltyTier ──────────────────────────────────────────────────
// Computes the consumer's loyalty tier at a specific tenant. Looks up all
// MarketplaceOrder rows for this consumer at this tenant + sums grandTotalPaise
// to compute totalSpentPaise. Order-count is the count of all paid orders
// (paymentStatus in captured/cod_collected/refunded/partially_refunded — i.e.
// any order that was actually placed + authorised, even if later refunded).
export async function getConsumerLoyaltyTier(
  consumerId: string,
  tenantId: string,
): Promise<LoyaltyTierInfo> {
  const orders = await db.marketplaceOrder.findMany({
    where: {
      consumerId,
      tenantId,
      paymentStatus: {
        in: ["captured", "cod_collected", "refunded", "partially_refunded"],
      },
    },
    select: { grandTotalPaise: true, paymentStatus: true },
  })
  const totalOrders = orders.length
  // For totalSpent we use the gross grandTotalPaise (we don't subtract refunds —
  // the consumer's spend is the value they generated for the merchant; a
  // refunded order still counts as a spend event for tier-progression purposes,
  // but the merchant can override via a future admin adjustment if needed).
  const totalSpentPaise = orders.reduce((sum, o) => sum + o.grandTotalPaise, 0)

  // Determine tier — first threshold in [silver, gold, platinum] (ascending)
  // that the consumer crosses (orders OR spend). Default bronze.
  let tier: LoyaltyTier = "bronze"
  for (const t of ["silver", "gold", "platinum"] as const) {
    const th = TIER_THRESHOLDS[t]
    if (totalOrders >= th.orders || totalSpentPaise >= th.spendPaise) {
      tier = t
    }
  }

  // Compute next tier + progress.
  const tierIdx = TIER_ORDER.indexOf(tier)
  const nextTier = tierIdx < TIER_ORDER.length - 1 ? TIER_ORDER[tierIdx + 1] : null
  let nextTierThresholdPaise: number | null = null
  let progressToNextTierPct = 0
  if (nextTier) {
    const nextTh = TIER_THRESHOLDS[nextTier]
    nextTierThresholdPaise = nextTh.spendPaise
    // Progress = min(totalSpentPaise / nextTh.spendPaise, 1) * 100 — capped at
    // 100% even if the consumer overshoots via order-count without crossing
    // the spend threshold.
    if (nextTh.spendPaise > 0) {
      progressToNextTierPct = Math.min(
        100,
        Math.round((totalSpentPaise / nextTh.spendPaise) * 100),
      )
    }
  }

  return {
    tier,
    totalSpentPaise,
    totalOrders,
    nextTier,
    nextTierThresholdPaise,
    progressToNextTierPct,
  }
}

// ─── applyLoyaltyDiscount ────────────────────────────────────────────────────
// Computes the loyalty discount for a cart subtotal + tier. Does NOT mutate the
// cart — the caller (checkout-service) is responsible for persisting the
// discount amount. The discount is computed on the cart subtotal (after any
// coupon) and is capped at the subtotal (a higher discount tier can't make the
// order free).
export async function applyLoyaltyDiscount(
  cartId: string,
  tier: LoyaltyTier,
): Promise<{ discountPaise: number; tierDiscountPct: number }> {
  const cart = await db.cart.findUnique({
    where: { id: cartId },
    select: { subtotal: true },
  })
  if (!cart) return { discountPaise: 0, tierDiscountPct: 0 }
  const subtotalPaise = Math.round((cart.subtotal || 0) * 100)
  const pct = TIER_DISCOUNT_PCT[tier]
  if (pct <= 0) return { discountPaise: 0, tierDiscountPct: 0 }
  const discountPaise = Math.min(
    subtotalPaise,
    Math.round((subtotalPaise * pct) / 100),
  )
  return { discountPaise, tierDiscountPct: pct }
}

// ─── earnLoyaltyPoints ──────────────────────────────────────────────────────
// Awards loyalty points to the consumer's per-tenant customer record.
// 1 point per ₹100 spent (rounded down). Stores the earn event in the
// per-tenant customer record (Customer.loyaltyPointsBalance += points) + a
// UniversalPayment ledger row with method="loyalty" + negative amount (so the
// ledger shows the earn event even though no actual cash changed hands).
//
// If the consumer has no Customer row at this tenant yet, we create one
// (this happens when the consumer's first order completes before they were
// synced into the tenant's CRM).
export async function earnLoyaltyPoints(
  orderId: string,
): Promise<{ points: number; customerCreated: boolean }> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      tenantId: true,
      consumerId: true,
      grandTotalPaise: true,
      customerSnapshotJson: true,
    },
  })
  if (!order) throw new Error("Order not found")
  if (!order.consumerId) return { points: 0, customerCreated: false }
  const points = Math.floor(order.grandTotalPaise / 100 / 100) // 1 pt / ₹100
  if (points <= 0) return { points: 0, customerCreated: false }

  // Resolve the customer record by phone from the order's customer snapshot.
  const snap = JSON.parse(order.customerSnapshotJson || "{}")
  const phone = snap?.phone as string | undefined
  let customer = phone
    ? await db.customer.findFirst({ where: { tenantId: order.tenantId, phone } })
    : null
  let customerCreated = false
  if (!customer) {
    if (!phone) return { points: 0, customerCreated: false }
    customer = await db.customer.create({
      data: {
        tenantId: order.tenantId,
        phone,
        name: snap?.name ?? null,
        loyaltyTier: "bronze",
        loyaltyPointsBalance: 0,
      },
    })
    customerCreated = true
  }

  await db.customer.update({
    where: { id: customer.id },
    data: { loyaltyPointsBalance: { increment: points } },
  })

  // Earn event = a negative UniversalPayment row (debit against the customer's
  // loyalty balance, like a "credit memo"). method="loyalty".
  await db.universalPayment.create({
    data: {
      tenantId: order.tenantId,
      customerId: customer.id,
      customerPhone: customer.phone ?? null,
      amount: -points, // negative = earned (credit to loyalty balance)
      method: "loyalty",
      status: "captured",
      referenceNumber: `earn:${order.id}`,
      note: `Loyalty earn for order ${order.id}`,
    },
  })

  return { points, customerCreated }
}

// ─── redeemLoyaltyPoints ──────────────────────────────────────────────────────
// Burns loyalty points + records a redeem event. 1 point = ₹1, so
// valuePaise = points * 100. The points are deducted from the customer's
// loyaltyPointsBalance + a positive UniversalPayment row with method="loyalty"
// records the spend against the order.
export async function redeemLoyaltyPoints(
  consumerId: string,
  points: number,
  orderId: string,
): Promise<{ valuePaise: number; ok: boolean; error?: string }> {
  if (points <= 0) return { valuePaise: 0, ok: false, error: "Points must be > 0" }
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { id: true, tenantId: true, customerSnapshotJson: true },
  })
  if (!order) return { valuePaise: 0, ok: false, error: "Order not found" }
  const snap = JSON.parse(order.customerSnapshotJson || "{}")
  const phone = snap?.phone as string | undefined
  if (!phone) return { valuePaise: 0, ok: false, error: "No customer phone on order" }
  const customer = await db.customer.findFirst({
    where: { tenantId: order.tenantId, phone },
  })
  if (!customer) return { valuePaise: 0, ok: false, error: "Customer not found at tenant" }
  if (customer.loyaltyPointsBalance < points) {
    return {
      valuePaise: 0,
      ok: false,
      error: `Insufficient loyalty points (have ${customer.loyaltyPointsBalance}, need ${points})`,
    }
  }
  const valuePaise = points * 100
  await db.$transaction(async (tx) => {
    await tx.customer.update({
      where: { id: customer.id },
      data: { loyaltyPointsBalance: { decrement: points } },
    })
    await tx.universalPayment.create({
      data: {
        tenantId: order.tenantId,
        customerId: customer.id,
        customerPhone: customer.phone ?? null,
        amount: valuePaise / 100, // rupees
        method: "loyalty",
        status: "captured",
        referenceNumber: `redeem:${order.id}`,
        note: `Loyalty redeem for order ${order.id}`,
      },
    })
  })
  return { valuePaise, ok: true }
}

// ─── getLoyaltyBalance ────────────────────────────────────────────────────────
export async function getLoyaltyBalance(
  consumerId: string,
  tenantId: string,
): Promise<{ points: number; valuePaise: number }> {
  // Resolve the customer record. The consumer's phone is the join key —
  // we look up the most recent marketplace order at this tenant for the
  // consumer, read its customer snapshot, then look up the Customer by phone.
  const lastOrder = await db.marketplaceOrder.findFirst({
    where: { consumerId, tenantId },
    orderBy: { placedAt: "desc" },
    select: { customerSnapshotJson: true },
  })
  if (!lastOrder) return { points: 0, valuePaise: 0 }
  const snap = JSON.parse(lastOrder.customerSnapshotJson || "{}")
  const phone = snap?.phone as string | undefined
  if (!phone) return { points: 0, valuePaise: 0 }
  const customer = await db.customer.findFirst({
    where: { tenantId, phone },
    select: { loyaltyPointsBalance: true },
  })
  if (!customer) return { points: 0, valuePaise: 0 }
  return { points: customer.loyaltyPointsBalance, valuePaise: customer.loyaltyPointsBalance * 100 }
}

// ─── getLoyaltyHistory ────────────────────────────────────────────────────────
// Returns the earn/redeem ledger for the consumer at a tenant. Built from
// the UniversalPayment rows where method="loyalty" + customerId matches.
export async function getLoyaltyHistory(
  consumerId: string,
  tenantId: string,
  pagination: { page: number; pageSize: number },
): Promise<{ items: LoyaltyLedgerEntry[]; total: number }> {
  const lastOrder = await db.marketplaceOrder.findFirst({
    where: { consumerId, tenantId },
    orderBy: { placedAt: "desc" },
    select: { customerSnapshotJson: true },
  })
  if (!lastOrder) return { items: [], total: 0 }
  const snap = JSON.parse(lastOrder.customerSnapshotJson || "{}")
  const phone = snap?.phone as string | undefined
  if (!phone) return { items: [], total: 0 }
  const customer = await db.customer.findFirst({
    where: { tenantId, phone },
    select: { id: true },
  })
  if (!customer) return { items: [], total: 0 }
  const [rows, total] = await Promise.all([
    db.universalPayment.findMany({
      where: { customerId: customer.id, method: "loyalty" },
      orderBy: { paymentDate: "desc" },
      skip: (pagination.page - 1) * pagination.pageSize,
      take: pagination.pageSize,
    }),
    db.universalPayment.count({ where: { customerId: customer.id, method: "loyalty" } }),
  ])
  return {
    items: rows.map((r) => {
      const isEarn = r.amount < 0
      const isRedeem = r.referenceNumber?.startsWith("redeem:")
      return {
        id: r.id,
        type: isRedeem ? "redeem" : "earn",
        points: isEarn ? Math.abs(Math.round(r.amount)) : Math.round((r.amount * 100) / 100),
        reason: r.note ?? (isRedeem ? "Redeemed against order" : "Earned from order"),
        referenceType: isRedeem ? "order_redeem" : "order_earn",
        referenceId: r.referenceNumber?.split(":")[1] ?? null,
        createdAt: r.paymentDate,
      }
    }),
    total,
  }
}
