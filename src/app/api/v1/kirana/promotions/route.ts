import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createPromotion,
  getPromotions,
  type PromotionType,
  type PromotionInput,
} from "@/lib/kirana-promotions"
import { z } from "zod"

// ─── GET /api/v1/kirana/promotions?activeOnly=&type=&category=&productBarcode=&limit= ──
// List promotions for the tenant. Optional `?activeOnly=true` returns only
// promotions that are isActive=true AND within their startDate/endDate window.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const activeOnly = params.get("activeOnly") === "true"
  const type = (params.get("type") as PromotionType | null) || undefined
  const category = params.get("category") || undefined
  const productBarcode = params.get("productBarcode") || undefined
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 100)))

  try {
    const promotions = await getPromotions(ctx.tenant.id, {
      activeOnly,
      type,
      category,
      productBarcode,
      limit,
    })
    return json({ promotions, total: promotions.length, limit })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list promotions", 500)
  }
}

// ─── POST /api/v1/kirana/promotions ──────────────────────────────────────────
// Create a new promotion. Body:
//   { name, type: "buyxgety"|"percent"|"fixed",
//     productBarcode?, category?,
//     requiredQty?, freeQty?,              // for buyxgety
//     discountPercent?,                    // for percent
//     discountAmount?,                     // for fixed
//     startDate?, endDate?, isActive? }
const createSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(["buyxgety", "percent", "fixed"]),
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

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  // Strip null/empty-string values from optional fields — Zod's `.optional()`
  // rejects null unless we make it `.nullable()`. We allow null on the ones that
  // semantically accept null (productBarcode / category / endDate) and strip
  // null/empty from the rest.
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined) continue
    if (v === "" && !["productBarcode", "category", "endDate"].includes(k)) continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const input: PromotionInput = {
    name: parsed.data.name,
    type: parsed.data.type,
    productBarcode: parsed.data.productBarcode ?? null,
    category: parsed.data.category ?? null,
    requiredQty: parsed.data.requiredQty,
    freeQty: parsed.data.freeQty,
    discountPercent: parsed.data.discountPercent,
    discountAmount: parsed.data.discountAmount,
    startDate: parsed.data.startDate ? new Date(parsed.data.startDate) : undefined,
    endDate: parsed.data.endDate ? new Date(parsed.data.endDate) : null,
    isActive: parsed.data.isActive,
  }

  try {
    const promotion = await createPromotion(ctx.tenant.id, input)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_promotion_created",
        promotionId: promotion.id,
        type: promotion.type,
        name: promotion.name,
      },
    }).catch(() => {})
    return json({ promotion }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create promotion", 400)
  }
}
