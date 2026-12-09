import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { assertCanAccessConversation } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/read
//
// Marks the conversation as read for the calling user. Sets
// ConversationRead.lastReadAt=now + unreadCount=0. Idempotent — upserts the
// row. Server-side scope enforcement via assertCanAccessConversation so a
// scoped-out teammate cannot mark a hidden conversation as read (and so
// cannot reset its unread counter).
//
// The GET /api/v1/inbox/conversations/[id] endpoint already auto-marks as
// read when the detail view is opened; this route exists for the case where
// the user wants to mark a conversation as read WITHOUT opening the full
// detail (e.g. quick-clear from the list view).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const canAccess = await assertCanAccessConversation(ctx, id)
  if (!canAccess) return errorResponse("Conversation not found or out of scope", 404)

  await db.conversationRead.upsert({
    where: { conversationId_userId: { conversationId: id, userId: ctx.user.id } },
    update: { lastReadAt: new Date(), unreadCount: 0 },
    create: { conversationId: id, userId: ctx.user.id, lastReadAt: new Date(), unreadCount: 0 },
  })

  return json({ ok: true, conversationId: id, unreadCount: 0 })
}
