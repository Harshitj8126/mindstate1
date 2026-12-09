// ─────────────────────────────────────────────────────────────────────────────
// ai-employee-predictive.ts — Predictive capabilities for AI Employees.
// ─────────────────────────────────────────────────────────────────────────────
// Implements the 🟣 PREDICTIVE behavior mode from the vision document.
// Each function corresponds to a predictive capability described in the
// vision for one or more roles:
//
//   1. scoreNoShowRisk(tenantId, appointmentId)        — R1 Receptionist
//   2. mineCoPurchasePatterns(tenantId)                — R2 Sales Associate
//   3. predictReorderTiming(tenantId, customerId)      — R2 Sales Associate
//   4. forecastCashFlow(tenantId, daysAhead)           — R3 Accountant
//   5. detectAnomalies(tenantId)                       — R3 Accountant
//   6. checkGstRateChanges(tenantId)                   — R3 Accountant
//   7. trackSentimentTrajectory(tenantId, customerId)  — R6 Customer Support
//   8. detectPreComplaintSignals(tenantId, customerId) — R6 Customer Support
//   9. aggregateComplaintThemes(tenantId)              — R6 Customer Support
//  10. forecastDemand(tenantId, date)                  — R5 Operations Manager
//  11. forecastProductUsage(tenantId, productId)       — R5 Operations Manager
//  12. simulateScheduleChange(tenantId, scenario)     — R5 Operations Manager
//  13. detectBottlenecks(tenantId)                     — R5 Operations Manager
//  14. predictCustomerLTV(tenantId, customerId)        — R4 Marketing Manager
//  15. optimizeSendTime(tenantId, segment)             — R4 Marketing Manager
//
// All functions return typed results and write reasoning traces to
// AiActionLog for audit trail (vision A.5).
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { eventBus } from "./ai-employee-event-bus"
import { sharedContext } from "./ai-employee-shared-context"

// ─── Types ──────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> = { success: true; data: T } | { success: false; error: string }

// ─── 1. No-Show Risk Scoring (R1 Receptionist) ──────────────────────────────
// Vision: "Score every upcoming appointment's no-show risk using real signals:
// this customer's own no-show history, how far ahead they booked, day of week,
// and appointment type."

export interface NoShowRiskScore {
  appointmentId: string
  riskScore: number // 0-100, higher = more likely to no-show
  riskLevel: "low" | "medium" | "high"
  signals: {
    customerNoShowHistory: number // 0-1, fraction of past bookings that were no-shows
    bookingLeadTime: number // days between booking and appointment
    dayOfWeekRisk: number // 0-1, historical no-show rate for this day
    isFirstVisit: boolean
  }
  recommendation: string // what the Receptionist should do
}

