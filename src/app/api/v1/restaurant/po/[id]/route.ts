import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getPO } from "@/lib/restaurant-erp/po-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/po/[id] ───────────────────────────────────────────
// Get a single PO with its GRNs.
export async function GET(
  req: NextRequest,
  ctxUrl: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { id } = await ctxUrl.params
  const result = await getPO(ctx.tenant.id, id)
  if (!result.success) {
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
