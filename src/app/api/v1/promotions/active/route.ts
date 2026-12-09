// Active promotions for storefront display
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPromotions } from "@/lib/promo-service"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const result = await listPromotions(ctx.tenant.id, { isActive: true, scope: "storefront" }, { limit: 100, offset: 0 })
  return json(result)
}
