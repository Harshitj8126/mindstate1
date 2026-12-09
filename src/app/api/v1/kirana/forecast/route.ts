import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { forecastDemand } from "@/lib/kirana-demand-forecast"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// ─── GET /api/v1/kirana/forecast?productId=...&daysAhead=30 ──────────────────
//
// Phase 3 stub. Returns zero predicted demand + status="stub".
// The real implementation will pull 90 days of OrderEvent history for the
// product, compute a baseline daily mean, apply day-of-week + salary-day +
// festival + weather multipliers, detect trend via linear regression, and
// return { predictedDemand, confidence, trend }.
//
// The X-Phase: 3 header lets the client detect that this is a stub response.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const productId = req.nextUrl.searchParams.get("productId") || ""
  const daysAheadStr = req.nextUrl.searchParams.get("daysAhead") || "30"
  const daysAhead = Math.min(90, Math.max(1, Number(daysAheadStr) || 30))

  if (!productId) {
    return errorResponse("productId query parameter is required", 422)
  }
  if (!Number.isFinite(daysAhead)) {
    return errorResponse("daysAhead must be a number between 1 and 90", 422)
  }

  try {
    const forecast = await forecastDemand(ctx.tenant.id, productId, daysAhead)
    return json({ forecast, productId, daysAhead }, 200, { "X-Phase": "3" })
  } catch (err: any) {
    console.error("[kirana-forecast] failed:", err?.message)
    return errorResponse(`Failed to forecast demand: ${err?.message || "unknown"}`, 500)
  }
}
