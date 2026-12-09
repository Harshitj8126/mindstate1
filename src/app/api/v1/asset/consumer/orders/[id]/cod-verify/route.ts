// Verify COD OTP
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyCodOtp } from "@/lib/checkout-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (!body.otp) return errorResponse("otp is required", 400)
  try {
    const result = await verifyCodOtp(consumerId, id, body.otp)
    return json(result)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
