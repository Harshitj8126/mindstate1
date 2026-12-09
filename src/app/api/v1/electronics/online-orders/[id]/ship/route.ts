import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markShipped } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/online-orders/[id]/ship ────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const order = await markShipped(ctx.tenant.id, id)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to ship order", 422)
  }
}
