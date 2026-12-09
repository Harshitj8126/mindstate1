import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/salon/stylists ────────────────────────────────────────────
// List stylists with filters: isActive, search
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const isActive = req.nextUrl.searchParams.get("isActive")

  const where: any = { tenantId: ctx.tenant.id }
  if (isActive === "true") where.isActive = true
  if (isActive === "false") where.isActive = false
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { specialties: { contains: search } },
    ]
  }

  const [stylists, total, activeCount] = await Promise.all([
    db.salonStylist.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { appointments: true } } },
    }),
    db.salonStylist.count({ where }),
    db.salonStylist.count({ where: { tenantId: ctx.tenant.id, isActive: true } }),
  ])

  return json({ stylists, total, activeCount })
}

// ─── POST /api/v1/salon/stylists ───────────────────────────────────────────
const stylistSchema = z.object({
  name: z.string().min(1, "Stylist name is required"),
  phone: z.string().optional().nullable(),
  specialties: z.array(z.string()).optional(),
  rating: z.number().min(0).max(5).optional(),
  isActive: z.boolean().optional(),
  workingDays: z.array(z.string()).optional(),
  workingHours: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = stylistSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Enforce tenant-unique stylist names
  const existing = await db.salonStylist.findFirst({
    where: { tenantId: ctx.tenant.id, name: parsed.data.name },
  })
  if (existing) {
    return errorResponse("A stylist with this name already exists", 409)
  }

  const { specialties, workingDays, phone, workingHours, ...rest } = parsed.data
  const stylist = await db.salonStylist.create({
    data: {
      tenantId: ctx.tenant.id,
      ...rest,
      phone: phone || null,
      workingHours: workingHours || null,
      specialties: specialties && specialties.length ? JSON.stringify(specialties) : null,
      workingDays: workingDays && workingDays.length ? JSON.stringify(workingDays) : null,
    },
    include: { _count: { select: { appointments: true } } },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_stylist_created",
    properties: { stylistId: stylist.id, name: stylist.name, rating: stylist.rating },
  })

  return json({ stylist }, 201)
}
