import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getStorefrontCategories } from "@/lib/msme-erp/asset-storefront-service"
export const runtime = "nodejs"

// Public storefront — no auth check. Resolve tenantId from tenantSlug via DB
// query (mirrors asset-storefront-service.getStorefront behaviour).
export async function GET(req: NextRequest, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params
  const url = new URL(req.url)
  const tenantIdFromQuery = url.searchParams.get("tenantId")
  try {
    let tenantId = tenantIdFromQuery || null
    if (!tenantId) {
      const tenant = await db.tenant.findFirst({
        where: { name: { contains: decodeURIComponent(tenantSlug) } },
        select: { id: true },
      })
      if (!tenant) return errorResponse("Storefront not found", 404)
      tenantId = tenant.id
    }
    const categories = await getStorefrontCategories(tenantId)
    return json({ categories })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch storefront categories", 422)
  }
}
