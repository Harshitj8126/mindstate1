import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { updateCartItem } from "@/lib/kirana-cart"
import { z } from "zod"

// ─── POST /api/v1/kirana/cart/[id]/update ─────────────────────────────────────
// Update the quantity of a product in the cart. newQuantity = 0 removes the
// item entirely (and releases its reservation). Positive delta reserves more
// (with available-stock check); negative delta releases the difference.
const schema = z.object({
  productId: z.string().min(1),
  newQuantity: z.number().min(0),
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
    const cart = await updateCartItem(id, parsed.data.productId, parsed.data.newQuantity)
    return json({ cart })
  } catch (err: any) {
    const msg = err?.message || "Failed to update cart item"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    if (msg.includes("expired") || msg.includes("Insufficient")) return errorResponse(msg, 409)
    return errorResponse(msg, 500)
  }
}
