import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generatePayroll } from "@/lib/coaching-erp/payroll-service"

// ─── POST /api/v1/coaching/payroll/generate ────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  const payPeriod = body.payPeriod
  if (!payPeriod) return errorResponse("payPeriod is required (YYYY-MM)", 422)

  try {
    const result = await generatePayroll(ctx.tenant.id, payPeriod)
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to generate payroll", 422)
  }
}
