import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/salon/services ─────────────────────────────────────────────
// List services with filters: category, forGender, isAvailable, search
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const category = req.nextUrl.searchParams.get("category")
  const forGender = req.nextUrl.searchParams.get("forGender")
  const isAvailable = req.nextUrl.searchParams.get("isAvailable")

  const where: any = { tenantId: ctx.tenant.id }
  if (category) where.category = category
  if (forGender) where.forGender = forGender
  if (isAvailable === "true") where.isAvailable = true
  if (isAvailable === "false") where.isAvailable = false
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { description: { contains: search } },
    ]
  }

  const [services, total, byCategory, byGender] = await Promise.all([
    db.salonService.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { appointments: true } } },
    }),
    db.salonService.count({ where }),
    db.salonService.groupBy({ by: ["category"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.salonService.groupBy({ by: ["forGender"], where: { tenantId: ctx.tenant.id }, _count: true }),
  ])

  return json({
    services,
    total,
    byCategory: byCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    byGender: byGender.reduce((acc, g) => ({ ...acc, [g.forGender]: g._count }), {}),
  })
}

// ─── POST /api/v1/salon/services ─────────────────────────────────────────────
const serviceSchema = z.object({
  name: z.string().min(1, "Service name is required"),
  category: z.enum(["Hair", "Skin", "Nails", "Spa", "Bridal", "Makeup"]).optional(),
  description: z.string().optional(),
  duration: z.number().int().min(5, "Duration must be at least 5 minutes"),
  price: z.number().min(0, "Price must be a positive number"),
  isAvailable: z.boolean().optional(),
  forGender: z.enum(["male", "female", "all"]).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = serviceSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Enforce tenant-unique service names per category
  const existing = await db.salonService.findFirst({
    where: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      category: parsed.data.category || "Hair",
    },
  })
  if (existing) {
    return errorResponse("A service with this name already exists in this category", 409)
  }

  const service = await db.salonService.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      category: parsed.data.category || "Hair",
      description: parsed.data.description || null,
      duration: parsed.data.duration,
      price: parsed.data.price,
      isAvailable: parsed.data.isAvailable ?? true,
      forGender: parsed.data.forGender || "all",
    },
    include: { _count: { select: { appointments: true } } },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "salon_service_created",
    properties: { serviceId: service.id, name: service.name, category: service.category, price: service.price },
  })

  return json({ service }, 201)
}
