import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { buildDateFilter, getSalesReport, type DatePreset } from "@/lib/kirana-reports"

// ─── GET /api/v1/kirana/reports/sales?preset=&from=&to=&paymentMode=&paymentStatus= ─
// Sales report for a date range. Either:
//   - `preset` (today|yesterday|this_week|last_week|this_month|last_month|
//               this_quarter|financial_year|custom)
//   - or `from` + `to` (ISO 8601 strings)
// Optional: paymentMode, paymentStatus filters.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const presetStr = params.get("preset")
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const paymentMode = params.get("paymentMode") || undefined
  const paymentStatus = params.get("paymentStatus") || undefined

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
    // Default to today
    const range = buildDateFilter("today")
    from = range.from
    to = range.to
  }

  try {
    const report = await getSalesReport(ctx.tenant.id, {
      from,
      to,
      paymentMode,
      paymentStatus,
    })
    return json({ report, range: { from, to } })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate sales report", 500)
  }
}
