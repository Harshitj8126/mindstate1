import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getDayCalendar } from "@/lib/salon-scheduling"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/calendar?date=YYYY-MM-DD
// Returns the day calendar: stylists + appointments (with lanes) + blocked slots (with lanes)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module only", 403)
  }

  const dateParam = req.nextUrl.searchParams.get("date") || new Date().toISOString().slice(0, 10)
  const date = new Date(dateParam)
  if (isNaN(date.getTime())) return errorResponse("Invalid date (use YYYY-MM-DD)", 422)

  const calendar = await getDayCalendar(ctx.tenant.id, date)
  return json({ calendar })
}
