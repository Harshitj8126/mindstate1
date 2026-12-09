import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getDashboardStats } from "@/lib/kirana-reports"

// ─── GET /api/v1/kirana/reports/dashboard ─────────────────────────────────────
// 13-section mega dashboard: today's sales + orders + profit + average bill
// value, low-stock + out-of-stock counts, pending customer dues, total
// inventory value, total customers, total products, recent sales (10), top
// selling products, payment-method breakdown, last-7-days daily sales series.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const stats = await getDashboardStats(ctx.tenant.id)
    return json(stats)
  } catch (err: any) {
    console.error("[kirana/reports/dashboard] failed:", err)
    return errorResponse(err?.message || "Failed to generate dashboard stats", 500)
  }
}
