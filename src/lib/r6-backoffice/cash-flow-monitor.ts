// src/lib/r6-backoffice/cash-flow-monitor.ts
//
// R6 Back-Office Assistant — Phase 2: Unified Cash Flow Monitor.
//
// Wraps the existing `msme-erp/cash-flow-forecast-service.ts` (which uses
// UniversalInvoice + Bill — cross-vertical) + adds:
//   - Per-day forecast (using invoice `dueAt` + bill `dueDate`)
//   - Salary outflow projection (from MsmePayrollRun — last 3 months average)
//   - 7-day + 30-day summaries
//   - Threshold checks (redThreshold ₹10,000, amberThreshold ₹25,000)
//   - Divergence % (actual vs forecast from last 7 days)
//   - Source breakdown (invoices, bills, salary, compliance)
//
// Publishes `cashflow.shortfall_predicted` + `cashflow.anomaly_detected` events
// (per the EventTopic union in ai-employee-event-bus.ts).

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6CashFlowForecast {
  tenantId: string
  generatedAt: Date
  horizonDays: number
  // Per-day forecast
  daily: Array<{
    date: string
    inflowExpected: number
    outflowExpected: number
    netPosition: number
    cumulativeBalance: number
    shortfallWarning: boolean
  }>
  // 7-day summary
  next7Days: {
    totalInflow: number
    totalOutflow: number
    netPosition: number
    endBalance: number
    shortfallWarning: boolean
    shortfallDay?: string
  }
  // 30-day summary
  next30Days: {
    totalInflow: number
    totalOutflow: number
    netPosition: number
    endBalance: number
    shortfallWarning: boolean
  }
  // Anomaly flags
  divergencePct: number
  anomalyWarning: boolean
  // Source breakdown
  sources: {
    invoices: number
    bills: number
    salary: number
    gstTds: number
  }
  // Persisted forecast row (from msme-erp/cash-flow-forecast-service)
  forecastId?: string
  llmSummary?: string
  confidence?: number
}

// ─── Constants ─────────────────────────────────────────────────────────────────

const RED_THRESHOLD = 10000 // ₹10,000 — shortfallWarning = true
const AMBER_THRESHOLD = 25000 // ₹25,000 — log warning + alert R7
const DIVERGENCE_THRESHOLD_PCT = 20 // >20% divergence → anomalyWarning

// ─── 1.1 getUnifiedCashFlowForecast ────────────────────────────────────────────

