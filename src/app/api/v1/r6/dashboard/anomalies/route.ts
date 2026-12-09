import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/dashboard/anomalies — anomaly summary for the dashboard
//
// Returns:
//   - openCount: count of open (unresolved) alerts
//   - byType: counts grouped by anomalyType
//   - bySeverity: counts grouped by severity
//   - recent: last 10 alerts (for the dashboard table)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000)

    const [openCount, recentAlerts, byTypeAgg, bySeverityAgg] = await Promise.all([
      db.r6AnomalyAlert.count({
        where: { tenantId: ctx.tenantId, resolution: null, detectedAt: { gte: sevenDaysAgo } },
      }).catch(() => 0),
      db.r6AnomalyAlert.findMany({
        where: { tenantId: ctx.tenantId, detectedAt: { gte: sevenDaysAgo } },
        orderBy: { detectedAt: "desc" },
        take: 10,
      }).catch(() => []),
      db.r6AnomalyAlert.groupBy({
        by: ["anomalyType"],
        where: { tenantId: ctx.tenantId, detectedAt: { gte: sevenDaysAgo } },
        _count: { anomalyType: true },
      }).catch(() => []),
      db.r6AnomalyAlert.groupBy({
        by: ["severity"],
        where: { tenantId: ctx.tenantId, detectedAt: { gte: sevenDaysAgo } },
        _count: { severity: true },
      }).catch(() => []),
    ])

    const byType: Record<string, number> = {}
    for (const g of byTypeAgg as any[]) {
      byType[g.anomalyType] = g._count?.anomalyType || 0
    }

    const bySeverity: Record<string, number> = {}
    for (const g of bySeverityAgg as any[]) {
      bySeverity[g.severity] = g._count?.severity || 0
    }

    return NextResponse.json({
      openCount,
      byType,
      bySeverity,
      recent: recentAlerts,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
