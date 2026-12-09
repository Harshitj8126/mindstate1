import { NextRequest, NextResponse } from "next/server"

export const runtime = "nodejs"
export const maxDuration = 15

// Scaffold: GET /api/v1/integrations/oauth/callback
// Phase 2 will add OAuth callback logic (Tally/Zoho/Sheets OAuth flows).
// For Phase 1 this just accepts the callback + returns a placeholder.
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  const error = url.searchParams.get("error")

  if (error) {
    return NextResponse.json({ status: "oauth_error", error }, { status: 400 })
  }

  // Phase 2: exchange `code` for tokens via the provider's adapter.
  return NextResponse.json({
    status: "scaffold",
    message: "OAuth callback received. Handler logic comes in Phase 2.",
    hasCode: !!code,
    hasState: !!state,
  })
}
