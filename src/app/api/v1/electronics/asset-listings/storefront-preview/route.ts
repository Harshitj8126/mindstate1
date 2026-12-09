import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getStorefrontPreview } from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/asset-listings/storefront-preview ───────────────
// Returns the tenant's storefront preview (categories + featured + recent).
// Only `listed` listings are included.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const preview = await getStorefrontPreview(ctx.tenant.id)
    return json(preview)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch storefront preview", 422)
  }
}
