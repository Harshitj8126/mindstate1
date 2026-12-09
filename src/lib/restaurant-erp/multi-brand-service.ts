// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Multi-brand + multi-branch rollup service.
// Phase 4 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §10.2 (multi-brand) + PRD §15 (multi-branch consolidation):
//
//   getBrandRollup        — per-brand performance (orders, revenue, ratings,
//                          cancellations) — PRD §10.2.
//   getBranchRollup       — per-branch performance (same metrics, per branch)
//                          — PRD §15.
//   getConsolidatedPnL    — consolidated profit & loss across all brands +
//                          branches (revenue, food cost, labor cost, commission,
//                          wastage, net profit).
//   getBranchComparison   — side-by-side branch comparison: which branch is
//                          most profitable, which underperforms — PRD §15.
//
// Architectural notes:
//   - Brand as first-class entity: every RestOrder carries brandId AND
//     branchId. Brand rollup groups by brandId; branch rollup groups by
//     branchId. They are independent dimensions (PRD §10.1).
//   - Revenue = sum of completed-order totals in the range. Food cost = sum
//     of recipeCostAtSaleTime snapshots (PRD §14.1 — at-sale cost, not
//     current cost). Commission = sum of sourceChannelCommissionAmount.
//     Labor cost + wastage from RestStaffShift + RestWastageLog.
//   - Ratings = average rating from RestFeedback for orders in the brand /
//     branch in the range (1-5 scale). Null if no feedback in range.
//   - Cancellations = count of orders with status="cancelled" in the range.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface DateRange {
  dateFrom?: Date
  dateTo?: Date
}

export interface BrandRollupEntry {
  brandId: string
  brandName: string
  isActive: boolean
  orderCount: number
  revenue: number
  foodCost: number
  grossMargin: number
  cancellationCount: number
  averageRating: number | null
  feedbackCount: number
}

export interface BranchRollupEntry {
  branchId: string
  branchName: string
  isCloudKitchen: boolean
  isActive: boolean
  orderCount: number
  revenue: number
  foodCost: number
  grossMargin: number
  cancellationCount: number
  averageRating: number | null
  feedbackCount: number
}

export interface ConsolidatedPnL {
  dateFrom: Date
  dateTo: Date
  totalOrders: number
  totalRevenue: number
  totalFoodCost: number
  totalLaborCost: number
  totalCommission: number
  totalWastage: number
  grossProfit: number // revenue - foodCost - laborCost
  netProfit: number // grossProfit - commission - wastage
  netMarginPct: number
  brandCount: number
  branchCount: number
}

export interface BranchComparisonEntry extends BranchRollupEntry {
  revenueRank: number // 1 = highest revenue
  marginRank: number // 1 = highest grossMarginPct
  grossMarginPct: number
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function pct(part: number, whole: number): number {
  if (!whole || whole <= 0) return 0
  return round2((part / whole) * 100)
}

function parseJSON<T = any>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

function defaultRange(range: DateRange): { dateFrom: Date; dateTo: Date } {
  const to = range.dateTo ?? new Date()
  const from = range.dateFrom ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000)
  return { dateFrom: from, dateTo: to }
}

function orderRangeWhere(
  tenantId: string,
  range: { dateFrom: Date; dateTo: Date }
) {
  return {
    tenantId,
    placedAt: { gte: range.dateFrom, lte: range.dateTo },
  }
}

// ─── getBrandRollup ──────────────────────────────────────────────────────────
/**
 * PRD §10.2 — per-brand performance rollup. For each brand in the tenant,
 * compute order count, revenue, food cost, gross margin, cancellation count,
 * and average feedback rating for the period.
 */
