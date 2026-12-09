import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/reports/[id] — single InsightReport row with full content + metrics

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const report = await db.insightReport.findUnique({
      where: { id: params.id },
    })

    if (!report || report.tenantId !== ctx.tenantId) {
      return NextResponse.json({ error: "Report not found" }, { status: 404 })
    }

    // Parse the metrics JSON for the response
    let metrics: any = null
    try {
      metrics = report.metrics ? JSON.parse(report.metrics) : null
    } catch {}

    let highlights: string[] = []
    try {
      highlights = report.highlights ? JSON.parse(report.highlights) : []
    } catch {}

    return NextResponse.json({
      report: {
        ...report,
        metrics,
        highlights,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
