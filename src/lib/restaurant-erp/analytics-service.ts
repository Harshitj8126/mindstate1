// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Analytics service (prime cost + menu engineering + channel
// profitability + peak-hour + staff performance + wastage + top-selling).
// Phase 4 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements:
//   PRD §14.1 — Prime Cost Dashboard (foodCostPct + laborCostPct + primeCostPct
//               + foodWastePct + tableTurnoverRate + noShowRate + alerts).
//   PRD §5.2  — Menu Engineering Matrix (popularity × profitability → 4
//               quadrants: star|plowhorse|puzzle|dog). Phase 4 makes this live
//               (persisted on menu items), not a quarterly exercise.
//   PRD §14.2 — Channel Profitability (gross - commission - foodCost = margin).
//   PRD §14.3 — Staff Performance (per server: revenue, table turn time, tips).
//   PRD §14.3 — Top-selling + worst-selling items by revenue AND margin.
//
// Architectural notes:
//   - All aggregations run on completed orders only (status="completed") —
//     in-flight orders (new/confirmed/preparing/ready/served/dispatched) are
//     excluded from revenue so the dashboard reflects realised income.
//   - Food cost uses the recipeCostAtSaleTime snapshot from each order's
//     items JSON (PRD §14.1 — margin reporting must reflect what the dish
//     actually cost at the time of sale, not current ingredient costs).
//   - Median for the menu engineering matrix is computed in JS from the
//     in-memory list of menu items (typical restaurant scale: <200 items,
//     cheap and correct).
//   - Demand forecast is a documented stub (Phase 4 deferred enhancement —
//     the 4-pillar AI model in PRD §16.2 is a separate build).
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface AnalyticsDateRange {
  branchId?: string
  brandId?: string
  dateFrom?: Date
  dateTo?: Date
}

export interface PrimeCostAlert {
  metric: string
  threshold: number
  actual: number
  severity: "warning" | "critical"
}

export interface PrimeCostDashboard {
  dateFrom: Date
  dateTo: Date
  daysInRange: number
  totalRevenue: number
  foodCost: number
  laborCost: number
  wastageValue: number
  foodCostPct: number
  laborCostPct: number
  primeCostPct: number
  foodWastePct: number
  tableTurnoverRate: number
  noShowRate: number
  alerts: PrimeCostAlert[]
}

export interface MenuEngineeringEntry {
  menuItemId: string
  name: string
  brandId: string | null
  category: string
  price: number
  recipeCost: number
  grossMarginPct: number
  unitsSold: number
  revenue: number
  grossMargin: number
  popularityRank: number
  profitabilityRank: number
  quadrant: "star" | "plowhorse" | "puzzle" | "dog"
  popularity: "high" | "low"
  profitability: "high" | "low"
}

export interface ChannelProfitabilityEntry {
  channel: string
  orderCount: number
  grossRevenue: number
  commissionAmount: number
  netRevenue: number
  foodCost: number
  grossMargin: number
  netMarginPct: number
}

export interface PeakHourHeatmap {
  // 7 days × 24 hours = 168 cells, each with the order count for that
  // (dayOfWeek, hour) bucket. dayOfWeek: 0=Sunday … 6=Saturday.
  matrix: number[][]
  totalOrders: number
  peakDay: number
  peakHour: number
  peakCount: number
}

export interface StaffPerformanceEntry {
  staffId: string | null
  staffName: string
  role: string
  ordersServed: number
  revenuePerServer: number
  averageTableTurnTimeMinutes: number | null
  tipTotal: number
  hoursWorked: number | null
}

export interface WastageReportEntry {
  inventoryId: string | null
  itemName: string
  reason: string
  totalQuantity: number
  totalValue: number
  logCount: number
}

export interface TopSellingEntry {
  menuItemId: string
  name: string
  brandId: string | null
  category: string
  unitsSold: number
  revenue: number
  recipeCost: number
  grossMargin: number
  grossMarginPct: number
}

// ─── Thresholds (PRD §14.1) ─────────────────────────────────────────────────

const FOOD_COST_PCT_TARGET_MAX = 35 // > 35% = warning, > 40% = critical
const FOOD_COST_PCT_CRITICAL = 40
const LABOR_COST_PCT_TARGET_MAX = 35 // > 35% = warning, > 40% = critical
const LABOR_COST_PCT_CRITICAL = 40
const PRIME_COST_PCT_TARGET_MAX = 65 // > 65% = warning, > 70% = critical
const PRIME_COST_PCT_CRITICAL = 70
const FOOD_WASTE_PCT_TARGET_MAX = 4 // > 4% = warning, > 6% = critical
const FOOD_WASTE_PCT_CRITICAL = 6
const NO_SHOW_RATE_TARGET_MAX = 10 // > 10% = warning, > 17% = critical (PRD §3.1)
const NO_SHOW_RATE_CRITICAL = 17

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

