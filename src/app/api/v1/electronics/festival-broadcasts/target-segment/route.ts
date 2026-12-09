import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTargetSegmentCustomers } from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/festival-broadcasts/target-segment ───────────────
// Resolve a target segment into the list of customer phone numbers + count.
// Query: segment (e.g. "all_buyers", "amc_holders", "past_buyers_category_TV").
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const segment = sp.get("segment")
  if (!segment) return errorResponse("segment query parameter required", 422)
  try {
    const result = await getTargetSegmentCustomers(ctx.tenant.id, segment)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to resolve target segment", 422)
  }
}
