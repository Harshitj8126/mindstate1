import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { deletePrivateNote } from "@/lib/note-service"
import { emitInboxEvent } from "@/lib/inbox-event-bus"

// DELETE /api/v1/inbox/conversations/[id]/notes/[noteId]
//
// Deletes a private note. Authorization:
//   - the note's author can delete their own note
//   - the tenant owner can delete any note
//
// Server-side scope enforcement — the note's conversation must be in the
// user's scope, even for the author (their scope may have been tightened
// after they wrote the note).
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; noteId: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id, noteId } = await params
  try {
    await deletePrivateNote(ctx, noteId)
    emitInboxEvent(ctx.tenant.id, {
      type: "conversation_update",
      conversationId: id,
      update: { subtype: "note_removed", noteId },
    })
    return json({ ok: true })
  } catch (e: any) {
    const msg = e.message || "Failed to delete note"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
