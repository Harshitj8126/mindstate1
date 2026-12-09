// src/lib/r6-backoffice/opportunity-detector.ts
//
// R6 Back-Office Assistant — Phase 1A: Opportunity Detector.
// 6 back-office opportunity detectors for Phase 1A.

import type { R6BackOfficeContext } from "./context-builder"

export interface R6Opportunity {
  type:
    | "daily_report" | "weekly_summary" | "overdue_payment_reminder" | "invoice_followup"
    | "cashflow_shortfall" | "gst_due_soon" | "tds_due_soon" | "compliance_filing"
    | "revenue_anomaly" | "expense_anomaly" | "staff_schedule_gap" | "po_compliance_check"
  severity: "critical" | "high" | "medium" | "low"
  title: string
  description: string
  actionType: "report" | "reminder" | "cash_flow_alert" | "compliance" | "ticket" | "anomaly_investigation"
  actionData: any
  estimatedCostPaise: number
  estimatedValuePaise: number
  autonomyTier: number // 0=auto, 1=notify, 2=approve
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }

// ─── 1. detectDailyReport ──────────────────────────────────────────────────────

export function detectDailyReport(ctx: R6BackOfficeContext): R6Opportunity | null {
  const todayStr = new Date().toISOString().slice(0, 10)
  const todayReport = ctx.recentReports.find((r) => r.reportType === "daily" && r.period === todayStr)
  if (todayReport) return null

  return {
    type: "daily_report",
    severity: "low",
    title: `Generate Daily Back-Office Report for ${todayStr}`,
    description: `No daily back-office report has been generated for today yet. R6 will compose the report covering today's sales, cash & bank, khaata/credit, inventory, staff, compliance, anomalies, and pending approvals across all verticals.`,
    actionType: "report",
    actionData: { reportDate: todayStr, businessType: ctx.businessType },
    estimatedCostPaise: 50,
    estimatedValuePaise: 5000,
    autonomyTier: 0,
  }
}

// ─── 2. detectOverduePaymentReminder ───────────────────────────────────────────

export function detectOverduePaymentReminder(ctx: R6BackOfficeContext): R6Opportunity | null {
  const buckets = ctx.khaata.agingBuckets
  const severeOverdue = buckets["31-60"] + buckets["60+"]
  if (severeOverdue <= 0 && ctx.khaata.customersWithDues === 0) return null

  return {
    type: "overdue_payment_reminder",
    severity: "high",
    title: `Send Khaata Reminders to ${ctx.khaata.customersWithDues} customers (Rs.${ctx.khaata.totalOutstanding.toLocaleString("en-IN")} outstanding)`,
    description: `${ctx.khaata.customersWithDues} customers have khaata dues totaling Rs.${ctx.khaata.totalOutstanding.toLocaleString("en-IN")}. Aging buckets: 0-7d Rs.${buckets["0-7"].toLocaleString("en-IN")}, 8-15d Rs.${buckets["8-15"].toLocaleString("en-IN")}, 16-30d Rs.${buckets["16-30"].toLocaleString("en-IN")}, 31-60d Rs.${buckets["31-60"].toLocaleString("en-IN")}, 60+ Rs.${buckets["60+"].toLocaleString("en-IN")}. Top debtor: ${ctx.khaata.topDebtors[0]?.customerName || "N/A"}. Propose a 5-level escalation reminder batch.`,
    actionType: "reminder",
    actionData: {
      totalOutstanding: ctx.khaata.totalOutstanding,
      customersWithDues: ctx.khaata.customersWithDues,
      agingBuckets: buckets,
      topDebtors: ctx.khaata.topDebtors.slice(0, 5),
      reminderType: "khaata",
    },
    estimatedCostPaise: 100,
    estimatedValuePaise: Math.round(ctx.khaata.totalOutstanding * 0.30 * 100),
    autonomyTier: 1,
  }
}

// ─── 3. detectCashFlowShortfall (async) ────────────────────────────────────────