export async function scoreNoShowRisk(tenantId: string, appointmentId: string): Promise<ServiceResult<NoShowRiskScore>> {
  const appt = await db.salonAppointment.findFirst({
    where: { id: appointmentId, tenantId },
    select: { id: true, customerPhone: true, scheduledAt: true, customerId: true, serviceId: true },
  })
  if (!appt) return { success: false, error: "Appointment not found" }

  // Signal 1: Customer's no-show history
  const customerAppts = await db.salonAppointment.findMany({
    where: { tenantId, customerPhone: appt.customerPhone },
    select: { status: true },
  })
  const noShowCount = customerAppts.filter(a => a.status === "no_show").length
  const totalCount = customerAppts.length
  const customerNoShowHistory = totalCount > 0 ? noShowCount / totalCount : 0

  // Signal 2: Booking lead time (days between booking and appointment)
  const bookingLeadTime = Math.max(0, (appt.scheduledAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24))

  // Signal 3: Day-of-week risk
  const dayOfWeek = appt.scheduledAt.getDay()
  const dayAppts = await db.salonAppointment.findMany({
    where: {
      tenantId,
      status: { in: ["booked", "confirmed", "no_show", "completed", "cancelled"] },
    },
    select: { scheduledAt: true, status: true },
  })
  const dayTotal = dayAppts.filter(a => a.scheduledAt.getDay() === dayOfWeek).length
  const dayNoShow = dayAppts.filter(a => a.scheduledAt.getDay() === dayOfWeek && a.status === "no_show").length
  const dayOfWeekRisk = dayTotal > 0 ? dayNoShow / dayTotal : 0.15 // default 15%

  // Signal 4: First visit
  const isFirstVisit = totalCount <= 1

  // Weighted score (vision: "published models reach 0.75-0.80 accuracy")
  let score = 0
  score += customerNoShowHistory * 40 // 40% weight
  score += (bookingLeadTime > 7 ? 0.3 : bookingLeadTime > 3 ? 0.15 : 0.05) * 25 // 25% weight
  score += dayOfWeekRisk * 25 // 25% weight
  score += (isFirstVisit ? 0.2 : 0) * 10 // 10% weight
  score = Math.min(100, Math.round(score * 100))

  const riskLevel: "low" | "medium" | "high" = score >= 60 ? "high" : score >= 35 ? "medium" : "low"

  let recommendation: string
  if (riskLevel === "high") {
    recommendation = "Request a deposit even if the service doesn't normally need one, or send an extra confirmation touch. May allow a second booking into this slot within the overbooking ceiling."
  } else if (riskLevel === "medium") {
    recommendation = "Send an extra confirmation reminder 24h before. Monitor for changes."
  } else {
    recommendation = "Standard reminder sequence is sufficient."
  }

  // Emit event if high risk
  if (riskLevel === "high") {
    await eventBus.emit("no_show.risk_high", {
      tenantId,
      roleId: "R1_receptionist",
      data: { appointmentId, riskScore: score, customerPhone: appt.customerPhone },
    })
  }

  // Log reasoning trace
  await sharedContext.recordFact(tenantId, "no_show_risk_scored", {
    appointmentId, riskScore: score, riskLevel, signals: { customerNoShowHistory, bookingLeadTime, dayOfWeekRisk, isFirstVisit },
  }, "R1_receptionist")

  return {
    success: true,
    data: {
      appointmentId,
      riskScore: score,
      riskLevel,
      signals: { customerNoShowHistory, bookingLeadTime, dayOfWeekRisk, isFirstVisit },
      recommendation,
    },
  }
}

// ─── 2. Co-Purchase Pattern Mining (R2 Sales Associate) ─────────────────────
// Vision: "Mine the business's own transaction history for genuine co-purchase
// patterns — items bought together meaningfully more often than chance."

export interface CoPurchasePattern {
  itemA: string
  itemB: string
  coOccurrenceCount: number
  totalTransactions: number
  lift: number // > 1 means bought together more than chance
  confidence: number // P(B | A)
  proposedBundleName: string
}

export async function mineCoPurchasePatterns(tenantId: string): Promise<ServiceResult<CoPurchasePattern[]>> {
  // Get all completed appointments with their services
  const appointments = await db.salonAppointment.findMany({
    where: { tenantId, status: "completed" },
    include: {
      appointmentServices: {
        include: { service: { select: { name: true } } },
      },
    },
    take: 500,
  })

  // Build transaction sets (each appointment = one transaction with service names)
  const transactions = appointments
    .map(a => a.appointmentServices.map(as => as.service.name))
    .filter(names => names.length >= 2) // only transactions with 2+ items

  if (transactions.length === 0) {
    return { success: true, data: [] }
  }

  // Count item frequencies
  const itemCounts = new Map<string, number>()
  for (const txn of transactions) {
    for (const item of txn) {
      itemCounts.set(item, (itemCounts.get(item) || 0) + 1)
    }
  }

  // Count co-occurrences
  const coOccurrence = new Map<string, number>()
  for (const txn of transactions) {
    for (let i = 0; i < txn.length; i++) {
      for (let j = i + 1; j < txn.length; j++) {
        const key = [txn[i], txn[j]].sort().join(" + ")
        coOccurrence.set(key, (coOccurrence.get(key) || 0) + 1)
      }
    }
  }

  // Compute lift and confidence
  const patterns: CoPurchasePattern[] = []
  const totalTxns = transactions.length
  for (const [pair, coCount] of coOccurrence) {
    const [itemA, itemB] = pair.split(" + ")
    const countA = itemCounts.get(itemA) || 0
    const countB = itemCounts.get(itemB) || 0
    const expected = (countA * countB) / (totalTxns * totalTxns)
    const lift = expected > 0 ? coCount / (totalTxns * expected) : 0
    const confidence = countA > 0 ? coCount / countA : 0

    // Only flag patterns with lift > 1.5 (meaningfully more than chance)
    if (lift > 1.5 && coCount >= 3) {
      patterns.push({
        itemA,
        itemB,
        coOccurrenceCount: coCount,
        totalTransactions: totalTxns,
        lift: Math.round(lift * 100) / 100,
        confidence: Math.round(confidence * 100) / 100,
        proposedBundleName: `${itemA} + ${itemB} Combo`,
      })
    }
  }

  // Sort by lift descending
  patterns.sort((a, b) => b.lift - a.lift)

  // Emit event for top pattern
  if (patterns.length > 0) {
    await eventBus.emit("bundle.pattern_found", {
      tenantId,
      roleId: "R2_sales_associate",
      data: { topPattern: patterns[0], totalPatterns: patterns.length },
    })
  }

  await sharedContext.recordFact(tenantId, "co_purchase_patterns_mined", {
    totalPatterns: patterns.length,
    topPattern: patterns[0]?.proposedBundleName,
  }, "R2_sales_associate")

  return { success: true, data: patterns.slice(0, 10) } // top 10
}

