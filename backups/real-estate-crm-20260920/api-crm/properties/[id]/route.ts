import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  title: z.string().optional(),
  propertyType: z.string().optional(),
  configuration: z.string().optional(),
  location: z.string().optional(),
  city: z.string().optional(),
  area: z.string().optional(),
  carpetArea: z.string().optional(),
  floor: z.string().optional(),
  facing: z.string().optional(),
  furnishing: z.string().optional(),
  ageOfProperty: z.string().optional(),
  price: z.number().optional(),
  pricePerSqft: z.number().optional(),
  negotiationRoom: z.string().optional(),
  amenities: z.array(z.string()).optional(),
  parkingCount: z.number().optional(),
  status: z.enum(["available", "booked", "sold"]).optional(),
  reraRegistered: z.boolean().optional(),
  reraNumber: z.string().optional(),
  readyToMove: z.boolean().optional(),
  possessionDate: z.string().optional(),
  description: z.string().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const property = await db.crmProperty.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      leadInterests: { include: { lead: true } },
      siteVisits: { include: { lead: true }, orderBy: { scheduledAt: "desc" } },
    },
  })
  if (!property) return errorResponse("Property not found", 404)

  return json({
    property: {
      ...property,
      amenities: property.amenities ? JSON.parse(property.amenities) : [],
      leadInterests: property.leadInterests,
      siteVisits: property.siteVisits,
    },
  })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmProperty.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Property not found", 404)

  const updateData: any = { ...parsed.data }
  if (parsed.data.amenities) updateData.amenities = JSON.stringify(parsed.data.amenities)

  const property = await db.crmProperty.update({ where: { id }, data: updateData })
  return json({
    property: {
      ...property,
      amenities: property.amenities ? JSON.parse(property.amenities) : [],
    },
  })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.crmProperty.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Property not found", 404)

  await db.crmProperty.delete({ where: { id } })
  return json({ success: true })
}
