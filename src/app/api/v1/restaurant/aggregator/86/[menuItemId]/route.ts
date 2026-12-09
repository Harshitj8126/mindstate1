import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { markItemUnavailableEverywhere } from "@/lib/restaurant-erp/aggregator-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/aggregator/86/[menuItemId] ─────────────────────
// PRD §9.2 86-management — mark a menu item unavailable across ALL channels
// (own site + chatbot + every connected aggregator) simultaneously.
export async function POST(
  req: NextRequest,
  ctxUrl: { params: Promise<{ menuItemId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { menuItemId } = await ctxUrl.params
  const result = await markItemUnavailableEverywhere(ctx.tenant.id, menuItemId)
  if (!result.success) {
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
