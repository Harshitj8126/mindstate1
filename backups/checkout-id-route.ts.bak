import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getCheckoutDetail } from "@/lib/kirana-checkout"

// ─── GET /api/v1/kirana/checkout/[id] ────────────────────────────────────────
// Get a single checkout bill with all details including line items + UPI QR.
// Used by the print/view bill modal.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)

    const { id } = await params
    const result = await getCheckoutDetail(id, ctx.tenant.id)
    if (!result) return errorResponse("Bill not found", 404)

    return json(result)
  } catch (err: any) {
    console.error("[checkout] GET [id] error:", err)
    return errorResponse(err?.message || "Failed to fetch bill", 500)
  }
}
