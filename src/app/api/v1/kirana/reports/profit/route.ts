import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { buildDateFilter, getProfitReport, type DatePreset } from "@/lib/kirana-reports"

// ─── GET /api/v1/kirana/reports/profit?preset=&from=&to= ──────────────────────
// Profit report. Computes totalRevenue, totalCost, grossProfit, profitMargin %
// and top-profit items (sorted by absolute profit).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const presetStr = params.get("preset")
  const fromStr = params.get("from")
  const toStr = params.get("to")

  let from: Date
  let to: Date

  if (presetStr) {
    try {
      const range = buildDateFilter(presetStr as DatePreset)
      from = range.from
      to = range.to
    } catch (err: any) {
      return errorResponse(err?.message || "Invalid preset", 422)
    }
  } else if (fromStr && toStr) {
    from = new Date(fromStr)
    to = new Date(toStr)
    if (isNaN(from.getTime()) || isNaN(to.getTime())) {
      return errorResponse("Invalid 'from' or 'to' date", 422)
    }
  } else {
    const range = buildDateFilter("this_month")
    from = range.from
    to = range.to
  }

  try {
    const report = await getProfitReport(ctx.tenant.id, { from, to })
    return json({ report, range: { from, to } })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate profit report", 500)
  }
}
