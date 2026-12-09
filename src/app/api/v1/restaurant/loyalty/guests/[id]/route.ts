import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getGuestProfile,
  deriveFavoriteItems,
  computeVisitFrequency,
} from "@/lib/restaurant-erp/loyalty-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/loyalty/guests/[id] ──────────────────────────────
// Full profile + order history + favorite items + visit frequency.
// Query: ?refreshFavorites=true to re-derive favorites before returning.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const sp = req.nextUrl.searchParams
  if (sp.get("refreshFavorites") === "true") {
    await deriveFavoriteItems(ctx.tenant.id, id).catch(() => {})
  }

  const profile = await getGuestProfile(ctx.tenant.id, id)
  if (!profile.success) return errorResponse(profile.error, 404)

  const visitFreq = await computeVisitFrequency(ctx.tenant.id, id).catch(() => null)

  return json({ ...profile.data, visitFrequency: visitFreq?.data ?? null })
}
