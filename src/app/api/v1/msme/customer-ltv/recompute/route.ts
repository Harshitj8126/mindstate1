import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recomputeAllLtv } from "@/lib/msme-erp/customer-ltv-recompute-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const count = await recomputeAllLtv(ctx.tenant.id)
    return json({ count })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to recompute LTV", 422)
  }
}
