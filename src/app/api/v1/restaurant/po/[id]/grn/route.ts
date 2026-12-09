import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { recordGoodsReceipt } from "@/lib/restaurant-erp/po-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/po/[id]/grn ─────────────────────────────────────
// Record a Goods Receipt Note against the PO. Updates inventory stock + unit
// cost (which triggers menu recipe_cost recompute), transitions PO → received
// or partially_received.
const receivedItemSchema = z.object({
  inventoryId: z.string().min(1),
  orderedQty: z.number().min(0),
  receivedQty: z.number().min(0),
  unitCost: z.number().min(0).optional(),
  notes: z.string().optional(),
})

const grnSchema = z.object({
  receivedItems: z.array(receivedItemSchema).min(1),
  receivedBy: z.string().optional(),
  notes: z.string().optional(),
})

export async function POST(
  req: NextRequest,
  ctxUrl: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { id } = await ctxUrl.params
  const body = await req.json().catch(() => ({}))
  const parsed = grnSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await recordGoodsReceipt(
    ctx.tenant.id,
    id,
    parsed.data.receivedItems,
    {
      receivedBy: parsed.data.receivedBy,
      notes: parsed.data.notes,
    },
  )
  if (!result.success) {
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    if (result.error.includes("must be")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 201)
}
