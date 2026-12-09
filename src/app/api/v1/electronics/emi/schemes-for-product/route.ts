import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getEmiSchemesForProduct } from "@/lib/elec-erp/emi-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/emi/schemes-for-product ────────────────────────
// query: productId
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const productId = req.nextUrl.searchParams.get("productId")
  if (!productId) return errorResponse("Query parameter 'productId' is required", 400)
  try {
    const schemes = await getEmiSchemesForProduct(ctx.tenant.id, productId)
    return json({ schemes })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch EMI schemes for product", 422)
  }
}
