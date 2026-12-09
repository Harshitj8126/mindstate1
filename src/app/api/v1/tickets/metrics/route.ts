import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTicketMetrics } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets/metrics — requirement 7 — owner-facing metrics.
//
// Query params (both optional):
//   - dateFrom: ISO string — only count tickets with createdAt >= dateFrom
//   - dateTo:   ISO string — only count tickets with createdAt <= dateTo
//
// Returns: { open, inProgress, resolved, closed, total,
//            avgTimeToFirstResponse (hours, nullable),
//            avgTimeToResolution (hours, nullable),
//            byChannel: {whatsapp, instagram, website, ...},
//            byPriority: {low, medium, high, urgent},
//            bySourceType: {manual, reaction, automation, ai_agent} }
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom") || undefined
  const dateTo = sp.get("dateTo") || undefined

  try {
    const metrics = await getTicketMetrics(ctx.tenant.id, dateFrom, dateTo)
    return json({ metrics })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to compute metrics", 400)
  }
}
