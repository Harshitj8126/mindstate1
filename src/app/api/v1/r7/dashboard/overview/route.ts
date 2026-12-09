import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getR7MonthlyROI } from "@/lib/r7-assistant/roi-service"

// GET /api/v1/r7/dashboard/overview
//
// Returns the 6 summary cards for the R7 dashboard's Overview sub-tab.

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const now = new Date()
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

    // Check if R7 is active
    const r7Active = await db.aiEmployeeRoleConfig.findFirst({
      where: { tenantId: ctx.tenantId, roleId: "R7", isActive: true },
      select: { id: true },
    }).catch(() => null)

    if (!r7Active) {
      return NextResponse.json({
        r7Active: false,
        message: "R7 Personal Assistant is not active. Subscribe to R7 (₹1,999/mo) to get your AI Chief of Staff.",
      })
    }

    // 1. Briefings sent this month
    const briefingsSent = await db.r7BriefingHistory.count({
      where: { tenantId: ctx.tenantId, briefingDate: { gte: startOfMonth } },
    }).catch(() => 0)

    // 2. Actions taken this month
    const actionsTaken = await db.aiActionLog.count({
      where: { tenantId: ctx.tenantId, roleId: "R7", createdAt: { gte: startOfMonth } },
    }).catch(() => 0)

    // 3. ROI this month
    const roi = await getR7MonthlyROI(ctx.tenantId)

    // 4. Pending alerts (proactive_alert with no response — approximate: count today's proactive_alerts)
    const startOfDay = new Date(now)
    startOfDay.setHours(0, 0, 0, 0)
    const pendingAlerts = await db.aiActionLog.count({
      where: {
        tenantId: ctx.tenantId,
        roleId: "R7",
        actionType: "proactive_alert",
        createdAt: { gte: startOfDay },
      },
    }).catch(() => 0)

    // 5. Compliance due within 7 days
    const complianceDue = await db.r7ComplianceTracker.count({
      where: {
        tenantId: ctx.tenantId,
        status: "pending",
        dueDate: { lte: sevenDaysFromNow, gte: now },
      },
    }).catch(() => 0)

    // 6. Active hours — the owner's peak activity time
    const prefs = await db.r7OwnerPreferences.findUnique({
      where: { tenantId: ctx.tenantId },
      select: { activeHoursJson: true },
    }).catch(() => null)
    let activeHours: any = { morning: 0.25, afternoon: 0.25, evening: 0.25, night: 0.25 }
    let peakActivity = "morning"
    if (prefs?.activeHoursJson) {
      try {
        activeHours = JSON.parse(prefs.activeHoursJson)
        const buckets = ["morning", "afternoon", "evening", "night"] as const
        let max = 0
        for (const bucket of buckets) {
          if (typeof activeHours[bucket] === "number" && activeHours[bucket] > max) {
            max = activeHours[bucket]
            peakActivity = bucket
          }
        }
      } catch {}
    }

    return NextResponse.json({
      r7Active: true,
      briefingsSent,
      actionsTaken,
      roi: roi.netROI,
      pendingAlerts,
      complianceDue,
      activeHours,
      peakActivity,
    })
  } catch (err: any) {
    console.error("[r7/dashboard/overview] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
