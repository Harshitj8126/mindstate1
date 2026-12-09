// Public rating summary for a storefront
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getStorefrontRatingSummary } from "@/lib/reviews-service"
import { db } from "@/lib/db"
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const storefront = await db.assetStorefront.findUnique({ where: { slug } })
  if (!storefront) return errorResponse("Storefront not found", 404)
  const summary = await getStorefrontRatingSummary(storefront.id)
  return json(summary)
}
