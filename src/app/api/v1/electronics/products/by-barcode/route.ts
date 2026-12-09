import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getProductByBarcode, getProductsWithSpecs } from "@/lib/elec-erp/product-enrichment-service"
import { getSerialByImei, getSerialByNumber } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/products/by-barcode ──────────────────────────
// product lookup by barcode/IMEI (query: code)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const code = req.nextUrl.searchParams.get("code")
  if (!code) return errorResponse("Query parameter 'code' is required", 400)
  try {
    // 1) Try product.barcode match.
    const product = await getProductByBarcode(ctx.tenant.id, code)
    if (product) return json({ found: true, kind: "product", product })

    // 2) Try IMEI match (mobiles).
    const byImei = await getSerialByImei(ctx.tenant.id, code)
    if (byImei) return json({ found: true, kind: "serial-imei", serial: byImei })

    // 3) Try serial-number match (other electronics).
    const bySerial = await getSerialByNumber(ctx.tenant.id, code)
    if (bySerial) return json({ found: true, kind: "serial-number", serial: bySerial })

    // 4) Fallback: a substring search across the catalog (best-effort).
    const fallback = await getProductsWithSpecs(ctx.tenant.id, {
      search: code, page: 1, pageSize: 5,
    })
    if (fallback.products.length > 0) {
      return json({ found: true, kind: "search", products: fallback.products, total: fallback.total })
    }
    return json({ found: false, kind: null, product: null }, 404)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to lookup product by barcode", 422)
  }
}
