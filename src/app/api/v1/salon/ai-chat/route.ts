import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { processSalonAiChat, type ConversationMessage } from "@/lib/salon-ai-ordering"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// ─── POST /api/v1/salon/ai-chat ────────────────────────────────────────────
// The AI salon assistant — accepts a customer message + conversation history
// and runs the full tool-calling loop until the AI either responds or runs
// out of rounds.
const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
})

const schema = z.object({
  message: z.string().min(1).max(4000),
  sessionId: z.string().max(120).optional(),
  customerPhone: z.string().optional(),
  customerName: z.string().optional(),
  conversationHistory: z.array(messageSchema).max(50).optional(),
  preferredLocale: z.string().max(10).optional(),
  aiConversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await processSalonAiChat({
      tenantId: ctx.tenant.id,
      userMessage: parsed.data.message,
      sessionId: parsed.data.sessionId,
      customerPhone: parsed.data.customerPhone,
      customerName: parsed.data.customerName,
      conversationHistory: parsed.data.conversationHistory as ConversationMessage[] | undefined,
      preferredLocale: parsed.data.preferredLocale,
      aiConversationId: parsed.data.aiConversationId,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "salon_ai_chat",
      properties: {
        messageLength: parsed.data.message.length,
        toolCallsMade: result.toolCallsMade.length,
        appointmentId: result.appointmentId ?? null,
        appointmentIdentifier: result.appointmentIdentifier ?? null,
        serviceName: result.serviceName ?? null,
      },
    }).catch(() => {})

    return json({
      response: result.response,
      conversationHistory: result.conversationHistory,
      toolCallsMade: result.toolCallsMade,
      appointmentId: result.appointmentId,
      appointmentIdentifier: result.appointmentIdentifier,
      serviceName: result.serviceName,
      stylistName: result.stylistName,
      scheduledAt: result.scheduledAt,
      price: result.price,
      loyaltyPoints: result.loyaltyPoints,
      membershipPlan: result.membershipPlan,
    })
  } catch (err: any) {
    console.error("[salon/ai-chat] orchestrator failed:", err)
    return errorResponse(err?.message || "Failed to process chat", 500)
  }
}
