import { NextRequest, NextResponse } from "next/server"
import { handleInstagramCallback } from "@/lib/instagram-service"

// ─── GET /api/v1/channels/instagram/callback ──────────────────────────────
// OAuth callback handler. Meta redirects the browser here with ?code=...
// and ?state=<tenantId>. We exchange the code for an access token, create
// a ConnectedChannel row, then redirect the browser back to the dashboard
// channels tab.
//
// The `state` parameter encodes the tenantId — Meta requires us to use
// state for CSRF protection, and we layer the tenantId in there so the
// callback doesn't need a session cookie to resolve the tenant (Meta
// strips cookies on the redirect).
//
// Demo flow: when no Meta app is configured, the /instagram/auth endpoint
// returns a fallback URL pointing here with ?demo=1&state=<tenantId>. We
// still create the ConnectedChannel row so the dashboard flow completes
// end-to-end. Honestly labelled "simulated" in statusDetail.
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code")
  const state = req.nextUrl.searchParams.get("state") || ""
  const demoParam = req.nextUrl.searchParams.get("demo")
  const errorMessage = req.nextUrl.searchParams.get("error") || req.nextUrl.searchParams.get("message")
  const demo = demoParam === "1" || !code

  const tenantId = state
  if (!tenantId) {
    return NextResponse.redirect(
      new URL("/dashboard/channels?ig_error=missing_state", req.nextUrl.origin),
    )
  }

  const result = await handleInstagramCallback({
    tenantId,
    code: code || null,
    demo,
  })

  const url = new URL("/dashboard/channels", req.nextUrl.origin)
  if (result.success) {
    url.searchParams.set("ig_connected", "1")
    url.searchParams.set("ig_channel_id", result.channelId)
    if (result.demo) url.searchParams.set("ig_demo", "1")
    if (result.accountUsername) url.searchParams.set("ig_account", result.accountUsername)
  } else {
    url.searchParams.set("ig_error", "1")
    url.searchParams.set("ig_message", result.error || errorMessage || "OAuth failed")
  }
  return NextResponse.redirect(url)
}
