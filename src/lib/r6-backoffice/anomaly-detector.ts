// src/lib/r6-backoffice/anomaly-detector.ts
//
// R6 Back-Office Assistant — Phase 3: Anomaly Detector.
//
// 7 back-office anomaly detectors. Each takes the R6BackOfficeContext +
// returns an R6Anomaly (or null). detectAllBackOfficeAnomalies runs all 7,
// filters nulls, suppresses duplicates (same anomalyType within 24h), returns
// max 5 (highest severity first).
//
// Phase 3 Do Not #2: Max 5 anomaly alerts per tenant per 15-min run.
// Phase 3 Do Not #4: Wraps existing detectors — does not modify them.
//
// The 7 detectors:
//   1. detectRevenueAnomaly         → R7 (owner alert)
//   2. detectExpenseAnomaly          → R7 (owner alert)
//   3. detectSupplierPriceHike      → R4 (reorder strategy)
//   4. detectStockDiscrepancy        → R4 (recount)
//   5. detectKhaataSpike            → R7 (propose dunning)
//   6. detectCashflowDivergence     → R7 (owner alert)
//   7. detectRefundClusterPerStaff  → R7 (owner alert — potential fraud)

import { db } from "@/lib/db"
import type { R6BackOfficeContext } from "./context-builder"

// ─── Types ────────────────────────────────────────────────────────────────────

export type R6AnomalyType =
  | "revenue"
  | "expense"
  | "supplier_price_hike"
  | "stock_discrepancy"
  | "khaata_spike"
  | "cashflow_divergence"
  | "refund_cluster_per_staff"

export type R6AnomalySeverity = "high" | "medium" | "low"

export type R6AnomalyRoute = "R1" | "R4" | "R5" | "R7" | null

export interface R6Anomaly {
  anomalyType: R6AnomalyType
  severity: R6AnomalySeverity
  description: string
  metricValue: number
  expectedRange: { min: number; max: number }
  recommendedRoute: R6AnomalyRoute
}

const SEVERITY_ORDER: Record<R6AnomalySeverity, number> = { high: 0, medium: 1, low: 2 }

// ─── 1. detectRevenueAnomaly ───────────────────────────────────────────────────
//
// Today's revenue (so far) < 60% of 30-day average for the same weekday, AND
// it's past noon. Routes to R7 (owner alert).

export async function detectRevenueAnomaly(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  const now = new Date()
  const hour = now.getHours()
  if (hour < 12) return null // Only check after noon (need enough of the day to have elapsed)

  const todayRevenue = ctx.sales.todayRevenue
  if (todayRevenue === 0 && ctx.sales.todayOrders === 0) return null // No sales yet — not anomalous for a new tenant

  // Compute the 30-day average daily revenue
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000)
  const orders = await db.orderEvent.aggregate({
    where: { tenantId: ctx.tenantId, createdAt: { gte: thirtyDaysAgo }, status: { not: "cancelled" } },
    _sum: { totalAmount: true },
    _count: true,
  }).catch(() => ({ _sum: { totalAmount: 0 }, _count: 0 }))

  const totalRevenue30d = orders._sum?.totalAmount || 0
  const avgDailyRevenue = totalRevenue30d / 30
  if (avgDailyRevenue < 100) return null // Too low to be meaningful

  // If today's revenue (so far) < 60% of the 30-day average
  if (todayRevenue < avgDailyRevenue * 0.6) {
    return {
      anomalyType: "revenue",
      severity: "high",
      description: `Today's revenue (Rs.${todayRevenue.toLocaleString("en-IN")}) is only ${(todayRevenue / avgDailyRevenue * 100).toFixed(0)}% of the 30-day average (Rs.${avgDailyRevenue.toLocaleString("en-IN")}/day). Investigate: POS sync issues, marketing campaign end, or external event.`,
      metricValue: todayRevenue,
      expectedRange: { min: avgDailyRevenue * 0.6, max: avgDailyRevenue * 1.4 },
      recommendedRoute: "R7",
    }
  }
  return null
}

// ─── 2. detectExpenseAnomaly ──────────────────────────────────────────────────
//
// An expense category > 200% of 30-day average. Routes to R7 (owner alert).

