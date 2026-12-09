import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getConversationDetail } from "@/lib/inbox-service"

// GET /api/v1/inbox/conversations/[id] — full conversation detail.
//
// Returns: messages (chronological), private notes, labels, assignee,
// customer (Contact) info with masked phone per the calling user's scope.
//
// Marks the conversation as read for the calling user (unreadCount=0,
// lastReadAt=now) so the inbox list updates accordingly.
//
// 403 if the conversation exists but the user's scope filters it out
// (server-side scope enforcement — even direct API requests can't bypass it).
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const detail = await getConversationDetail(ctx, id)
  if (!detail) return errorResponse("Conversation not found or out of scope", 404)

  return json({ conversation: detail })
}
