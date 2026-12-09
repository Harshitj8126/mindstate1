// Consumer cart — create + get
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { createCart, getCart } from "@/lib/cart-service"

// POST /api/v1/asset/consumer/cart — create cart (body: { storefrontId })
// GET /api/v1/asset/consumer/cart — get current cart

export async function POST(req: NextRequest) {
  // TODO: Replace with proper AssetConsumer auth (verifyFirebaseIdToken)
  // For now, use consumerId from header (dev mode)
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  if (!body.storefrontId) return errorResponse("storefrontId is required", 400)
  try {
    const cart = await createCart(consumerId, body.storefrontId)
    return json({ cart }, 201)
  } catch (e: any) { return errorResponse(e.message, 400) }
}

export async function GET(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const cart = await getCart(consumerId)
  return json({ cart })
}
