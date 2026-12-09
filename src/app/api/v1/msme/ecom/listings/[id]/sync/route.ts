import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { syncListingFromCatalog } from "@/lib/msme-erp/ecom-listing-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const listing = await syncListingFromCatalog(ctx.tenant.id, id)
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to sync listing", 422)
  }
}
