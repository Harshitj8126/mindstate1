import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/packages?packageType=combo|prepaid|bridal|annual
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const packageType = req.nextUrl.searchParams.get("packageType")
  const where: any = { tenantId: ctx.tenant.id, isActive: true }
  if (packageType) where.packageType = packageType

  const packages = await db.salonPackage.findMany({
    where,
    include: {
      items: {
        include: { service: { select: { id: true, name: true, duration: true, price: true, category: true } } },
        orderBy: { sequence: "asc" },
      },
    },
    orderBy: { totalPrice: "asc" },
  })
  return json({ packages, count: packages.length })
}

const itemSchema = z.object({
  serviceId: z.string(),
  quantity: z.number().int().min(1).default(1),
  sequence: z.number().int().min(0).default(0),
  offsetDays: z.number().int().min(0).default(0),
})

const createSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  packageType: z.enum(["combo", "prepaid", "bridal", "annual"]).default("combo"),
  totalPrice: z.number().min(0),
  originalPrice: z.number().min(0),
  validityDays: z.number().int().min(1).default(90),
  sessionsIncluded: z.number().int().min(1).default(1),
  allowTransfer: z.boolean().default(false),
  items: z.array(itemSchema).min(1),
})

// POST /api/v1/salon/packages — create a package
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const pkg = await db.salonPackage.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      description: parsed.data.description,
      packageType: parsed.data.packageType,
      totalPrice: parsed.data.totalPrice,
      originalPrice: parsed.data.originalPrice,
      validityDays: parsed.data.validityDays,
      sessionsIncluded: parsed.data.sessionsIncluded,
      allowTransfer: parsed.data.allowTransfer,
      items: { create: parsed.data.items },
    },
    include: { items: { include: { service: true } } },
  })
  return json({ package: pkg }, 201)
}
