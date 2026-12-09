import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { syncAnalytics } from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/asset-listings/[id]/sync-analytics ─────────────
// Pull viewCount + inquiryCount from the linked AssetListing; map inquiryCount
// → clickCount; count AssetInquiry of type='order' for orderCount.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const listing = await syncAnalytics(ctx.tenant.id, id)
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to sync analytics", 422)
  }
}
