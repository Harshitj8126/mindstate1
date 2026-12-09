// Customer Intelligence Layer — computes LTV, churn risk, next-purchase prediction,
// and auto-segments customers based on their behavior.
// Part of the AI Employee vision (Prompt 01).

import { db } from "./db"

// ─── Compute Customer Lifetime Value ─────────────────────────────────────────
export async function computeLTV(tenantId: string, customerId: string): Promise<number> {
  const orders = await db.orderEvent.findMany({
    where: { tenantId, customerId, status: "completed" },
    select: { totalAmount: true },
  })
  const ltv = orders.reduce((sum, o) => sum + o.totalAmount, 0)
  await db.customer.update({
    where: { id: customerId },
    data: {
      lifetimeValue: ltv,
      totalOrders: orders.length,
      totalSpent: ltv,
      averageOrderValue: orders.length > 0 ? ltv / orders.length : 0,
    },
  })
  return ltv
}

// ─── Compute Churn Risk Score (0-100) ─────────────────────────────────────────
// Higher score = more likely to churn.
// Factors: days since last visit, order frequency trend, average gap between orders.
// Also tracks `churnRiskTrend` — direction since the previous compute (up|down|stable).
export async function computeChurnRisk(tenantId: string, customerId: string): Promise<number> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    include: {
      orderEvents: {
        where: { status: "completed" },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true, totalAmount: true },
      },
    },
  })
  if (!customer) return 50

  const now = new Date()
  const orders = customer.orderEvents

  // No orders → high churn risk
  if (orders.length === 0) {
    const daysSinceSignup = Math.floor((now.getTime() - customer.createdAt.getTime()) / (1000 * 60 * 60 * 24))
    return Math.min(90, 50 + daysSinceSignup)
  }

  // Days since last order
  const lastOrder = orders[orders.length - 1]
  const daysSinceLastOrder = Math.floor((now.getTime() - lastOrder.createdAt.getTime()) / (1000 * 60 * 60 * 24))

  // Average gap between orders
  let avgGap = 30 // default
  if (orders.length >= 2) {
    const gaps: number[] = []
    for (let i = 1; i < orders.length; i++) {
      const gap = Math.floor((orders[i].createdAt.getTime() - orders[i - 1].createdAt.getTime()) / (1000 * 60 * 60 * 24))
      gaps.push(gap)
    }
    avgGap = gaps.reduce((s, g) => s + g, 0) / gaps.length
  }

  // Churn risk: if days since last order > 2x average gap → high risk
  let riskScore = 0
  if (avgGap > 0) {
    const ratio = daysSinceLastOrder / avgGap
    if (ratio > 3) riskScore = 90
    else if (ratio > 2) riskScore = 70
    else if (ratio > 1.5) riskScore = 50
    else if (ratio > 1) riskScore = 30
    else riskScore = 10
  } else {
    // First-time customer, no pattern yet
    if (daysSinceLastOrder > 60) riskScore = 70
    else if (daysSinceLastOrder > 30) riskScore = 40
    else riskScore = 15
  }

  // Compute trend vs previous score
  const prev = customer.churnRiskScore
  let trend: "up" | "down" | "stable" = "stable"
  if (Math.abs(riskScore - prev) < 5) trend = "stable"
  else if (riskScore > prev) trend = "up"
  else trend = "down"

  await db.customer.update({
    where: { id: customerId },
    data: { churnRiskScore: riskScore, churnRiskTrend: trend },
  })

  return riskScore
}

// ─── Predict Next Purchase Date ───────────────────────────────────────────────
// Based on average gap between orders.
export async function predictNextPurchase(tenantId: string, customerId: string): Promise<Date | null> {
  const orders = await db.orderEvent.findMany({
    where: { tenantId, customerId, status: "completed" },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  })
  if (orders.length < 2) return null

  const gaps: number[] = []
  for (let i = 1; i < orders.length; i++) {
    const gap = orders[i].createdAt.getTime() - orders[i - 1].createdAt.getTime()
    gaps.push(gap)
  }
  const avgGapMs = gaps.reduce((s, g) => s + g, 0) / gaps.length
  const lastOrder = orders[orders.length - 1]
  const nextPurchase = new Date(lastOrder.createdAt.getTime() + avgGapMs)

  await db.customer.update({
    where: { id: customerId },
    data: { nextPurchasePredictedAt: nextPurchase },
  })

  return nextPurchase
}

