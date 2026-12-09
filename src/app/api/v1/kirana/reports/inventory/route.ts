import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getInventoryReport } from "@/lib/kirana-reports"

// ─── GET /api/v1/kirana/reports/inventory ─────────────────────────────────────
// Inventory snapshot report: total products, total stock value (sum costPrice *
// qty), low-stock items, out-of-stock items, category breakdown.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const report = await getInventoryReport(ctx.tenant.id)
    return json({ report, generatedAt: new Date() })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate inventory report", 500)
  }
}
