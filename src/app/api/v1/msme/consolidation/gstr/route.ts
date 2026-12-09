import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getConsolidatedGstr } from "@/lib/msme-erp/multi-branch-consolidation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const month = url.searchParams.get("month")
  const fy = url.searchParams.get("fy")
  const branchIds = url.searchParams.get("branchIds") ? url.searchParams.get("branchIds")!.split(",") : undefined
  if (!month || !fy) return errorResponse("month + fy are required", 422)
  try {
    const gstr = await getConsolidatedGstr(ctx.tenant.id, {
      month: parseInt(month), fy, branchIds,
    })
    return json(gstr)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch consolidated GSTR", 422)
  }
}
