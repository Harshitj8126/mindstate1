import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOnlineOrderById } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/online-orders/[id] ──────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const order = await getOnlineOrderById(ctx.tenant.id, id)
    if (!order) return errorResponse("Online order not found", 404)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch online order", 422)
  }
}
