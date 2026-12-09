import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTierBenefits } from "@/lib/elec-erp/loyalty-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/loyalty/tier-benefits ──────────────────────────────
// Return the benefits for a tier (Bronze/Silver/Gold/Platinum). Query: tier.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const tier = sp.get("tier") || "Bronze"
  try {
    const benefits = getTierBenefits(tier)
    return json({ benefits })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch tier benefits", 422)
  }
}