function daysBetween(from: Date, to: Date): number {
  const ms = to.getTime() - from.getTime()
  return Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)))
}

function buildOrderWhere(
  tenantId: string,
  range: AnalyticsDateRange,
  extra: Record<string, unknown> = {}
) {
  const where: any = { tenantId, ...extra }
  if (range.branchId) where.branchId = range.branchId
  if (range.dateFrom || range.dateTo) {
    where.placedAt = {}
    if (range.dateFrom) where.placedAt.gte = range.dateFrom
    if (range.dateTo) where.placedAt.lte = range.dateTo
  }
  return where
}

function defaultRange(range: AnalyticsDateRange): {
  dateFrom: Date
  dateTo: Date
} {
  const to = range.dateTo ?? new Date()
  const from = range.dateFrom ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000)
  return { dateFrom: from, dateTo: to }
}

// ─── getPrimeCostDashboard ───────────────────────────────────────────────────
/**
 * PRD §14.1 — prime cost dashboard.
 *
 *   foodCostPct = (sum of recipeCostAtSaleTime of completed orders) / totalRevenue × 100
 *   laborCostPct = (sum of labor cost from RestStaffShift) / totalRevenue × 100
 *   primeCostPct = foodCostPct + laborCostPct   (target ≤ 60-65%, alert if > 65%)
 *   foodWastePct = (sum of wastage value from RestWastageLog) / totalRevenue × 100
 *   tableTurnoverRate = completedDineInOrders / tableCount / daysInRange
 *   noShowRate = noShowReservations / confirmedReservations × 100
 *
 * Alerts fire on each metric that crosses its warning/critical threshold.
 */
export async function getPrimeCostDashboard(
  tenantId: string,
  range: AnalyticsDateRange = {}
): Promise<ServiceResult<PrimeCostDashboard>> {
  const { dateFrom, dateTo } = defaultRange(range)
  const days = daysBetween(dateFrom, dateTo)

  // ── Completed orders in range (revenue + food cost) ─────────────────────
  const orders = await db.restOrder.findMany({
    where: buildOrderWhere(tenantId, { ...range, dateFrom, dateTo }, {
      status: "completed",
    }),
    select: {
      id: true,
      channel: true,
      totalAmount: true,
      subtotal: true,
      discountAmount: true,
      serviceChargeAmount: true,
      items: true,
      placedAt: true,
    },
  })

  let totalRevenue = 0
  let foodCost = 0
  let completedDineInOrders = 0
  for (const o of orders) {
    totalRevenue += Number(o.totalAmount) || 0
    const items = parseJSON<
      Array<{ recipeCostAtSaleTime?: number; quantity?: number }>
    >(o.items, [])
    for (const it of items) {
      const qty = Number(it.quantity) || 1
      const cost = Number(it.recipeCostAtSaleTime) || 0
      foodCost += cost * qty
    }
    if (o.channel === "dine_in") completedDineInOrders += 1
  }
  totalRevenue = round2(totalRevenue)
  foodCost = round2(foodCost)

  // ── Labor cost from RestStaffShift ──────────────────────────────────────
  // For hourly staff: hoursWorked × hourlyRate. For salaried: fixedSalary
  // (per shift portion). Either may be null — null contributions are 0.
  const shifts = await db.restStaffShift.findMany({
    where: {
      tenantId,
      ...(range.branchId ? { branchId: range.branchId } : {}),
      shiftDate: { gte: dateFrom, lte: dateTo },
      status: { in: ["checked_in", "checked_out"] },
    },
    select: {
      hoursWorked: true,
      hourlyRate: true,
      fixedSalary: true,
    },
  })
  let laborCost = 0
  for (const s of shifts) {
    if (s.hourlyRate && s.hoursWorked) {
      laborCost += Number(s.hourlyRate) * Number(s.hoursWorked)
    } else if (s.fixedSalary) {
      laborCost += Number(s.fixedSalary)
    }
  }
  laborCost = round2(laborCost)

  // ── Wastage value ──────────────────────────────────────────────────────
  const wastageAgg = await db.restWastageLog.aggregate({
    where: {
      tenantId,
      ...(range.branchId ? { branchId: range.branchId } : {}),
      loggedAt: { gte: dateFrom, lte: dateTo },
    },
    _sum: { value: true },
  })
  const wastageValue = round2(Number(wastageAgg._sum.value) || 0)

  // ── Table turnover ─────────────────────────────────────────────────────
  const tableCount = await db.restTable.count({
    where: { tenantId, ...(range.branchId ? { branchId: range.branchId } : {}) },
  })
  const tableTurnoverRate =
    tableCount > 0
      ? round2(completedDineInOrders / tableCount / days)
      : 0

  // ── No-show rate (reservations) ────────────────────────────────────────
  const confirmedReservations = await db.restReservation.count({
    where: {
      tenantId,
      status: { in: ["confirmed", "seated", "completed", "cancelled", "no-show"] },
      scheduledAt: { gte: dateFrom, lte: dateTo },
    },
  })
  const noShowReservations = await db.restReservation.count({
    where: {
      tenantId,
      status: "no-show",
      scheduledAt: { gte: dateFrom, lte: dateTo },
    },
  })
  const noShowRate = pct(noShowReservations, confirmedReservations)

  // ── Derived percentages ────────────────────────────────────────────────
  const foodCostPct = pct(foodCost, totalRevenue)
  const laborCostPct = pct(laborCost, totalRevenue)
  const primeCostPct = round2(foodCostPct + laborCostPct)
  const foodWastePct = pct(wastageValue, totalRevenue)

  // ── Alerts (PRD §14.1) ──────────────────────────────────────────────────
  const alerts: PrimeCostAlert[] = []
  function pushAlert(
    metric: string,
    actual: number,
    warnAt: number,
    critAt: number
  ) {
    if (actual > critAt) {
      alerts.push({ metric, threshold: critAt, actual, severity: "critical" })
    } else if (actual > warnAt) {
      alerts.push({ metric, threshold: warnAt, actual, severity: "warning" })
    }
  }
  pushAlert("foodCostPct", foodCostPct, FOOD_COST_PCT_TARGET_MAX, FOOD_COST_PCT_CRITICAL)
  pushAlert("laborCostPct", laborCostPct, LABOR_COST_PCT_TARGET_MAX, LABOR_COST_PCT_CRITICAL)
  pushAlert("primeCostPct", primeCostPct, PRIME_COST_PCT_TARGET_MAX, PRIME_COST_PCT_CRITICAL)
  pushAlert("foodWastePct", foodWastePct, FOOD_WASTE_PCT_TARGET_MAX, FOOD_WASTE_PCT_CRITICAL)
  pushAlert("noShowRate", noShowRate, NO_SHOW_RATE_TARGET_MAX, NO_SHOW_RATE_CRITICAL)

  return {
    success: true,
    data: {
      dateFrom,
      dateTo,
      daysInRange: days,
      totalRevenue,
      foodCost,
      laborCost,
      wastageValue,
      foodCostPct,
      laborCostPct,
      primeCostPct,
      foodWastePct,
      tableTurnoverRate,
      noShowRate,
      alerts,
    },
  }
}

