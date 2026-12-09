import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAmcRenewalsDue } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc/renewals-due ───────────────────────────────
// query: daysBeforeExpiry
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const daysParam = req.nextUrl.searchParams.get("daysBeforeExpiry")
  const daysBeforeExpiry = daysParam ? parseInt(daysParam, 10) || 30 : 30
  try {
    const contracts = await getAmcRenewalsDue(ctx.tenant.id, daysBeforeExpiry)
    return json({ contracts, daysBeforeExpiry })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch AMC renewals due", 422)
  }
}