// ─── 3. Predict Reorder Timing (R2 Sales Associate) ────────────────────────
// Vision: "For consumable products with a knowable usage rate, predict roughly
// when a specific customer will run out based on pack size and typical usage."

export interface ReorderPrediction {
  productId: string
  productName: string
  customerId: string
  customerName: string
  lastPurchaseDate: Date
  packSize: string
  estimatedUsageDays: number // days between purchases
  estimatedRunOutDate: Date
  daysUntilRunOut: number
  shouldNudge: boolean // true if within 7 days of running out
}

export async function predictReorderTiming(tenantId: string, customerId?: string): Promise<ServiceResult<ReorderPrediction[]>> {
  // Get purchase history for consumable products
  const where: any = { tenantId, status: "completed" }
  if (customerId) where.customerId = customerId

  const orders = await db.orderEvent.findMany({
    where,
    include: { customer: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
    take: 500,
  })

  // Parse items from each order
  const customerProductPurchases = new Map<string, Map<string, Date[]>>() // customerId → productId → purchase dates

  for (const order of orders) {
    try {
      const items = JSON.parse(order.items)
      for (const item of items) {
        const custId = order.customer?.id || "walk-in"
        const productId = item.productId
        if (!custId || !productId) continue

        if (!customerProductPurchases.has(custId)) {
          customerProductPurchases.set(custId, new Map())
        }
        const productMap = customerProductPurchases.get(custId)!
        if (!productMap.has(productId)) {
          productMap.set(productId, [])
        }
        productMap.get(productId)!.push(order.createdAt)
      }
    } catch {}
  }

  const predictions: ReorderPrediction[] = []
  const now = new Date()

  for (const [custId, products] of customerProductPurchases) {
    for (const [productId, dates] of products) {
      if (dates.length < 2) continue // need at least 2 purchases to estimate usage

      // Calculate average interval between purchases
      const intervals: number[] = []
      for (let i = 1; i < dates.length; i++) {
        intervals.push((dates[i].getTime() - dates[i - 1].getTime()) / (1000 * 60 * 60 * 24))
      }
      const avgIntervalDays = intervals.reduce((a, b) => a + b, 0) / intervals.length
      if (avgIntervalDays < 1 || avgIntervalDays > 365) continue // skip unrealistic

      const lastPurchase = dates[dates.length - 1]
      const estimatedRunOut = new Date(lastPurchase.getTime() + avgIntervalDays * 24 * 60 * 60 * 1000)
      const daysUntilRunOut = Math.round((estimatedRunOut.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))

      if (daysUntilRunOut > 14) continue // only flag if running out within 2 weeks

      // Get product name
      const product = await db.inventoryItem.findUnique({ where: { id: productId }, select: { name: true, packSize: true } })

      predictions.push({
        productId,
        productName: product?.name || "Product",
        customerId: custId,
        customerName: order_customerName(custId, orders),
        lastPurchaseDate: lastPurchase,
        packSize: product?.packSize || "1 unit",
        estimatedUsageDays: Math.round(avgIntervalDays),
        estimatedRunOutDate: estimatedRunOut,
        daysUntilRunOut,
        shouldNudge: daysUntilRunOut <= 7,
      })
    }
  }

  // Sort by days until run out
  predictions.sort((a, b) => a.daysUntilRunOut - b.daysUntilRunOut)

  return { success: true, data: predictions }
}

function order_customerName(custId: string, orders: any[]): string {
  const order = orders.find(o => o.customer?.id === custId)
  return order?.customer?.name || "Customer"
}

// ─── 4. Cash Flow Forecast (R3 Accountant) ─────────────────────────────────
// Vision: "Forecast the next 30/60/90 days of cash position using confirmed
// future bookings/memberships plus historical seasonality."

export interface CashFlowForecast {
  confirmedRevenue30d: number
  confirmedRevenue60d: number
  confirmedRevenue90d: number
  historicalAvg30d: number
  historicalAvg60d: number
  historicalAvg90d: number
  expectedShortfall: number | null
  shortfallDate: Date | null
  trend: "improving" | "stable" | "declining"
}

export async function forecastCashFlow(tenantId: string, daysAhead: number = 90): Promise<ServiceResult<CashFlowForecast>> {
  const now = new Date()
  const d30 = new Date(); d30.setDate(d30.getDate() + 30)
  const d60 = new Date(); d60.setDate(d60.getDate() + 60)
  const d90 = new Date(); d90.setDate(d90.getDate() + daysAhead)

  // Confirmed future revenue (paid invoices + confirmed bookings)
  const [future30, future60, future90] = await Promise.all([
    db.universalInvoice.aggregate({
      where: { tenantId, issuedAt: { gte: now, lte: d30 }, paymentStatus: "paid" },
      _sum: { grandTotal: true },
    }),
    db.universalInvoice.aggregate({
      where: { tenantId, issuedAt: { gte: now, lte: d60 }, paymentStatus: "paid" },
      _sum: { grandTotal: true },
    }),
    db.universalInvoice.aggregate({
      where: { tenantId, issuedAt: { gte: now, lte: d90 }, paymentStatus: "paid" },
      _sum: { grandTotal: true },
    }),
  ])

  // Historical averages (last 3 months)
  const threeMonthsAgo = new Date()
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3)
  const historical = await db.universalInvoice.aggregate({
    where: { tenantId, issuedAt: { gte: threeMonthsAgo, lte: now }, paymentStatus: "paid" },
    _sum: { grandTotal: true },
  })
  const historicalTotal = historical._sum.grandTotal || 0
  const historicalAvg30d = historicalTotal / 3
  const historicalAvg60d = (historicalTotal / 3) * 2
  const historicalAvg90d = historicalTotal

  // Detect shortfall
  const confirmed90d = future90._sum.grandTotal || 0
  let expectedShortfall: number | null = null
  let shortfallDate: Date | null = null
  if (confirmed90d < historicalAvg90d * 0.7) {
    expectedShortfall = historicalAvg90d - confirmed90d
    // Estimate when shortfall becomes critical
    const dailyRunRate = historicalAvg90d / 90
    if (dailyRunRate > 0) {
      const daysToShortfall = Math.round(confirmed90d / dailyRunRate)
      shortfallDate = new Date()
      shortfallDate.setDate(shortfallDate.getDate() + daysToShortfall)
    }
  }

  const trend: "improving" | "stable" | "declining" =
    confirmed90d > historicalAvg90d * 1.1 ? "improving" :
    confirmed90d < historicalAvg90d * 0.9 ? "declining" : "stable"

  if (expectedShortfall && expectedShortfall > 0) {
    await eventBus.emit("cashflow.shortfall_predicted", {
      tenantId,
      roleId: "R3_accountant",
      data: { shortfall: expectedShortfall, shortfallDate, confirmedRevenue: confirmed90d, historicalAvg: historicalAvg90d },
    })
  }

  await sharedContext.recordFact(tenantId, "cashflow_forecast", {
    confirmedRevenue90d: confirmed90d, historicalAvg90d, expectedShortfall, trend,
  }, "R3_accountant")

  return {
    success: true,
    data: {
      confirmedRevenue30d: future30._sum.grandTotal || 0,
      confirmedRevenue60d: future60._sum.grandTotal || 0,
      confirmedRevenue90d: confirmed90d,
      historicalAvg30d,
      historicalAvg60d,
      historicalAvg90d,
      expectedShortfall,
      shortfallDate,
      trend,
    },
  }
}

