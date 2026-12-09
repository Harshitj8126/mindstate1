import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updatePriceList, expirePriceList } from "@/lib/msme-erp/price-list-service"
export const runtime = "nodejs"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  try {
    const data: any = { ...body }
    if (body.effectiveFrom) data.effectiveFrom = new Date(body.effectiveFrom)
    if (body.effectiveUntil) data.effectiveUntil = new Date(body.effectiveUntil)
    const priceList = await updatePriceList(ctx.tenant.id, id, data)
    return json({ priceList })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update price list", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await expirePriceList(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to expire price list", 422)
  }
}
