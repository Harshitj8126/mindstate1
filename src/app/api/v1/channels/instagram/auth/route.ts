import { NextRequest, NextResponse } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getInstagramAuthUrl } from "@/lib/instagram-service"

// ─── GET /api/v1/channels/instagram/auth ────────────────────────────────────
// Returns the Meta OAuth URL the browser should navigate to. The frontend
// either:
//   - window.location.href = authUrl (real Meta flow), or
//   - shows a "Meta app not configured — running demo flow" notice then
//     opens authUrl (the local /callback?demo=1 fallback URL)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { authUrl, demo } = getInstagramAuthUrl(ctx.tenant.id)
  return json({ authUrl, demo, message: demo ? "Instagram integration requires Meta app configuration — running simulated OAuth flow." : null })
}
