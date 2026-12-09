import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGuestByPhone } from "@/lib/restaurant-erp/loyalty-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/loyalty/guests/by-phone?phone=... ────────────────
// Lookup a guest by phone (the primary identifier — PRD §12.1).
// Returns 404 if no guest with that phone exists.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const phone = req.nextUrl.searchParams.get("phone")
  if (!phone) {
    return errorResponse("?phone= query parameter is required", 422)
  }

  const result = await getGuestByPhone(ctx.tenant.id, phone)
  if (!result.success) return errorResponse(result.error, 404)
  return json(result.data)
}
