import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { sendReply } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/reply
// Body: { content: string }
//
// Sends a teammate reply. Persists a Message row with senderType="teammate",
// senderUserId=<calling user>, deliveryStatus="sent", and emits a new_message
// SSE event so every open inbox client immediately sees the reply.
//
// Server-side scoping:
//   - assertCanAccessConversation returns 403 if the user's scope filters out
//     this conversation (e.g. the conversation belongs to a channel the teammate
//     isn't allowed to see).
//   - canSendReplies=false in the scope → 403.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  if (!body.content || typeof body.content !== "string") {
    return errorResponse("content is required", 400)
  }
  try {
    const result = await sendReply(ctx, id, body.content, { mediaUrl: body.mediaUrl })
    return json(result)
  } catch (e: any) {
    const msg = e.message || "Failed to send reply"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
