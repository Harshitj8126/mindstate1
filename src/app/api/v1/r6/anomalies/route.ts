import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/anomalies — list R6 anomaly alerts (last 7 days)
//
// Query params:
//   - anomalyType: filter by anomaly type (revenue|expense|supplier_price_hike|stock_discrepancy|khaata_spike|cashflow_divergence|refund_cluster_per_staff)
//   - severity: filter by severity (high|medium|low)
//   - routedToAgent: filter by routed agent (R1|R4|R5|R7)
//   - resolution: filter by resolution (acknowledged|false_positive|resolved|null)
//   - limit: max results (default 20, max 100)
//   - offset: pagination offset

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const anomalyType = url.searchParams.get("anomalyType") || undefined
    const severity = url.searchParams.get("severity") || undefined
    const routedToAgent = url.searchParams.get("routedToAgent") || undefined
    const resolution = url.searchParams.get("resolution") || undefined
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 100)
    const offset = parseInt(url.searchParams.get("offset") || "0")

    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000)

    const where: any = {
      tenantId: ctx.tenantId,
      detectedAt: { gte: sevenDaysAgo },
    }
    if (anomalyType) where.anomalyType = anomalyType
    if (severity) where.severity = severity
    if (routedToAgent) where.routedToAgent = routedToAgent
    if (resolution) {
      if (resolution === "null") {
        where.resolution = null
      } else {
        where.resolution = resolution
      }
    }

    const alerts = await db.r6AnomalyAlert.findMany({
      where,
      orderBy: { detectedAt: "desc" },
      take: limit,
      skip: offset,
    })

    const total = await db.r6AnomalyAlert.count({ where })

    // Summary counts
    const openCount = await db.r6AnomalyAlert.count({
      where: { tenantId: ctx.tenantId, resolution: null, detectedAt: { gte: sevenDaysAgo } },
    })

    return NextResponse.json({
      alerts,
      total,
      openCount,
      limit,
      offset,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
