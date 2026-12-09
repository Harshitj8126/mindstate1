import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { trackDelivery } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const deliveryId = req.nextUrl.searchParams.get("id")
  if (!deliveryId) return errorResponse("Delivery ID required (?id=)", 422)

  const delivery = await trackDelivery(deliveryId)
  if (!delivery) return errorResponse("Delivery not found", 404)

  return json({ delivery })
}
