import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { cancelReservation } from "@/lib/restaurant-erp/reservation-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const cancelSchema = z.object({
  reason: z.string().min(1, "Cancellation reason is required"),
})

// POST /api/v1/restaurant/reservations/[id]/cancel
// Cancels + releases the table soft-lock. Applies the cancellation fee
// (logged in notes JSON) if cancelled inside the 2-hour policy window.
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
  const parsed = cancelSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await cancelReservation(ctx.tenant.id, id, parsed.data.reason)
  if (!result.success) return errorResponse(result.error, 400)

  // Phase F6 gap-fix: emit booking.cancelled event for AI Employee triggers
  try {
    const { eventBus } = await import("@/lib/ai-employee-event-bus")
    eventBus.emit("booking.cancelled", {
      tenantId: ctx.tenant.id,
      appointmentId: id,
      source: "restaurant_reservation",
      reason: parsed.data.reason,
    })
  } catch { /* best-effort */ }

  return json(result.data)
}
