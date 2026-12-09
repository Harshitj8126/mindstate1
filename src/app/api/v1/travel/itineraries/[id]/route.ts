import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  title: z.string().optional(),
  destination: z.string().optional(),
  duration: z.string().optional(),
  description: z.string().optional(),
  inclusions: z.string().optional(),
  exclusions: z.string().optional(),
  pricePerPerson: z.number().min(0).optional(),
  priceChild: z.number().min(0).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  status: z.string().optional(),
  maxGroupSize: z.number().int().min(0).optional(),
  imageUrl: z.string().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.travelItinerary.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Itinerary not found", 404)

  const { startDate, endDate, inclusions, exclusions, ...rest } = parsed.data
  const data: any = { ...rest }
  if (startDate !== undefined) {
    if (startDate === "") {
      data.startDate = null
    } else {
      const d = new Date(startDate)
      if (!isNaN(d.getTime())) data.startDate = d
    }
  }
  if (endDate !== undefined) {
    if (endDate === "") {
      data.endDate = null
    } else {
      const d = new Date(endDate)
      if (!isNaN(d.getTime())) data.endDate = d
    }
  }
  if (inclusions !== undefined) data.inclusions = inclusions
  if (exclusions !== undefined) data.exclusions = exclusions

  const itinerary = await db.travelItinerary.update({ where: { id }, data })
  return json({ itinerary })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const existing = await db.travelItinerary.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Itinerary not found", 404)

  // Unlink any bookings tied to this itinerary before deleting
  await db.travelBooking.updateMany({
    where: { itineraryId: id, tenantId: ctx.tenant.id },
    data: { itineraryId: null },
  })

  await db.travelItinerary.delete({ where: { id } })
  return json({ success: true })
}
