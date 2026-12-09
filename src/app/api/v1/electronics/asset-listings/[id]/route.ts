import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { unlistProduct } from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

// ─── DELETE /api/v1/electronics/asset-listings/[id] ──────────────────────────
// Unlist an ASSET listing — sets status='unlisted' + AssetListing.isPublished=false.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const listing = await unlistProduct(ctx.tenant.id, id)
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to unlist product", 422)
  }
}
