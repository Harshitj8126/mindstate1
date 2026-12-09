import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approvePayroll } from "@/lib/coaching-erp/payroll-service"

// ─── POST /api/v1/coaching/payroll/[id]/approve ────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const payroll = await approvePayroll(ctx.tenant.id, id, ctx.user.id)
    return json({ payroll })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to approve payroll", 422)
  }
}
