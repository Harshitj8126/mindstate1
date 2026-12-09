import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getEprReport, currentFy } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ewaste/epr-report ────────────────────────────────
// Query: fy (default current FY — April 1 to March 31)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const fy = sp.get("fy") || currentFy()
  try {
    const report = await getEprReport(ctx.tenant.id, fy)
    return json(report)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch EPR report", 422)
  }
}
