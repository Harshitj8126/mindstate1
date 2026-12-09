import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { findStaleTickets, STALE_THRESHOLD_HOURS } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets/stale — list tickets with no update in the configured
// period (default 72 hours). Optional `staleHours` query param overrides
// the threshold.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const staleHoursRaw = sp.get("staleHours")
  const staleHours = staleHoursRaw ? parseInt(staleHoursRaw, 10) : STALE_THRESHOLD_HOURS
  if (isNaN(staleHours) || staleHours < 1) {
    return errorResponse("staleHours must be a positive integer", 400)
  }

  const tickets = await findStaleTickets(ctx.tenant.id, staleHours)
  return json({ tickets, count: tickets.length, staleHours })
}
