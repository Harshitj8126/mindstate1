import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getChannelProfitability } from "@/lib/restaurant-erp/analytics-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/analytics/channel-profitability ────────────────
// PRD §14.2 — Channel profitability (the number that actually changes
// decisions). Query: ?dateFrom=&dateTo=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await getChannelProfitability(ctx.tenant.id, {
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
