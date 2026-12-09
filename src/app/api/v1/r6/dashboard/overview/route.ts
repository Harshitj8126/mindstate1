import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/dashboard/overview — 6 summary cards
//
// Returns:
//   1. Reports Generated (month) — count of InsightReport rows with reportType="daily" this month
//   2. Reminders Sent (month) — count of AiActionProposal rows with roleId="R6" + proposalType="reminder" + status="executed" this month
//   3. Pending Proposals — count of AiActionProposal rows with roleId="R6" + status="pending"
//   4. Recent Anomalies — count of open R6AnomalyAlert rows (Phase 3 model — returns 0 for Phase 1B)
//   5. Compliance Items Due (next 7 days) — count of R7ComplianceTracker rows due in 7 days + not filed
//   6. (Phase 5 will add: Overdue Collected + Compliance Penalty Avoided from R6BackOfficePerformance)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const sevenDaysFromNow = new Date(now.getTime() + 7 * 86400000)

    const [reportsGenerated, remindersSent, pendingProposals, recentAnomalies, complianceItemsDue] = await Promise.all([
      db.insightReport.count({
        where: { tenantId: ctx.tenantId, reportType: "daily", createdAt: { gte: monthStart } },
      }).catch(() => 0),
      db.aiActionProposal.count({
        where: {
          tenantId: ctx.tenantId, roleId: "R6", proposalType: "reminder",
          status: "executed", executedAt: { gte: monthStart },
        },
      }).catch(() => 0),
      db.aiActionProposal.count({
        where: { tenantId: ctx.tenantId, roleId: "R6", status: "pending" },
      }).catch(() => 0),
      // Phase 3 will add R6AnomalyAlert model — returns 0 for Phase 1B
      Promise.resolve(0),
      db.r7ComplianceTracker.count({
        where: {
          tenantId: ctx.tenantId, status: "pending",
          dueDate: { lte: sevenDaysFromNow },
        },
      }).catch(() => 0),
    ])

    return NextResponse.json({
      reportsGenerated,
      remindersSent,
      pendingProposals,
      recentAnomalies,
      complianceItemsDue,
      // Phase 5 will add from R6BackOfficePerformance:
      // overdueCollected: 0,
      // compliancePenaltyAvoided: 0,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
