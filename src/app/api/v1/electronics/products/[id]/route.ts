import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().optional(),
  brand: z.string().optional(),
  model: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  price: z.number().min(0).optional(),
  costPrice: z.number().min(0).nullable().optional(),
  stockQuantity: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  isAvailable: z.boolean().optional(),
  warrantyMonths: z.number().int().min(0).max(120).optional(),
  specs: z.string().nullable().optional(),
  imageId: z.string().nullable().optional(),
})

// ─── PATCH /api/v1/electronics/products/[id] ──────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.elecProduct.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Product not found", 404)

  // Validate specs if provided as string
  if (parsed.data.specs) {
    try {
      const obj = JSON.parse(parsed.data.specs)
      if (typeof obj !== "object" || Array.isArray(obj)) throw new Error()
    } catch {
      return errorResponse("specs must be a JSON object string", 422)
    }
  }

  const product = await db.elecProduct.update({ where: { id }, data: parsed.data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_product_updated",
    properties: { productId: product.id, name: product.name, brand: product.brand },
  })

  return json({ product })
}

// ─── DELETE /api/v1/electronics/products/[id] ───────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const existing = await db.elecProduct.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Product not found", 404)

  await db.elecProduct.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_product_deleted",
    properties: { productId: id, name: existing.name, brand: existing.brand },
  })

  return json({ success: true })
}
