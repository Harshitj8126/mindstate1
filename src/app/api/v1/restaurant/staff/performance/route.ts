import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getStaffPerformance } from "@/lib/restaurant-erp/staff-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/staff/performance ────────────────────────────────
// PRD §14.3 — per-staff performance grouped by staffName. Returns total
// shifts, total hours, total tips, revenue per server (linked via
// RestStaffTip.orderId → RestOrder), average table turn time, orders served.
//
// Query: ?branchId=&dateFrom=&dateTo=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await getStaffPerformance(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
