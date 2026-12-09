import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getPurchaseOrder } from "@/lib/kirana-purchase-orders"

// ─── GET /api/v1/kirana/purchase-orders/[id] ─────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const record = await getPurchaseOrder(ctx.tenant.id, id)
    if (!record) return errorResponse("Purchase order not found", 404)
    return json({ purchaseOrder: record })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch purchase order", 500)
  }
}
