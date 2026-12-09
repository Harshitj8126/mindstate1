import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getListingAnalytics } from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/asset-listings/analytics ────────────────────────
// Aggregate analytics across listings. Query: dateFrom, dateTo, productId, isFeatured.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  const productId = sp.get("productId") || undefined
  const isFeaturedRaw = sp.get("isFeatured")
  const isFeatured =
    isFeaturedRaw === "true" ? true :
    isFeaturedRaw === "false" ? false : undefined

  const dateRange: { from?: Date; to?: Date } | undefined =
    dateFrom || dateTo ? {
      from: dateFrom ? new Date(dateFrom) : undefined,
      to: dateTo ? new Date(dateTo) : undefined,
    } : undefined

  try {
    const result = await getListingAnalytics(ctx.tenant.id, {
      dateRange,
      productId,
      isFeatured,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute analytics", 422)
  }
}