export async function getBrandRollup(
  tenantId: string,
  range: DateRange = {}
): Promise<ServiceResult<{ brands: BrandRollupEntry[]; total: { orderCount: number; revenue: number } }>> {
  const { dateFrom, dateTo } = defaultRange(range)

  const brands = await db.restBrand.findMany({
    where: { tenantId },
    select: {
      id: true,
      name: true,
      isActive: true,
      orders: {
        where: orderRangeWhere(tenantId, { dateFrom, dateTo }),
        select: {
          id: true,
          status: true,
          totalAmount: true,
          items: true,
        },
      },
    },
  })

  // ── Feedback ratings per brand ─────────────────────────────────────────
  // Feedback is linked to orders, not directly to brands — so we go through
  // orders to attribute ratings. The schema's RestFeedback has orderId +
  // guestId (no brandId) — we resolve via the linked order.
  const orderIdsInPeriod = new Set<string>()
  for (const b of brands) {
    for (const o of b.orders) orderIdsInPeriod.add(o.id)
  }
  const feedbackRows = orderIdsInPeriod.size
    ? await db.restFeedback.findMany({
        where: {
          tenantId,
          orderId: { in: [...orderIdsInPeriod] },
        },
        select: { orderId: true, rating: true },
      })
    : []
  const ratingsByOrder = new Map<string, number>()
  for (const f of feedbackRows) {
    ratingsByOrder.set(f.orderId, Number(f.rating))
  }
  const ratingSumByBrand = new Map<string, number>()
  const ratingCountByBrand = new Map<string, number>()

  const entries: BrandRollupEntry[] = []
  let totalOrders = 0
  let totalRevenue = 0
  for (const b of brands) {
    let orderCount = 0
    let revenue = 0
    let foodCost = 0
    let cancellationCount = 0
    let ratingSum = 0
    let ratingCount = 0
    for (const o of b.orders) {
      if (o.status === "completed") {
        orderCount += 1
        revenue += Number(o.totalAmount) || 0
        const items = parseJSON<
          Array<{ recipeCostAtSaleTime?: number; quantity?: number }>
        >(o.items, [])
        for (const it of items) {
          const qty = Number(it.quantity) || 1
          const cost = Number(it.recipeCostAtSaleTime) || 0
          foodCost += cost * qty
        }
        const r = ratingsByOrder.get(o.id)
        if (r) {
          ratingSum += r
          ratingCount += 1
        }
      } else if (o.status === "cancelled") {
        cancellationCount += 1
      }
    }
    revenue = round2(revenue)
    foodCost = round2(foodCost)
    const grossMargin = round2(revenue - foodCost)
    ratingSumByBrand.set(b.id, ratingSum)
    ratingCountByBrand.set(b.id, ratingCount)
    entries.push({
      brandId: b.id,
      brandName: b.name,
      isActive: b.isActive,
      orderCount,
      revenue,
      foodCost,
      grossMargin,
      cancellationCount,
      averageRating: ratingCount > 0 ? round2(ratingSum / ratingCount) : null,
      feedbackCount: ratingCount,
    })
    totalOrders += orderCount
    totalRevenue += revenue
  }

  entries.sort((a, b) => b.revenue - a.revenue)
  return {
    success: true,
    data: {
      brands: entries,
      total: {
        orderCount: totalOrders,
        revenue: round2(totalRevenue),
      },
    },
  }
}

// ─── getBranchRollup ──────────────────────────────────────────────────────────
/**
 * PRD §15 — per-branch performance rollup. Same metrics as brand rollup, but
 * grouped by physical kitchen location (branchId). Multi-brand kitchens
 * typically have one branch but multiple brands; multi-location operators
 * have one brand across multiple branches. These two rollups are
 * independent dimensions.
 */