// ─── getMenuEngineeringMatrix ────────────────────────────────────────────────
/**
 * PRD §5.2 — menu engineering matrix. For each menu item, computes:
 *
 *   popularity     = units sold in the period
 *   profitability  = grossMarginPct
 *   quadrant       = (popularity × profitability) → star|plowhorse|puzzle|dog
 *
 * Median split: an item is "high" on popularity if its units sold > median
 * units sold across all items in the period (same for profitability). Ties
 * go to "high" (so an item exactly at the median counts as high — keeps
 * the quadrant assignment stable when the period is short).
 *
 * Side effect: persists menuQuadrant + popularityRank on each menu item so
 * the field is "live" (PRD §5.2 — Phase 4 makes this a continuous exercise,
 * not a quarterly one). Items with zero sales in the period are still
 * classified (popularity="low", quadrant driven by profitability).
 *
 * Returns the matrix sorted by quadrant (star > plowhorse > puzzle > dog),
 * then by revenue contribution desc within each quadrant.
 */
export async function getMenuEngineeringMatrix(
  tenantId: string,
  range: AnalyticsDateRange = {}
): Promise<ServiceResult<{ matrix: MenuEngineeringEntry[]; medianUnits: number; medianMarginPct: number }>> {
  const { dateFrom, dateTo } = defaultRange(range)

  // ── Fetch all menu items for the tenant (filtered by brandId if provided) ─
  const menuItems = await db.restMenuItem.findMany({
    where: {
      tenantId,
      ...(range.brandId ? { brandId: range.brandId } : {}),
    },
    select: {
      id: true,
      name: true,
      brandId: true,
      category: true,
      price: true,
      recipeCost: true,
      grossMarginPct: true,
      isAvailable: true,
    },
  })

  // ── Fetch completed orders in range, aggregate units + revenue per item ─
  const orders = await db.restOrder.findMany({
    where: buildOrderWhere(tenantId, { ...range, dateFrom, dateTo }, {
      status: "completed",
    }),
    select: { items: true, totalAmount: true },
  })

  interface SalesAccum {
    unitsSold: number
    revenue: number
    grossMargin: number
  }
  const salesByItem = new Map<string, SalesAccum>()
  for (const o of orders) {
    const items = parseJSON<
      Array<{
        menuItemId: string
        quantity: number
        unitPrice: number
        recipeCostAtSaleTime: number
        modifiers?: Array<{ priceDelta: number }>
      }>
    >(o.items, [])
    for (const it of items) {
      const acc = salesByItem.get(it.menuItemId) || {
        unitsSold: 0,
        revenue: 0,
        grossMargin: 0,
      }
      const qty = Number(it.quantity) || 1
      const unitPrice = Number(it.unitPrice) || 0
      const modDelta = (it.modifiers || []).reduce(
        (s, m) => s + Number(m.priceDelta || 0),
        0
      )
      const lineRevenue = (unitPrice + modDelta) * qty
      const lineCost = (Number(it.recipeCostAtSaleTime) || 0) * qty
      acc.unitsSold += qty
      acc.revenue += lineRevenue
      acc.grossMargin += lineRevenue - lineCost
      salesByItem.set(it.menuItemId, acc)
    }
  }

  // ── Build entries ──────────────────────────────────────────────────────
  const entries: MenuEngineeringEntry[] = menuItems.map((m) => {
    const sales = salesByItem.get(m.id) || {
      unitsSold: 0,
      revenue: 0,
      grossMargin: 0,
    }
    return {
      menuItemId: m.id,
      name: m.name,
      brandId: m.brandId,
      category: m.category,
      price: Number(m.price),
      recipeCost: Number(m.recipeCost),
      grossMarginPct: Number(m.grossMarginPct),
      unitsSold: sales.unitsSold,
      revenue: round2(sales.revenue),
      grossMargin: round2(sales.grossMargin),
      popularityRank: 0,
      profitabilityRank: 0,
      quadrant: "dog",
      popularity: "low",
      profitability: "low",
    }
  })

  // ── Compute medians (in-memory; typical scale < 200 items) ──────────────
  const unitsSoldValues = entries.map((e) => e.unitsSold).sort((a, b) => a - b)
  const marginValues = entries
    .map((e) => e.grossMarginPct)
    .sort((a, b) => a - b)
  function median(arr: number[]): number {
    if (arr.length === 0) return 0
    const mid = Math.floor(arr.length / 2)
    return arr.length % 2 === 0
      ? round2((arr[mid - 1] + arr[mid]) / 2)
      : round2(arr[mid])
  }
  const medianUnits = median(unitsSoldValues)
  const medianMarginPct = median(marginValues)

  // ── Assign popularity + profitability + quadrant ────────────────────────
  // Items strictly ABOVE the median → "high". Items at or below → "low".
  // (Using >= median for "high" would make the median item high — but that
  // over-classifies items into star/plowhorse; we use strict > instead. Items
  // exactly at the median get "low", which is conservative — but ties are
  // rare with continuous data and we want fewer false "stars".)
  for (const e of entries) {
    e.popularity = e.unitsSold > medianUnits ? "high" : "low"
    e.profitability = e.grossMarginPct > medianMarginPct ? "high" : "low"
    if (e.popularity === "high" && e.profitability === "high") {
      e.quadrant = "star"
    } else if (e.popularity === "high" && e.profitability === "low") {
      e.quadrant = "plowhorse"
    } else if (e.popularity === "low" && e.profitability === "high") {
      e.quadrant = "puzzle"
    } else {
      e.quadrant = "dog"
    }
  }

  // ── Assign ranks: popularityRank (1 = most units sold), profitabilityRank ─
  const byPop = [...entries].sort((a, b) => b.unitsSold - a.unitsSold)
  byPop.forEach((e, i) => {
    e.popularityRank = i + 1
  })
  const byProf = [...entries].sort((a, b) => b.grossMarginPct - a.grossMarginPct)
  byProf.forEach((e, i) => {
    e.profitabilityRank = i + 1
  })

  // ── Persist menuQuadrant + popularityRank on each menu item ─────────────
  const quadrantOrder: Record<string, number> = {
    star: 0,
    plowhorse: 1,
    puzzle: 2,
    dog: 3,
  }
  const sorted = [...entries].sort((a, b) => {
    const q = quadrantOrder[a.quadrant] - quadrantOrder[b.quadrant]
    if (q !== 0) return q
    return b.revenue - a.revenue
  })

  // Persist (batched, in-parallel — small number of items).
  await Promise.all(
    entries.map((e) =>
      db.restMenuItem.update({
        where: { id: e.menuItemId },
        data: {
          menuQuadrant: e.quadrant,
          popularityRank: e.popularityRank,
        },
      })
    )
  )

  return {
    success: true,
    data: { matrix: sorted, medianUnits, medianMarginPct },
  }
}

