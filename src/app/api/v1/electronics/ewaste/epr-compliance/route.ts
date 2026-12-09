import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getEprCompliance, currentFy } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ewaste/epr-compliance ────────────────────────────
// Query: fy (default current FY)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const fy = sp.get("fy") || currentFy()
  try {
    const compliance = await getEprCompliance(ctx.tenant.id, fy)
    return json(compliance)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch EPR compliance", 422)
  }
}
