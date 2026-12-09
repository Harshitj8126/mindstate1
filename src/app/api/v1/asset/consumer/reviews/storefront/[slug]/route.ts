// Public reviews for a storefront (by slug)
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { listReviewsForStorefront } from "@/lib/reviews-service"
import { db } from "@/lib/db"
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const storefront = await db.assetStorefront.findUnique({ where: { slug } })
  if (!storefront) return errorResponse("Storefront not found", 404)
  const sp = req.nextUrl.searchParams
  const result = await listReviewsForStorefront(storefront.id, { limit: Number(sp.get("limit") || 10), offset: Number(sp.get("offset") || 0) })
  return json(result)
}
