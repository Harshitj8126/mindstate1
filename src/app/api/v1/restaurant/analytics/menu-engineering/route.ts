import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getMenuEngineeringMatrix } from "@/lib/restaurant-erp/analytics-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/analytics/menu-engineering ─────────────────────
// PRD §5.2 — Menu Engineering Matrix. Query: ?branchId=&dateFrom=&dateTo=
// Side effect: persists menuQuadrant + popularityRank on each menu item.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await getMenuEngineeringMatrix(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    brandId: sp.get("brandId") || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_menu_engineering_computed",
    properties: { itemCount: result.data.matrix.length },
  }).catch(() => {})

  return json(result.data)
}
