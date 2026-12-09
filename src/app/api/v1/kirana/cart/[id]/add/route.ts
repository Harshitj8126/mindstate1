import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addToCart } from "@/lib/kirana-cart"
import { z } from "zod"

// ─── POST /api/v1/kirana/cart/[id]/add ────────────────────────────────────────
// Add (or increment) a product in the cart. Atomically reserves additional stock
// on the InventoryItem.reservedStock field. Throws on insufficient available
// stock (available = quantityInStock - reservedStock).
const schema = z.object({
  productId: z.string().min(1),
  quantity: z.number().positive(),
  unitPriceOverride: z.number().nonnegative().optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const cart = await addToCart({
      cartId: id,
      productId: parsed.data.productId,
      quantity: parsed.data.quantity,
      unitPriceOverride: parsed.data.unitPriceOverride,
    })
    return json({ cart })
  } catch (err: any) {
    const msg = err?.message || "Failed to add to cart"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    if (msg.includes("expired") || msg.includes("Insufficient")) return errorResponse(msg, 409)
    return errorResponse(msg, 500)
  }
}