// ─── getChannelProfitability ────────────────────────────────────────────────
/**
 * PRD §14.2 — channel profitability. For each channel (incl. per-aggregator
 * breakdowns), computes:
 *
 *   grossRevenue     = sum of order totals
 *   commissionAmount = sum of sourceChannelCommissionAmount
 *   netRevenue       = grossRevenue - commissionAmount
 *   foodCost         = sum of recipeCostAtSaleTime snapshots
 *   grossMargin      = netRevenue - foodCost
 *   netMarginPct     = grossMargin / netRevenue × 100
 *
 * Returns sorted by netMarginPct descending — the owner's "which channels
 * are actually profitable" view (a channel can look like meaningful revenue
 * while being marginal or loss-making after aggregator fees).
 *
 * Channel keys: dine_in | takeaway | delivery | aggregator:zomato |
 * aggregator:swiggy | aggregator:magicpin | chatbot | website | instagram
 */
export async function getChannelProfitability(
  tenantId: string,
  range: AnalyticsDateRange = {}
): Promise<ServiceResult<{ channels: ChannelProfitabilityEntry[]; totalNetMargin: number }>> {
  const { dateFrom, dateTo } = defaultRange(range)

  const orders = await db.restOrder.findMany({
    where: buildOrderWhere(tenantId, { ...range, dateFrom, dateTo }, {
      status: "completed",
    }),
    select: {
      channel: true,
      aggregatorPlatform: true,
      totalAmount: true,
      sourceChannelCommissionAmount: true,
      items: true,
    },
  })

  interface ChannelAccum {
    channel: string
    orderCount: number
    grossRevenue: number
    commissionAmount: number
    foodCost: number
  }
  const byChannel = new Map<string, ChannelAccum>()

  function channelKey(channel: string, aggPlatform: string | null): string {
    if (channel === "aggregator" && aggPlatform) {
      return `aggregator:${aggPlatform}`
    }
    return channel
  }

  for (const o of orders) {
    const key = channelKey(o.channel, o.aggregatorPlatform)
    const acc = byChannel.get(key) || {
      channel: key,
      orderCount: 0,
      grossRevenue: 0,
      commissionAmount: 0,
      foodCost: 0,
    }
    acc.orderCount += 1
    acc.grossRevenue += Number(o.totalAmount) || 0
    acc.commissionAmount += Number(o.sourceChannelCommissionAmount) || 0
    const items = parseJSON<
      Array<{ recipeCostAtSaleTime?: number; quantity?: number }>
    >(o.items, [])
    for (const it of items) {
      const qty = Number(it.quantity) || 1
      const cost = Number(it.recipeCostAtSaleTime) || 0
      acc.foodCost += cost * qty
    }
    byChannel.set(key, acc)
  }

  const channels: ChannelProfitabilityEntry[] = []
  for (const acc of byChannel.values()) {
    const grossRevenue = round2(acc.grossRevenue)
    const commissionAmount = round2(acc.commissionAmount)
    const netRevenue = round2(grossRevenue - commissionAmount)
    const foodCost = round2(acc.foodCost)
    const grossMargin = round2(netRevenue - foodCost)
    const netMarginPct = pct(grossMargin, netRevenue)
    channels.push({
      channel: acc.channel,
      orderCount: acc.orderCount,
      grossRevenue,
      commissionAmount,
      netRevenue,
      foodCost,
      grossMargin,
      netMarginPct,
    })
  }

  channels.sort((a, b) => b.netMarginPct - a.netMarginPct)

  const totalNetMargin = round2(
    channels.reduce((s, c) => s + c.grossMargin, 0)
  )

  return { success: true, data: { channels, totalNetMargin } }
}

