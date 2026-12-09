import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const url = new URL(req.url)
    const trend = url.searchParams.get("trend") === "true"
    const { getR4MonthlyROI, getR4ROITrend, formatR4ROISummary } = await import("@/lib/r4-inventory/roi-service")
    if (trend) {
      const trendData = await getR4ROITrend(ctx.tenantId, 6)
      return NextResponse.json({ trend: trendData, currentMonth: trendData[trendData.length-1], summary: formatR4ROISummary(trendData[trendData.length-1]) })
    }
    const month = url.searchParams.get("month") || undefined
    const roi = await getR4MonthlyROI(ctx.tenantId, month)
    return NextResponse.json({ roi, summary: formatR4ROISummary(roi) })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
