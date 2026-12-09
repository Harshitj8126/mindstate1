import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTopSellingItems } from "@/lib/restaurant-erp/analytics-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/analytics/top-selling ──────────────────────────
// PRD §14.3 — top-selling + worst-selling items. Returns both lists in one
// response (top + worst).
// Query: ?branchId=&dateFrom=&dateTo=&by=revenue|margin|quantity&limit=10
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const byParam = sp.get("by")
  const by =
    byParam === "margin" ? "margin" : byParam === "quantity" ? "quantity" : "revenue"
  const result = await getTopSellingItems(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
    by,
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
