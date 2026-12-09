import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCashFlowAlerts } from "@/lib/msme-erp/cash-flow-forecast-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await getCashFlowAlerts(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get cash flow alerts", 422)
  }
}