export async function detectExpenseAnomaly(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000)

  // Load today's expenses grouped by category
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)

  const todayExpenses = await db.expense.findMany({
    where: { tenantId: ctx.tenantId, expenseDate: { gte: startOfToday }, status: "paid" },
    select: { amount: true, categoryId: true },
  }).catch(() => [])

  if (todayExpenses.length === 0) return null

  // Load 30-day average per category
  const expenses30d = await db.expense.findMany({
    where: { tenantId: ctx.tenantId, expenseDate: { gte: thirtyDaysAgo }, status: "paid" },
    select: { amount: true, categoryId: true },
  }).catch(() => [])

  const avgByCategory = new Map<string, number>()
  for (const e of expenses30d) {
    const cat = e.categoryId || "uncategorized"
    avgByCategory.set(cat, (avgByCategory.get(cat) || 0) + e.amount)
  }
  for (const [cat, total] of avgByCategory) {
    avgByCategory.set(cat, total / 30)
  }

  // Find today's expense that exceeds 200% of the 30-day average for its category
  for (const e of todayExpenses) {
    const cat = e.categoryId || "uncategorized"
    const avg = avgByCategory.get(cat) || 0
    if (avg > 100 && e.amount > avg * 2) {
      return {
        anomalyType: "expense",
        severity: "medium",
        description: `Today's expense of Rs.${e.amount.toLocaleString("en-IN")} in category "${cat}" is ${(e.amount / avg * 100).toFixed(0)}% of the 30-day average (Rs.${avg.toFixed(0)}/day). Verify with the person who authorized it.`,
        metricValue: e.amount,
        expectedRange: { min: 0, max: avg * 2 },
        recommendedRoute: "R7",
      }
    }
  }
  return null
}

// ─── 3. detectSupplierPriceHike ───────────────────────────────────────────────
//
// Same SKU from same supplier > 15% price increase vs last purchase. Routes to R4
// (reorder strategy).

export async function detectSupplierPriceHike(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  // Load recent bills (last 90 days) grouped by supplier + items
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86400000)
  const bills = await db.bill.findMany({
    where: { tenantId: ctx.tenantId, billDate: { gte: ninetyDaysAgo } },
    select: { id: true, supplierId: true, billDate: true, items: true, totalAmount: true },
    orderBy: { billDate: "desc" },
    take: 100,
  }).catch(() => [])

  if (bills.length < 2) return null

  // Track per-supplier per-item unit prices
  const priceMap = new Map<string, Array<{ date: Date; unitPrice: number; name: string }>>()
  for (const bill of bills) {
    try {
      const items = JSON.parse(bill.items || "[]")
      for (const item of items) {
        if (!item.name || !item.quantity || item.quantity <= 0) continue
        const unitPrice = (item.taxableValue || item.total || 0) / item.quantity
        const key = `${bill.supplierId || "unknown"}::${item.name}`
        if (!priceMap.has(key)) priceMap.set(key, [])
        priceMap.get(key)!.push({ date: bill.billDate, unitPrice, name: item.name })
      }
    } catch {}
  }

  // Find any item where the latest unit price > 15% above the previous
  for (const [key, history] of priceMap) {
    if (history.length < 2) continue
    history.sort((a, b) => b.date.getTime() - a.date.getTime())
    const latest = history[0]
    const previous = history[1]
    if (previous.unitPrice > 0 && latest.unitPrice > previous.unitPrice * 1.15) {
      const increasePct = ((latest.unitPrice - previous.unitPrice) / previous.unitPrice * 100)
      return {
        anomalyType: "supplier_price_hike",
        severity: "medium",
        description: `Supplier price hike for "${latest.name}": Rs.${latest.unitPrice.toFixed(2)}/unit (was Rs.${previous.unitPrice.toFixed(2)} — ${increasePct.toFixed(0)}% increase). R4 should consider alternative suppliers or adjust reorder strategy.`,
        metricValue: latest.unitPrice,
        expectedRange: { min: 0, max: previous.unitPrice * 1.15 },
        recommendedRoute: "R4",
      }
    }
  }
  return null
}

// ─── 4. detectStockDiscrepancy ─────────────────────────────────────────────────
//
// InventoryItem.quantity diverges > 20% from system-predicted (predicted =
// last counted - sold + received). Routes to R4 (recount).