// ─── getPeakHourHeatmap ─────────────────────────────────────────────────────
/**
 * 7-day × 24-hour matrix of order counts (PRD §14.3 — staffing + marketing
 * timing). dayOfWeek 0=Sunday … 6=Saturday. Returns the matrix, total
 * orders, and the peak (day, hour, count).
 */
export async function getPeakHourHeatmap(
  tenantId: string,
  range: { dateFrom?: Date; dateTo?: Date } = {}
): Promise<ServiceResult<PeakHourHeatmap>> {
  const { dateFrom, dateTo } = defaultRange(range)

  const orders = await db.restOrder.findMany({
    where: {
      tenantId,
      placedAt: { gte: dateFrom, lte: dateTo },
      status: { not: "cancelled" },
    },
    select: { placedAt: true },
  })

  const matrix: number[][] = Array.from({ length: 7 }, () =>
    new Array(24).fill(0)
  )
  let totalOrders = 0
  let peakDay = 0
  let peakHour = 0
  let peakCount = 0

  for (const o of orders) {
    const d = o.placedAt
    const day = d.getDay()
    const hour = d.getHours()
    matrix[day][hour] += 1
    totalOrders += 1
    if (matrix[day][hour] > peakCount) {
      peakCount = matrix[day][hour]
      peakDay = day
      peakHour = hour
    }
  }

  return {
    success: true,
    data: { matrix, totalOrders, peakDay, peakHour, peakCount },
  }
}

