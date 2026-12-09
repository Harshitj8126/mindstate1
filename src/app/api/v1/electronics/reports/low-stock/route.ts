import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getLowStockAlerts } from "@/lib/elec-erp/reports-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/low-stock ───────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const alerts = await getLowStockAlerts(ctx.tenant.id)
    return json({ alerts, count: alerts.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch low-stock alerts", 422)
  }
}
