import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTicketVolumeReport } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets/report — requirement 8 — plain-English ticket volume
// report. Returns a summary string + per-day / per-channel / per-priority
// breakdowns for the last `days` days (default 7).
//
// The response shape is:
//   { report: string, days: number, windowStart: string, windowEnd: string }
//
// The `report` field is a plain-English string the internal assistant
// surfaces verbatim to the owner.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const daysRaw = sp.get("days")
  const days = daysRaw ? parseInt(daysRaw, 10) : 7
  if (isNaN(days) || days < 1 || days > 365) {
    return errorResponse("days must be a positive integer <= 365", 400)
  }

  const report = await getTicketVolumeReport(ctx.tenant.id, days)
  const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  return json({ report, days, windowStart, windowEnd: new Date().toISOString() })
}
