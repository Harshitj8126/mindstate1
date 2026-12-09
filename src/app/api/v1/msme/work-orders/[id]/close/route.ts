import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { closeWorkOrder } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const workOrder = await closeWorkOrder(ctx.tenant.id, id)
    return json({ workOrder })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to close work order", 422)
  }
}
