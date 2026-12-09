import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const conversation = await db.conversation.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      chatbot: { select: { name: true } },
      messages: { orderBy: { createdAt: "asc" } },
    },
  })
  if (!conversation) return errorResponse("Conversation not found", 404)

  return json({
    conversation: {
      id: conversation.id,
      channel: conversation.channel,
      sessionId: conversation.sessionId,
      startedAt: conversation.startedAt.toISOString(),
      lastMessageAt: conversation.lastMessageAt.toISOString(),
      messageCount: conversation.messageCount,
      escalated: conversation.escalated,
      resolved: conversation.resolved,
      chatbotName: conversation.chatbot.name,
      messages: conversation.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        modelUsed: m.modelUsed,
        responseMs: m.responseMs,
        cacheHit: m.cacheHit,
        confidence: m.confidence,
        createdAt: m.createdAt.toISOString(),
      })),
    },
  })
}

// Mark conversation resolved / escalated
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const conversation = await db.conversation.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!conversation) return errorResponse("Conversation not found", 404)

  const updated = await db.conversation.update({
    where: { id },
    data: {
      resolved: body.resolved !== undefined ? body.resolved : conversation.resolved,
      escalated: body.escalated !== undefined ? body.escalated : conversation.escalated,
    },
  })
  return json({ conversation: updated })
}
