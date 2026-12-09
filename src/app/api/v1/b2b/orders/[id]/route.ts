// B2B order detail + accept + ship + payment + invoice
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getB2BOrder, acceptB2BOrder, shipB2BOrder, recordB2BPayment, generateB2BInvoice } from "@/lib/b2b-order-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const order = await getB2BOrder(id, ctx.tenant.id)
  if (!order) return errorResponse("B2B order not found", 404)
  return json({ order })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const action = body.action || "accept"
  try {
    if (action === "accept") await acceptB2BOrder(ctx.tenant.id, id)
    else if (action === "ship") await shipB2BOrder(ctx.tenant.id, id, body.trackingInfo || {})
    else if (action === "payment") await recordB2BPayment(id, { amountPaise: body.amountPaise || 0, method: body.method || "bank_transfer", reference: body.reference || "" })
    else if (action === "invoice") { const invoice = await generateB2BInvoice(id); return json({ invoice }) }
    else return errorResponse("Unknown action", 400)
    return json({ ok: true })
  } catch (e: any) { return errorResponse(e.message, 400) }
}