export async function detectCashFlowShortfall(ctx: R6BackOfficeContext): Promise<R6Opportunity | null> {
  try {
    const { forecastCashFlow } = await import("../ai-employee-predictive")
    const forecast = await forecastCashFlow(ctx.tenantId, 90)
    if (!forecast || !forecast.success) return null
    const data = forecast.data as any
    const shortfall = data?.expectedShortfall ?? 0
    const shortfallDate = data?.shortfallDate ? new Date(data.shortfallDate) : null
    if (shortfall <= 0 || !shortfallDate) return null

    const daysToShortfall = Math.ceil((shortfallDate.getTime() - Date.now()) / 86400000)
    if (daysToShortfall > 30) return null

    return {
      type: "cashflow_shortfall",
      severity: daysToShortfall <= 7 ? "critical" : "high",
      title: `Cash Flow Shortfall Predicted (${shortfallDate.toLocaleDateString("en-IN")}: Rs.${shortfall.toLocaleString("en-IN")})`,
      description: `Cash flow forecast predicts a shortfall of Rs.${shortfall.toLocaleString("en-IN")} by ${shortfallDate.toLocaleDateString("en-IN")} (${daysToShortfall} days from now). Trend: ${data?.trend || "unknown"}. Recommended actions: 1) Postpone non-essential expenses, 2) Send dunning letters to top ${ctx.khaata.topDebtors.length || 5} debtors, 3) Consider short-term financing.`,
      actionType: "cash_flow_alert",
      actionData: {
        shortfallAmount: shortfall,
        shortfallDate: shortfallDate.toISOString().slice(0, 10),
        daysToShortfall,
        trend: data?.trend,
        topDebtorsCount: ctx.khaata.topDebtors.length || 5,
        totalOutstanding: ctx.khaata.totalOutstanding,
      },
      estimatedCostPaise: 50,
      estimatedValuePaise: Math.round(shortfall * 100),
      autonomyTier: 2,
    }
  } catch (err: any) {
    return null
  }
}

// ─── 4. detectGstDueSoon ────────────────────────────────────────────────────────

export function detectGstDueSoon(ctx: R6BackOfficeContext): R6Opportunity | null {
  const gstItems = ctx.compliance.items.filter(
    (i) => i.type === "gst_return" && i.daysUntilDue <= 7 && i.daysUntilDue >= -30 && i.status !== "filed",
  )
  if (gstItems.length === 0) return null

  const item = gstItems[0]
  const monthStr = new Date().toLocaleString("en-IN", { month: "long", year: "numeric" })
  const penaltyAvoidedPaise = 50 * 30 * 100
  const dueDateStr = item.dueDate.toISOString().slice(0, 10)
  const overdueStr = item.daysUntilDue < 0 ? `${Math.abs(item.daysUntilDue)} days OVERDUE (late penalty: Rs.50/day)` : `${item.daysUntilDue} days left`
  const severityStr = item.daysUntilDue < 0 ? `${Math.abs(item.daysUntilDue)} days OVERDUE` : `${item.daysUntilDue} days left`

  return {
    type: "gst_due_soon",
    severity: item.daysUntilDue < 0 ? "critical" : item.daysUntilDue <= 3 ? "high" : "medium",
    title: `File GST Return by ${dueDateStr} (${severityStr})`,
    description: `GST return for ${monthStr} is due on ${dueDateStr} — ${overdueStr}. R6 can prepare the GSTR-3B return (aggregate UniversalInvoice rows, compute output tax, claim ITC) for your review. Filing on time avoids the Rs.50/day late penalty.`,
    actionType: "compliance",
    actionData: {
      complianceType: "gst_return",
      dueDate: dueDateStr,
      daysUntilDue: item.daysUntilDue,
      calendarItemId: item.id,
      month: new Date().getMonth() + 1,
      year: new Date().getFullYear(),
    },
    estimatedCostPaise: 100,
    estimatedValuePaise: penaltyAvoidedPaise,
    autonomyTier: 2,
  }
}

// ─── 5. detectTdsDueSoon ────────────────────────────────────────────────────────

