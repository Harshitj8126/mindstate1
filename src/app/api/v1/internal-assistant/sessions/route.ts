// ─── /api/v1/internal-assistant/sessions ───────────────────────────────────
// GET — list all InternalAssistantSessions for the authenticated user
// (lightweight summaries, ordered by updatedAt desc).

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listSessions } from "@/lib/internal-assistant-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const url = new URL(req.url)
    const limit = Math.min(Number(url.searchParams.get("limit") || "50"), 200)
    const sessions = await listSessions(ctx.tenant.id, ctx.user.id, limit)
    return json({ sessions })
  } catch (e: any) {
    return errorResponse(`Failed to list sessions: ${e?.message || e}`, 500)
  }
}
