import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGoogleSheetsConfigured, getGoogleAuthUrl } from "@/lib/integrations/google-sheets-connector"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/integrations/google-sheets/connect
// Returns the Google OAuth2 authorization URL. The frontend opens this URL
// in a popup or redirects to it. After consent, Google redirects to /callback.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can connect Google Sheets", 403)

  if (!getGoogleSheetsConfigured()) {
    return errorResponse("Google Sheets integration is not configured. Set GOOGLE_SHEETS_CLIENT_ID and GOOGLE_SHEETS_CLIENT_SECRET in .env.", 503)
  }

  const state = ctx.tenant.id // pass the tenantId through the OAuth flow
  const authUrl = getGoogleAuthUrl(state)

  return json({ authUrl })
}
