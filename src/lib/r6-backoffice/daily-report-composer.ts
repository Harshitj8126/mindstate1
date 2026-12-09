// src/lib/r6-backoffice/daily-report-composer.ts
//
// R6 Back-Office Assistant — Phase 1B: Daily Back-Office Report Composer.
//
// The first execution surface for R6. Orchestrates the context builder (Phase 1A)
// + writes an InsightReport row (reused model) with structured `metrics` JSON +
// LLM-generated `content` summary in the owner's `preferredLanguage` + publishes
// `report.daily_ready` event (R7 surfaces a 1-line summary in the next briefing).

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import type { R6BackOfficeContext } from "./context-builder"

export interface R6DailyReportResult {
  reportId: string
  summary: string
  reportType: "daily"
  period: string
}

// ─── 1.1 composeDailyBackOfficeReport ──────────────────────────────────────────

export async function composeDailyBackOfficeReport(tenantId: string): Promise<R6DailyReportResult> {
  // 1. Build context (Phase 1A)
  const { buildR6BackOfficeContext } = await import("./context-builder")
  const ctx = await buildR6BackOfficeContext(tenantId)

  // 2. Compose structured metrics (language-agnostic)
  const todayStr = new Date().toISOString().slice(0, 10)
  const complianceDueIn7Days = ctx.compliance.items.filter(
    (i) => i.daysUntilDue <= 7 && i.daysUntilDue >= -30 && i.status !== "filed",
  )

  const metrics = {
    reportDate: todayStr,
    businessType: ctx.businessType,
    businessName: ctx.businessName,
    sales: {
      todayRevenue: ctx.sales.todayRevenue,
      todayOrders: ctx.sales.todayOrders,
      weekRevenue: ctx.sales.weekRevenue,
      monthRevenue: ctx.sales.monthRevenue,
      topProducts: ctx.sales.topProducts.slice(0, 5),
      paymentMethodBreakdown: ctx.sales.paymentMethodBreakdown,
    },
    cashAndBank: {
      cashBalance: ctx.cashBalance,
      bankAccounts: ctx.bankAccounts.map((b) => ({ bankName: b.bankName, balance: b.currentBalance })),
      todayTransactions: ctx.todayTransactions,
    },
    khaata: {
      totalOutstanding: ctx.khaata.totalOutstanding,
      customersWithDues: ctx.khaata.customersWithDues,
      agingBuckets: ctx.khaata.agingBuckets,
      topDebtors: ctx.khaata.topDebtors.slice(0, 3),
    },
    inventory: ctx.inventory,
    staff: {
      shiftsToday: ctx.staff.shiftsToday,
      present: ctx.staff.presentCount,
      absent: ctx.staff.absentCount,
      noShows: ctx.staff.noShows,
      onLeave: ctx.staff.onLeave,
    },
    compliance: {
      itemsDueIn7Days: complianceDueIn7Days.map((i) => ({
        type: i.type,
        dueDate: i.dueDate.toISOString().slice(0, 10),
        daysUntilDue: i.daysUntilDue,
        status: i.status,
      })),
      totalItems: ctx.compliance.items.length,
    },
    anomalies: ctx.recentAnomalies.map((a: any) => ({
      type: a.anomalyType, severity: a.severity, description: a.description,
    })),
    pendingApprovals: {
      total: ctx.pendingApprovals.length,
      byRole: {
        R4: ctx.pendingApprovals.filter((p) => p.roleId === "R4").length,
        R5: ctx.pendingApprovals.filter((p) => p.roleId === "R5").length,
        R6: ctx.pendingApprovals.filter((p) => p.roleId === "R6").length,
        R7: ctx.pendingApprovals.filter((p) => p.roleId === "R7").length,
      },
    },
  }

  // 3. Generate LLM summary in owner's preferred language
  const language = await getReportLanguage(tenantId)
  const summary = await generateReportSummary(ctx, metrics, language)

  // 4. Persist as InsightReport row (reuse existing model)
  const report = await db.insightReport.create({
    data: {
      tenantId,
      reportType: "daily",
      content: summary,
      metrics: JSON.stringify(metrics),
      highlights: JSON.stringify(buildHighlights(ctx, metrics)),
      period: todayStr,
    },
  })

  // 5. Publish report.daily_ready event (R7 includes 1-line summary in next briefing)
  try {
    const { publishR6Event } = await import("./event-publishing")
    await publishR6Event(tenantId, "report.daily_ready", {
      reportId: report.id,
      reportType: "daily",
      summary: summary.slice(0, 200),
      keyMetrics: {
        revenue: ctx.sales.todayRevenue,
        khaataOutstanding: ctx.khaata.totalOutstanding,
        complianceDue: complianceDueIn7Days.length,
        pendingApprovals: ctx.pendingApprovals.length,
      },
      source: "R6",
    })
  } catch (err: any) {
    console.warn("[r6-report] publishR6Event(report.daily_ready) failed:", err?.message || err)
  }

  // 6. Update lastDailyReportAt
  try {
    await db.r6BackOfficePreferences.update({
      where: { tenantId },
      data: { lastDailyReportAt: new Date() },
    })
  } catch {}

  return { reportId: report.id, summary, reportType: "daily", period: todayStr }
}

