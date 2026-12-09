import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  customerName: z.string().min(1).optional(),
  customerPhone: z.string().min(6).optional(),
  customerEmail: z.string().email().optional().nullable(),
  customerId: z.string().optional().nullable(),
  serviceId: z.string().min(1).optional(),
  stylistId: z.string().optional().nullable(),
  scheduledAt: z.string().optional(),
  duration: z.number().int().min(5).optional(),
  status: z.enum(["booked", "confirmed", "completed", "cancelled", "no-show"]).optional(),
  price: z.number().min(0).optional(),
  notes: z.string().optional().nullable(),
  source: z.enum(["ai", "phone", "walk-in", "website", "website_widget"]).optional(),
  conversationId: z.string().optional().nullable(),
  // Cancellation flow (Tangible-style)
  cancelledReason: z.string().optional().nullable(),
  // Payment (orthogonal to status)
  paymentStatus: z.enum(["pending", "paid", "partial", "free"]).optional(),
  paymentMode: z.enum(["cash", "upi", "card"]).optional(),
  paidAmount: z.number().min(0).optional(),
})

// ─── GET /api/v1/salon/appointments/[id] ──────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const appointment = await db.salonAppointment.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      service: { select: { id: true, name: true, category: true, duration: true, price: true } },
      stylist: { select: { id: true, name: true, rating: true, specialties: true, color: true } },
      customer: true,
      appointmentServices: { include: { service: { select: { id: true, name: true, category: true, duration: true, price: true } }, stylist: { select: { id: true, name: true } } } },
      notes_log: { orderBy: { createdAt: "desc" }, take: 50 },
    },
  })
  if (!appointment) return errorResponse("Appointment not found", 404)

  return json({ appointment })
}

// ─── PATCH /api/v1/salon/appointments/[id] ────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.salonAppointment.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { service: true },
  })
  if (!existing) return errorResponse("Appointment not found", 404)

  // ─── Cancellation flow (Tangible-style) ──────────────────────────────────
  // If status is being set to "cancelled", use the dedicated cancelAppointment
  // service so we capture cancelledAt + cancelledReason + fire owner notification.
  if (parsed.data.status === "cancelled" && existing.status !== "cancelled") {
    const { cancelAppointment } = await import("@/lib/salon-scheduling")
    const { sendOwnerNotification } = await import("@/lib/salon-notifications")
    const result = await cancelAppointment(ctx.tenant.id, id, parsed.data.cancelledReason || undefined)
    if (!result.success) return errorResponse(result.error || "Failed to cancel", 400)
    sendOwnerNotification(ctx.tenant.id, "cancel", id).catch(() => {})

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "salon_appointment_cancelled",
      properties: { appointmentId: id, reason: parsed.data.cancelledReason || null },
    })
    const updated = await db.salonAppointment.findUnique({
      where: { id },
      include: {
        service: { select: { id: true, name: true, category: true, duration: true, price: true } },
        stylist: { select: { id: true, name: true, rating: true } },
      },
    })
    return json({ appointment: updated })
  }

  // ─── Restore cancelled → booked (re-checks conflicts) ─────────────────────
  if (parsed.data.status === "booked" && existing.status === "cancelled") {
    const { restoreAppointment } = await import("@/lib/salon-scheduling")
    const result = await restoreAppointment(ctx.tenant.id, id)
    if (!result.success) {
      if (result.conflicts) return json({ error: "Slot conflict on restore", conflicts: result.conflicts }, 409)
      return errorResponse(result.error || "Failed to restore", 400)
    }
    const updated = await db.salonAppointment.findUnique({
      where: { id },
      include: {
        service: { select: { id: true, name: true, category: true, duration: true, price: true } },
        stylist: { select: { id: true, name: true, rating: true } },
      },
    })
    return json({ appointment: updated })
  }

  // ─── Complete appointment (mark as completed + thankyou notification) ────
  if (parsed.data.status === "completed" && existing.status !== "completed") {
    parsed.data.completedAt = new Date() as any
    // Update customer stats
    if (existing.customerId) {
      await db.salonCustomer.update({
        where: { id: existing.customerId },
        data: {
          lastVisitAt: new Date(),
          totalVisits: { increment: 1 },
          lifetimeValue: { increment: parsed.data.paidAmount || existing.price },
        },
      }).catch(() => {})
    }
    // Trigger thankyou notification (will be picked up by cron sweep)
  }

  // Validate service switch
  if (parsed.data.serviceId && parsed.data.serviceId !== existing.serviceId) {
    const service = await db.salonService.findFirst({
      where: { id: parsed.data.serviceId, tenantId: ctx.tenant.id },
    })
    if (!service) return errorResponse("Service not found in this tenant", 404)
  }

  // Validate stylist switch (allow null = unassign)
  if (parsed.data.stylistId !== undefined && parsed.data.stylistId) {
    const stylist = await db.salonStylist.findFirst({
      where: { id: parsed.data.stylistId, tenantId: ctx.tenant.id },
    })
    if (!stylist) return errorResponse("Stylist not found in this tenant", 404)
  }

  const { scheduledAt, notes, conversationId, stylistId, cancelledReason, completedAt, ...rest } = parsed.data
  const data: any = { ...rest }
  if (scheduledAt !== undefined) data.scheduledAt = new Date(scheduledAt)
  if (notes !== undefined) data.notes = notes || null
  if (conversationId !== undefined) data.conversationId = conversationId || null
  if (stylistId !== undefined) data.stylistId = stylistId || null
  if (completedAt !== undefined) data.completedAt = completedAt
  // Recompute endsAt if scheduledAt or duration changes
  if (scheduledAt !== undefined || data.duration !== undefined) {
    const newStart = data.scheduledAt || existing.scheduledAt
    const newDuration = data.duration || existing.duration
    data.endsAt = new Date(newStart.getTime() + newDuration * 60000)
  }

  const appointment = await db.salonAppointment.update({
    where: { id },
    data,
    include: {
      service: { select: { id: true, name: true, category: true, duration: true, price: true } },
      stylist: { select: { id: true, name: true, rating: true, color: true } },
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_appointment_updated",
    properties: {
      appointmentId: id,
      prevStatus: existing.status,
      newStatus: parsed.data.status || existing.status,
    },
  })
  return json({ appointment })
}

// ─── DELETE /api/v1/salon/appointments/[id] ───────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const existing = await db.salonAppointment.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Appointment not found", 404)

  await db.salonAppointment.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_appointment_deleted",
    properties: { appointmentId: id, customerName: existing.customerName },
  })
  return json({ success: true })
}
