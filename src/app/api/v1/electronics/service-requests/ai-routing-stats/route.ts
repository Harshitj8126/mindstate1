import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getRoutingStats } from "@/lib/elec-erp/service-routing-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/service-requests/ai-routing-stats ──────────────────
// AI routing acceptance / override / resolution-time stats over the date range.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  const now = new Date()
  const from = dateFrom ? new Date(dateFrom) : new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const to = dateTo ? new Date(dateTo) : now
  try {
    const result = await getRoutingStats(ctx.tenant.id, { from, to })
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch routing stats", 422)
  }
}
