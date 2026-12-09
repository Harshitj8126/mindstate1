import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { z } from "zod"
import { db } from "@/lib/db"
import { safeSend } from "@/lib/safe-send-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/dev/messages — send an outbound message to a customer.
//
// Body: { conversationId, message, channel?, connectedChannelId?, recipientPhone? }
//
// The caller MUST provide either:
//   - `recipientPhone` (the customer's phone number — we'll find or create
//     a conversation automatically), OR
//   - `conversationId` (we'll look up the conversation + resolve the
//     recipient phone from the linked Contact).
//
// Every send goes through `safeSend` — opt-out / channel-restriction / caps
// / new-number-mode / reachability checks all apply. The response includes
// the safeSend result so the caller knows if the send was actually
// delivered to the channel or dropped by a guardrail.
//
// The Message row is also persisted as role="assistant", senderType="api",
// deliveryStatus="sent" (or "failed" if safeSend blocked).

const postSchema = z.object({
  conversationId: z.string().optional(),
  message: z.string().min(1).max(5000),
  channel: z.string().optional(),
  connectedChannelId: z.string().optional(),
  recipientPhone: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "messages:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { conversationId, message, channel, connectedChannelId, recipientPhone } = parsed.data

  // Resolve conversation + recipient phone.
  let conversation: any = null
  if (conversationId) {
    conversation = await db.conversation.findFirst({
      where: { id: conversationId, tenantId: ctx.tenant.id },
      select: {
        id: true,
        channel: true,
        connectedChannelId: true,
        contactId: true,
        chatbotId: true,
        sessionId: true,
      },
    })
    if (!conversation) return errorResponse("Conversation not found", 404)
  }

  // Determine recipient phone — explicit > conversation.contact > error.
  let phone: string | null = recipientPhone || null
  if (!phone && conversation?.contactId) {
    const contact = await db.contact.findFirst({
      where: { id: conversation.contactId, tenantId: ctx.tenant.id },
      select: { phone: true },
    })
    phone = contact?.phone || null
  }
  if (!phone) {
    return errorResponse(
      "recipientPhone is required (or provide conversationId with a linked contact that has a phone)",
      422,
    )
  }

  // Persist the message first — the in-app record exists regardless of
  // whether safeSend lets the channel push through.
  const targetConversationId = conversation?.id
  if (!targetConversationId) {
    // Create a new conversation if only recipientPhone was provided.
    const newConv = await db.conversation.create({
      data: {
        tenantId: ctx.tenant.id,
        chatbotId: conversation?.chatbotId || null,
        channel: channel || "whatsapp",
        customerIdentifierHash: `${phone}:${ctx.tenant.id}`,
        sessionId: `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        connectedChannelId: connectedChannelId || conversation?.connectedChannelId || null,
      },
    })
    conversation = newConv
  }

  const messageRow = await db.message.create({
    data: {
      conversationId: conversation.id,
      role: "assistant",
      content: message,
      senderType: "api",
      deliveryStatus: "pending",
      knowledgeSource: "api",
    },
  })

  // Run through the shared safeSend layer.
  const sendChannel = channel || conversation.channel || "whatsapp"
  const sendResult = await safeSend(ctx.tenant.id, {
    to: phone,
    message,
    channel: sendChannel === "whatsapp_qr" ? "whatsapp" : sendChannel,
    connectedChannelId: connectedChannelId || conversation.connectedChannelId || undefined,
    source: "manual_reply",
    conversationId: conversation.id,
    isNewContact: false,
    simulateOnly: false,
  })

  // Update the message row's delivery status based on the safeSend result.
  const deliveryStatus = sendResult.sent ? "sent" : "failed"
  await db.message.update({
    where: { id: messageRow.id },
    data: { deliveryStatus },
  })

  // Emit a Phase 8 message.created event.
  ;(async () => {
    try {
      const { emitEvent } = await import("@/lib/event-emitter")
      await emitEvent(ctx.tenant.id, "message.created", {
        message: {
          id: messageRow.id,
          conversationId: conversation.id,
          role: "assistant",
          content: message,
          senderType: "api",
          deliveryStatus,
          createdAt: messageRow.createdAt.toISOString(),
        },
        conversation: { id: conversation.id, channel: conversation.channel },
        source: "api",
      })
    } catch (e: any) {
      console.error("[dev/messages] emitEvent failed:", e?.message || e)
    }
  })()

  return json(
    {
      message: {
        id: messageRow.id,
        conversationId: conversation.id,
        role: messageRow.role,
        content: messageRow.content,
        deliveryStatus,
        createdAt: messageRow.createdAt.toISOString(),
      },
      safeSend: sendResult,
    },
    201,
  )
}