export async function getBranchRollup(
  tenantId: string,
  range: DateRange = {}
): Promise<ServiceResult<{ branches: BranchRollupEntry[]; total: { orderCount: number; revenue: number } }>> {
  const { dateFrom, dateTo } = defaultRange(range)

  const branches = await db.restBranch.findMany({
    where: { tenantId },
    select: {
      id: true,
      name: true,
      isCloudKitchen: true,
      isActive: true,
      orders: {
        where: orderRangeWhere(tenantId, { dateFrom, dateTo }),
        select: {
          id: true,
          status: true,
          totalAmount: true,
          items: true,
        },
      },
    },
  })

  const orderIdsInPeriod = new Set<string>()
  for (const b of branches) {
    for (const o of b.orders) orderIdsInPeriod.add(o.id)
  }
  const feedbackRows = orderIdsInPeriod.size
    ? await db.restFeedback.findMany({
        where: {
          tenantId,
          orderId: { in: [...orderIdsInPeriod] },
        },
        select: { orderId: true, rating: true },
      })
    : []
  const ratingsByOrder = new Map<string, number>()
  for (const f of feedbackRows) {
    ratingsByOrder.set(f.orderId, Number(f.rating))
  }

  const entries: BranchRollupEntry[] = []
  let totalOrders = 0
  let totalRevenue = 0
  for (const b of branches) {
    let orderCount = 0
    let revenue = 0
    let foodCost = 0
    let cancellationCount = 0
    let ratingSum = 0
    let ratingCount = 0
    for (const o of b.orders) {
      if (o.status === "completed") {
        orderCount += 1
        revenue += Number(o.totalAmount) || 0
        const items = parseJSON<
          Array<{ recipeCostAtSaleTime?: number; quantity?: number }>
        >(o.items, [])
        for (const it of items) {
          const qty = Number(it.quantity) || 1
          const cost = Number(it.recipeCostAtSaleTime) || 0
          foodCost += cost * qty
        }
        const r = ratingsByOrder.get(o.id)
        if (r) {
          ratingSum += r
          ratingCount += 1
        }
      } else if (o.status === "cancelled") {
        cancellationCount += 1
      }
    }
    revenue = round2(revenue)
    foodCost = round2(foodCost)
    entries.push({
      branchId: b.id,
      branchName: b.name,
      isCloudKitchen: b.isCloudKitchen,
      isActive: b.isActive,
      orderCount,
      revenue,
      foodCost,
      grossMargin: round2(revenue - foodCost),
      cancellationCount,
      averageRating: ratingCount > 0 ? round2(ratingSum / ratingCount) : null,
      feedbackCount: ratingCount,
    })
    totalOrders += orderCount
    totalRevenue += revenue
  }

  entries.sort((a, b) => b.revenue - a.revenue)
  return {
    success: true,
    data: {
      branches: entries,
      total: {
        orderCount: totalOrders,
        revenue: round2(totalRevenue),
      },
    },
  }
}

// ─── getConsolidatedPnL ──────────────────────────────────────────────────────
/**
 * Consolidated profit & loss across all brands + branches in the period.
 *
 *   totalRevenue    = sum of completed-order totals
 *   totalFoodCost   = sum of recipeCostAtSaleTime snapshots
 *   totalLaborCost  = sum of RestStaffShift (hourlyRate × hoursWorked, or fixedSalary)
 *   totalCommission = sum of sourceChannelCommissionAmount
 *   totalWastage    = sum of RestWastageLog.value
 *   grossProfit     = totalRevenue - totalFoodCost - totalLaborCost
 *   netProfit       = grossProfit - totalCommission - totalWastage
 *   netMarginPct    = netProfit / totalRevenue × 100
 */
