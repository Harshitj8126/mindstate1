import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const orderId = body?.message?.order_id || body?.orderId
  if (orderId) {
    const order = await db.ondcOrder.findFirst({ where: { ondcOrderId: orderId } })
    if (order) return json({ context: body?.context || {}, message: { order: { id: orderId, status: order.status, payment: { status: order.paymentStatus }, fulfillment: { status: order.fulfillmentStatus } } } })
  }
  return json({ context: body?.context || {}, message: { order: { id: orderId, status: "unknown" } } })
}
