import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getCustomerReport } from "@/lib/kirana-reports"

// ─── GET /api/v1/kirana/reports/customers ─────────────────────────────────────
// Customer report: total customers, new customers (last 30 days), customers
// with dues, repeat customers, top customers by LTV.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const report = await getCustomerReport(ctx.tenant.id)
    return json({ report, generatedAt: new Date() })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate customer report", 500)
  }
}
