// Public reviews for a listing
import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { listReviewsForListing } from "@/lib/reviews-service"
export async function GET(req: NextRequest, { params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await params
  const sp = req.nextUrl.searchParams
  const result = await listReviewsForListing(listingId, { limit: Number(sp.get("limit") || 10), offset: Number(sp.get("offset") || 0) })
  return json(result)
}
