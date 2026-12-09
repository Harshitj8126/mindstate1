import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getWastageReport } from "@/lib/restaurant-erp/analytics-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/analytics/wastage ───────────────────────────────
// PRD §14.3 + §8.3 — wastage report.
// Query: ?branchId=&dateFrom=&dateTo=&groupBy=ingredient|reason
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const groupByParam = sp.get("groupBy")
  const groupBy =
    groupByParam === "reason" ? "reason" : groupByParam === "ingredient" ? "ingredient" : "ingredient"
  const result = await getWastageReport(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
    groupBy,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
