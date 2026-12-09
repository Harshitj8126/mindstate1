// src/lib/r5-marketer/marketing-context-builder.ts
//
// R5 Marketer — Phase 1A: Marketing Context Builder.
//
// Loads all the data R5 needs to make marketing decisions: customer
// intelligence, sales data, festival data, campaign history, sentiment,
// segments, and slow-moving stock. Per-vertical dispatch (same pattern as
// R7's context-builder.ts).

import { db } from "@/lib/db"
import { FESTIVALS } from "../kirana-festivals"

export interface R5MarketingContext {
  tenantId: string
  businessType: string
  businessName: string
  // Customer intelligence
  totalCustomers: number
  vipCustomers: number
  atRiskCustomers: number
  churnedCustomers: number
  newCustomers: number
  avgLTV: number
  // Sales data (last 30 days)
  last30DaysRevenue: number
  last30DaysOrders: number
  last30DaysNewCustomers: number
  topProducts: Array<{ name: string; qty: number; revenue: number }>
  // Festival data
  upcomingFestival: { name: string; nameHi: string; daysUntil: number; demandSignals: string[]; multiplier: number } | null
  // Campaign history (last 90 days)
  recentCampaigns: Array<{ type: string; status: string; responseRate: number; revenueAttributed: number }>
  // Sentiment
  avgSentiment: number
  sentimentTrend: "up" | "down" | "stable"
  // Segments
  segments: Array<{ name: string; memberCount: number }>
  // Slow-moving stock
  slowMovingItems: Array<{ name: string; stock: number; daysSinceLastSale: number }>
}

export async function buildMarketingContext(
  tenantId: string,
  cachedSentiment?: { avgSentiment: number; trend: "up" | "down" | "stable"; shouldPauseCampaigns: boolean },
): Promise<R5MarketingContext> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true },
  })
  if (!tenant) throw new Error(`[r5] Tenant ${tenantId} not found`)

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const ninetyDaysFromNow = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)

  // ─── Customer intelligence ─────────────────────────────────────────────
  const [totalCustomers, vipCount, atRiskCount, churnedCount, newCount, ltvSum] = await Promise.all([
    db.customer.count({ where: { tenantId } }),
    db.customer.count({ where: { tenantId, lifetimeValue: { gt: 50000 }, totalOrders: { gt: 20 } } }),
    db.customer.count({ where: { tenantId, churnRiskScore: { gt: 70 } } }),
    db.customer.count({ where: { tenantId, lastVisitAt: { lt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) }, totalOrders: { gt: 0 } } }),
    db.customer.count({ where: { tenantId, createdAt: { gte: thirtyDaysAgo } } }),
    db.customer.aggregate({ where: { tenantId }, _sum: { lifetimeValue: true } }),
  ])

  // ─── Sales data (last 30 days) ──────────────────────────────────────────
  const orders = await db.orderEvent.findMany({
    where: { tenantId, createdAt: { gte: thirtyDaysAgo }, status: { not: "cancelled" } },
    select: { totalAmount: true, items: true },
  }).catch(() => [])
  const last30DaysRevenue = orders.reduce((s, o) => s + o.totalAmount, 0)
  const last30DaysOrders = orders.length

  // Top products from order items
  const productMap = new Map<string, { qty: number; revenue: number }>()
  for (const o of orders) {
    try {
      const items = JSON.parse(o.items || "[]")
      for (const item of items) {
        const name = item.name || item.productName || "Unknown"
        const qty = item.quantity || 1
        const lineTotal = item.lineTotal || item.total || 0
        const existing = productMap.get(name) || { qty: 0, revenue: 0 }
        existing.qty += qty
        existing.revenue += lineTotal
        productMap.set(name, existing)
      }
    } catch {}
  }
  const topProducts = Array.from(productMap.entries())
    .map(([name, data]) => ({ name, qty: data.qty, revenue: data.revenue }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10)

  // ─── Festival data ─────────────────────────────────────────────────────
  const upcomingFestival = detectUpcomingFestival()

  // ─── Campaign history ──────────────────────────────────────────────────
  // Closed-loop fix: previously responseRate + revenueAttributed were
  // hardcoded to 0 (with "Phase 1B/Phase 5 will track this" TODOs). This
  // made detectABTestOpportunity (which needs responseRate > 0.10) dead code.
  // Now we JOIN against R5CampaignPerformance to compute the actual
  // responseRate = replyCount / deliveredCount + revenueAttributed for each
  // recent proposal's broadcast.
  const recentCampaignsRows = await db.aiActionProposal.findMany({
    where: { tenantId, roleId: "R5", createdAt: { gte: ninetyDaysAgo } },
    select: {
      id: true, proposalType: true, status: true, executionResultJson: true,
    },
    take: 20,
    orderBy: { createdAt: "desc" },
  }).catch(() => [])

  // Load R5CampaignPerformance rows for these proposals in a single query
  const proposalIds = recentCampaignsRows.map((p) => p.id)
  const perfRows: Array<{ proposalId: string | null; replyCount: number; deliveredCount: number; revenueAttributed: number }> = proposalIds.length > 0
    ? await db.r5CampaignPerformance.findMany({
        where: { tenantId, proposalId: { in: proposalIds } },
        select: { proposalId: true, replyCount: true, deliveredCount: true, revenueAttributed: true },
      }).catch(() => [])
    : []

  // Build a per-proposal aggregate (multiple perf rows can exist for an A/B test
  // — variant A + variant B both point to the same proposalId)
  const perfByProposal = new Map<string, { replyCount: number; deliveredCount: number; revenueAttributed: number }>()
  for (const r of perfRows) {
    if (!r.proposalId) continue
    const agg = perfByProposal.get(r.proposalId) || { replyCount: 0, deliveredCount: 0, revenueAttributed: 0 }
    agg.replyCount += r.replyCount || 0
    agg.deliveredCount += r.deliveredCount || 0
    agg.revenueAttributed += r.revenueAttributed || 0
    perfByProposal.set(r.proposalId, agg)
  }

  const campaignHistory = recentCampaignsRows.map((p) => {
    const perf = perfByProposal.get(p.id)
    const responseRate = perf && perf.deliveredCount > 0 ? perf.replyCount / perf.deliveredCount : 0
    const revenueAttributed = perf?.revenueAttributed || 0
    return {
      type: p.proposalType,
      status: p.status,
      responseRate,
      revenueAttributed,
    }
  })

  // ─── Sentiment (Phase 5 — use the new sentiment-monitor) ──────────────
  // Was hardcoded to 0/"stable" before Phase 5 — which meant
  // detectSentimentDecline never fired. Now we call checkSentimentTrend
  // which loads the customer sentiment from the shared business context.
  // Closed-loop perf fix: accept a cached sentiment result from the daily
  // tick (which already called checkSentimentTrend for the pause check) to
  // avoid a duplicate LLM + DB call per tenant per tick.
  let avgSentiment = 0
  let sentimentTrend: "up" | "down" | "stable" = "stable"
  if (cachedSentiment) {
    avgSentiment = cachedSentiment.avgSentiment
    sentimentTrend = cachedSentiment.trend
  } else {
    try {
      const { checkSentimentTrend } = await import("./sentiment-monitor")
      const sentiment = await checkSentimentTrend(tenantId)
      avgSentiment = sentiment.avgSentiment
      sentimentTrend = sentiment.trend
    } catch {}
  }

  // ─── Segments ──────────────────────────────────────────────────────────
  const segments = await db.segment.findMany({
    where: { tenantId },
    select: { name: true, memberCount: true, isAuto: true },
    take: 10,
  }).catch(() => [])

  // ─── Slow-moving stock ─────────────────────────────────────────────────
  const slowMovingItems = await detectSlowMovingStock(tenantId, tenant.businessType)

  return {
    tenantId,
    businessType: tenant.businessType,
    businessName: tenant.name,
    totalCustomers,
    vipCustomers: vipCount,
    atRiskCustomers: atRiskCount,
    churnedCustomers: churnedCount,
    newCustomers: newCount,
    avgLTV: totalCustomers > 0 ? (ltvSum._sum.lifetimeValue || 0) / totalCustomers : 0,
    last30DaysRevenue,
    last30DaysOrders,
    last30DaysNewCustomers: newCount,
    topProducts,
    upcomingFestival,
    recentCampaigns: campaignHistory,
    avgSentiment,
    sentimentTrend,
    segments: segments.map((s) => ({ name: s.name, memberCount: s.memberCount })),
    slowMovingItems,
  }
}

