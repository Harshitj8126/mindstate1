import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, setAuthCookie } from "@/lib/api-helpers"
import { signToken } from "@/lib/auth"
import { exchangeGoogleCode } from "@/lib/integrations/google-sheets-connector"
import { createConnection } from "@/lib/integrations/connection-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/integrations/google-sheets/callback?code=X&state=tenantId
// Google OAuth2 callback. Exchanges the code for tokens, creates a
// connection, and redirects to the dashboard.
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state") // tenantId
  const error = url.searchParams.get("error")

  if (error) {
    return new Response(`OAuth error: ${error}`, { status: 400, headers: { "Content-Type": "text/plain" } })
  }
  if (!code || !state) {
    return new Response("Missing code or state parameter", { status: 400, headers: { "Content-Type": "text/plain" } })
  }

  try {
    // Exchange the code for tokens.
    const tokens = await exchangeGoogleCode(code)

    // Get the spreadsheet ID from the query (if the user passed it).
    const spreadsheetId = url.searchParams.get("spreadsheetId") || ""

    // Create the connection for this tenant.
    const result = await createConnection(state, "system", {
      provider: "google_sheets",
      displayName: `Google Sheet ${spreadsheetId ? `(${spreadsheetId.slice(0, 8)}…)` : "(connect first)"}`,
      config: spreadsheetId ? { spreadsheetId } : {},
      credentials: {
        type: "oauth",
        value: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
      },
      syncFrequencyMinutes: 60,
    })

    // Redirect to the dashboard integrations tab.
    const redirectUrl = `${url.origin}/?tab=integrations`
    return new Response(null, {
      status: 302,
      headers: { Location: redirectUrl },
    })
  } catch (e: any) {
    return new Response(`Failed to connect Google Sheets: ${e?.message || String(e)}`, { status: 500, headers: { "Content-Type": "text/plain" } })
  }
}
