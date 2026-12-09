import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getDeliveryQuotes } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 30

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const { pickup, drop, vehicleType } = body

  if (!pickup?.lat || !pickup?.lng || !drop?.lat || !drop?.lng) {
    return errorResponse("pickup (lat, lng) and drop (lat, lng) are required", 422)
  }

  const quotes = await getDeliveryQuotes({
    pickup: { lat: pickup.lat, lng: pickup.lng },
    drop: { lat: drop.lat, lng: drop.lng },
    vehicleType,
  })

  return json({ quotes })
}
