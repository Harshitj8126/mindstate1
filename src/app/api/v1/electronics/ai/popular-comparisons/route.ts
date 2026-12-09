import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { comparePopularProducts } from "@/lib/elec-erp/product-compare-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ai/popular-comparisons ─────────────────────────────
// Return the predefined popular comparison pairs (iPhone vs Galaxy S, etc.)
// resolved against the tenant catalog.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const pairs = await comparePopularProducts(ctx.tenant.id)
    return json({ pairs })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch popular comparisons", 422)
  }
}
