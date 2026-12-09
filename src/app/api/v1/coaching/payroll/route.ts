import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPayrolls } from "@/lib/coaching-erp/payroll-service"

// ─── GET /api/v1/coaching/payroll ─────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const facultyId = req.nextUrl.searchParams.get("facultyId") || undefined
  const payPeriod = req.nextUrl.searchParams.get("payPeriod") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0

  const result = await listPayrolls(ctx.tenant.id, { facultyId, payPeriod, status, limit, offset })
  return json(result)
}