// ─── getStaffPerformance ─────────────────────────────────────────────────────
/**
 * PRD §14.3 — per-server performance. For each staff member in range:
 *   - ordersServed: count of orders where createdBy === staff.userId (or
 *     a per-order serverId field if we had one — we use createdBy as the
 *     closest proxy; for orders created via aggregator/chatbot, the staff
 *     attribution is null)
 *   - revenuePerServer: sum of completed-order totals attributed
 *   - averageTableTurnTimeMinutes: average (completedAt - placedAt) for the
 *     staff's dine-in orders (the table turn proxy — order duration)
 *   - tipTotal: sum of RestStaffTip.amount for the staff (individual + their
 *     share of pool distributions where staffId matches)
 *   - hoursWorked: sum of RestStaffShift.hoursWorked for the staff in range
 *
 * For staff with no attributed orders, only the shift + tip aggregates are
 * returned (ordersServed=0). The owner sees who's on shift but not ringing
 * sales.
 */
export async function getStaffPerformance(
  tenantId: string,
  range: AnalyticsDateRange = {}
): Promise<ServiceResult<{ staff: StaffPerformanceEntry[] }>> {
  const { dateFrom, dateTo } = defaultRange(range)

  // ── Staff shifts in range ──────────────────────────────────────────────
  const shifts = await db.restStaffShift.findMany({
    where: {
      tenantId,
      ...(range.branchId ? { branchId: range.branchId } : {}),
      shiftDate: { gte: dateFrom, lte: dateTo },
    },
    select: {
      id: true,
      userId: true,
      staffName: true,
      role: true,
      hoursWorked: true,
    },
  })

  // Group shifts by userId (preferred) or staffName as fallback identity.
  // A staff member may have multiple shifts in range — we aggregate hours.
  interface StaffAgg {
    staffId: string | null
    staffName: string
    role: string
    hoursWorked: number
  }
  const byStaff = new Map<string, StaffAgg>()
  for (const s of shifts) {
    const key = s.userId || `name:${s.staffName}`
    const agg = byStaff.get(key) || {
      staffId: s.userId,
      staffName: s.staffName,
      role: s.role,
      hoursWorked: 0,
    }
    agg.hoursWorked += Number(s.hoursWorked) || 0
    byStaff.set(key, agg)
  }

  // ── Completed orders attributed to each staff (via createdBy) ──────────
  const userIds = [...byStaff.keys()].filter(
    (k) => !k.startsWith("name:")
  )
  const ordersByCreator = await db.restOrder.findMany({
    where: {
      tenantId,
      ...(range.branchId ? { branchId: range.branchId } : {}),
      placedAt: { gte: dateFrom, lte: dateTo },
      status: "completed",
      createdBy: { in: userIds.length ? userIds : ["__none__"] },
    },
    select: {
      createdBy: true,
      totalAmount: true,
      channel: true,
      placedAt: true,
      completedAt: true,
    },
  })

  interface OrderAgg {
    ordersServed: number
    revenue: number
    turnTimes: number[]
  }
  const orderAggByUser = new Map<string, OrderAgg>()
  for (const o of ordersByCreator) {
    if (!o.createdBy) continue
    const agg = orderAggByUser.get(o.createdBy) || {
      ordersServed: 0,
      revenue: 0,
      turnTimes: [],
    }
    agg.ordersServed += 1
    agg.revenue += Number(o.totalAmount) || 0
    if (o.channel === "dine_in" && o.placedAt && o.completedAt) {
      const minutes =
        (o.completedAt.getTime() - o.placedAt.getTime()) / 60_000
      if (minutes > 0 && minutes < 24 * 60) {
        agg.turnTimes.push(minutes)
      }
    }
    orderAggByUser.set(o.createdBy, agg)
  }

  // ── Tips per staff ─────────────────────────────────────────────────────
  const staffIdsForTips = userIds
  const tipAgg =
    staffIdsForTips.length > 0
      ? await db.restStaffTip.groupBy({
          by: ["staffId"],
          where: {
            tenantId,
            staffId: { in: staffIdsForTips },
          },
          _sum: { amount: true },
        })
      : []
  const tipsByStaff = new Map<string, number>()
  for (const t of tipAgg) {
    if (t.staffId) tipsByStaff.set(t.staffId, Number(t._sum.amount) || 0)
  }

  // ── Build the result ───────────────────────────────────────────────────
  const staff: StaffPerformanceEntry[] = []
  for (const [, agg] of byStaff) {
    const orderAgg = agg.staffId
      ? orderAggByUser.get(agg.staffId)
      : undefined
    const avgTurn =
      orderAgg && orderAgg.turnTimes.length > 0
        ? round2(
            orderAgg.turnTimes.reduce((s, t) => s + t, 0) /
              orderAgg.turnTimes.length
          )
        : null
    staff.push({
      staffId: agg.staffId,
      staffName: agg.staffName,
      role: agg.role,
      ordersServed: orderAgg?.ordersServed ?? 0,
      revenuePerServer: round2(orderAgg?.revenue ?? 0),
      averageTableTurnTimeMinutes: avgTurn,
      tipTotal: round2(
        (agg.staffId && tipsByStaff.get(agg.staffId)) || 0
      ),
      hoursWorked: round2(agg.hoursWorked) || null,
    })
  }

  staff.sort((a, b) => b.revenuePerServer - a.revenuePerServer)
  return { success: true, data: { staff } }
}

