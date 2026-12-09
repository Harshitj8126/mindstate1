import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getExchangeStats } from "@/lib/elec-erp/exchange-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/exchange-stats ─────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const dateFrom = req.nextUrl.searchParams.get("dateFrom") || undefined
  const dateTo = req.nextUrl.searchParams.get("dateTo") || undefined
  try {
    const stats = await getExchangeStats(ctx.tenant.id, {
      from: dateFrom ? new Date(dateFrom) : undefined,
      to: dateTo ? new Date(dateTo) : undefined,
    })
    return json({ stats })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch exchange stats", 422)
  }
}