export async function getUnifiedCashFlowForecast(
  tenantId: string,
  days = 30,
): Promise<R6CashFlowForecast> {
  const now = new Date()
  const generatedAt = new Date(now)

  // ─── 1. Load unpaid invoices (cross-vertical via UniversalInvoice) ──────────
  const unpaidInvoices = await db.universalInvoice.findMany({
    where: { tenantId, kind: "invoice", paymentStatus: { not: "paid" } },
    select: { id: true, customerName: true, grandTotal: true, dueAt: true, issuedAt: true },
  }).catch(() => [])

  // ─── 2. Load unpaid bills (cross-vertical via Bill) ──────────────────────────
  const unpaidBills = await db.bill.findMany({
    where: { tenantId, paymentStatus: { not: "paid" } },
    select: { id: true, supplierId: true, totalAmount: true, outstandingAmount: true, dueDate: true },
  }).catch(() => [])

  // ─── 3. Salary outflow projection (from MsmePayrollRun — last 3 months avg) ─
  const threeMonthsAgo = new Date()
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3)
  const recentPayrolls = await (db as any).msmePayrollRun?.findMany({
    where: { tenantId, status: { in: ["processed", "paid"] } },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: { totalNet: true, month: true, fy: true },
  }).catch(() => []) || []
  const avgSalary = recentPayrolls.length > 0
    ? recentPayrolls.reduce((s: number, p: any) => s + (p.totalNet || 0), 0) / recentPayrolls.length
    : 0

  // Project next payroll date (last day of current month or next month)
  const nextPayrollDate = new Date(now.getFullYear(), now.getMonth() + 1, 0) // last day of current month

  // ─── 4. GST/TDS compliance outflow (from R7ComplianceTracker due in horizon) ─
  const horizonEnd = new Date(now.getTime() + days * 86400000)
  const complianceItems = await db.r7ComplianceTracker.findMany({
    where: {
      tenantId,
      status: { not: "filed" },
      dueDate: { gte: now, lte: horizonEnd },
    },
    select: { complianceType: true, dueDate: true },
  }).catch(() => [])
  // Estimate GST outflow as 80% of expected inflow (rough — output tax minus ITC)
  // TDS outflow as 10% of expected inflow (rough estimate)
  const totalInflow = unpaidInvoices.reduce((s, i) => s + i.grandTotal, 0)
  const estimatedGst = Math.round(totalInflow * 0.09) // 9% of inflow (after ITC, rough)
  const estimatedTds = Math.round(totalInflow * 0.02) // 2% of inflow (rough)
  const gstTdsOutflow = estimatedGst + estimatedTds

  // ─── 5. Build per-day forecast ──────────────────────────────────────────────
  const daily: R6CashFlowForecast["daily"] = []
  let cumulativeBalance = 0

  // Get current cash + bank balance as starting point
  const bankSum = await db.bankAccount.aggregate({
    where: { tenantId, status: "active" },
    _sum: { currentBalance: true },
  }).catch(() => ({ _sum: { currentBalance: 0 } }))
  cumulativeBalance = bankSum._sum?.currentBalance || 0

  for (let d = 0; d < days; d++) {
    const date = new Date(now)
    date.setDate(date.getDate() + d)
    const dateStr = date.toISOString().slice(0, 10)

    // Inflow: invoices due on this date
    const inflow = unpaidInvoices
      .filter((i) => i.dueAt && i.dueAt.toISOString().slice(0, 10) === dateStr)
      .reduce((s, i) => s + i.grandTotal, 0)

    // Outflow: bills due on this date
    let outflow = unpaidBills
      .filter((b) => b.dueDate && b.dueDate.toISOString().slice(0, 10) === dateStr)
      .reduce((s, b) => s + (b.outstandingAmount || b.totalAmount), 0)

    // Salary: on the next payroll date
    if (nextPayrollDate.toISOString().slice(0, 10) === dateStr) {
      outflow += avgSalary
    }

    // GST/TDS: distribute evenly across compliance due dates
    const complianceDueToday = complianceItems.filter(
      (c) => c.dueDate.toISOString().slice(0, 10) === dateStr,
    )
    if (complianceDueToday.length > 0) {
      outflow += gstTdsOutflow / Math.max(complianceItems.length, 1) * complianceDueToday.length
    }

    const netPosition = inflow - outflow
    cumulativeBalance += netPosition

    daily.push({
      date: dateStr,
      inflowExpected: inflow,
      outflowExpected: outflow,
      netPosition,
      cumulativeBalance,
      shortfallWarning: cumulativeBalance < RED_THRESHOLD,
    })
  }

  // ─── 6. 7-day summary ───────────────────────────────────────────────────────
  const next7DaysDaily = daily.slice(0, 7)
  const total7Inflow = next7DaysDaily.reduce((s, d) => s + d.inflowExpected, 0)
  const total7Outflow = next7DaysDaily.reduce((s, d) => s + d.outflowExpected, 0)
  const end7Balance = next7DaysDaily.length > 0 ? next7DaysDaily[next7DaysDaily.length - 1].cumulativeBalance : cumulativeBalance
  const shortfallDay7 = next7DaysDaily.find((d) => d.shortfallWarning)

  // ─── 7. 30-day summary ──────────────────────────────────────────────────────
  const total30Inflow = daily.reduce((s, d) => s + d.inflowExpected, 0)
  const total30Outflow = daily.reduce((s, d) => s + d.outflowExpected, 0)
  const end30Balance = daily.length > 0 ? daily[daily.length - 1].cumulativeBalance : cumulativeBalance

  // ─── 8. Divergence % (actual vs forecast from last 7 days) ───────────────────
  // Compare today's actual bank balance vs the 7-day-ago forecast for today
  let divergencePct = 0
  let anomalyWarning = false
  try {
    const sevenDaysAgoForecast = await db.msmeCashFlowForecast.findFirst({
      where: {
        tenantId,
        forecastDate: {
          gte: new Date(now.getTime() - 8 * 86400000),
          lte: new Date(now.getTime() - 6 * 86400000),
        },
      },
      orderBy: { forecastDate: "desc" },
    }).catch(() => null)

    if (sevenDaysAgoForecast) {
      const forecastedNet = sevenDaysAgoForecast.netCashPosition || 0
      const actualNet = end7Balance - (bankSum._sum?.currentBalance || 0)
      if (forecastedNet !== 0) {
        divergencePct = Math.abs((actualNet - forecastedNet) / forecastedNet) * 100
        anomalyWarning = divergencePct > DIVERGENCE_THRESHOLD_PCT
      }
    }
  } catch {}

  // ─── 9. Persist via msme-erp/cash-flow-forecast-service (wraps it) ────────────
  let forecastId: string | undefined
  let llmSummary: string | undefined
  let confidence: number | undefined
  try {
    const { forecastCashFlow: msmeForecastCashFlow } = await import("../msme-erp/cash-flow-forecast-service")
    const persisted = await msmeForecastCashFlow(tenantId, days)
    forecastId = persisted.id
    llmSummary = persisted.llmSummary || undefined
    confidence = persisted.confidence || undefined
  } catch (err: any) {
    console.warn("[r6-cash-flow] msme-erp/cash-flow-forecast-service wrap failed (non-fatal):", err?.message || err)
  }

  // ─── 10. Build the result ────────────────────────────────────────────────────
  const result: R6CashFlowForecast = {
    tenantId,
    generatedAt,
    horizonDays: days,
    daily,
    next7Days: {
      totalInflow: total7Inflow,
      totalOutflow: total7Outflow,
      netPosition: total7Inflow - total7Outflow,
      endBalance: end7Balance,
      shortfallWarning: !!shortfallDay7 || end7Balance < RED_THRESHOLD,
      shortfallDay: shortfallDay7?.date,
    },
    next30Days: {
      totalInflow: total30Inflow,
      totalOutflow: total30Outflow,
      netPosition: total30Inflow - total30Outflow,
      endBalance: end30Balance,
      shortfallWarning: end30Balance < RED_THRESHOLD,
    },
    divergencePct,
    anomalyWarning,
    sources: {
      invoices: totalInflow,
      bills: unpaidBills.reduce((s, b) => s + (b.outstandingAmount || b.totalAmount), 0),
      salary: avgSalary,
      gstTds: gstTdsOutflow,
    },
    forecastId,
    llmSummary,
    confidence,
  }

  // ─── 11. Publish events for shortfall + anomaly + amber warning ───────────────
  try {
    const { publishCashflowShortfall, publishCashflowAnomaly } = await import("./event-publishing")
    if (result.next7Days.shortfallWarning) {
      await publishCashflowShortfall(tenantId, result)
    }
    if (result.anomalyWarning) {
      await publishCashflowAnomaly(tenantId, result.divergencePct, end7Balance, end7Balance - (bankSum._sum?.currentBalance || 0))
    }
    // Phase 2 P1 fix: amber threshold warning (₹10,000 < balance < ₹25,000)
    // Log a warning + alert R7 (the owner should be aware even if it's not a red-level shortfall)
    if (!result.next7Days.shortfallWarning && result.next7Days.endBalance < AMBER_THRESHOLD && result.next7Days.endBalance >= RED_THRESHOLD) {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R6",
          actionType: "cashflow_amber_warning",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            endBalance7d: result.next7Days.endBalance,
            amberThreshold: AMBER_THRESHOLD,
            redThreshold: RED_THRESHOLD,
            timestamp: new Date().toISOString(),
          }),
          result: `Cash flow amber warning: 7-day end balance Rs.${result.next7Days.endBalance.toLocaleString("en-IN")} is below the amber threshold (Rs.${AMBER_THRESHOLD.toLocaleString("en-IN")}) but above the red threshold. Owner should monitor.`,
          duration: 0,
        },
      }).catch(() => {})
    }
  } catch (err: any) {
    console.warn("[r6-cash-flow] event publishing failed (non-fatal):", err?.message || err)
  }

  // ─── 12. Update lastCashFlowForecastAt ───────────────────────────────────────
  try {
    await db.r6BackOfficePreferences.update({
      where: { tenantId },
      data: { lastCashFlowForecastAt: new Date() },
    })
  } catch {}

  return result
}
