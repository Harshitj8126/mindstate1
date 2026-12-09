import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { removeFromCart } from "@/lib/kirana-cart"
import { z } from "zod"

// ─── POST /api/v1/kirana/cart/[id]/remove ─────────────────────────────────────
// Remove a product entirely from the cart. Releases its full reservation.
const schema = z.object({
  productId: z.string().min(1),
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
    const cart = await removeFromCart(id, parsed.data.productId)
    return json({ cart })
  } catch (err: any) {
    const msg = err?.message || "Failed to remove from cart"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    if (msg.includes("expired")) return errorResponse(msg, 409)
    return errorResponse(msg, 500)
  }
}