// ─── Festival detection ─────────────────────────────────────────────────────

function detectUpcomingFestival(): { name: string; nameHi: string; daysUntil: number; demandSignals: string[]; multiplier: number } | null {
  const now = new Date()
  const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  for (const festival of FESTIVALS) {
    const [month, day] = festival.date.split("-").map(Number)
    const festivalDate = new Date(now.getFullYear(), month - 1, day)
    if (festivalDate < now) festivalDate.setFullYear(festivalDate.getFullYear() + 1)

    if (festivalDate >= now && festivalDate <= sevenDaysFromNow) {
      const daysUntil = Math.ceil((festivalDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
      return {
        name: festival.name,
        nameHi: festival.nameHi,
        daysUntil,
        demandSignals: festival.demandSignals,
        multiplier: 2.5,
      }
    }
  }
  return null
}

// ─── Slow-moving stock detection ────────────────────────────────────────────

async function detectSlowMovingStock(tenantId: string, businessType: string): Promise<Array<{ name: string; stock: number; daysSinceLastSale: number }>> {
  try {
    const items = await db.inventoryItem.findMany({
      where: { tenantId, isAvailable: true, quantityInStock: { gt: 0 } },
      select: { id: true, name: true, quantityInStock: true, reorderLevel: true },
      take: 100,
    }).catch(() => [])

    const slowMoving: Array<{ name: string; stock: number; daysSinceLastSale: number }> = []
    for (const item of items) {
      // Check if there's a reorderLevel > 0 and stock > 3× reorder
      if (item.reorderLevel > 0 && item.quantityInStock > item.reorderLevel * 3) {
        // Check for sales in the last 30 days
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
        const recentSale = await db.orderEvent.findFirst({
          where: {
            tenantId,
            createdAt: { gte: thirtyDaysAgo },
            items: { contains: item.name },
            status: { not: "cancelled" },
          },
          select: { createdAt: true },
        }).catch(() => null)

        if (!recentSale) {
          slowMoving.push({
            name: item.name,
            stock: item.quantityInStock,
            daysSinceLastSale: 30, // at least 30 days
          })
        }
      }
    }
    return slowMoving.slice(0, 10)
  } catch {
    return []
  }
}
