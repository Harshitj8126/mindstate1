// Consumer checkout — initiate checkout
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { initiateCheckout } from "@/lib/checkout-service"

export async function POST(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  if (!body.idempotencyKey) return errorResponse("idempotencyKey is required", 400)
  if (!body.deliveryMode) return errorResponse("deliveryMode is required", 400)
  if (!body.paymentMethod) return errorResponse("paymentMethod is required", 400)
  try {
    const result = await initiateCheckout({
      consumerId,
      idempotencyKey: body.idempotencyKey,
      deliveryMode: body.deliveryMode,
      deliveryAddress: body.deliveryAddress,
      paymentMethod: body.paymentMethod,
      appliedCouponCode: body.appliedCouponCode,
    })
    return json(result, 201)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
