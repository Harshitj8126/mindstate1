// Confirm payment (client-side verification after Razorpay checkout)
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { confirmPayment } from "@/lib/checkout-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await confirmPayment({
      consumerId, orderId: id,
      razorpayPaymentId: body.razorpayPaymentId,
      razorpaySignature: body.razorpaySignature,
    })
    return json(result)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
