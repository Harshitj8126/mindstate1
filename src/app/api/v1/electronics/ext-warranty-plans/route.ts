import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPlanCatalog as onsitegoSync } from "@/lib/elec-erp/onsitego-service"
import { getPlanCatalog as gowarrantySync } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ext-warranty-plans ───────────────────────────────
// Query: productId (required), partner (default 'ONSITEGO').
// Dispatches based on the `partner` query param.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const productId = sp.get("productId")
  if (!productId) return errorResponse("productId is required", 422)
  const partner = (sp.get("partner") || "ONSITEGO").toUpperCase()
  try {
    if (partner === "ONSITEGO") {
      const result = await onsitegoSync(ctx.tenant.id, productId)
      return json(result)
    }
    if (partner === "GOWARRANTY") {
      const result = await gowarrantySync(ctx.tenant.id, productId)
      return json(result)
    }
    return errorResponse(`Unsupported partner: ${partner}`, 422)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch warranty plans", 422)
  }
}
