import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createRazorpayLink } from "@/lib/coaching-erp/fee-extension-service"

// ─── POST /api/v1/coaching/fees/online-payment-link ─────────────────────────
// Body: { feeId } → generates Razorpay payment link.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  if (!body.feeId) return errorResponse("feeId is required", 422)
  try {
    const result = await createRazorpayLink(ctx.tenant.id, body.feeId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create Razorpay link", 422)
  }
}