// ─── getWastageReport ───────────────────────────────────────────────────────
/**
 * PRD §14.3 + §8.3 — wastage report. Group by ingredient (default) or by
 * reason. Returns total quantity + value + log count per group.
 *
 * The number that justifies investment in better forecasting — this report
 * is what the owner looks at when deciding whether to invest in demand
 * forecasting tooling.
 */
export async function getWastageReport(
  tenantId: string,
  range: {
    branchId?: string
    dateFrom?: Date
    dateTo?: Date
    groupBy?: "ingredient" | "reason"
  } = {}
): Promise<ServiceResult<{ entries: WastageReportEntry[]; totalValue: number; totalQuantity: number }>> {
  const { dateFrom, dateTo } = defaultRange(range)
  const groupBy = range.groupBy ?? "ingredient"

  const logs = await db.restWastageLog.findMany({
    where: {
      tenantId,
      ...(range.branchId ? { branchId: range.branchId } : {}),
      loggedAt: { gte: dateFrom, lte: dateTo },
    },
    select: {
      inventoryId: true,
      itemName: true,
      reason: true,
      quantity: true,
      value: true,
    },
  })

  interface Group {
    inventoryId: string | null
    itemName: string
    reason: string
    totalQuantity: number
    totalValue: number
    logCount: number
  }
  const groups = new Map<string, Group>()
  for (const l of logs) {
    const key =
      groupBy === "reason"
        ? `reason:${l.reason}`
        : `ing:${l.inventoryId ?? l.itemName}`
    const g = groups.get(key) || {
      inventoryId: l.inventoryId,
      itemName: l.itemName,
      reason: l.reason,
      totalQuantity: 0,
      totalValue: 0,
      logCount: 0,
    }
    g.totalQuantity += Number(l.quantity) || 0
    g.totalValue += Number(l.value) || 0
    g.logCount += 1
    groups.set(key, g)
  }

  const entries: WastageReportEntry[] = []
  let totalValue = 0
  let totalQuantity = 0
  for (const g of groups.values()) {
    entries.push({
      inventoryId: g.inventoryId,
      itemName: g.itemName,
      reason: g.reason,
      totalQuantity: round2(g.totalQuantity),
      totalValue: round2(g.totalValue),
      logCount: g.logCount,
    })
    totalValue += g.totalValue
    totalQuantity += g.totalQuantity
  }
  entries.sort((a, b) => b.totalValue - a.totalValue)

  return {
    success: true,
    data: {
      entries,
      totalValue: round2(totalValue),
      totalQuantity: round2(totalQuantity),
    },
  }
}

// ─── getTopSellingItems ──────────────────────────────────────────────────────
/**
 * PRD §14.3 — top-selling + worst-selling items. Sort by revenue, margin, or
 * quantity. Top-selling and worst-selling by revenue AND by margin are
 * frequently different lists (an item can be a revenue star but a margin
 * dog — high-volume low-margin). The caller specifies `by` to choose the
 * sort key; we return both directions.
 */
export async function getTopSellingItems(
  tenantId: string,
  range: {
    branchId?: string
    dateFrom?: Date
    dateTo?: Date
    by?: "revenue" | "margin" | "quantity"
    limit?: number
  } = {}
): Promise<
  ServiceResult<{
    by: "revenue" | "margin" | "quantity"
    top: TopSellingEntry[]
    worst: TopSellingEntry[]
  }>
