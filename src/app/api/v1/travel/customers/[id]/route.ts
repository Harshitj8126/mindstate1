import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  address: z.string().optional(),
  passportNumber: z.string().optional(),
  passportExpiry: z.string().optional(),
  dietaryPrefs: z.string().optional(),
  specialNeeds: z.string().optional(),
  notes: z.string().optional(),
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

  const existing = await db.travelCustomer.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Travel customer not found", 404)

  const { passportExpiry, dietaryPrefs, ...rest } = parsed.data
  const data: any = { ...rest }
  if (passportExpiry !== undefined) {
    if (passportExpiry === "") {
      data.passportExpiry = null
    } else {
      const d = new Date(passportExpiry)
      if (!isNaN(d.getTime())) data.passportExpiry = d
    }
  }
  if (dietaryPrefs !== undefined) data.dietaryPrefs = dietaryPrefs

  const customer = await db.travelCustomer.update({ where: { id }, data })
  return json({ customer })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const existing = await db.travelCustomer.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Travel customer not found", 404)

  // Unlink any bookings tied to this customer before deleting
  await db.travelBooking.updateMany({
    where: { customerId: id, tenantId: ctx.tenant.id },
    data: { customerId: null },
  })

  await db.travelCustomer.delete({ where: { id } })
  return json({ success: true })
}
