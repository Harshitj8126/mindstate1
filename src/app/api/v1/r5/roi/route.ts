import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { getR5MonthlyROI, getR5ROITrend, formatR5ROISummary } from "@/lib/r5-marketer/roi-service"

export const runtime = "nodejs"

// GET /api/v1/r5/roi — get R5's marketing ROI metrics
//
// Query params:
//   - month: "YYYY-MM" (defaults to current month)
//   - trend: "true" to get the 6-month trend (defaults to false — returns the current month only)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const month = url.searchParams.get("month") || undefined
    const trend = url.searchParams.get("trend") === "true"

    if (trend) {
      const trendData = await getR5ROITrend(ctx.tenantId, 6)
      return NextResponse.json({
        trend: trendData,
        currentMonth: trendData[trendData.length - 1],
        summary: formatR5ROISummary(trendData[trendData.length - 1]),
      })
    }

    const roi = await getR5MonthlyROI(ctx.tenantId, month)
    return NextResponse.json({
      roi,
      summary: formatR5ROISummary(roi),
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
