import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { unpauseListing } from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/asset-listings/[id]/unpause ─────────────────────
// Unpause an ASSET listing — also sets AssetListing.isPublished=true.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const listing = await unpauseListing(ctx.tenant.id, id)
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to unpause listing", 422)
  }
}
