// ─── /api/v1/ai-agent/[conversationId]/resume ───────────────────────────────
// POST — manually resume the AI on this conversation (clears the pause
// state + transitions to "watching"). Used by the dashboard's "Resume AI"
// button. Bypasses the cooldown — the AI resumes immediately.

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { resumeManually } from "@/lib/ai-agent-service"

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
    const state = await resumeManually(ctx.tenant.id, conversationId)
    return json({ state })
  } catch (e: any) {
    return errorResponse(`Failed to resume AI: ${e?.message || e}`, 500)
  }
}
