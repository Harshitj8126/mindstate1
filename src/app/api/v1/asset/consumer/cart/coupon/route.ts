// Consumer coupon — apply + remove (stub for Phase 3)
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { applyCoupon, removeCoupon } from "@/lib/cart-service"

export async function POST(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  try {
    const cart = await applyCoupon(consumerId, body.couponCode)
    return json({ cart })
  } catch (e: any) { return errorResponse(e.message, 400) }
}

export async function DELETE(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  try {
    const cart = await removeCoupon(consumerId)
    return json({ cart })
  } catch (e: any) { return errorResponse(e.message, 400) }
}