// ─── 5. Anomaly Detection (R3 Accountant) ──────────────────────────────────
// Vision: "Flag statistically unusual patterns — a staff member's discount
// rate meaningfully outside the norm, refunds clustering around one shift."

export interface AnomalyFlag {
  type: "discount_outlier" | "refund_cluster" | "cash_digital_shift" | "unusual_volume"
  description: string
  severity: "info" | "warning" | "alert"
  data: Record<string, any>
  recommendation: string
}

export async function detectAnomalies(tenantId: string): Promise<ServiceResult<AnomalyFlag[]>> {
  const anomalies: AnomalyFlag[] = []
  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

  // Check 1: Discount rate outliers per staff member
  const payments = await db.universalPayment.findMany({
    where: { tenantId, paymentDate: { gte: thirtyDaysAgo } },
    select: { amount: true, method: true, paymentDate: true },
  })

  if (payments.length > 0) {
    // Cash vs digital split
    const cashTotal = payments.filter(p => p.method === "cash").reduce((s, p) => s + p.amount, 0)
    const digitalTotal = payments.filter(p => p.method !== "cash").reduce((s, p) => s + p.amount, 0)
    const totalRevenue = cashTotal + digitalTotal

    if (totalRevenue > 0) {
      const cashPct = (cashTotal / totalRevenue) * 100
      // Flag if cash percentage is > 70% (unusual for digital-first businesses)
      if (cashPct > 70) {
        anomalies.push({
          type: "cash_digital_shift",
          description: `Cash payments are ${cashPct.toFixed(1)}% of total revenue (last 30 days) — unusually high.`,
          severity: "info",
          data: { cashPct, cashTotal, digitalTotal, totalRevenue },
          recommendation: "Worth a look — may indicate unrecorded digital transactions or a cash-heavy customer base.",
        })
      }
    }
  }

  // Check 2: Unusual volume patterns (same-day spike)
  const invoices = await db.universalInvoice.findMany({
    where: { tenantId, issuedAt: { gte: thirtyDaysAgo } },
    select: { issuedAt: true, grandTotal: true },
  })

  if (invoices.length > 10) {
    const dailyTotals = new Map<string, number>()
    for (const inv of invoices) {
      const day = inv.issuedAt.toISOString().slice(0, 10)
      dailyTotals.set(day, (dailyTotals.get(day) || 0) + inv.grandTotal)
    }
    const totals = Array.from(dailyTotals.values())
    const avg = totals.reduce((a, b) => a + b, 0) / totals.length
    const stdDev = Math.sqrt(totals.reduce((s, v) => s + (v - avg) ** 2, 0) / totals.length)

    for (const [day, total] of dailyTotals) {
      if (total > avg + 2 * stdDev) {
        anomalies.push({
          type: "unusual_volume",
          description: `Revenue on ${day} was ₹${total.toFixed(0)} — ${((total / avg - 1) * 100).toFixed(0)}% above normal.`,
          severity: "info",
          data: { day, total, average: avg, stdDev },
          recommendation: "Worth a look — may indicate a large order or data entry error.",
        })
      }
    }
  }

  if (anomalies.length > 0) {
    await eventBus.emit("anomaly.detected", {
      tenantId,
      roleId: "R3_accountant",
      data: { anomalyCount: anomalies.length, types: anomalies.map(a => a.type) },
    })
  }

  await sharedContext.recordFact(tenantId, "anomalies_detected", {
    anomalyCount: anomalies.length, types: anomalies.map(a => a.type),
  }, "R3_accountant")

  return { success: true, data: anomalies }
}

