// Consumer order detail
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const order = await db.marketplaceOrder.findFirst({ where: { id, consumerId } })
  if (!order) return errorResponse("Order not found", 404)
  const history = await db.orderStatusHistory.findMany({ where: { orderId: id }, orderBy: { createdAt: "asc" } })
  return json({ order, history })
}
