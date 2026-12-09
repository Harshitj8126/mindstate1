import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().optional().nullable(),
  specialties: z.array(z.string()).optional(),
  rating: z.number().min(0).max(5).optional(),
  isActive: z.boolean().optional(),
  workingDays: z.array(z.string()).optional(),
  workingHours: z.string().optional().nullable(),
})

// ─── GET /api/v1/salon/stylists/[id] ───────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const stylist = await db.salonStylist.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      appointments: {
        orderBy: { scheduledAt: "desc" },
        take: 25,
        include: { service: { select: { id: true, name: true, category: true } } },
      },
    },
  })
  if (!stylist) return errorResponse("Stylist not found", 404)

  return json({ stylist })
}

// ─── PATCH /api/v1/salon/stylists/[id] ─────────────────────────────────────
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

  const existing = await db.salonStylist.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Stylist not found", 404)

  // If name changing, enforce uniqueness
  if (parsed.data.name && parsed.data.name !== existing.name) {
    const conflict = await db.salonStylist.findFirst({
      where: { tenantId: ctx.tenant.id, name: parsed.data.name, NOT: { id } },
    })
    if (conflict) return errorResponse("Another stylist already uses this name", 409)
  }

  const { specialties, workingDays, phone, workingHours, ...rest } = parsed.data
  const data: any = { ...rest }
  if (phone !== undefined) data.phone = phone || null
  if (workingHours !== undefined) data.workingHours = workingHours || null
  if (specialties !== undefined) data.specialties = specialties.length ? JSON.stringify(specialties) : null
  if (workingDays !== undefined) data.workingDays = workingDays.length ? JSON.stringify(workingDays) : null

  const stylist = await db.salonStylist.update({
    where: { id },
    data,
    include: { _count: { select: { appointments: true } } },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_stylist_updated",
    properties: { stylistId: id, name: stylist.name, isActive: stylist.isActive },
  })
  return json({ stylist })
}

// ─── DELETE /api/v1/salon/stylists/[id] ────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const existing = await db.salonStylist.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Stylist not found", 404)

  await db.salonStylist.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_stylist_deleted",
    properties: { stylistId: id, name: existing.name },
  })
  return json({ success: true })
}
