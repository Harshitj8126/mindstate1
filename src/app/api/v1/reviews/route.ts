// Merchant reviews — list + detail
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listReviewsForTenant } from "@/lib/reviews-service"
import { db } from "@/lib/db"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const result = await listReviewsForTenant(ctx.tenant.id, {
    rating: sp.get("rating") ? Number(sp.get("rating")) : undefined,
    status: sp.get("status") || undefined,
    listingId: sp.get("listingId") || undefined,
  }, { limit: Number(sp.get("limit") || 20), offset: Number(sp.get("offset") || 0) })
  return json(result)
}
