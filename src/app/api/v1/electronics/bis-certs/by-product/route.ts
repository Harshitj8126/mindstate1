import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCertByProduct } from "@/lib/elec-erp/bis-cert-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bis-certs/by-product ──────────────────────────
// Get the first BIS cert for a product. Query: productId.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const productId = sp.get("productId")
  if (!productId) return errorResponse("productId query param required", 422)
  try {
    const cert = await getCertByProduct(ctx.tenant.id, productId)
    if (!cert) return errorResponse("No BIS cert found for product", 404)
    return json({ cert })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch BIS cert by product", 422)
  }
}
