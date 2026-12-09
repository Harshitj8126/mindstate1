import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { addLoyaltyPoints } from "@/lib/restaurant-erp/loyalty-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/restaurant/loyalty/guests/[id]/add-points ──────────────────
// Body: { points: positive integer }
// Adds points, recomputes tier (bronze → silver at 1000 pts, gold at 5000,
// platinum at 10000).
const addPointsSchema = z.object({
  points: z.number().int().positive("points must be a positive integer"),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = addPointsSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await addLoyaltyPoints(ctx.tenant.id, id, parsed.data.points)
  if (!result.success) return errorResponse(result.error, 404)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_loyalty_points_added",
    properties: {
      guestId: id,
      points: parsed.data.points,
      newBalance: result.data.guest.loyaltyPoints,
      tierChanged: result.data.tierChanged,
      newTier: result.data.newTier,
    },
  }).catch(() => {})

  return json(result.data)
}