export async function getConsolidatedPnL(
  tenantId: string,
  range: DateRange = {}
): Promise<ServiceResult<ConsolidatedPnL>> {
  const { dateFrom, dateTo } = defaultRange(range)

  const orders = await db.restOrder.findMany({
    where: {
      tenantId,
      placedAt: { gte: dateFrom, lte: dateTo },
      status: "completed",
    },
    select: {
      totalAmount: true,
      items: true,
      sourceChannelCommissionAmount: true,
    },
  })

  let totalRevenue = 0
  let totalFoodCost = 0
  let totalCommission = 0
  for (const o of orders) {
    totalRevenue += Number(o.totalAmount) || 0
    totalCommission += Number(o.sourceChannelCommissionAmount) || 0
    const items = parseJSON<
      Array<{ recipeCostAtSaleTime?: number; quantity?: number }>
    >(o.items, [])
    for (const it of items) {
      const qty = Number(it.quantity) || 1
      const cost = Number(it.recipeCostAtSaleTime) || 0
      totalFoodCost += cost * qty
    }
  }

  const shifts = await db.restStaffShift.findMany({
    where: {
      tenantId,
      shiftDate: { gte: dateFrom, lte: dateTo },
      status: { in: ["checked_in", "checked_out"] },
    },
    select: { hoursWorked: true, hourlyRate: true, fixedSalary: true },
  })
  let totalLaborCost = 0
  for (const s of shifts) {
    if (s.hourlyRate && s.hoursWorked) {
      totalLaborCost += Number(s.hourlyRate) * Number(s.hoursWorked)
    } else if (s.fixedSalary) {
      totalLaborCost += Number(s.fixedSalary)
    }
  }

  const wastageAgg = await db.restWastageLog.aggregate({
    where: {
      tenantId,
      loggedAt: { gte: dateFrom, lte: dateTo },
    },
    _sum: { value: true },
  })
  const totalWastage = round2(Number(wastageAgg._sum.value) || 0)

  totalRevenue = round2(totalRevenue)
  totalFoodCost = round2(totalFoodCost)
  totalLaborCost = round2(totalLaborCost)
  totalCommission = round2(totalCommission)

  const grossProfit = round2(totalRevenue - totalFoodCost - totalLaborCost)
  const netProfit = round2(grossProfit - totalCommission - totalWastage)
  const netMarginPct = pct(netProfit, totalRevenue)

  const brandCount = await db.restBrand.count({ where: { tenantId } })
  const branchCount = await db.restBranch.count({ where: { tenantId } })

  return {
    success: true,
    data: {
      dateFrom,
      dateTo,
      totalOrders: orders.length,
      totalRevenue,
      totalFoodCost,
      totalLaborCost,
      totalCommission,
      totalWastage,
      grossProfit,
      netProfit,
      netMarginPct,
      brandCount,
      branchCount,
    },
  }
}

// ─── getBranchComparison ─────────────────────────────────────────────────────
/**
 * PRD §15 — branch comparison. Side-by-side view ranking branches by revenue
 * AND by grossMarginPct so the owner can see which branch is most profitable
 * (and which underperforms). Often the highest-revenue branch is NOT the
 * highest-margin one (commissions, labor costs vary by location).
 */
export async function getBranchComparison(
  tenantId: string,
  range: DateRange = {}
): Promise<ServiceResult<{ branches: BranchComparisonEntry[]; mostProfitableBranchId: string | null; underperformingBranchId: string | null }>> {
  const rollup = await getBranchRollup(tenantId, range)
  if (!rollup.success) return rollup

  const enriched: BranchComparisonEntry[] = rollup.data.branches.map((b) => ({
    ...b,
    revenueRank: 0,
    marginRank: 0,
    grossMarginPct: pct(b.grossMargin, b.revenue),
  }))

  const byRevenue = [...enriched].sort((a, b) => b.revenue - a.revenue)
  byRevenue.forEach((b, i) => {
    const target = enriched.find((e) => e.branchId === b.branchId)
    if (target) target.revenueRank = i + 1
  })
  const byMargin = [...enriched].sort(
    (a, b) => b.grossMarginPct - a.grossMarginPct
  )
  byMargin.forEach((b, i) => {
    const target = enriched.find((e) => e.branchId === b.branchId)
    if (target) target.marginRank = i + 1
  })

  const mostProfitable = byMargin[0]?.branchId ?? null
  const underperforming = byMargin[byMargin.length - 1]?.branchId ?? null

  return {
    success: true,
    data: {
      branches: enriched,
      mostProfitableBranchId: mostProfitable,
      underperformingBranchId: underperforming,
    },
  }
}
