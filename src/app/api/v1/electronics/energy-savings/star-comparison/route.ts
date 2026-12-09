import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getStarRatingComparison } from "@/lib/elec-erp/energy-savings-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/energy-savings/star-comparison ───────────────────
// Query: productId
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const productId = sp.get("productId")
  if (!productId) return errorResponse("productId query param required", 422)
  try {
    const result = await getStarRatingComparison(ctx.tenant.id, productId)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute star comparison", 422)
  }
}
