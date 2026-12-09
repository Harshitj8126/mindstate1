import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const order = await db.msmeEcomOrder.findFirst({ where: { id, tenantId: ctx.tenant.id }, include: { orderItems: true } })
    if (!order) return errorResponse("Order not found", 404)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch order", 422)
  }
}
