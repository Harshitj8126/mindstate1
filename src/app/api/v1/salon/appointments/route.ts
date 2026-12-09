import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"

// ─── GET /api/v1/salon/appointments ────────────────────────────────────────
// List appointments with filters: status, serviceId, stylistId, source, search,
// from/to date range. Returns status breakdown + revenue.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "salon")) {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const serviceId = req.nextUrl.searchParams.get("serviceId")
  const stylistId = req.nextUrl.searchParams.get("stylistId")
  const source = req.nextUrl.searchParams.get("source")
  const search = req.nextUrl.searchParams.get("search")
  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (serviceId) where.serviceId = serviceId
  if (stylistId) where.stylistId = stylistId
  if (source) where.source = source
  if (from || to) {
    where.scheduledAt = {}
    if (from) where.scheduledAt.gte = new Date(from)
    if (to) where.scheduledAt.lte = new Date(to)
  }
  if (search) {
    where.OR = [
      { customerName: { contains: search } },
      { customerPhone: { contains: search } },
      { notes: { contains: search } },
      { service: { name: { contains: search } } },
      { stylist: { name: { contains: search } } },
    ]
  }

  const [appointments, total, byStatus, bySource, revenueAgg] = await Promise.all([
    db.salonAppointment.findMany({
      where,
      orderBy: { scheduledAt: "desc" },
      include: {
        service: { select: { id: true, name: true, category: true, duration: true, price: true } },
        stylist: { select: { id: true, name: true, rating: true } },
      },
    }),
    db.salonAppointment.count({ where }),
    db.salonAppointment.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.salonAppointment.groupBy({ by: ["source"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.salonAppointment.aggregate({
      where: { tenantId: ctx.tenant.id, status: "completed" },
      _sum: { price: true },
    }),
  ])

  return json({
    appointments,
    total,
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    bySource: bySource.reduce((acc, s) => ({ ...acc, [s.source]: s._count }), {}),
    revenue: {
      completed: revenueAgg._sum.price || 0,
    },
  })
}

// ─── POST /api/v1/salon/appointments ──────────────────────────────────────
const appointmentSchema = z.object({
  customerName: z.string().min(1, "Customer name is required"),
  customerPhone: z.string().min(6, "Valid customer phone is required"),
  customerEmail: z.string().email().optional(),
  customerId: z.string().optional(),
  serviceId: z.string().min(1, "Service is required"),
  stylistId: z.string().optional().nullable(),
  scheduledAt: z.string().min(1, "Scheduled date/time is required"),
  notes: z.string().optional().nullable(),
  source: z.enum(["ai", "ai_whatsapp", "ai_instagram", "ai_website", "phone", "walk-in", "walk_in", "website", "website_widget", "front_desk"]).optional(),
  conversationId: z.string().optional().nullable(),
  // Conflict override (owner override)
  allowConflict: z.boolean().optional(),
  // Multi-service support
  additionalServices: z.array(z.object({
    serviceId: z.string(),
    stylistId: z.string().optional().nullable(),
  })).optional(),
  // Payment
  paymentStatus: z.enum(["pending", "paid", "partial", "free"]).optional(),
  paymentMode: z.enum(["cash", "upi", "card"]).optional(),
  paidAmount: z.number().min(0).optional(),
  // Honeypot (Tangible-style anti-bot) — if filled, silently reject
  website_url: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "salon")) {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = appointmentSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Honeypot: silently reject if filled (Tangible anti-bot)
  if (parsed.data.website_url) {
    return json({ appointment: { id: "spam-detected" } }, 201) // pretend success
  }

  // Use the new bookAppointment service (conflict check + identifier gen + customer auto-create)
  const { bookAppointment } = await import("@/lib/salon-scheduling")
  const result = await bookAppointment({
    tenantId: ctx.tenant.id,
    customerName: parsed.data.customerName,
    customerPhone: parsed.data.customerPhone,
    customerEmail: parsed.data.customerEmail,
    customerId: parsed.data.customerId,
    serviceId: parsed.data.serviceId,
    stylistId: parsed.data.stylistId || undefined,
    scheduledAt: new Date(parsed.data.scheduledAt),
    notes: parsed.data.notes || undefined,
    source: parsed.data.source,
    conversationId: parsed.data.conversationId || undefined,
    allowConflict: parsed.data.allowConflict,
    additionalServices: parsed.data.additionalServices,
    paymentStatus: parsed.data.paymentStatus,
    paymentMode: parsed.data.paymentMode,
    paidAmount: parsed.data.paidAmount,
  })

  if (!result.success) {
    // Return 409 with conflicts list so the UI can show actionable error
    if (result.conflicts) {
      return json({ error: "Slot conflict", conflicts: result.conflicts }, 409)
    }
    return errorResponse(result.error || "Failed to book appointment", 400)
  }

  // Fire-and-forget: send booking confirmation to customer + owner notification
  const { sendBookingConfirmation, sendOwnerNotification } = await import("@/lib/salon-notifications")
  sendBookingConfirmation(result.appointment.id).catch((e) => console.error("[salon] confirm notification failed:", e?.message))
  sendOwnerNotification(ctx.tenant.id, "new_booking", result.appointment.id).catch(() => {})

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_appointment_created",
    properties: {
      appointmentId: result.appointment.id,
      identifier: result.appointment.identifier,
      customerName: result.appointment.customerName,
      serviceName: result.appointment.service.name,
      stylistId: result.appointment.stylistId,
      scheduledAt: result.appointment.scheduledAt,
      source: result.appointment.source,
      allowConflict: result.appointment.allowConflict,
    },
  })

  return json({ appointment: result.appointment }, 201)
}
