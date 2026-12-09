import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addLabelToConversation } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/labels
// Body: { labelId: string }
//
// Tags the conversation with a label. Idempotent — re-adding an existing
// label is a no-op (uses upsert). Emits a conversation_update SSE event.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  if (!body.labelId) return errorResponse("labelId is required", 400)
  try {
    await addLabelToConversation(ctx, id, body.labelId)
    return json({ ok: true })
  } catch (e: any) {
    const msg = e.message || "Failed to add label"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
