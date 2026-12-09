import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { cancelBooking } from "@/lib/clinic/booking-service"
export const runtime = "nodejs"

const schema = z.object({
  reason: z.string().default("Patient cancelled"),
  cancelledBy: z.enum(["patient", "clinic", "system", "doctor_leave"]).default("patient"),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { body = {} }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await cancelBooking(id, parsed.data.reason, parsed.data.cancelledBy)

    // Phase F6 gap-fix: emit booking.cancelled event for AI Employee triggers
    try {
      const { eventBus } = await import("@/lib/ai-employee-event-bus")
      eventBus.emit("booking.cancelled", {
        tenantId: result.tenantId || "",
        appointmentId: id,
        source: "clinic_appointment",
        reason: parsed.data.reason,
      })
    } catch { /* best-effort */ }

    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to cancel appointment", 422)
  }
}
