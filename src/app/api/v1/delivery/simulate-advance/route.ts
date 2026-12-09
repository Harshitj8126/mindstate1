import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { simulateAdvance } from "@/lib/delivery-tracker"
import { PORTER_DEV_MODE } from "@/lib/porter-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/delivery/simulate-advance
// Dev-only: force-advance a simulated delivery to the next status (or a specific status).
// Body: { deliveryId, to?: "picked_up" | "en_route" | "delivered" }
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!PORTER_DEV_MODE) {
    return errorResponse("Simulation advance is only available in dev mode (no PORTER_API_KEY)", 403)
  }

  const body = await req.json().catch(() => ({}))
  const { deliveryId, to } = body
  if (!deliveryId) {
    return errorResponse("deliveryId is required", 422)
  }

  const toStatus = to as "picked_up" | "en_route" | "delivered" | undefined
  try {
    const delivery = await simulateAdvance(deliveryId, toStatus)
    if (!delivery) {
      return errorResponse("Delivery not found or simulation state missing", 404)
    }
    return json({ delivery })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to advance simulation", 500)
  }
}