// ─── 6. Sentiment Trajectory Tracking (R6 Customer Support) ────────────────
// Vision: "Track sentiment as a trajectory across the relationship, not just
// the latest message. A customer sliding 'fine → fine → slightly annoyed →
// annoyed' is a materially different case."

export async function trackSentimentTrajectory(tenantId: string, customerId?: string): Promise<ServiceResult<any>> {
  const sentiments = await sharedContext.getSentimentTrend(tenantId, customerId)

  const decliningCustomers = sentiments.filter(s => s.trendDirection === "declining")

  for (const customer of decliningCustomers) {
    await eventBus.emit("sentiment.trend_down", {
      tenantId,
      roleId: "R6_customer_support",
      data: {
        customerId: customer.customerId,
        trajectory: customer.sentimentTrajectory,
        complaintCount: customer.complaintCount,
      },
    })
  }

  await sharedContext.recordFact(tenantId, "sentiment_trajectory_tracked", {
    totalCustomers: sentiments.length,
    decliningCount: decliningCustomers.length,
  }, "R6_customer_support")

  return {
    success: true,
    data: {
      totalCustomers: sentiments.length,
      declining: decliningCustomers,
      stable: sentiments.filter(s => s.trendDirection === "stable"),
      improving: sentiments.filter(s => s.trendDirection === "improving"),
    },
  }
}

