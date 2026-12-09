import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { disconnectPaymentGateway } from "@/lib/razorpay-oauth"

// ─── POST /api/v1/billing/razorpay/oauth/disconnect ─────────────────────────
// Disconnects the tenant's Razorpay account (deletes the config).
// In production, should also call Razorpay's revoke endpoint to invalidate
// the access/refresh tokens server-side.

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    await disconnectPaymentGateway(ctx.tenant.id)
    return json({ success: true, message: "Razorpay account disconnected" })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to disconnect", 500)
  }
}
