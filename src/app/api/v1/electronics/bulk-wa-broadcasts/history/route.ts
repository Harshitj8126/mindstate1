import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBroadcastHistory } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bulk-wa-broadcasts/history ──────────────────────
// Alias of listBroadcasts — same impl, just for the /history endpoint.
// Query: campaignType, status, dateFrom, dateTo, page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const campaignType = sp.get("campaignType") || undefined
  const status = sp.get("status") || undefined
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  const dateRange =
    dateFrom || dateTo ? {
      from: dateFrom ? new Date(dateFrom) : undefined,
      to: dateTo ? new Date(dateTo) : undefined,
    } : undefined

  try {
    const result = await getBroadcastHistory(ctx.tenant.id, {
      campaignType, status, dateRange, page, pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch broadcast history", 422)
  }
}