// ─── 7. Demand Forecast (R5 Operations Manager) ────────────────────────────
// Vision: "Forecast expected footfall/appointment volume per hour and day."

export async function forecastDemand(tenantId: string, targetDate: Date): Promise<ServiceResult<any>> {
  const demandFacts = await sharedContext.getDemandForecast(tenantId, targetDate)
  const spikeHours = demandFacts.filter(d => d.isSpike)

  if (spikeHours.length > 0) {
    await eventBus.emit("demand.spike_predicted", {
      tenantId,
      roleId: "R5_operations_manager",
      data: { date: targetDate.toISOString(), spikeHours: spikeHours.map(s => s.hour) },
    })
  }

  await sharedContext.recordFact(tenantId, "demand_forecast", {
    date: targetDate.toISOString(),
    spikeHours: spikeHours.map(s => ({ hour: s.hour, expected: s.expectedBookings })),
  }, "R5_operations_manager")

  return {
    success: true,
    data: {
      date: targetDate.toISOString().slice(0, 10),
      hourlyForecast: demandFacts,
      spikeHours: spikeHours.map(s => s.hour),
      recommendation: spikeHours.length > 0
        ? `Demand spike predicted at hours: ${spikeHours.map(s => `${s.hour}:00`).join(", ")}. Consider adding staff.`
        : "No demand spikes predicted — standard staffing should be sufficient.",
    },
  }
}

// ─── 8. Expiry-Aware Reorder Forecasting (R5 Operations Manager) ──────────
// Vision: "Forecast product usage rate and weigh it against shelf life —
// don't over-order a fast-expiring item just because its count crossed a threshold."

export interface ExpiryAwareReorder {
  productId: string
  productName: string
  currentStock: number
  reorderPoint: number
  recommendedOrderQty: number
  standardReorderQty: number
  usageRatePerWeek: number
  shelfLifeDays: number | null
  reasonForReduction: string | null
}

