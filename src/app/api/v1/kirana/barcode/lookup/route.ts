import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { lookupProduct } from "@/lib/kirana-barcode"

// ─── GET /api/v1/kirana/barcode/lookup?code=XXXX ─────────────────────────────
// Look up a product by barcode (exact), SKU (case-insensitive), or name
// (case-insensitive contains). Used by the POS barcode scanner + AI tools.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const code = req.nextUrl.searchParams.get("code") || ""
  if (!code.trim()) {
    return errorResponse("Missing required query param 'code'", 400)
  }

  const product = await lookupProduct(ctx.tenant.id, code)
  if (!product) return errorResponse("Product not found", 404)

  return json({ product })
}
