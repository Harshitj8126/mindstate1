import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getWorkOrderCostVariance } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const variance = await getWorkOrderCostVariance(ctx.tenant.id, id)
    return json(variance)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute cost variance", 422)
  }
}
