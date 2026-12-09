// Consumer cart items — add item
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { addItemToCart } from "@/lib/cart-service"

export async function POST(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  if (!body.listingId) return errorResponse("listingId is required", 400)
  try {
    const cart = await addItemToCart(consumerId, body.listingId, body.variantId, body.quantity)
    return json({ cart }, 201)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
