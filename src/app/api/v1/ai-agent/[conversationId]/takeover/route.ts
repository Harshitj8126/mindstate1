// ─── /api/v1/ai-agent/[conversationId]/takeover ─────────────────────────────
// POST — take over the conversation: immediately pause the AI + set the
// cooldown. The teammate's reply (sent via /api/v1/inbox/conversations/[id]/reply)
// separately calls pauseOnTeammateReply, but this endpoint lets the owner
// pre-emptively take over WITHOUT sending a reply (e.g. they want to draft
// a thoughtful response first).

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { takeOver } from "@/lib/ai-agent-service"

export const runtime = "nodejs"

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { conversationId } = await params
  if (!conversationId) return errorResponse("conversationId is required", 422)
  try {
    const state = await takeOver(ctx.tenant.id, conversationId, ctx.user.id)
    return json({ state })
  } catch (e: any) {
    return errorResponse(`Failed to take over: ${e?.message || e}`, 500)
  }
}
