import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { exchangeCodeForTokens, persistOAuthTokens } from "@/lib/razorpay-oauth"

// ─── GET /api/v1/billing/razorpay/oauth/callback ─────────────────────────────
// Razorpay redirects here after the merchant authorizes our platform.
// URL: /api/v1/billing/razorpay/oauth/callback?code=...&state=...
//
// We verify the state CSRF token, exchange the code for access/refresh tokens,
// persist them (encrypted) to TenantPaymentConfig, then redirect to the
// dashboard with a success toast.
//
// This route is UNAUTHENTICATED (Razorpay can't pass our auth cookie) — the
// state token is what proves the callback is from a flow WE initiated.

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  const error = url.searchParams.get("error")

  if (error) {
    // User denied authorization
    const errorDesc = url.searchParams.get("error_description") || "Authorization denied"
    return NextResponse.redirect(
      new URL(`/?razorpay_error=${encodeURIComponent(errorDesc)}`, url.origin),
    )
  }

  if (!code || !state) {
    return NextResponse.redirect(
      new URL("/?razorpay_error=missing_code_or_state", url.origin),
    )
  }

  // Verify the state — find the tenant by the state we stored
  const config = await db.tenantPaymentConfig.findFirst({
    where: { oauthScope: state, status: "pending" },
  })
  if (!config) {
    return NextResponse.redirect(
      new URL("/?razorpay_error=invalid_state", url.origin),
    )
  }

  try {
    // Exchange the code for tokens
    const tokens = await exchangeCodeForTokens(code)

    // Persist the tokens (encrypted) to the tenant's config
    await persistOAuthTokens(config.tenantId, tokens)

    // Clear the state (it's one-time use)
    await db.tenantPaymentConfig.update({
      where: { tenantId: config.tenantId },
      data: { oauthScope: "read_write" }, // reset to the actual scope
    })

    // Redirect to dashboard with success
    return NextResponse.redirect(
      new URL("/?razorpay_connected=true", url.origin),
    )
  } catch (err: any) {
    console.error("[razorpay/oauth/callback] Token exchange failed:", err?.message || err)
    return NextResponse.redirect(
      new URL(`/?razorpay_error=${encodeURIComponent(err?.message || "token_exchange_failed")}`, url.origin),
    )
  }
}
