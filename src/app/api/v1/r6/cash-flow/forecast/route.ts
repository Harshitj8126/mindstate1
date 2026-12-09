import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/r6/cash-flow/forecast — unified cash-flow forecast (next 30 days)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const days = Math.min(parseInt(url.searchParams.get("days") || "30"), 90)

    const { getUnifiedCashFlowForecast } = await import("@/lib/r6-backoffice/cash-flow-monitor")
    const forecast = await getUnifiedCashFlowForecast(ctx.tenantId, days)

    return NextResponse.json({ forecast })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
