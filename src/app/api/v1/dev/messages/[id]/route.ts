import { NextRequest, NextResponse } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/messages/[id] — message detail + delivery status.
// Returns the message row + the linked conversation's basic fields.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "messages:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const message = await db.message.findUnique({
    where: { id },
    include: {
      conversation: {
        select: {
          id: true,
          tenantId: true,
          channel: true,
          sessionId: true,
          connectedChannelId: true,
          contactId: true,
        },
      },
    },
  })
  if (!message || message.conversation.tenantId !== ctx.tenant.id) {
    // We can't directly filter tenantId on the include — so we do the check
    // after the fetch. To avoid leaking existence across tenants, return
    // 404 for both "not found" and "wrong tenant".
    return errorResponse("Message not found", 404)
  }

  return json({
    message: {
      id: message.id,
      conversationId: message.conversationId,
      role: message.role,
      content: message.content,
      modelUsed: message.modelUsed,
      responseMs: message.responseMs,
      cacheHit: message.cacheHit,
      confidence: message.confidence,
      knowledgeSource: message.knowledgeSource,
      senderType: message.senderType,
      senderUserId: message.senderUserId,
      deliveryStatus: message.deliveryStatus,
      isFlagged: message.isFlagged,
      createdAt: message.createdAt.toISOString(),
    },
    conversation: {
      id: message.conversation.id,
      channel: message.conversation.channel,
      sessionId: message.conversation.sessionId,
      connectedChannelId: message.conversation.connectedChannelId,
      contactId: message.conversation.contactId,
    },
  })
}
