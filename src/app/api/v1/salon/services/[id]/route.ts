import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  category: z.enum(["Hair", "Skin", "Nails", "Spa", "Bridal", "Makeup"]).optional(),
  description: z.string().optional().nullable(),
  duration: z.number().int().min(5).optional(),
  price: z.number().min(0).optional(),
  isAvailable: z.boolean().optional(),
  forGender: z.enum(["male", "female", "all"]).optional(),
})

// ─── GET /api/v1/salon/services/[id] ────────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const service = await db.salonService.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      appointments: {
        orderBy: { scheduledAt: "desc" },
        take: 25,
        include: { stylist: { select: { id: true, name: true } } },
      },
    },
  })
  if (!service) return errorResponse("Service not found", 404)

  return json({ service })
}

// ─── PATCH /api/v1/salon/services/[id] ──────────────────────────────────────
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

  const existing = await db.salonService.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Service not found", 404)

  // If name or category changing, enforce uniqueness
  if (parsed.data.name && (parsed.data.name !== existing.name || (parsed.data.category && parsed.data.category !== existing.category))) {
    const conflict = await db.salonService.findFirst({
      where: {
        tenantId: ctx.tenant.id,
        name: parsed.data.name,
        category: parsed.data.category || existing.category,
        NOT: { id },
      },
    })
    if (conflict) return errorResponse("Another service already uses this name in this category", 409)
  }

  const service = await db.salonService.update({
    where: { id },
    data: parsed.data,
    include: { _count: { select: { appointments: true } } },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_service_updated",
    properties: { serviceId: id, name: service.name, category: service.category },
  })
  return json({ service })
}

// ─── DELETE /api/v1/salon/services/[id] ─────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const existing = await db.salonService.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Service not found", 404)

  await db.salonService.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_service_deleted",
    properties: { serviceId: id, name: existing.name, category: existing.category },
  })
  return json({ success: true })
}