// ─── 1.2 getReportLanguage ──────────────────────────────────────────────────────

export async function getReportLanguage(tenantId: string): Promise<string> {
  try {
    const r6Prefs = await db.r6BackOfficePreferences.findUnique({
      where: { tenantId }, select: { preferredLanguage: true },
    }).catch(() => null)
    if (r6Prefs?.preferredLanguage && r6Prefs.preferredLanguage !== "auto") {
      return r6Prefs.preferredLanguage
    }
    try {
      const { getBriefingLanguage } = await import("../r7-assistant/multilingual")
      return await getBriefingLanguage(tenantId)
    } catch {}
    return "en"
  } catch (err: any) {
    console.warn("[r6-report] getReportLanguage failed:", err?.message || err)
    return "en"
  }
}

// ─── 1.3 generateReportSummary ─────────────────────────────────────────────────

export async function generateReportSummary(
  ctx: R6BackOfficeContext,
  metrics: any,
  language: string,
): Promise<string> {
  const systemPrompt =
    `You are the Back-Office Assistant at ${ctx.businessName}, an Indian ${ctx.businessType} business. ` +
    `Generate a concise daily back-office report summary in ${language} (~200-300 words). ` +
    `Use Indian number formatting (Rs.1,23,456). ` +
    `Structure: 1) Today's headline (revenue), 2) Cash & khaata status, 3) Compliance alerts, ` +
    `4) Staff summary, 5) Pending approvals, 6) Recommended actions (3-5 bullets). ` +
    `Keep it actionable — the owner will read this in 30 seconds.`

  const userPrompt = `Metrics JSON:\n${JSON.stringify(metrics).slice(0, 3000)}\n\nGenerate the daily back-office report summary in ${language}.`

  try {
    const summary = await simpleChat(systemPrompt, userPrompt)
    if (summary && summary.trim().length > 50) {
      return summary.trim().slice(0, 2000)
    }
  } catch (err: any) {
    console.warn("[r6-report] LLM summary generation failed, using template fallback:", err?.message || err)
  }
  return generateTemplateSummary(ctx, metrics)
}

// ─── 1.4 generateTemplateSummary (fallback) ────────────────────────────────────

