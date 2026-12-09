import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGoodsReceivedNote } from "@/lib/kirana-purchase-orders"

// ─── GET /api/v1/kirana/goods-received-notes/[id] ────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const record = await getGoodsReceivedNote(ctx.tenant.id, id)
    if (!record) return errorResponse("Goods received note not found", 404)
    return json({ goodsReceivedNote: record })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch goods received note", 500)
  }
}
