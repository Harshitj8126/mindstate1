// Consumer cart item — update qty + remove
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { updateItemQty, removeItemFromCart } from "@/lib/cart-service"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ listingId: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { listingId } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const cart = await updateItemQty(consumerId, listingId, body.quantity ?? 0)
    return json({ cart })
  } catch (e: any) { return errorResponse(e.message, 400) }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ listingId: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { listingId } = await params
  try {
    const cart = await removeItemFromCart(consumerId, listingId)
    return json({ cart })
  } catch (e: any) { return errorResponse(e.message, 400) }
}
