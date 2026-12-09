import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addPrivateNote } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/note
// Body: { content: string }
//
// Adds a private internal note. Notes are NEVER sent to the customer — they
// are persisted in the PrivateNote table (separate from Message) and emitted
// as a conversation_update SSE event with subtype=note_added.
//
// The frontend renders notes in a distinct amber-tinted panel under the
// message thread, NEVER as a customer-facing bubble.
//
// Two teammates working the same conversation simultaneously each insert
// their own PrivateNote row with their own authorId + timestamp — no
// silent overwrite or duplication.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  if (!body.content || typeof body.content !== "string") {
    return errorResponse("content is required", 400)
  }
  try {
    const result = await addPrivateNote(ctx, id, body.content)
    return json(result)
  } catch (e: any) {
    const msg = e.message || "Failed to add note"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
