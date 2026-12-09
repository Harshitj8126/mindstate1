import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTds24Q } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const quarter = parseInt(url.searchParams.get("quarter") || "0")
  const fy = url.searchParams.get("fy")
  if (!quarter || quarter < 1 || quarter > 4) return errorResponse("quarter (1-4) is required", 422)
  if (!fy) return errorResponse("fy is required", 422)
  try {
    const result = await getTds24Q(ctx.tenant.id, quarter, fy)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch TDS 24Q", 422)
  }
}
