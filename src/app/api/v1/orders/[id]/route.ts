// Merchant order detail
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const order = await db.marketplaceOrder.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!order) return errorResponse("Order not found", 404)
  const history = await db.orderStatusHistory.findMany({ where: { orderId: id }, orderBy: { createdAt: "asc" } })
  return json({ order, history })
}
