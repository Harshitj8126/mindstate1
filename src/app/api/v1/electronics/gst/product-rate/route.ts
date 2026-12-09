import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getGstForProduct } from "@/lib/elec-erp/gst-billing-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/gst/product-rate ────────────────────────────────
// getGstForProduct (query: productId)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const productId = req.nextUrl.searchParams.get("productId")
  if (!productId) return errorResponse("Query parameter 'productId' is required", 400)
  try {
    const gst = await getGstForProduct(ctx.tenant.id, productId)
    return json({ gst })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch GST for product", 422)
  }
}
