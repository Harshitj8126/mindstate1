import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const bodySchema = z.object({ reason: z.string().min(1, "Cancellation reason is required") })

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const booking = await svc.cancelBooking(ctx.tenant.id, id, parsed.data.reason)

    // Phase F6 gap-fix: emit booking.cancelled event for AI Employee triggers
    try {
      const { eventBus } = await import("@/lib/ai-employee-event-bus")
      eventBus.emit("booking.cancelled", {
        tenantId: ctx.tenant.id,
        appointmentId: id,
        source: "auto_service_booking",
        reason: parsed.data.reason,
      })
    } catch { /* best-effort */ }

    return json({ booking })
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