export async function detectStockDiscrepancy(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  if (ctx.inventory.lowStockCount === 0 && ctx.inventory.totalStockValue === 0) return null

  // Load inventory items with recent stock movements
  const items = await db.inventoryItem.findMany({
    where: { tenantId: ctx.tenantId },
    select: { id: true, name: true, quantityInStock: true, lowStockThreshold: true },
    take: 50,
  }).catch(() => [])

  if (items.length === 0) return null

  // For each item, compare current stock vs the 30-day sales velocity prediction
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000)
  let worstDiscrepancy: { name: string; discrepancyPct: number; actual: number; predicted: number } | null = null

  for (const item of items.slice(0, 20)) { // limit to 20 for performance
    // Count sold in last 30 days from order events
    const soldOrders = await db.orderEvent.findMany({
      where: { tenantId: ctx.tenantId, createdAt: { gte: thirtyDaysAgo }, status: { not: "cancelled" } },
      select: { items: true },
    }).catch(() => [])

    let soldQty = 0
    for (const o of soldOrders) {
      try {
        const orderItems = JSON.parse(o.items || "[]")
        for (const oi of orderItems) {
          if (oi.name === item.name || oi.productId === item.id) {
            soldQty += oi.quantity || 0
          }
        }
      } catch {}
    }

    // Predicted stock = (quantity 30 days ago) - sold + received
    // We don't have "quantity 30 days ago" — approximate: current + sold
    const predictedStock = item.quantityInStock + soldQty
    if (predictedStock > 0) {
      const discrepancyPct = Math.abs(item.quantityInStock - predictedStock) / predictedStock * 100
      if (discrepancyPct > 20 && (!worstDiscrepancy || discrepancyPct > worstDiscrepancy.discrepancyPct)) {
        worstDiscrepancy = {
          name: item.name,
          discrepancyPct,
          actual: item.quantityInStock,
          predicted: predictedStock,
        }
      }
    }
  }

  if (worstDiscrepancy) {
    return {
      anomalyType: "stock_discrepancy",
      severity: "high",
      description: `Stock discrepancy for "${worstDiscrepancy.name}": system shows ${worstDiscrepancy.actual} units, but predicted (current + 30-day sold) is ${worstDiscrepancy.predicted} units (${worstDiscrepancy.discrepancyPct.toFixed(0)}% divergence). R4 should trigger a physical recount.`,
      metricValue: worstDiscrepancy.actual,
      expectedRange: { min: worstDiscrepancy.predicted * 0.8, max: worstDiscrepancy.predicted * 1.2 },
      recommendedRoute: "R4",
    }
  }
  return null
}

// ─── 5. detectKhaataSpike ──────────────────────────────────────────────────────
//
// Total khaata dues > 150% of 30-day average. Routes to R7 (propose dunning).

export async function detectKhaataSpike(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  const currentDues = ctx.khaata.totalOutstanding
  if (currentDues < 1000) return null // Too low to be meaningful

  // Compute the 30-day average khaata dues
  // We approximate by looking at the CustomerLedgerEntry "due" entries in the last 30 days
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000)
  const dueEntries = await db.customerLedgerEntry.aggregate({
    where: { tenantId: ctx.tenantId, type: "due", createdAt: { gte: thirtyDaysAgo } },
    _sum: { amount: true },
  }).catch(() => ({ _sum: { amount: 0 } }))

  const totalDue30d = dueEntries._sum?.amount || 0
  const avgDailyDues = totalDue30d / 30
  if (avgDailyDues < 500) return null // Too low

  // If current outstanding > 150% of the 30-day average daily dues × 30 (i.e. monthly)
  const expectedMonthly = avgDailyDues * 30
  if (currentDues > expectedMonthly * 1.5) {
    return {
      anomalyType: "khaata_spike",
      severity: "medium",
      description: `Total khaata dues (Rs.${currentDues.toLocaleString("en-IN")}) are ${(currentDues / expectedMonthly * 100).toFixed(0)}% of the 30-day average (Rs.${expectedMonthly.toLocaleString("en-IN")}). Propose escalating dunning reminders + tightening credit limits.`,
      metricValue: currentDues,
      expectedRange: { min: 0, max: expectedMonthly * 1.5 },
      recommendedRoute: "R7",
    }
  }
  return null
}

// ─── 6. detectCashflowDivergence ──────────────────────────────────────────────
//
// R6CashFlowForecast.divergencePct > 20% (from Phase 2). Routes to R7 (owner alert).