export function detectTdsDueSoon(ctx: R6BackOfficeContext): R6Opportunity | null {
  const tdsItems = ctx.compliance.items.filter(
    (i) => i.type === "tds_payment" && i.daysUntilDue <= 7 && i.daysUntilDue >= -30 && i.status !== "filed",
  )
  if (tdsItems.length === 0) return null

  const item = tdsItems[0]
  const quarter = Math.ceil((new Date().getMonth() + 1) / 3)
  const fy = `${new Date().getFullYear()}-${(new Date().getFullYear() + 1).toString().slice(-2)}`
  const penaltyAvoidedPaise = 200 * 30 * 100
  const dueDateStr = item.dueDate.toISOString().slice(0, 10)
  const overdueStr = item.daysUntilDue < 0 ? `${Math.abs(item.daysUntilDue)} days OVERDUE (late penalty: Rs.200/day)` : `${item.daysUntilDue} days left`
  const severityStr = item.daysUntilDue < 0 ? `${Math.abs(item.daysUntilDue)} days OVERDUE` : `${item.daysUntilDue} days left`

  return {
    type: "tds_due_soon",
    severity: item.daysUntilDue < 0 ? "critical" : item.daysUntilDue <= 3 ? "high" : "medium",
    title: `File TDS Return (Q${quarter} FY ${fy}) by ${dueDateStr} (${severityStr})`,
    description: `TDS return for Q${quarter} FY ${fy} is due on ${dueDateStr} — ${overdueStr}. R6 can prepare the TDS 26Q return (per section 194C/194H/194I/194J/194Q/194R) for your review. Filing on time avoids the Rs.200/day late penalty + 1% per month interest.`,
    actionType: "compliance",
    actionData: {
      complianceType: "tds_26q",
      dueDate: dueDateStr,
      daysUntilDue: item.daysUntilDue,
      calendarItemId: item.id,
      quarter,
      fy,
    },
    estimatedCostPaise: 100,
    estimatedValuePaise: penaltyAvoidedPaise,
    autonomyTier: 2,
  }
}

// ─── 6. detectStaffScheduleGap ─────────────────────────────────────────────────

export function detectStaffScheduleGap(ctx: R6BackOfficeContext): R6Opportunity | null {
  const gaps = ctx.staff.staff.filter(
    (s) => s.status === "scheduled" && (!s.name || s.name === "Unknown" || s.name === "Unassigned"),
  )
  if (gaps.length === 0) return null

  const gap = gaps[0]
  const shiftStart = gap.shiftStart ? new Date(gap.shiftStart) : null
  const within24h = shiftStart ? (shiftStart.getTime() - Date.now()) < 86400000 : false
  if (!within24h) return null

  return {
    type: "staff_schedule_gap",
    severity: "medium",
    title: `Staff Schedule Gap: ${gap.role} shift at ${shiftStart?.toLocaleString("en-IN") || "next shift"}`,
    description: `A scheduled ${gap.role} shift at ${shiftStart?.toLocaleString("en-IN") || "soon"} has no assigned staff (${gaps.length} total gap(s) today). Propose: 1) Reassign to the next available staff with the same role, OR 2) Mark the shift as "open" + notify the team via WhatsApp.`,
    actionType: "ticket",
    actionData: {
      shiftDate: shiftStart?.toISOString().slice(0, 10) || new Date().toISOString().slice(0, 10),
      shiftStart: gap.shiftStart,
      shiftEnd: gap.shiftEnd,
      role: gap.role,
      gapsCount: gaps.length,
    },
    estimatedCostPaise: 0,
    estimatedValuePaise: 1000,
    autonomyTier: 1,
  }
}

// ─── detectAllBackOfficeOpportunities ──────────────────────────────────────────

export async function detectAllBackOfficeOpportunities(ctx: R6BackOfficeContext): Promise<R6Opportunity[]> {
  const syncDetectors = [
    detectDailyReport(ctx),
    detectOverduePaymentReminder(ctx),
    detectGstDueSoon(ctx),
    detectTdsDueSoon(ctx),
    detectStaffScheduleGap(ctx),
  ]
  const asyncDetectors = await Promise.all([detectCashFlowShortfall(ctx).catch(() => null)])

  const all = [...syncDetectors, ...asyncDetectors].filter((o): o is R6Opportunity => o !== null)
  all.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  return all.slice(0, 10)
}
