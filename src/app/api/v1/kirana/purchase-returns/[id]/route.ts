import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getPurchaseReturn } from "@/lib/kirana-purchase-returns"

// ─── GET /api/v1/kirana/purchase-returns/[id] ────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const record = await getPurchaseReturn(ctx.tenant.id, id)
    if (!record) return errorResponse("Purchase return not found", 404)
    return json({ purchaseReturn: record })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch purchase return", 500)
  }
}
