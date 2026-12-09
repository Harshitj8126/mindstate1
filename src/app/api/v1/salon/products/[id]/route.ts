import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  brand: z.string().optional().nullable(),
  category: z.string().optional(),
  sku: z.string().optional().nullable(),
  barcode: z.string().optional().nullable(),
  unit: z.string().optional(),
  lowStockThreshold: z.number().min(0).optional(),
  costPrice: z.number().min(0).optional().nullable(),
  sellPrice: z.number().min(0).optional().nullable(),
  reorderQty: z.number().min(0).optional(),
  supplier: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.salonProduct.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Product not found", 404)

  const product = await db.salonProduct.update({ where: { id }, data: parsed.data })
  return json({ product })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const existing = await db.salonProduct.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Product not found", 404)

  // Soft delete
  await db.salonProduct.update({ where: { id }, data: { isActive: false } })
  return json({ success: true })
}
