import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPrivateNotes, addPrivateNote } from "@/lib/note-service"
import { emitInboxEvent } from "@/lib/inbox-event-bus"

// GET /api/v1/inbox/conversations/[id]/notes
//
// Lists all private notes for a conversation, ordered by createdAt asc.
// Server-side scope enforcement — a scoped-out teammate cannot list notes
// on a conversation they can't see.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const notes = await listPrivateNotes(ctx, id)
    return json({ notes })
  } catch (e: any) {
    const msg = e.message || "Failed to list notes"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}

// POST /api/v1/inbox/conversations/[id]/notes
//
// Adds a private internal note. Notes are NEVER sent to the customer —
// they live in the PrivateNote table, separate from Message. Two teammates
// working the same conversation simultaneously each insert their own
// PrivateNote row with their own authorId + timestamp.
//
// (This route is the plural alias of POST /note — both work. The spec
// specifies /notes, so we add it. The existing /note route remains for
// backwards compatibility with any frontend code that uses it.)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  if (!body.content || typeof body.content !== "string") {
    return errorResponse("content is required", 400)
  }
  try {
    const note = await addPrivateNote(ctx, id, body.content)
    // Emit an SSE event so any open inbox client sees the note appear in real time.
    emitInboxEvent(ctx.tenant.id, {
      type: "conversation_update",
      conversationId: id,
      update: {
        subtype: "note_added",
        note: {
          id: note.id,
          authorId: note.authorId,
          authorName: note.authorName,
          content: note.content,
          createdAt: note.createdAt,
        },
      },
    })
    return json({ note })
  } catch (e: any) {
    const msg = e.message || "Failed to add note"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