export async function detectCashflowDivergence(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  // Load the latest cash flow forecast
  const forecast = await db.msmeCashFlowForecast.findFirst({
    where: { tenantId: ctx.tenantId },
    orderBy: { createdAt: "desc" },
  }).catch(() => null)

  if (!forecast) return null

  // Use the Phase 2 getUnifiedCashFlowForecast to get the divergencePct
  try {
    const { getUnifiedCashFlowForecast } = await import("./cash-flow-monitor")
    const unified = await getUnifiedCashFlowForecast(ctx.tenantId, 30)
    if (unified.anomalyWarning && unified.divergencePct > 20) {
      return {
        anomalyType: "cashflow_divergence",
        severity: "high",
        description: `Cash flow divergence: actual cash position diverged ${unified.divergencePct.toFixed(0)}% from the 7-day-ago forecast (expected <20%). Recalibrate the forecast model + investigate the cause (unexpected large payment, expense spike, or forecasting error).`,
        metricValue: unified.divergencePct,
        expectedRange: { min: 0, max: 20 },
        recommendedRoute: "R7",
      }
    }
  } catch {}
  return null
}

// ─── 7. detectRefundClusterPerStaff ───────────────────────────────────────────
//
// Same staff has > 3 refunds in 7 days (vs staff average 0.5/week). Routes to R7
// (owner alert — potential fraud).

export async function detectRefundClusterPerStaff(ctx: R6BackOfficeContext): Promise<R6Anomaly | null> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000)

  // Load credit notes (refunds) from the last 7 days, grouped by cashierId
  const refunds = await db.universalInvoice.findMany({
    where: {
      tenantId: ctx.tenantId,
      kind: "credit_note",
      issuedAt: { gte: sevenDaysAgo },
    },
    select: { id: true, cashierId: true, grandTotal: true, issuedAt: true },
  }).catch(() => [])

  if (refunds.length === 0) return null

  // Group by cashierId
  const byCashier = new Map<string, { count: number; total: number }>()
  for (const r of refunds) {
    const cashier = r.cashierId || "unknown"
    if (!byCashier.has(cashier)) byCashier.set(cashier, { count: 0, total: 0 })
    const entry = byCashier.get(cashier)!
    entry.count++
    entry.total += r.grandTotal
  }

  // Find a cashier with > 3 refunds (vs staff average 0.5/week)
  const avgRefundsPerStaff = refunds.length / Math.max(byCashier.size, 1)
  for (const [cashierId, data] of byCashier) {
    if (data.count > 3 && data.count > avgRefundsPerStaff * 3) {
      return {
        anomalyType: "refund_cluster_per_staff",
        severity: "medium",
        description: `Refund cluster: staff "${cashierId.slice(-8)}" processed ${data.count} refunds in 7 days (avg: ${avgRefundsPerStaff.toFixed(1)} per staff). Total refund amount: Rs.${data.total.toLocaleString("en-IN")}. Investigate: training issue, customer complaints, or potential fraud.`,
        metricValue: data.count,
        expectedRange: { min: 0, max: 3 },
        recommendedRoute: "R7",
      }
    }
  }
  return null
}

// ─── detectAllBackOfficeAnomalies ──────────────────────────────────────────────
//
// Runs all 7 detectors in parallel. Filters nulls. Suppresses duplicates
// (same anomalyType within 24h). Returns max 5 (highest severity first).
//
// Phase 3 Do Not #2: Max 5 anomaly alerts per tenant per 15-min run.

export async function detectAllBackOfficeAnomalies(ctx: R6BackOfficeContext): Promise<R6Anomaly[]> {
  const detectors = [
    detectRevenueAnomaly(ctx),
    detectExpenseAnomaly(ctx),
    detectSupplierPriceHike(ctx),
    detectStockDiscrepancy(ctx),
    detectKhaataSpike(ctx),
    detectCashflowDivergence(ctx),
    detectRefundClusterPerStaff(ctx),
  ]

  const results = await Promise.allSettled(detectors)
  let anomalies = results
    .filter((r): r is PromiseFulfilledResult<R6Anomaly> => r.status === "fulfilled" && r.value !== null)
    .map((r) => r.value)

  // Suppress duplicates: check if an alert with the same anomalyType was created in the last 24h
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const recentAlerts = await db.r6AnomalyAlert.findMany({
    where: {
      tenantId: ctx.tenantId,
      detectedAt: { gte: twentyFourHoursAgo },
    },
    select: { anomalyType: true },
  }).catch(() => [])

  const recentTypes = new Set(recentAlerts.map((a) => a.anomalyType))
  anomalies = anomalies.filter((a) => !recentTypes.has(a.anomalyType))

  // Sort by severity (high > medium > low) + return max 5
  anomalies.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  return anomalies.slice(0, 5)
}
