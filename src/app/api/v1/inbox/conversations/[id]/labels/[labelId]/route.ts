import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { removeLabelFromConversation } from "@/lib/inbox-service"

// DELETE /api/v1/inbox/conversations/[id]/labels/[labelId]
//
// Removes a label from the conversation. Idempotent — removing a label that
// isn't on the conversation is a no-op.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; labelId: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id, labelId } = await params
  try {
    await removeLabelFromConversation(ctx, id, labelId)
    return json({ ok: true })
  } catch (e: any) {
    const msg = e.message || "Failed to remove label"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
