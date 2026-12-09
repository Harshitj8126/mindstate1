import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  processAiOrder,
  type ConversationMessage,
} from "@/lib/kirana-ai-ordering"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── POST /api/v1/kirana/ai-order ─────────────────────────────────────────────
// The AI "store assistant" loop. Given a free-text customer message + optional
// conversation history, the orchestrator:
//   1. Calls Z.AI chat.completions.create with a strict JSON tool protocol.
//   2. Loops up to 10 rounds: parse → call_tool / respond → append result.
//   3. Returns the AI's final response + updated conversation history +
//      cartId / orderEventId / invoiceNumber if any tools produced them.
//
// Body: { message, sessionId?, customerId?, conversationHistory?,
//         preferredLocale?, aiConversationId? }
const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
})

const schema = z.object({
  message: z.string().min(1).max(4000),
  sessionId: z.string().max(120).optional(),
  customerId: z.string().optional(),
  conversationHistory: z.array(messageSchema).max(50).optional(),
  preferredLocale: z.string().max(10).optional(),
  aiConversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // If customerId is provided, look up customer info so the AI can personalise
  let customerPhone: string | undefined
  let customerName: string | undefined
  if (parsed.data.customerId) {
    const customer = await db.customer.findFirst({
      where: { id: parsed.data.customerId, tenantId: ctx.tenant.id },
      select: { phone: true, name: true, preferredLanguage: true },
    })
    if (!customer) return errorResponse("Customer not found", 404)
    customerPhone = customer.phone ?? undefined
    customerName = customer.name ?? undefined
    if (!parsed.data.preferredLocale) {
      parsed.data.preferredLocale =
        customer.preferredLanguage && customer.preferredLanguage !== "auto"
          ? customer.preferredLanguage
          : undefined
    }
  }

  try {
    const result = await processAiOrder({
      tenantId: ctx.tenant.id,
      userMessage: parsed.data.message,
      sessionId: parsed.data.sessionId,
      customerId: parsed.data.customerId,
      customerPhone,
      customerName,
      conversationHistory: parsed.data.conversationHistory as ConversationMessage[] | undefined,
      preferredLocale: parsed.data.preferredLocale,
      aiConversationId: parsed.data.aiConversationId,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_ai_order_processed",
        messageLength: parsed.data.message.length,
        toolCallsMade: result.toolCallsMade.length,
        cartId: result.cartId ?? null,
        orderEventId: result.orderEventId ?? null,
        invoiceNumber: result.invoiceNumber ?? null,
      },
    }).catch(() => {})

    return json({
      response: result.response,
      conversationHistory: result.conversationHistory,
      cartId: result.cartId,
      orderEventId: result.orderEventId,
      invoiceNumber: result.invoiceNumber,
      deliveryId: result.deliveryId,
      porterOrderId: result.porterOrderId,
      pickupEta: result.pickupEta,
      dropEta: result.dropEta,
      toolCallsMade: result.toolCallsMade,
    })
  } catch (err: any) {
    console.error("[kirana/ai-order] orchestrator failed:", err)
    return errorResponse(err?.message || "Failed to process AI order", 500)
  }
}
