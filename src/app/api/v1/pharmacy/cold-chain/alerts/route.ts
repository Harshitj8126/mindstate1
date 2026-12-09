import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOutOfRangeAlerts, getColdChainStats } from "@/lib/pharmacy-erp/cold-chain-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const [alerts, stats] = await Promise.all([
      getOutOfRangeAlerts(ctx.tenant.id),
      getColdChainStats(ctx.tenant.id),
    ])
    return json({ alerts, stats })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch alerts", 422)
  }
}
