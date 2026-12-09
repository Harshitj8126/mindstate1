import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { completeReservation } from "@/lib/restaurant-erp/reservation-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/reservations/[id]/complete
// Transitions seated → completed. Marks the linked order as completed,
// transitions the table to "cleaning", and triggers the waitlist cascade
// (PRD §4.2) — top 2-3 matching waitlist entries are notified simultaneously.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const result = await completeReservation(ctx.tenant.id, id)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