function generateTemplateSummary(ctx: R6BackOfficeContext, metrics: any): string {
  const lines: string[] = []
  const today = new Date().toLocaleDateString("en-IN")
  lines.push(`Daily Back-Office Report — ${ctx.businessName} (${today})`)
  lines.push("")
  lines.push(`1) Sales: Rs.${ctx.sales.todayRevenue.toLocaleString("en-IN")} today (${ctx.sales.todayOrders} orders), Rs.${ctx.sales.weekRevenue.toLocaleString("en-IN")} this week, Rs.${ctx.sales.monthRevenue.toLocaleString("en-IN")} this month.`)
  lines.push("")
  lines.push(`2) Cash & Khaata: Cash + bank balance Rs.${ctx.cashBalance.toLocaleString("en-IN")}. Khaata outstanding Rs.${ctx.khaata.totalOutstanding.toLocaleString("en-IN")} across ${ctx.khaata.customersWithDues} customers.`)
  lines.push("")
  const complianceDue = metrics.compliance.itemsDueIn7Days || []
  if (complianceDue.length > 0) {
    lines.push(`3) Compliance: ${complianceDue.length} item(s) due in 7 days — ${complianceDue.map((i: any) => `${i.type} (${i.daysUntilDue < 0 ? "OVERDUE" : `${i.daysUntilDue}d left`})`).join(", ")}.`)
  } else {
    lines.push(`3) Compliance: No items due in the next 7 days.`)
  }
  lines.push("")
  lines.push(`4) Staff: ${ctx.staff.shiftsToday} shifts today, ${ctx.staff.presentCount} present, ${ctx.staff.absentCount} absent, ${ctx.staff.noShows} no-shows.`)
  lines.push("")
  lines.push(`5) Pending Approvals: ${ctx.pendingApprovals.length} total (R4: ${metrics.pendingApprovals.byRole.R4}, R5: ${metrics.pendingApprovals.byRole.R5}, R6: ${metrics.pendingApprovals.byRole.R6}, R7: ${metrics.pendingApprovals.byRole.R7}).`)
  lines.push("")
  lines.push(`6) Recommended Actions:`)
  if (ctx.khaata.totalOutstanding > 5000) {
    lines.push(`   - Send dunning reminders to top ${Math.min(ctx.khaata.topDebtors.length, 3)} debtors (Rs.${ctx.khaata.totalOutstanding.toLocaleString("en-IN")} outstanding).`)
  }
  if (complianceDue.length > 0) {
    lines.push(`   - Prepare ${complianceDue.length} compliance filing(s) due in 7 days.`)
  }
  if (ctx.pendingApprovals.length > 0) {
    lines.push(`   - Review ${ctx.pendingApprovals.length} pending AI Employee proposals in the Approvals tab.`)
  }
  if (ctx.staff.noShows > 0) {
    lines.push(`   - Investigate ${ctx.staff.noShows} staff no-show(s) today.`)
  }
  lines.push(`   - Check tomorrow's shift schedule for gaps.`)
  return lines.join("\n")
}

// ─── 1.5 buildHighlights ───────────────────────────────────────────────────────

function buildHighlights(ctx: R6BackOfficeContext, metrics: any): string[] {
  const highlights: string[] = []
  highlights.push(`Today's revenue: Rs.${ctx.sales.todayRevenue.toLocaleString("en-IN")} (${ctx.sales.todayOrders} orders)`)
  highlights.push(`Khaata outstanding: Rs.${ctx.khaata.totalOutstanding.toLocaleString("en-IN")} (${ctx.khaata.customersWithDues} customers)`)
  const complianceDue = (metrics.compliance.itemsDueIn7Days || []).length
  highlights.push(`Compliance items due in 7 days: ${complianceDue}`)
  highlights.push(`Pending approvals: ${ctx.pendingApprovals.length} (R4: ${metrics.pendingApprovals.byRole.R4}, R5: ${metrics.pendingApprovals.byRole.R5}, R6: ${metrics.pendingApprovals.byRole.R6}, R7: ${metrics.pendingApprovals.byRole.R7})`)
  if (ctx.staff.noShows > 0) highlights.push(`Staff no-shows today: ${ctx.staff.noShows}`)
  if (ctx.inventory.lowStockCount > 0) highlights.push(`Low stock items: ${ctx.inventory.lowStockCount} (R4 will propose reorders)`)
  return highlights
}