> {
  const { dateFrom, dateTo } = defaultRange(range)
  const by = range.by ?? "revenue"
  const limit = Math.max(1, Math.min(range.limit ?? 10, 50))

  const orders = await db.restOrder.findMany({
    where: buildOrderWhere(tenantId, { ...range, dateFrom, dateTo }, {
      status: "completed",
    }),
    select: { items: true },
  })

  interface Acc {
    menuItemId: string
    name: string
    brandId: string | null
    category: string
    unitsSold: number
    revenue: number
    recipeCost: number
    grossMargin: number
  }
  const byItem = new Map<string, Acc>()

  // Cache menu item metadata so we can resolve name/brandId/category for items
  // with sales in the period.
  const menuItemIdsWithSales = new Set<string>()
  for (const o of orders) {
    const items = parseJSON<Array<{ menuItemId: string }>>(o.items, [])
    for (const it of items) menuItemIdsWithSales.add(it.menuItemId)
  }
  const menuItems = menuItemIdsWithSales.size
    ? await db.restMenuItem.findMany({
        where: { tenantId, id: { in: [...menuItemIdsWithSales] } },
        select: { id: true, name: true, brandId: true, category: true },
      })
    : []
  const menuMeta = new Map(
    menuItems.map((m) => [
      m.id,
      { name: m.name, brandId: m.brandId, category: m.category },
    ])
  )

  for (const o of orders) {
    const items = parseJSON<
      Array<{
        menuItemId: string
        name: string
        quantity: number
        unitPrice: number
        recipeCostAtSaleTime: number
        modifiers?: Array<{ priceDelta: number }>
      }>
    >(o.items, [])
    for (const it of items) {
      const meta = menuMeta.get(it.menuItemId)
      const acc = byItem.get(it.menuItemId) || {
        menuItemId: it.menuItemId,
        name: meta?.name || it.name,
        brandId: meta?.brandId ?? null,
        category: meta?.category || "Main Course",
        unitsSold: 0,
        revenue: 0,
        recipeCost: 0,
        grossMargin: 0,
      }
      const qty = Number(it.quantity) || 1
      const unitPrice = Number(it.unitPrice) || 0
      const modDelta = (it.modifiers || []).reduce(
        (s, m) => s + Number(m.priceDelta || 0),
        0
      )
      const lineRevenue = (unitPrice + modDelta) * qty
      const lineCost = (Number(it.recipeCostAtSaleTime) || 0) * qty
      acc.unitsSold += qty
      acc.revenue += lineRevenue
      acc.recipeCost += lineCost
      acc.grossMargin += lineRevenue - lineCost
      byItem.set(it.menuItemId, acc)
    }
  }

  const all: TopSellingEntry[] = []
  for (const acc of byItem.values()) {
    all.push({
      menuItemId: acc.menuItemId,
      name: acc.name,
      brandId: acc.brandId,
      category: acc.category,
      unitsSold: acc.unitsSold,
      revenue: round2(acc.revenue),
      recipeCost: round2(acc.recipeCost),
      grossMargin: round2(acc.grossMargin),
      grossMarginPct: pct(acc.grossMargin, acc.revenue),
    })
  }

  const sortFn: Record<
    "revenue" | "margin" | "quantity",
    (a: TopSellingEntry, b: TopSellingEntry) => number
  > = {
    revenue: (a, b) => b.revenue - a.revenue,
    margin: (a, b) => b.grossMargin - a.grossMargin,
    quantity: (a, b) => b.unitsSold - a.unitsSold,
  }
  all.sort(sortFn[by])
  const top = all.slice(0, limit)
  const worst = all.slice(-limit).reverse()

  return { success: true, data: { by, top, worst } }
}

// ─── Demand forecast (Phase 4 documented stub) ─────────────────────────────
/**
 * PRD §16.2 — 4-pillar demand forecasting model (historical sales, calendar
 * events, weather, marketing). This is a documented Phase 4 stub — the
 * full AI model is a separate build. We expose the signature so PO
 * automation can be wired in without a refactor later.
 *
 * The stub returns a deterministic, conservative forecast based on the
 * trailing 7-day average units sold per menu item. Real ML can be plugged
 * in later without changing the call sites.
 */
export async function getDemandForecast(
  tenantId: string,
  _range: { branchId?: string; daysAhead?: number } = {}
): Promise<
  ServiceResult<{
    forecast: Array<{ menuItemId: string; name: string; expectedUnits: number; confidence: number }>
    modelVersion: string
    note: string
  }>
> {
  const daysAhead = _range.daysAhead ?? 7
  const from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const to = new Date()

  const orders = await db.restOrder.findMany({
    where: {
      tenantId,
      ...(_range.branchId ? { branchId: _range.branchId } : {}),
      placedAt: { gte: from, lte: to },
      status: "completed",
    },
    select: { items: true },
  })

  const unitsByItem = new Map<string, number>()
  const nameByItem = new Map<string, string>()
  for (const o of orders) {
    const items = parseJSON<
      Array<{ menuItemId: string; name: string; quantity: number }>
    >(o.items, [])
    for (const it of items) {
      unitsByItem.set(
        it.menuItemId,
        (unitsByItem.get(it.menuItemId) || 0) + (Number(it.quantity) || 1)
      )
      nameByItem.set(it.menuItemId, it.name)
    }
  }

  const forecast = [...unitsByItem.entries()].map(([menuItemId, units]) => ({
    menuItemId,
    name: nameByItem.get(menuItemId) || "",
    expectedUnits: Math.max(1, Math.round(units / 7 * daysAhead)),
    // Confidence is a placeholder constant (0.5) — real ML would compute this
    // from model accuracy on the held-out validation set.
    confidence: 0.5,
  }))

  return {
    success: true,
    data: {
      forecast,
      modelVersion: "stub-trailing-7d-avg",
      note:
        "Phase 4 documented stub — returns the trailing 7-day average scaled by daysAhead. " +
        "Real 4-pillar ML model (PRD §16.2) is a separate build.",
    },
  }
}
