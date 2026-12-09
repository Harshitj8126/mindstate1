// Public — get effective refund policy for a listing (no auth, for ASSET app)
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getEffectivePolicyForListing, computeListingRefundFields } from "@/lib/refund-policy-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await params
  const policy = await getEffectivePolicyForListing(listingId)
  if (!policy) return errorResponse("No policy found for this listing", 404)
  const fields = await computeListingRefundFields(listingId)
  return json({ policy, ...fields })
}
