import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getReviews } from "@/lib/msme-erp/ecom-review-service"
export const runtime = "nodejs"

// Public storefront reviews — no auth check. Returns only published reviews.
export async function GET(req: NextRequest, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params
  const url = new URL(req.url)
  const listingId = url.searchParams.get("listingId") || undefined
  const rating = url.searchParams.get("rating")
  const page = parseInt(url.searchParams.get("page") || "1", 10)
  const pageSize = parseInt(url.searchParams.get("pageSize") || "20", 10)
  try {
    const tenant = await db.tenant.findFirst({
      where: { name: { contains: decodeURIComponent(tenantSlug) } },
      select: { id: true },
    })
    if (!tenant) return errorResponse("Storefront not found", 404)
    const reviews = await getReviews(tenant.id, {
      listingId,
      rating: rating ? parseInt(rating, 10) : undefined,
      page,
      pageSize,
    })
    return json({ reviews })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch storefront reviews", 422)
  }
}
