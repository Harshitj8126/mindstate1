import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { cancelOndcOrder } from "@/lib/ondc-seller-np-service"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const orderId = body?.message?.order_id || body?.orderId
  try { await cancelOndcOrder(orderId, body?.message?.cancellation?.reason || "Cancelled by buyer"); return json({ context: body?.context || {}, message: { order: { id: orderId, status: "cancelled" } } }) }
  catch (e: any) { return json({ context: body?.context || {}, error: { message: e.message } }, { status: 400 }) }
}
