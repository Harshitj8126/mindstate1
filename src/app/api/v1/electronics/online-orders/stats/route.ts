import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOnlineOrderStats } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/online-orders/stats ─────────────────────────────
// Query: dateFrom, dateTo
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const stats = await getOnlineOrderStats(ctx.tenant.id, (dateFrom || dateTo)
      ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
      : undefined)
    return json(stats)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute online order stats", 422)
  }
}
