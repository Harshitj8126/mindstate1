import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/cash-flow/anomalies — cash-flow anomalies (last 7 days divergence)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    // Load recent cashflow anomaly events from AiActionLog
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000)
    const anomalies = await db.aiActionLog.findMany({
      where: {
        tenantId: ctx.tenantId,
        roleId: "R6",
        actionType: "event:cashflow.anomaly_detected",
        createdAt: { gte: sevenDaysAgo },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }).catch(() => [])

    // Also return the current forecast's anomaly flag
    const { getUnifiedCashFlowForecast } = await import("@/lib/r6-backoffice/cash-flow-monitor")
    const forecast = await getUnifiedCashFlowForecast(ctx.tenantId, 30).catch(() => null)

    return NextResponse.json({
      anomalies,
      currentAnomalyWarning: forecast?.anomalyWarning || false,
      currentDivergencePct: forecast?.divergencePct || 0,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
