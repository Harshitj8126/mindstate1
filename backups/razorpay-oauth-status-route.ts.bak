import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTenantPaymentConfig, isOAuthEnabled } from "@/lib/razorpay-oauth"

// ─── GET /api/v1/billing/razorpay/oauth/status ───────────────────────────────
// Returns the tenant's Razorpay connection status + config (without secrets).
// Used by the dashboard to show "Connected" / "Not Connected" + account info.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const config = await getTenantPaymentConfig(ctx.tenant.id)
  const oauthEnabled = isOAuthEnabled()

  return json({
    connected: config?.status === "active",
    status: config?.status || "not_configured",
    gateway: config?.gateway || "razorpay",
    mode: config?.mode || "test",
    oauthEnabled,
    // Public info (safe to expose to frontend)
    publicToken: config?.publicToken || null,
    razorpayAccountId: config?.razorpayAccountId || null,
    oauthScope: config?.oauthScope || null,
    authorizedAt: config?.authorizedAt?.toISOString() || null,
    accessTokenExpiresAt: config?.accessTokenExpiresAt?.toISOString() || null,
    // Don't expose keyId/keySecret/access_token/refresh_token
  })
}
