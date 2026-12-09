import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { trackDelivery, getStatusTimeline, type DeliveryOrder } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/delivery/timeline?id=<deliveryId>
// Returns the delivery with its full status timeline (computed from statusHistory).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const deliveryId = req.nextUrl.searchParams.get("id")
  if (!deliveryId) return errorResponse("Delivery ID required (?id=)", 422)

  const delivery = await trackDelivery(deliveryId)
  if (!delivery) return errorResponse("Delivery not found", 404)

  const timeline = getStatusTimeline(delivery as DeliveryOrder)

  return json({ delivery, timeline })
}
