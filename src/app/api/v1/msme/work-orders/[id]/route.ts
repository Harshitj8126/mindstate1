import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getWorkOrderDetail } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const workOrder = await getWorkOrderDetail(ctx.tenant.id, id)
    if (!workOrder) return errorResponse("Work order not found", 404)
    return json({ workOrder })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch work order", 422)
  }
}
