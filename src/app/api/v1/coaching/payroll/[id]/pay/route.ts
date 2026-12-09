import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { payViaRazorpayX } from "@/lib/coaching-erp/payroll-service"

// ─── POST /api/v1/coaching/payroll/[id]/pay ────────────────────────────────
// Pay via mock Razorpay X. Returns UniversalPayment + fake txnId.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const result = await payViaRazorpayX(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to pay payroll", 422)
  }
}
