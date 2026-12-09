// Public rating summary for a listing
import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { getListingRatingSummary } from "@/lib/reviews-service"
export async function GET(req: NextRequest, { params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await params
  const summary = await getListingRatingSummary(listingId)
  return json(summary)
}
