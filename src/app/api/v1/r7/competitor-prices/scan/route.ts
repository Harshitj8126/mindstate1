import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { scanCompetitorPrices } from "@/lib/r7-assistant/competitor-monitor"

// POST /api/v1/r7/competitor-prices/scan
//
// Trigger a competitor price scan immediately (not waiting for the weekly cron).
// Phase 5 Do Not #4: competitor price data is for the owner's eyes only.

export const runtime = "nodejs"
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await scanCompetitorPrices(ctx.tenantId)
    return NextResponse.json({
      ok: true,
      productsChecked: result.productsChecked,
      alerts: result.alerts.length,
      errors: result.errors,
    })
  } catch (err: any) {
    console.error("[r7/competitor-prices/scan] POST failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
