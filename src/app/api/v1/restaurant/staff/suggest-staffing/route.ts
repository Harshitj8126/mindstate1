import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { suggestStaffing } from "@/lib/restaurant-erp/staff-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/staff/suggest-staffing?date=YYYY-MM-DD&branchId= ──
// PRD §11.3 — demand-based staffing. Returns a SUGGESTED shift schedule (not
// auto-created — Approval-Gated per the AI Employee Authority Matrix).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const dateStr = sp.get("date")
  if (!dateStr) {
    return errorResponse("date query parameter is required (YYYY-MM-DD)", 422)
  }
  const date = new Date(dateStr)
  if (Number.isNaN(date.getTime())) {
    return errorResponse("Invalid date — expected YYYY-MM-DD", 422)
  }

  const result = await suggestStaffing(ctx.tenant.id, {
    date,
    branchId: sp.get("branchId") || undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
