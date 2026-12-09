import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { getR7MonthlyROI, getR7ROITrend } from "@/lib/r7-assistant/roi-service"

// GET /api/v1/r7/roi
//
// Get R7's ROI metrics. Supports:
//   - ?month=YYYY-MM → get ROI for a specific month
//   - ?months=6 → get ROI trend for the last 6 months

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const monthParam = req.nextUrl.searchParams.get("month")
    const monthsParam = req.nextUrl.searchParams.get("months")

    if (monthsParam) {
      // Trend mode — return N months
      const months = Math.min(12, Math.max(1, parseInt(monthsParam, 10) || 6))
      const trend = await getR7ROITrend(ctx.tenantId, months)
      return NextResponse.json({ trend, months })
    }

    // Single month mode (defaults to current month)
    const roi = await getR7MonthlyROI(ctx.tenantId, monthParam || undefined)
    return NextResponse.json(roi)
  } catch (err: any) {
    console.error("[r7/roi] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
