import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  menuItemId: z.string().optional().nullable(),
  specialName: z.string().optional(),
  description: z.string().optional(),
  price: z.number().min(0).optional(),
  availableDate: z.string().optional(),
  isLunch: z.boolean().optional(),
  isDinner: z.boolean().optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.restDailySpecial.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Daily special not found", 404)

  const { availableDate, ...rest } = parsed.data
  const updateData: any = { ...rest }
  if (availableDate) {
    const d = new Date(availableDate)
    if (!isNaN(d.getTime())) updateData.availableDate = d
  }

  const special = await db.restDailySpecial.update({ where: { id }, data: updateData })
  return json({ special })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const existing = await db.restDailySpecial.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Daily special not found", 404)

  await db.restDailySpecial.delete({ where: { id } })
  return json({ success: true })
}
