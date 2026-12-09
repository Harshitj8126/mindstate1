import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { forecastCashFlow } from "@/lib/msme-erp/cash-flow-forecast-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const days = parseInt(url.searchParams.get("days") || "90", 10)
  try {
    const forecast = await forecastCashFlow(ctx.tenant.id, days)
    return json({ forecast })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to forecast cash flow", 422)
  }
}