// ─── Auto-Segment Customer ────────────────────────────────────────────────────
// Assigns customer to a segment based on LTV, visit frequency, churn risk.
// When the segment changes, fire the relevant AI Action Proposal trigger:
//   - regular → at_risk  : Tier 2 broadcast "Win-back campaign for {name}"
//   - * → vip            : Tier 1 insight "New VIP customer: {name}"
//   - * → churned        : Tier 2 followup "Churned customer follow-up: {name}"
export async function autoSegmentCustomer(tenantId: string, customerId: string): Promise<string> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: {
      segment: true,
      name: true,
      phone: true,
      lifetimeValue: true,
      visitCount: true,
      churnRiskScore: true,
      lastVisitAt: true,
      totalOrders: true,
    },
  })
  if (!customer) return "new"

  const now = new Date()
  const daysSinceVisit = customer.lastVisitAt
    ? Math.floor((now.getTime() - customer.lastVisitAt.getTime()) / (1000 * 60 * 60 * 24))
    : 999

  let segment = "new"

  if (customer.totalOrders === 0) {
    segment = "new"
  } else if (customer.churnRiskScore >= 70 || daysSinceVisit > 90) {
    segment = "churned"
  } else if (customer.churnRiskScore >= 50 || daysSinceVisit > 45) {
    segment = "at_risk"
  } else if (customer.lifetimeValue >= 50000 || customer.visitCount >= 20) {
    segment = "vip"
  } else if (customer.visitCount >= 5 || customer.totalOrders >= 3) {
    segment = "regular"
  } else {
    segment = "new"
  }

  const previousSegment = customer.segment
  await db.customer.update({
    where: { id: customerId },
    data: {
      segment,
      lastSegmentChangeAt: segment !== previousSegment ? new Date() : undefined,
    },
  })

  // ─── Segment-change triggers ────────────────────────────────────────────────
  // Fire only when the segment actually changes (skip on first compute when
  // previous was "new" and we're still "new" — that's not a change).
  if (segment !== previousSegment) {
    const displayName = customer.name || customer.phone || "customer"
    try {
      if (previousSegment === "regular" && segment === "at_risk") {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            proposalType: "broadcast",
            title: `Win-back campaign for ${displayName}`,
            description: `Customer ${displayName} moved from "regular" to "at_risk". Suggest a personalised win-back broadcast with a small discount or check-in message.`,
            actionData: JSON.stringify({
              customerId,
              customerName: displayName,
              customerPhone: customer.phone,
              trigger: "segment_change",
              from: previousSegment,
              to: segment,
              suggestedAudienceType: "individuals",
              suggestedAudienceFilter: { phones: customer.phone ? [customer.phone] : [] },
            }),
            status: "pending",
            autonomyTier: 2,
            priority: "high",
          },
        })
      } else if (segment === "vip" && previousSegment !== "vip") {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            proposalType: "insight",
            title: `New VIP customer: ${displayName}`,
            description: `Customer ${displayName} crossed the VIP threshold (LTV ≥ ₹50,000 or 20+ visits). Suggested actions: send a thank-you + loyalty perk message; tag in CRM as VIP; offer early access to upcoming promos.`,
            actionData: JSON.stringify({
              customerId,
              customerName: displayName,
              customerPhone: customer.phone,
              trigger: "segment_change",
              from: previousSegment,
              to: segment,
              lifetimeValue: customer.lifetimeValue,
              visitCount: customer.visitCount,
            }),
            status: "pending",
            autonomyTier: 1,
            priority: "medium",
          },
        })
      } else if (segment === "churned" && previousSegment !== "churned") {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            proposalType: "followup",
            title: `Churned customer follow-up: ${displayName}`,
            description: `Customer ${displayName} is now in the "churned" segment (churn risk ≥ 70 or 90+ days since last visit). Suggested actions: a re-engagement broadcast with a "we miss you" offer; flag the owner for a personal call if LTV was high.`,
            actionData: JSON.stringify({
              customerId,
              customerName: displayName,
              customerPhone: customer.phone,
              trigger: "segment_change",
              from: previousSegment,
              to: segment,
              churnRiskScore: customer.churnRiskScore,
              lifetimeValue: customer.lifetimeValue,
            }),
            status: "pending",
            autonomyTier: 2,
            priority: "high",
          },
        })
      }
    } catch (e) {
      // Triggers must never block the segmentation write
      console.error("[customer-intelligence] segment-change trigger failed:", e)
    }
  }

  return segment
}

