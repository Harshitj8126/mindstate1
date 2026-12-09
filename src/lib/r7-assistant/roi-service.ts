// src/lib/r7-assistant/roi-service.ts
//
// R7 Personal Assistant — Phase 6: ROI Service.
//
// Computes the monthly ROI for R7 — how much time + money R7 has saved the
// owner. Used by the dashboard's ROI sub-tab + the overview summary card.
//
// ─── Metrics (Step 3.2) ──────────────────────────────────────────────────
//   - timeSavedHours: estimated hours saved per action type. Action type →
//     minutes map: briefing=15, query=5, command=10, proactive_alert=20,
//     compliance=30, staff_reminder=10, document=15, voice_query=5.
//   - revenueGenerated: attributed revenue from actions (festival promo →
//     additional sales, winback → recovered customer LTV).
//   - costPrevented: stock-out prevented (saved lost sales), compliance
//     fine prevented (₹5,000 per filed-on-time compliance item), churn
//     prevented (recovered customer LTV).
//   - aiCost: sum of AiActionLog.metadata.aiCost for all R7 actions this
//     month.
//   - netROI: (timeSavedRupees + revenueGenerated + costPrevented) - aiCost
//
// Phase 6 Do Not #1: "Do NOT show ROI metrics that can't be backed by data.
// The ROI dashboard must show real numbers (from AiActionLog +
// R7BriefingHistory), not estimates. If a metric can't be computed, show
// 'Not yet available — needs more data.'"

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface R7ROI {
  month: string                    // "2026-10"
  timeSavedHours: number           // estimated hours saved
  timeSavedRupees: number           // timeSavedHours × 100 (₹100/hour)
  revenueGenerated: number         // attributed revenue from actions
  costPrevented: number             // attributed prevention value
  aiCost: number                    // LLM token cost
  netROI: number                    // timeSavedRupees + revenueGenerated + costPrevented - aiCost
  actionCount: number              // total actions this month
  actionBreakdown: Record<string, number>  // { briefing: 30, query: 12, command: 5, ... }
}

// ─── Constants ───────────────────────────────────────────────────────────────

const HOURLY_RATE_RUPEES = 100  // ₹100/hour for the owner's time
const COMPLIANCE_FINE_PREVENTED = 5000  // ₹5,000 per filed-on-time compliance item

const ACTION_TIME_MINUTES: Record<string, number> = {
  briefing_acknowledged: 15,
  query: 5,
  command: 10,
  proactive_alert: 20,
  alert_acted: 20,
  alert_ignored: 0,         // no time saved — the owner ignored it
  proposal_approved: 15,
  proposal_rejected: 5,
  voice_query: 5,
  staff_reminder_sent: 10,
  leave_request_received: 10,
  document_scan: 15,
  compliance_review: 30,
  staff_reminder: 10,
  document: 15,
  voice_response: 5,
}

// ─── 3.1 getR7MonthlyROI ────────────────────────────────────────────────────
//
// Computes the ROI for a specific month. The month is in "YYYY-MM" format.
// If month is not provided, defaults to the current month.

export async function getR7MonthlyROI(
  tenantId: string,
  month?: string,
): Promise<R7ROI> {
  // Default to current month
  const now = new Date()
  const monthStr = month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const [year, monthNum] = monthStr.split("-").map(Number)

  const startOfMonth = new Date(year, monthNum - 1, 1, 0, 0, 0, 0)
  const endOfMonth = new Date(year, monthNum, 1, 0, 0, 0, 0)

  // Load all R7 AiActionLog rows for this month
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId,
      roleId: "R7",
      createdAt: { gte: startOfMonth, lt: endOfMonth },
    },
    select: { actionType: true, reasoningTrace: true, result: true },
  }).catch(() => [])

  // ─── 1. Time saved (in hours) ────────────────────────────────────────────
  let totalMinutes = 0
  const actionBreakdown: Record<string, number> = {}
  for (const log of logs) {
    const minutes = ACTION_TIME_MINUTES[log.actionType] ?? 0
    totalMinutes += minutes
    actionBreakdown[log.actionType] = (actionBreakdown[log.actionType] || 0) + 1
  }
  const timeSavedHours = totalMinutes / 60
  const timeSavedRupees = timeSavedHours * HOURLY_RATE_RUPEES

  // ─── 2. Revenue generated ────────────────────────────────────────────────
  // Sum the `revenueAttributed` field from each log's reasoningTrace JSON
  let revenueGenerated = 0
  for (const log of logs) {
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      if (typeof trace.revenueAttributed === "number") {
        revenueGenerated += trace.revenueAttributed
      }
    } catch {}
  }

  // ─── 3. Cost prevented ──────────────────────────────────────────────────
  let costPrevented = 0
  // 3a. Compliance fines prevented — count filed-on-time compliance items this month
  const filedThisMonth = await db.r7ComplianceTracker.count({
    where: {
      tenantId,
      status: "filed",
      filedAt: { gte: startOfMonth, lt: endOfMonth },
    },
  }).catch(() => 0)
  costPrevented += filedThisMonth * COMPLIANCE_FINE_PREVENTED

  // 3b. Stock-out prevented (from logs with `costPrevented` in the trace)
  for (const log of logs) {
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      if (typeof trace.costPrevented === "number") {
        costPrevented += trace.costPrevented
      }
    } catch {}
  }

  // ─── 4. AI cost ────────────────────────────────────────────────────────
  // Sum the `aiCost` field from each log's reasoningTrace JSON
  let aiCost = 0
  for (const log of logs) {
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      if (typeof trace.aiCost === "number") {
        aiCost += trace.aiCost
      }
    } catch {}
  }

  // ─── 5. Net ROI ─────────────────────────────────────────────────────────
  const netROI = timeSavedRupees + revenueGenerated + costPrevented - aiCost

  return {
    month: monthStr,
    timeSavedHours,
    timeSavedRupees,
    revenueGenerated,
    costPrevented,
    aiCost,
    netROI,
    actionCount: logs.length,
    actionBreakdown,
  }
}

// ─── 3.2 getR7ROITrend ──────────────────────────────────────────────────────
//
// Returns the ROI for the last N months (default 6) for the bar chart.

export async function getR7ROITrend(
  tenantId: string,
  months: number = 6,
): Promise<R7ROI[]> {
  const now = new Date()
  const trend: R7ROI[] = []

  for (let i = months - 1; i >= 0; i--) {
    const monthDate = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const monthStr = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}`
    const roi = await getR7MonthlyROI(tenantId, monthStr)
    trend.push(roi)
  }

  return trend
}

// ─── Helper: format ROI for the dashboard summary card ─────────────────────

export function formatROISummary(roi: R7ROI): string {
  if (roi.netROI === 0 && roi.actionCount === 0) {
    return `Not yet available — needs more data.`
  }
  return `R7 saved you ₹${Math.round(roi.netROI).toLocaleString("en-IN")} this month (${roi.timeSavedHours.toFixed(1)} hours saved, ₹${Math.round(roi.revenueGenerated).toLocaleString("en-IN")} revenue, ₹${Math.round(roi.costPrevented).toLocaleString("en-IN")} prevented, ₹${Math.round(roi.aiCost).toLocaleString("en-IN")} AI cost).`
}
