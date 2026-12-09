// src/lib/r1-receptionist/escalation-service.ts
//
// R1 Receptionist — Phase 1B: real human escalation service.
//
// When R1 can't answer a customer question (low RAG groundedness, explicit
// "talk to human" request, or an unsupported flow like booking/order that
// Phase 2/3/4 will wire), this service:
//
//   1. Creates a `Ticket` (sourceType: "ai_agent", tags: ["ai_escalation",
//      <triggerReason>]) via the existing ticket-service.ts:createTicket.
//   2. Creates an `AiEscalationLog` row linked to the ticket.
//   3. Sends a WhatsApp notification to the business owner with the
//      customer's question + the ticket number.
//   4. Updates the AiEscalationLog with `ownerNotifiedAt` + status:
//      "owner_notified".
//
// When the owner replies (their WhatsApp reply comes back through the same
// webhook), `routeOwnerResponse` forwards the reply to the customer + marks
// the escalation + ticket as resolved.
//
// Phase 1B uses `tenant.whatsappNumber` as a stand-in for the owner's
// WhatsApp number. This is actually the BUSINESS's WhatsApp number (the
// one customers message). The owner's PERSONAL phone (where they receive
// escalation notifications) should be a separate field. Phase 5 will add a
// `Tenant.ownerPhone` field. For Phase 1B, this works because the owner
// manages the business WhatsApp number + replies from it.

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { createTicket, updateTicket } from "@/lib/ticket-service"

const OWNER_ESCALATION_THRESHOLD = 0.6 // configurable per-tenant in Phase 5

export type EscalationTriggerReason =
  | "low_confidence"
  | "explicit_request"
  | "unsupported_flow"
  | "out_of_scope"

/**
 * Create a real escalation: Ticket + AiEscalationLog + WhatsApp notification
 * to the owner. Returns the AiEscalationLog ID (Phase 1A returned the same
 * shape from the stub — Phase 1B keeps the contract so the conversation-manager
 * doesn't need to change its call sites).
 *
 * Behavior:
 *   - If the tenant has a `whatsappNumber` configured, send the owner a
 *     WhatsApp notification + set status to "owner_notified".
 *   - If no `whatsappNumber`, skip the notification + leave status as "open"
 *     (Phase 5 admin UI will surface these un-notified escalations).
 *   - Truncates the customer's message to 500 chars in the owner notification
 *     for readability (the full message is preserved in the Ticket + log).
 */
export async function createEscalation(params: {
  tenantId: string
  conversationId: string
  customerPhone: string
  customerMessage: string
  aiConfidence: number
  triggerReason: EscalationTriggerReason
}): Promise<string> {
  // 1. Load tenant for owner phone + business name
  const tenant = await db.tenant.findUnique({
    where: { id: params.tenantId },
    select: { name: true, whatsappNumber: true },
  })
  if (!tenant) {
    throw new Error(`[r1-escalation] Tenant ${params.tenantId} not found`)
  }

  // 2. Create the Ticket via the existing ticket-service. This auto-generates
  // the TKT-YYYY-NNNN ticket number + writes a TicketEvent "created" row.
  const ticket = await createTicket(params.tenantId, {
    title: `Customer question from ${params.customerPhone}`,
    description: params.customerMessage,
    conversationId: params.conversationId,
    channel: "whatsapp",
    priority: "medium",
    sourceType: "ai_agent",
    createdByName: "R1 Receptionist",
    tags: ["ai_escalation", params.triggerReason],
  })

  // 3. Create the AiEscalationLog row linked to the ticket
  const escalation = await db.aiEscalationLog.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      customerPhone: params.customerPhone,
      customerMessage: params.customerMessage,
      aiConfidence: params.aiConfidence,
      triggerReason: params.triggerReason,
      ticketId: ticket.id,
      status: "open",
    },
  })

  // 4. Send WhatsApp notification to the owner (if owner phone is known)
  const ownerPhone = tenant.whatsappNumber
  if (ownerPhone) {
    const ownerMessage = formatOwnerNotification({
      businessName: tenant.name,
      customerPhone: params.customerPhone,
      customerMessage: params.customerMessage,
      triggerReason: params.triggerReason,
      ticketNumber: ticket.ticketNumber,
    })
    try {
      await sendMessage(ownerPhone, ownerMessage)

      // 5. Update the escalation log: ownerNotifiedAt set + status "owner_notified"
      await db.aiEscalationLog.update({
        where: { id: escalation.id },
        data: {
          ownerNotifiedAt: new Date(),
          status: "owner_notified",
        },
      })
    } catch (e) {
      // If the WhatsApp send fails (e.g. dev mode network error), leave the
      // escalation as "open" — Phase 5 admin UI will surface it for manual
      // handling. Don't crash the customer-facing flow.
      console.error(
        `[r1-escalation] Failed to send owner notification to ${ownerPhone}:`,
        e,
      )
    }
  }

  return escalation.id
}

/**
 * Route the owner's WhatsApp response back to the customer.
 *
 * Called from `receiveMessage` (whatsapp-service.ts) when the sender's phone
 * matches the tenant's `whatsappNumber` (the business WhatsApp number — the
 * owner manages it). Finds the most recent OPEN escalation for this tenant,
 * forwards the owner's reply to the customer, marks the escalation + ticket
 * as resolved.
 *
 * If no open escalation exists, returns `{ routed: false }` — the caller
 * (receiveMessage) should fall through to normal flow (treat the owner's
 * message as a new conversation from a customer).
 *
 * Phase 1B assumes a single exchange: after the owner responds, the
 * escalation is auto-resolved. Phase 5 will add a manual `markResolved`
 * admin endpoint + auto-resolve after 24h of customer silence.
 */
