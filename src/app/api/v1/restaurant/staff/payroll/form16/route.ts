import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateForm16 } from "@/lib/restaurant-erp/payroll-service"

export const runtime = "nodejs"
export const maxDuration = 20

// ─── GET /api/v1/restaurant/staff/payroll/form16?staffName=...&fy=2025-26 ─────
// PRD §11.4 — annual Form 16. Returns a JSON structure aggregating all
// RestStaffShift rows for the staff in the financial year (April 1 – March
// 31). The actual PDF generation is out of scope for this phase — just the
// data.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const staffName = sp.get("staffName")
  const fy = sp.get("fy")
  if (!staffName) return errorResponse("staffName query parameter is required", 422)
  if (!fy) return errorResponse("fy query parameter is required (e.g., 2025-26)", 422)

  const result = await generateForm16(ctx.tenant.id, staffName, fy)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
