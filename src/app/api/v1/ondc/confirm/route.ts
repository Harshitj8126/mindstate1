import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { handleOndcOrder } from "@/lib/ondc-seller-np-service"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const ctx = body?.context || {}
  const order = body?.message?.order || {}
  try {
    const result = await handleOndcOrder({
      tenantId: ctx.bpp_id || "unknown", ondcOrderId: order.id || `ondc_${Date.now()}`,
      ondcBuyerNpName: ctx.bap_id || "unknown",
      items: order.items || [], deliveryAddress: order.fulfillment?.end?.location || {},
      totalAmountPaise: Math.round((order.quote?.price?.value || 0) * 100),
      rawPayload: JSON.stringify(body),
    })
    return json({ context: ctx, message: { order: { id: result.marketplaceOrderId, status: "confirmed" } } })
  } catch (e: any) { return json({ context: ctx, error: { message: e.message, type: "DOMAIN-ERROR" } }, { status: 400 }) }
}
