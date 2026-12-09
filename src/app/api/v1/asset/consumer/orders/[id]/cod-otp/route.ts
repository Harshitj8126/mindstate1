// Request COD OTP
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { handleCodCheckout } from "@/lib/checkout-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  try {
    const result = await handleCodCheckout(consumerId, id)
    return json(result)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
