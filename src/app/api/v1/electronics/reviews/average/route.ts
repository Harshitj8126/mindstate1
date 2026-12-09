import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAverageRating } from "@/lib/elec-erp/review-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reviews/average ───────────────────────────────────
// Average public rating + distribution. Query: reviewType, referenceId, productId.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const reviewType = sp.get("reviewType") || undefined
  const referenceId = sp.get("referenceId") || undefined
  const productId = sp.get("productId") || undefined
  try {
    const result = await getAverageRating(ctx.tenant.id, reviewType, referenceId, productId)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch average rating", 422)
  }
}
