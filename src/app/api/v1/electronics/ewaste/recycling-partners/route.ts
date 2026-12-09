import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getRecyclingPartners } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ewaste/recycling-partners ────────────────────────
// Returns Supplier records with supplierType containing 'recycler'.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const partners = await getRecyclingPartners(ctx.tenant.id)
    return json({ partners })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list recycling partners", 422)
  }
}
