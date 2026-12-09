import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const movementSchema = z.object({
  type: z.enum(["in", "out", "adjustment"]),
  quantity: z.number(),
  note: z.string().optional(),
})

// POST /api/v1/salon/products/[id]/stock-movement — record a stock movement
// (atomically updates product.quantity + triggers low-stock alert)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = movementSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const product = await db.salonProduct.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!product) return errorResponse("Product not found", 404)

  // Compute quantity delta
  let delta = 0
  if (parsed.data.type === "in") delta = Math.abs(parsed.data.quantity)
  else if (parsed.data.type === "out") delta = -Math.abs(parsed.data.quantity)
  else delta = parsed.data.quantity // adjustment: signed

  const newQuantity = Math.max(0, product.quantity + delta)

  // Update product + create movement atomically
  const [updatedProduct, movement] = await db.$transaction([
    db.salonProduct.update({
      where: { id },
      data: { quantity: newQuantity },
    }),
    db.salonStockMovement.create({
      data: {
        tenantId: ctx.tenant.id,
        productId: id,
        type: parsed.data.type,
        quantity: parsed.data.quantity,
        note: parsed.data.note || null,
      },
    }),
  ])

  // Fire low-stock alert if now below threshold
  const { sendLowStockAlert } = await import("@/lib/salon-notifications")
  if (newQuantity <= product.lowStockThreshold) {
    sendLowStockAlert(id).catch((e) => console.error("[salon] low-stock alert failed:", e?.message))
  }

  return json({ product: updatedProduct, movement })
}
