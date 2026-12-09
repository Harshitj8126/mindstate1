import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const propertyType = req.nextUrl.searchParams.get("propertyType")
  const search = req.nextUrl.searchParams.get("search")
  const maxPrice = req.nextUrl.searchParams.get("maxPrice")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (propertyType) where.propertyType = propertyType
  if (maxPrice) where.price = { lte: parseFloat(maxPrice) }
  if (search) {
    where.OR = [
      { title: { contains: search } },
      { location: { contains: search } },
      { city: { contains: search } },
    ]
  }

  const [properties, total, byType] = await Promise.all([
    db.crmProperty.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { leadInterests: true, siteVisits: true } } },
    }),
    db.crmProperty.count({ where }),
    db.crmProperty.groupBy({
      by: ["propertyType"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    properties: properties.map((p) => ({
      ...p,
      amenities: p.amenities ? JSON.parse(p.amenities) : [],
      images: p.images ? JSON.parse(p.images) : [],
    })),
    total,
    typeCounts: byType.reduce((acc, t) => ({ ...acc, [t.propertyType]: t._count }), {}),
  })
}

const propertySchema = z.object({
  title: z.string().min(2),
  propertyType: z.string(),
  configuration: z.string().optional(),
  location: z.string(),
  city: z.string().optional(),
  area: z.string().optional(),
  carpetArea: z.string().optional(),
  floor: z.string().optional(),
  facing: z.string().optional(),
  furnishing: z.string().optional(),
  ageOfProperty: z.string().optional(),
  price: z.number(),
  pricePerSqft: z.number().optional(),
  negotiationRoom: z.string().optional(),
  amenities: z.array(z.string()).optional(),
  parkingCount: z.number().optional(),
  status: z.string().optional(),
  reraRegistered: z.boolean().optional(),
  reraNumber: z.string().optional(),
  readyToMove: z.boolean().optional(),
  possessionDate: z.string().optional(),
  description: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = propertySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const property = await db.crmProperty.create({
    data: {
      ...parsed.data,
      amenities: parsed.data.amenities ? JSON.stringify(parsed.data.amenities) : null,
      tenantId: ctx.tenant.id,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "document_uploaded",
    properties: { action: "property_added", propertyId: property.id, title: parsed.data.title },
  })

  return json({
    property: {
      ...property,
      amenities: property.amenities ? JSON.parse(property.amenities) : [],
    },
  }, 201)
}
