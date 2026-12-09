import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAmcStats } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc/stats ──────────────────────────────────────
// query: dateRange (dateFrom, dateTo)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const dateFrom = req.nextUrl.searchParams.get("dateFrom") || undefined
  const dateTo = req.nextUrl.searchParams.get("dateTo") || undefined
  try {
    const stats = await getAmcStats(ctx.tenant.id, {
      from: dateFrom ? new Date(dateFrom) : undefined,
      to: dateTo ? new Date(dateTo) : undefined,
    })
    return json({ stats })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch AMC stats", 422)
  }
}
