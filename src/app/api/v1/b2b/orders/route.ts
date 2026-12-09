// B2B orders — create + list
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createB2BOrder, listB2BOrders } from "@/lib/b2b-order-service"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const role = (sp.get("role") || "seller") as "seller" | "buyer"
  const result = await listB2BOrders(ctx.tenant.id, role, { status: sp.get("status") || undefined, paymentStatus: sp.get("paymentStatus") || undefined }, { limit: Number(sp.get("limit") || 20), offset: Number(sp.get("offset") || 0) })
  return json(result)
}
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  try { const order = await createB2BOrder({ sellerTenantId: ctx.tenant.id, buyerTenantId: body.buyerTenantId, items: body.items || [], buyerGstin: body.buyerGstin, deliveryAddress: body.deliveryAddress, paymentTerms: body.paymentTerms || "net_30", notes: body.notes }); return json({ order }, 201) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
