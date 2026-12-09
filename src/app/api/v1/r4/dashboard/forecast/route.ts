import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const url = new URL(req.url)
    const horizonDays = parseInt(url.searchParams.get("horizon") || "7") as 7 | 14 | 30
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 100)
    const forecasts = await db.r4StockForecast.findMany({
      where: { tenantId: ctx.tenantId, horizonDays },
      orderBy: { recommendedReorderQty: "desc" },
      take: limit,
    })
    return NextResponse.json({ forecasts, total: forecasts.length })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