export async function routeOwnerResponse(params: {
  tenantId: string
  ownerPhone: string
  ownerResponse: string
}): Promise<{ routed: boolean; escalationId?: string }> {
  // 1. Find the most recent OPEN escalation for this tenant
  const escalation = await db.aiEscalationLog.findFirst({
    where: {
      tenantId: params.tenantId,
      status: { in: ["open", "owner_notified"] },
    },
    orderBy: { createdAt: "desc" },
  })

  if (!escalation) {
    return { routed: false } // no open escalation — treat as a new conversation
  }

  // 2. Send the owner's response to the customer via WhatsApp
  await sendMessage(escalation.customerPhone, params.ownerResponse)

  // 3. Update the escalation: ownerRespondedAt + ownerResponse + status "resolved"
  await db.aiEscalationLog.update({
    where: { id: escalation.id },
    data: {
      ownerRespondedAt: new Date(),
      ownerResponse: params.ownerResponse,
      status: "resolved",
      resolvedAt: new Date(),
    },
  })

  // 4. Update the linked Ticket (mark as resolved via the existing updateTicket
  // service — this also writes a TicketEvent "resolved" + "status_changed" row
  // + sets firstResponseAt + resolvedAt + lastUpdatedAt)
  if (escalation.ticketId) {
    try {
      await updateTicket(
        params.tenantId,
        escalation.ticketId,
        { status: "resolved" },
        {
          userId: null,
          userName: "Owner (via WhatsApp)",
        },
      )
    } catch (e) {
      // Ticket update failure shouldn't crash the escalation flow — the
      // customer already got the response. Log + continue.
      console.error(
        `[r1-escalation] Failed to update ticket ${escalation.ticketId}:`,
        e,
      )
    }
  }

  // 5. Phase 6: Create a CopilotLearningPair (learning loop)
  // The "rejectedText" is what R1 said (or the customer's question if R1 had no
  // good response). The "preferredText" is the owner's response (the gold
  // standard). The existing buildLearningFeedback in ai-employee/learning-loop.ts
  // feeds these back to the planner on the next R1 tick.
  // Quality check: only create if the owner's response is >= 10 chars and
  // doesn't contain "I don't know".
  if (params.ownerResponse && params.ownerResponse.length >= 10 &&
      !params.ownerResponse.toLowerCase().includes("i don't know")) {
    try {
      const conversation = await db.conversation.findUnique({
        where: { id: escalation.conversationId },
        select: { sessionId: true },
      })
      const r1Messages = await db.message.findMany({
        where: { conversationId: escalation.conversationId, role: "assistant" },
        orderBy: { createdAt: "desc" },
        take: 1,
      })
      await db.copilotLearningPair.create({
        data: {
          tenantId: params.tenantId,
          userId: "r1-receptionist",
          sessionId: conversation?.sessionId || "r1-default",
          messageId: r1Messages[0]?.id || "r1-no-message", // messageId is required (not nullable)
          rejectedText: r1Messages[0]?.content || escalation.customerMessage,
          preferredText: params.ownerResponse,
          rejectedToolCalls: null,
          scoreDelta: 1.0,
          status: "pending",
        },
      })
    } catch (e) {
      console.warn("[r1-escalation] CopilotLearningPair creation failed:", e)
    }
  }

  return { routed: true, escalationId: escalation.id }
}

/**
 * Get all open escalations for a tenant (used by Phase 5 admin dashboard).
 *
 * "Open" includes `open`, `owner_notified`, and `owner_responded` statuses
 * (anything that's not yet `resolved` or `expired`).
 */
export async function listOpenEscalations(tenantId: string, limit = 50) {
  return db.aiEscalationLog.findMany({
    where: {
      tenantId,
      status: { in: ["open", "owner_notified", "owner_responded"] },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      conversation: {
        select: { channel: true, customerIdentifierHash: true },
      },
    },
  })
}

/**
 * Format the WhatsApp notification message sent to the owner.
 *
 * Truncates the customer's question to 500 chars (with "...") for readability
 * — WhatsApp has a 4096-char limit but we keep it short so the owner can
 * quickly triage. The full message is preserved in the Ticket + AiEscalationLog.
 */
function formatOwnerNotification(params: {
  businessName: string
  customerPhone: string
  customerMessage: string
  triggerReason: EscalationTriggerReason
  ticketNumber: string
}): string {
  const reasonText: Record<EscalationTriggerReason, string> = {
    low_confidence: "I couldn't find a confident answer in our knowledge base",
    explicit_request: "The customer asked to speak with you",
    unsupported_flow: "This is a feature I can't handle yet (booking/order/etc.)",
    out_of_scope: "This was outside my scope",
  }
  const reason = reasonText[params.triggerReason] || "I need your help"

  // Truncate customer message to 500 chars
  const maxLen = 500
  const truncated =
    params.customerMessage.length > maxLen
      ? `${params.customerMessage.slice(0, maxLen)}...`
      : params.customerMessage

  return `🔔 Customer question for ${params.businessName}

From: ${params.customerPhone}
Reason: ${reason}
Ticket: ${params.ticketNumber}

Customer's message:
"${truncated}"

Reply to this message and I'll forward your answer to the customer.`
}

// Export the threshold for testing + Phase 5 configurability
export const ESCALATION_THRESHOLD = OWNER_ESCALATION_THRESHOLD
