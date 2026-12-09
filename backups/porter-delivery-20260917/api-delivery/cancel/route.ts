import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { cancelDelivery } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 15

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const { deliveryId } = body

  if (!deliveryId) return errorResponse("deliveryId is required", 422)

  const result = await cancelDelivery(deliveryId)
  if (!result.success) return errorResponse(result.message, 400)

  return json({ success: true, message: result.message })
}