// ─── Get Customer Intelligence Summary ────────────────────────────────────────
export async function getCustomerIntelligence(tenantId: string) {
  const [
    totalCustomers,
    bySegment,
    totalLTV,
    avgLTV,
    atRiskCount,
    churnedCount,
    vipCount,
    topCustomers,
    recentSignups,
  ] = await Promise.all([
    db.customer.count({ where: { tenantId } }),
    db.customer.groupBy({ by: ["segment"], where: { tenantId }, _count: true }),
    db.customer.aggregate({ where: { tenantId }, _sum: { lifetimeValue: true } }),
    db.customer.aggregate({ where: { tenantId }, _avg: { lifetimeValue: true } }),
    db.customer.count({ where: { tenantId, segment: "at_risk" } }),
    db.customer.count({ where: { tenantId, segment: "churned" } }),
    db.customer.count({ where: { tenantId, segment: "vip" } }),
    db.customer.findMany({
      where: { tenantId },
      orderBy: { lifetimeValue: "desc" },
      take: 10,
      select: { id: true, name: true, phone: true, lifetimeValue: true, segment: true, lastVisitAt: true, totalOrders: true },
    }),
    db.customer.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, phone: true, segment: true, createdAt: true },
    }),
  ])

  return {
    totalCustomers,
    totalLTV: totalLTV._sum.lifetimeValue || 0,
    avgLTV: avgLTV._avg.lifetimeValue || 0,
    atRiskCount,
    churnedCount,
    vipCount,
    bySegment: bySegment.reduce((acc, s) => ({ ...acc, [s.segment]: s._count }), {}),
    topCustomers,
    recentSignups,
  }
}

// ─── Create or Update Customer from Conversation ─────────────────────────────
export async function upsertCustomerFromConversation(
  tenantId: string,
  name: string | null,
  phone: string | null,
  customerHash?: string
) {
  if (!phone && !customerHash) return null

  const existing = phone
    ? await db.customer.findFirst({ where: { tenantId, phone } })
    : await db.customer.findFirst({ where: { tenantId, customerHash: customerHash! } })

  if (existing) {
    return db.customer.update({
      where: { id: existing.id },
      data: {
        name: name || existing.name,
        phone: phone || existing.phone,
        lastVisitAt: new Date(),
        visitCount: { increment: 1 },
        customerHash: customerHash || existing.customerHash,
      },
    })
  }

  return db.customer.create({
    data: {
      tenantId,
      name: name || "Unknown",
      phone: phone || null,
      customerHash: customerHash || null,
      firstVisitAt: new Date(),
      lastVisitAt: new Date(),
      visitCount: 1,
    },
  })
}

// ─── Create Order Event ──────────────────────────────────────────────────────
export async function createOrderEvent(params: {
  tenantId: string
  customerId?: string
  customerPhone?: string
  customerName?: string
  items: { name: string; qty: number; price: number; category?: string }[]
  totalAmount: number
  channel?: string
  conversationId?: string
}) {
  const order = await db.orderEvent.create({
    data: {
      tenantId: params.tenantId,
      customerId: params.customerId || null,
      customerPhone: params.customerPhone || null,
      customerName: params.customerName || null,
      items: JSON.stringify(params.items),
      totalAmount: params.totalAmount,
      channel: params.channel || "pos",
      conversationId: params.conversationId || null,
    },
  })

  // Update customer stats if linked
  if (params.customerId) {
    await computeLTV(params.tenantId, params.customerId)
    await computeChurnRisk(params.tenantId, params.customerId)
    await predictNextPurchase(params.tenantId, params.customerId)
    await autoSegmentCustomer(params.tenantId, params.customerId)

    await db.customer.update({
      where: { id: params.customerId },
      data: {
        lastOrderAt: new Date(),
        totalOrders: { increment: 1 },
      },
    })
  }

  return order
}
