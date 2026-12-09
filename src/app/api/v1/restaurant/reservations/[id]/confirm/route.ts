import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { confirmReservation } from "@/lib/restaurant-erp/reservation-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/reservations/[id]/confirm
// Transitions pending → confirmed. Sends a WhatsApp confirmation (dev-mode =
// log) and schedules reminders 2h + 30min before scheduledAt.
// Returns 409 "Table hold expired" if the soft-lock has expired.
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

  const result = await confirmReservation(ctx.tenant.id, id)
  if (!result.success) {
    if (result.error.includes("Table hold expired")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data)
}
