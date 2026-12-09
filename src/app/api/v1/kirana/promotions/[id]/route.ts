import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  deletePromotion,
  updatePromotion,
  type PromotionPatch,
  type PromotionType,
} from "@/lib/kirana-promotions"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/kirana/promotions/[id] ──────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const promotion = await db.promotion.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!promotion) return errorResponse("Promotion not found", 404)
  return json({ promotion })
}

// ─── PUT /api/v1/kirana/promotions/[id] ──────────────────────────────────────
// Update promotion fields. All fields optional.
const updateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  type: z.enum(["buyxgety", "percent", "fixed"]).optional(),
  productBarcode: z.string().max(80).nullable().optional(),
  category: z.string().max(80).nullable().optional(),
  requiredQty: z.number().int().nonnegative().optional(),
  freeQty: z.number().int().nonnegative().optional(),
  discountPercent: z.number().nonnegative().max(100).optional(),
  discountAmount: z.number().nonnegative().optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().nullable().optional(),
  isActive: z.boolean().optional(),
})

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined) continue
    if (v === "" && !["productBarcode", "category", "endDate"].includes(k)) continue
    body[k] = v
  }
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const patch: PromotionPatch = {}
  if (parsed.data.name !== undefined) patch.name = parsed.data.name
  if (parsed.data.type !== undefined) patch.type = parsed.data.type as PromotionType
  if (parsed.data.productBarcode !== undefined) patch.productBarcode = parsed.data.productBarcode
  if (parsed.data.category !== undefined) patch.category = parsed.data.category
  if (parsed.data.requiredQty !== undefined) patch.requiredQty = parsed.data.requiredQty
  if (parsed.data.freeQty !== undefined) patch.freeQty = parsed.data.freeQty
  if (parsed.data.discountPercent !== undefined) patch.discountPercent = parsed.data.discountPercent
  if (parsed.data.discountAmount !== undefined) patch.discountAmount = parsed.data.discountAmount
  if (parsed.data.startDate !== undefined) patch.startDate = new Date(parsed.data.startDate)
  if (parsed.data.endDate !== undefined) {
    patch.endDate = parsed.data.endDate ? new Date(parsed.data.endDate) : null
  }
  if (parsed.data.isActive !== undefined) patch.isActive = parsed.data.isActive

  try {
    const promotion = await updatePromotion(ctx.tenant.id, id, patch)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_promotion_updated", promotionId: id },
    }).catch(() => {})
    return json({ promotion })
  } catch (err: any) {
    const msg = err?.message || "Failed to update promotion"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    return errorResponse(msg, 400)
  }
}

// ─── DELETE /api/v1/kirana/promotions/[id] ───────────────────────────────────
// Hard-delete a promotion. Historical orders that referenced this promotion
// retain their snapshot in OrderEvent.promotionApplied (JSON column) so the
// audit trail is preserved.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const result = await deletePromotion(ctx.tenant.id, id)
    if (!result.deleted) return errorResponse("Promotion not found", 404)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_promotion_deleted", promotionId: id },
    }).catch(() => {})
    return json({ deleted: true, promotionId: id })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete promotion", 500)
  }
}
