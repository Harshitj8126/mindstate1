import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { verifyAddOnPayment } from "@/lib/add-on-billing-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/admin/billing/add-on/verify
// Owner-only. Verifies the Razorpay checkout signature returned by the JS
// SDK after a successful add-on purchase. If the signature is valid, flips
// the AddOnPurchase to "paid" + creates the UsageAllowanceOverride (the
// actual limit increment). In DEV MODE, the signature check is skipped.
const bodySchema = z.object({
  razorpay_payment_id: z.string().min(1),
  razorpay_order_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can verify add-on payments", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const result = await verifyAddOnPayment({
      tenantId: ctx.tenant.id,
      razorpay_payment_id: parsed.data.razorpay_payment_id,
      razorpay_order_id: parsed.data.razorpay_order_id,
      razorpay_signature: parsed.data.razorpay_signature,
    })
    if (!result.verified) {
      return errorResponse(result.error || "Payment verification failed", 400)
    }
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to verify add-on payment", 400)
  }
}
