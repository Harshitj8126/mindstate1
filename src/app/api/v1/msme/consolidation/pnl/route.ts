import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getConsolidatedPnl } from "@/lib/msme-erp/multi-branch-consolidation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  const branchIds = url.searchParams.get("branchIds") ? url.searchParams.get("branchIds")!.split(",") : undefined
  if (!startDate || !endDate) return errorResponse("startDate + endDate are required", 422)
  try {
    const pnl = await getConsolidatedPnl(ctx.tenant.id, {
      startDate: new Date(startDate),
      endDate: new Date(endDate),
      branchIds,
    })
    return json(pnl)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch consolidated P&L", 422)
  }
}
