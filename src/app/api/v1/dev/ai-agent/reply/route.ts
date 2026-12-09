import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { db } from "@/lib/db"
import { getPlanConfig } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/dev/ai-agent/reply — trigger an AI reply to a specific message.
//
// Body: { conversationId, message }
//
// This is a synchronous call: it runs the RAG pipeline against the supplied
// `message` text and returns the AI's response. The response is also
// persisted as a new assistant Message row in the conversation.
//
// Use this endpoint when an external script wants to invoke the chatbot
// on behalf of a customer WITHOUT going through the webhook receive flow.
// The conversation must already exist in the tenant.

const postSchema = z.object({
  conversationId: z.string(),
  message: z.string().min(1).max(5000),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "ai_agent:invoke")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const conversation = await db.conversation.findFirst({
    where: { id: parsed.data.conversationId, tenantId: ctx.tenant.id },
    select: {
      id: true,
      channel: true,
      sessionId: true,
      chatbotId: true,
      customerIdentifierHash: true,
    },
  })
  if (!conversation) return errorResponse("Conversation not found", 404)

  const chatbot = conversation.chatbotId
    ? await db.chatbot.findFirst({
        where: { id: conversation.chatbotId, tenantId: ctx.tenant.id },
      })
    : await db.chatbot.findFirst({
        where: { tenantId: ctx.tenant.id, isActive: true },
      })
  if (!chatbot) return errorResponse("No active chatbot for this tenant", 400)

  // Load the last few messages for history context.
  const historyRows = await db.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { role: true, content: true },
  })
  historyRows.reverse()

  const plan = getPlanConfig(ctx.tenant.planTier)
  const { ragQuery } = await import("@/lib/ai")
  const result = await ragQuery({
    chatbot,
    tenantId: ctx.tenant.id,
    message: parsed.data.message,
    plan,
    history: historyRows.map((m) => ({ role: m.role, content: m.content })),
    customerIdentifier: conversation.customerIdentifierHash,
    businessName: ctx.tenant.name,
    businessType: ctx.tenant.businessType,
    channel: (conversation.channel as any) || "widget",
    conversationId: conversation.id,
    sessionId: conversation.sessionId,
    isAuthenticated: false,
  })

  // Persist the assistant message.
  const assistant = await db.message.create({
    data: {
      conversationId: conversation.id,
      role: "assistant",
      content: result.persistedResponse || result.response,
      modelUsed: result.modelUsed,
      responseMs: result.responseMs,
      cacheHit: result.cached,
      confidence: result.confidence,
      knowledgeSource: result.knowledgeSource || (result.cached ? "cache" : result.fallback ? "fallback" : "business-docs"),
      senderType: "api",
      deliveryStatus: "sent",
    },
  })

  await db.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: new Date(), messageCount: { increment: 1 } },
  })

  // Phase 8 — emit message.created event for the AI reply.
  ;(async () => {
    try {
      const { emitEvent } = await import("@/lib/event-emitter")
      await emitEvent(ctx.tenant.id, "message.created", {
        message: {
          id: assistant.id,
          conversationId: conversation.id,
          role: "assistant",
          content: assistant.content,
          senderType: "api",
          deliveryStatus: "sent",
          createdAt: assistant.createdAt.toISOString(),
        },
        conversation: { id: conversation.id, channel: conversation.channel },
        source: "ai_agent_api",
      })
    } catch (e: any) {
      console.error("[dev/ai-agent/reply] emitEvent failed:", e?.message || e)
    }
  })()

  return json({
    message: {
      id: assistant.id,
      conversationId: conversation.id,
      role: assistant.role,
      content: assistant.content,
      modelUsed: assistant.modelUsed,
      createdAt: assistant.createdAt.toISOString(),
    },
    rag: {
      response: result.response,
      modelUsed: result.modelUsed,
      responseMs: result.responseMs,
      cached: result.cached,
      confidence: result.confidence,
      escalated: result.escalated,
      fallback: result.fallback,
      knowledgeSource: result.knowledgeSource,
      sources: result.sources,
    },
  })
}
