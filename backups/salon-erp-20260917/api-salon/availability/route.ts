import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAvailability } from "@/lib/salon-scheduling"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/availability?date=YYYY-MM-DD&serviceId=...&stylistId=...
// Returns the list of available time slots for the service on the given date.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module only", 403)
  }

  const dateParam = req.nextUrl.searchParams.get("date")
  const serviceId = req.nextUrl.searchParams.get("serviceId")
  const stylistId = req.nextUrl.searchParams.get("stylistId") || undefined

  if (!dateParam) return errorResponse("date is required", 422)
  if (!serviceId) return errorResponse("serviceId is required", 422)

  const date = new Date(dateParam)
  if (isNaN(date.getTime())) return errorResponse("Invalid date", 422)

  const slots = await getAvailability(ctx.tenant.id, date, serviceId, stylistId || undefined)
  return json({ slots, count: slots.length })
}
