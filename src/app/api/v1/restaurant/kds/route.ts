import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { getKdsQueue, type KdsStation, type KdsTicketStatus } from "@/lib/restaurant-erp/kds-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/restaurant/kds
// Query params: branchId, brandId, station, status, includeRecalled
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await getKdsQueue(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    brandId: sp.get("brandId") || undefined,
    station: (sp.get("station") as KdsStation) || undefined,
    status: (sp.get("status") as KdsTicketStatus) || undefined,
    includeRecalled: sp.get("includeRecalled") === "true",
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ queue: result.data, count: result.data.length })
}
