import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getStorefrontListings } from "@/lib/msme-erp/asset-storefront-service"
export const runtime = "nodejs"

// Public storefront — no auth check.
export async function GET(req: NextRequest, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params
  const url = new URL(req.url)
  const search = url.searchParams.get("search") || undefined
  const page = parseInt(url.searchParams.get("page") || "1", 10)
  const pageSize = parseInt(url.searchParams.get("pageSize") || "24", 10)
  try {
    const tenant = await db.tenant.findFirst({
      where: { name: { contains: decodeURIComponent(tenantSlug) } },
      select: { id: true },
    })
    if (!tenant) return errorResponse("Storefront not found", 404)
    const listings = await getStorefrontListings(tenant.id, { search, page, pageSize })
    return json({ listings })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch storefront listings", 422)
  }
}
