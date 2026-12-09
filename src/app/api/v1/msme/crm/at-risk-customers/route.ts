import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAtRiskCustomers } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const daysSinceLastOrderParam = url.searchParams.get("daysSinceLastOrder")
  const daysSinceLastOrder = daysSinceLastOrderParam ? parseInt(daysSinceLastOrderParam) : 180
  try {
    const customers = await getAtRiskCustomers(ctx.tenant.id, daysSinceLastOrder)
    return json({ customers })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch at-risk customers", 422)
  }
}
