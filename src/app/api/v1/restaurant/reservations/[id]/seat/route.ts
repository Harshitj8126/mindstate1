import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { seatReservation } from "@/lib/restaurant-erp/reservation-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const seatSchema = z.object({
  tableId: z.string().min(1, "tableId is required"),
})

// POST /api/v1/restaurant/reservations/[id]/seat
// Transitions confirmed → seated. Sets the table status to "occupied" and
// creates a RestOrder with channel=dine_in linked to the reservation (the
// order's items array starts empty — FoH adds items via the order API).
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

  const body = await req.json().catch(() => ({}))
  const parsed = seatSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await seatReservation(ctx.tenant.id, id, parsed.data.tableId)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 201)
}
