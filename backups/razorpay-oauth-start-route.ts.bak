import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getOAuthStartUrl, isOAuthEnabled } from "@/lib/razorpay-oauth"
import { db } from "@/lib/db"

// ─── GET /api/v1/billing/razorpay/oauth/start ────────────────────────────────
// Initiates the Razorpay OAuth flow. Returns the authorization URL the
// frontend should open in a new tab. The state (CSRF token) is stored on
// the tenant's payment config for verification on callback.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isOAuthEnabled()) {
    return errorResponse(
      "Razorpay OAuth is not configured. Set RAZORPAY_OAUTH_CLIENT_ID and RAZORPAY_OAUTH_SECRET env vars, or use manual key entry via /api/v1/billing/razorpay/keys.",
      503,
    )
  }

  // Generate a CSRF state token
  const state = `${ctx.tenant.id}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`

  // Persist the state so we can verify it on callback
  await db.tenantPaymentConfig.upsert({
    where: { tenantId: ctx.tenant.id },
    create: {
      tenantId: ctx.tenant.id,
      gateway: "razorpay",
      mode: "test",
      status: "pending",
      oauthScope: state, // temporarily store state here
    },
    update: {
      oauthScope: state,
      status: "pending",
    },
  })

  const authorizeUrl = getOAuthStartUrl(state)
  return json({ authorizeUrl, state })
}
