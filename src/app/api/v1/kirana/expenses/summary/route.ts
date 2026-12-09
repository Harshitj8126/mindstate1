import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getExpenseSummary } from "@/lib/kirana-expenses"

// ─── GET /api/v1/kirana/expenses/summary?from=&to= ───────────────────────────
// Aggregate expenses over a date range. Returns:
//   - totalExpenses: sum of all expense amounts in the range
//   - count: number of expense rows
//   - byCategory: total + count per category (null category → "Uncategorized")
//   - byPaymentMode: total + count per payment mode
//
// Both `from` and `to` are required (use the dashboard's date range).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const fromStr = params.get("from")
  const toStr = params.get("to")

  if (!fromStr || !toStr) {
    return errorResponse("Both 'from' and 'to' query params are required", 400)
  }
  const from = new Date(fromStr)
  const to = new Date(toStr)
  if (isNaN(from.getTime())) return errorResponse("Invalid 'from' date", 422)
  if (isNaN(to.getTime())) return errorResponse("Invalid 'to' date", 422)
  if (from > to) {
    return errorResponse("'from' must be earlier than or equal to 'to'", 422)
  }

  try {
    const summary = await getExpenseSummary(ctx.tenant.id, { from, to })
    return json({ ...summary, from, to })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute expense summary", 500)
  }
}
