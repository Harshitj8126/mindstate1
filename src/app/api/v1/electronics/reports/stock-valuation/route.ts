import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getStockValuation } from "@/lib/elec-erp/reports-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/stock-valuation ──────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await getStockValuation(ctx.tenant.id)
    return json({ valuation: result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch stock valuation", 422)
  }
}
