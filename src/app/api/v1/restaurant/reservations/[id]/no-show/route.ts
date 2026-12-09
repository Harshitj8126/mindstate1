import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { markNoShow } from "@/lib/restaurant-erp/reservation-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/reservations/[id]/no-show
// PRD §4.2 — marks the reservation as no-show + releases the table + flags
// the guest for winback. Called by a scheduled job that runs 30 min after
// scheduledAt if status is still "confirmed" and the table hasn't been seated.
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

  const result = await markNoShow(ctx.tenant.id, id)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
