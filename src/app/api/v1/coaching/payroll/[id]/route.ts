import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getPayroll, updatePayroll } from "@/lib/coaching-erp/payroll-service"

// ─── GET /api/v1/coaching/payroll/[id] ─────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const payroll = await getPayroll(ctx.tenant.id, id)
  if (!payroll) return errorResponse("Payroll not found", 404)
  return json({ payroll })
}

// ─── PATCH /api/v1/coaching/payroll/[id] (pre-approval edits) ──────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const payroll = await updatePayroll(ctx.tenant.id, id, {
      totalPayout: body.totalPayout,
      netPayout: body.netPayout,
      deductionsJson: body.deductionsJson,
    })
    return json({ payroll })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update payroll", 422)
  }
}