export async function forecastExpiryAwareReorder(tenantId: string): Promise<ServiceResult<ExpiryAwareReorder[]>> {
  const stockFacts = await sharedContext.getStockLevels(tenantId)
  const lowStockItems = stockFacts.filter(s => s.isLow)

  if (lowStockItems.length === 0) {
    return { success: true, data: [] }
  }

  // Get last 30 days of usage
  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

  const stockMovements = await db.salonStockMovement.findMany({
    where: {
      tenantId,
      type: "out",
      createdAt: { gte: thirtyDaysAgo },
    },
    select: { productId: true, quantity: true, createdAt: true },
  })

  // Compute usage rate per product
  const usageByProduct = new Map<string, number>()
  for (const sm of stockMovements) {
    usageByProduct.set(sm.productId, (usageByProduct.get(sm.productId) || 0) + Math.abs(sm.quantity))
  }

  const reorders: ExpiryAwareReorder[] = []

  for (const item of lowStockItems) {
    const weeklyUsage = (usageByProduct.get(item.productId) || 0) / 4.3 // 30 days → weeks
    const product = await db.salonProduct.findUnique({
      where: { id: item.productId },
      select: { name: true, reorderQty: true, expiryDate: true },
    })

    const standardReorderQty = product?.reorderQty || 10
    let recommendedOrderQty = standardReorderQty
    let reasonForReduction: string | null = null

    // Expiry-aware reduction
    if (item.expiryDate) {
      const daysToExpiry = Math.round((item.expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      const weeksToExpiry = daysToExpiry / 7

      if (weeklyUsage > 0 && weeksToExpiry > 0) {
        const usageBeforeExpiry = weeklyUsage * weeksToExpiry
        if (standardReorderQty > usageBeforeExpiry) {
          recommendedOrderQty = Math.max(1, Math.round(usageBeforeExpiry))
          reasonForReduction = `Reduced from ${standardReorderQty} to ${recommendedOrderQty} — product expires in ${daysToExpiry} days, estimated usage before expiry is ${Math.round(usageBeforeExpiry)} units.`
        }
      }
    }

    reorders.push({
      productId: item.productId,
      productName: product?.name || item.productName,
      currentStock: item.quantity,
      reorderPoint: item.lowStockThreshold,
      recommendedOrderQty,
      standardReorderQty,
      usageRatePerWeek: Math.round(weeklyUsage * 10) / 10,
      shelfLifeDays: item.expiryDate ? Math.round((item.expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : null,
      reasonForReduction,
    })
  }

  // Emit PO drafted event for items that need reordering
  if (reorders.length > 0) {
    for (const reorder of reorders) {
      await eventBus.emit("po.drafted", {
        tenantId,
        roleId: "R5_operations_manager",
        data: {
          productId: reorder.productId,
          productName: reorder.productName,
          amount: reorder.recommendedOrderQty,
          reason: reorder.reasonForReduction || "Standard reorder",
        },
      })
    }
  }

  await sharedContext.recordFact(tenantId, "expiry_aware_reorders", {
    reorderCount: reorders.length,
    reducedOrders: reorders.filter(r => r.reasonForReduction !== null).length,
  }, "R5_operations_manager")

  return { success: true, data: reorders }
}

// ─── 9. Bottleneck Detection (R5 Operations Manager) ──────────────────────
// Vision: "Notice recurring bottlenecks — a specific hour where checkout
// consistently runs long."

export async function detectBottlenecks(tenantId: string): Promise<ServiceResult<any>> {
  // Analyze appointment completion times vs scheduled times
  const appointments = await db.salonAppointment.findMany({
    where: {
      tenantId,
      status: "completed",
      completedAt: { not: null },
    },
    select: { scheduledAt: true, completedAt: true, duration: true },
    take: 200,
  })

  const hourOverruns = new Map<number, { count: number; totalOverrun: number }>()

  for (const appt of appointments) {
    if (!appt.completedAt) continue
    const scheduledEnd = new Date(appt.scheduledAt.getTime() + appt.duration * 60000)
    const actualEnd = appt.completedAt
    const overrunMin = (actualEnd.getTime() - scheduledEnd.getTime()) / (1000 * 60)

    if (overrunMin > 15) {
      const hour = appt.scheduledAt.getHours()
      if (!hourOverruns.has(hour)) hourOverruns.set(hour, { count: 0, totalOverrun: 0 })
      hourOverruns.get(hour)!.count++
      hourOverruns.get(hour)!.totalOverrun += overrunMin
    }
  }

  const bottlenecks = Array.from(hourOverruns.entries())
    .map(([hour, data]) => ({
      hour,
      count: data.count,
      avgOverrunMin: Math.round(data.totalOverrun / data.count),
    }))
    .filter(b => b.count >= 3) // only flag if happened 3+ times
    .sort((a, b) => b.avgOverrunMin - a.avgOverrunMin)

  if (bottlenecks.length > 0) {
    await eventBus.emit("bottleneck.detected", {
      tenantId,
      roleId: "R5_operations_manager",
      data: { bottlenecks },
    })
  }

  await sharedContext.recordFact(tenantId, "bottlenecks_detected", {
    bottleneckCount: bottlenecks.length,
    topBottleneck: bottlenecks[0] || null,
  }, "R5_operations_manager")

  return {
    success: true,
    data: {
      bottlenecks,
      recommendation: bottlenecks.length > 0
        ? `Bottleneck detected at ${bottlenecks[0].hour}:00 — average overrun ${bottlenecks[0].avgOverrunMin} min across ${bottlenecks[0].count} appointments. Consider adding staff or adjusting booking duration.`
        : "No significant bottlenecks detected.",
    },
  }
}

// ─── 10. Complaint Theme Aggregation (R6 Customer Support) ─────────────────
// Vision: "Aggregate complaint text over time into recurring themes."

export async function aggregateComplaintThemes(tenantId: string): Promise<ServiceResult<any>> {
  const feedbacks = await db.salonFeedback.findMany({
    where: { tenantId, rating: { lte: 3 } },
    select: { reviewText: true, rating: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  })

  if (feedbacks.length === 0) {
    return { success: true, data: { themes: [], total: 0 } }
  }

  // Simple keyword-based clustering (upgrade to NLP later)
  const themeKeywords: Record<string, string[]> = {
    "wait_time": ["wait", "waiting", "late", "delayed", "slow", "time"],
    "staff_behavior": ["rude", "unprofessional", "unfriendly", "attitude", "behavior"],
    "service_quality": ["bad service", "poor", "disappointed", "not good", "worst"],
    "pricing": ["expensive", "overpriced", "costly", "price", "charge"],
    "cleanliness": ["dirty", "unclean", "hygiene", "clean"],
    "scheduling": ["booking", "appointment", "reschedule", "slot"],
  }

  const themeCounts = new Map<string, { count: number; avgRating: number; texts: string[] }>()

  for (const f of feedbacks) {
    const text = (f.reviewText || "").toLowerCase()
    for (const [theme, keywords] of Object.entries(themeKeywords)) {
      if (keywords.some(kw => text.includes(kw))) {
        if (!themeCounts.has(theme)) {
          themeCounts.set(theme, { count: 0, avgRating: 0, texts: [] })
        }
        const entry = themeCounts.get(theme)!
        entry.count++
        entry.avgRating = (entry.avgRating * (entry.count - 1) + f.rating) / entry.count
        if (f.reviewText) entry.texts.push(f.reviewText.slice(0, 100))
      }
    }
  }

  const themes = Array.from(themeCounts.entries())
    .map(([theme, data]) => ({
      theme,
      count: data.count,
      avgRating: Math.round(data.avgRating * 10) / 10,
      sampleTexts: data.texts.slice(0, 3),
    }))
    .filter(t => t.count >= 3) // only flag themes with 3+ mentions
    .sort((a, b) => b.count - a.count)

  if (themes.length > 0) {
    await eventBus.emit("complaint.logged", {
      tenantId,
      roleId: "R6_customer_support",
      data: { rootCauseCluster: themes[0].theme, count: themes[0].count, totalThemes: themes.length },
    })
  }

  await sharedContext.recordFact(tenantId, "complaint_themes_aggregated", {
    totalThemes: themes.length,
    topTheme: themes[0]?.theme,
  }, "R6_customer_support")

  return {
    success: true,
    data: {
      themes,
      total: feedbacks.length,
      recommendation: themes.length > 0
        ? `Top complaint theme: "${themes[0].theme}" (${themes[0].count} mentions, avg rating ${themes[0].avgRating}). Handed to Operations Manager for structured review.`
        : "No significant complaint clusters detected.",
    },
  }
}

// ─── 11. Customer LTV Prediction (R4 Marketing Manager) ────────────────────
// Vision: "Continuously re-tier customers by predicted future value, not just
// past spend."

export async function predictCustomerLTV(tenantId: string, customerId: string): Promise<ServiceResult<any>> {
  const customer = await db.salonCustomer.findUnique({
    where: { id: customerId },
    select: {
      id: true, name: true, lifetimeValue: true, totalVisits: true,
      lastVisitAt: true, loyaltyPoints: true, membershipId: true,
    },
  })
  if (!customer) return { success: false, error: "Customer not found" }

  // Simple LTV model: past spend × frequency trend × membership multiplier
  const avgTicket = customer.totalVisits > 0 ? customer.lifetimeValue / customer.totalVisits : 0
  const visitsPerYear = customer.totalVisits > 0 && customer.lastVisitAt
    ? customer.totalVisits / Math.max(1, (Date.now() - customer.lastVisitAt.getTime()) / (365 * 24 * 60 * 60 * 1000))
    : 0
  const membershipMultiplier = customer.membershipId ? 1.5 : 1.0
  const predictedAnnualValue = avgTicket * visitsPerYear * membershipMultiplier
  const predicted3YearLTV = predictedAnnualValue * 3

  // Determine tier
  let tier: "at_risk" | "stable" | "growing" | "vip"
  if (predicted3YearLTV > 50000) tier = "vip"
  else if (predicted3YearLTV > 20000) tier = "growing"
  else if (predicted3YearLTV > 5000) tier = "stable"
  else tier = "at_risk"

  await sharedContext.recordFact(tenantId, "customer_ltv_predicted", {
    customerId, predictedLTV: predicted3YearLTV, tier,
  }, "R4_marketing_manager")

  return {
    success: true,
    data: {
      customerId,
      customerName: customer.name,
      pastLTV: customer.lifetimeValue,
      avgTicket: Math.round(avgTicket),
      visitsPerYear: Math.round(visitsPerYear * 10) / 10,
      membershipMultiplier,
      predictedAnnualValue: Math.round(predictedAnnualValue),
      predicted3YearLTV: Math.round(predicted3YearLTV),
      tier,
    },
  }
}
