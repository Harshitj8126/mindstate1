import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getBillAging } from "@/lib/kirana-bills"

// ─── GET /api/v1/kirana/bills/aging?asOf= ────────────────────────────────────
// Bucket outstanding supplier bills by overdue age (as of today / `asOf`):
//
//   - "Not Due"     → dueDate is null OR dueDate > today
//   - "Due Today"   → dueDate == today
//   - "1-30 Days"   → 1-30 days overdue
//   - "31-60 Days"  → 31-60 days overdue
//   - "60+ Days"    → more than 60 days overdue
//
// Only bills with outstandingAmount > 0 are included. Useful for cashflow
// forecasting and supplier follow-up prioritization.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const asOfStr = req.nextUrl.searchParams.get("asOf")
  let asOf: Date | undefined
  if (asOfStr) {
    asOf = new Date(asOfStr)
    if (isNaN(asOf.getTime())) return errorResponse("Invalid 'asOf' date", 422)
  }

  try {
    const result = await getBillAging(ctx.tenant.id, asOf)
    return json({
      asOf: result.asOf,
      buckets: result.buckets,
      totalOutstanding: result.totalOutstanding,
      totalCount: result.totalCount,
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute bill aging", 500)
  }
}
