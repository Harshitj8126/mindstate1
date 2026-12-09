// ─── /api/v1/ai-agent/[conversationId]/state ─────────────────────────────────
// GET — return the current AI agent state for the conversation (creates a
// "watching" state row if none exists). Used by the dashboard to show
// what the AI is doing on a specific conversation.

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getOrCreateState } from "@/lib/ai-agent-service"

export const runtime = "nodejs"

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { conversationId } = await params
  if (!conversationId) return errorResponse("conversationId is required", 422)
  try {
    const state = await getOrCreateState(ctx.tenant.id, conversationId)
    return json({ state })
  } catch (e: any) {
    return errorResponse(`Failed to load AI agent state: ${e?.message || e}`, 500)
  }
}
