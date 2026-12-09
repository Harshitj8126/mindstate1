// src/lib/r1-receptionist/waitlist-rule.ts
//
// R1 Receptionist — Phase 4: Waitlist Rule Engine.
//
// Full waitlist flow:
//   1. Customer: "any slots tomorrow for a haircut?"
//   2. R1: resolves the service + date → addToWaitlist → sends confirmation
//      with position + "Reply CANCEL to leave"
//   3. When a slot opens (a cancellation fires booking.cancelled event):
//      - notifyWaitlistPersonOfOpenSlot sends a WhatsApp message with
//        Claim/Decline buttons
//   4. Customer replies YES → claimSlot → confirmWaitlistEntry (from
//      salon-waitlist.ts) → appointment booked
//   5. Customer replies NO → declineSlot → marks the waitlist entry as
//      "expired" so the next person gets notified
//   6. Customer replies CANCEL → cancelWaitlist → removes from the waitlist
//
// Adaptation: confirmWaitlistEntry(waitlistId, scheduledAt) takes only 2
// params (not the { customerName, customerPhone, ... } shape the prompt
// assumed). The function looks up the waitlist entry internally + resolves
// the customer from it.

import { db } from "@/lib/db"
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service"
import { addToWaitlist, confirmWaitlistEntry, type ServiceResult } from "@/lib/salon-waitlist"
import { createEscalation } from "./escalation-service"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

interface WaitlistFlowState {
  step:
    | "awaiting_waitlist_confirmation"
    | "on_waitlist"
    | "notified_awaiting_response"
    | "confirmed"
    | "expired"
    | "cancelled"
  waitlistId?: string
  serviceId?: string
  serviceName?: string
  preferredDate?: string
  preferredTimeWindow?: string
  position?: number
  notifiedSlot?: { start: string; end: string }
  notifiedAt?: string
}

export async function handleWaitlist(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  if (ctx.activeFlow === "waitlist" && ctx.flowData) {
    return continueWaitlistFlow(ctx, params, intentResult)
  }
  return initiateWaitlist(ctx, params, intentResult)
}

// ───────────────────────────────────────────────────────────────────────────
// Initiate the waitlist flow
// ───────────────────────────────────────────────────────────────────────────

async function initiateWaitlist(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const entities = intentResult.extractedEntities || {}
  const requestedService = entities.requestedService
  const requestedDate = entities.requestedDate || "tomorrow"

  // Resolve the service (salon only for Phase 4)
  const service = await resolveService(ctx.tenantId, ctx.businessType, requestedService)
  if (!service) {
    return {
      response: `I'd love to add you to the waitlist, but I need to know which service. Could you tell me what you'd like to book?`,
      escalated: false,
    }
  }

  const appointmentDate = resolveDate(requestedDate)
  if (!appointmentDate) {
    return {
      response: `I couldn't understand the date "${requestedDate}". Could you try again?`,
      escalated: false,
    }
  }

  // Add to waitlist — addToWaitlist takes { tenantId, customerName, customerPhone,
  // serviceId, preferredDate, preferredTimeWindow?, stylistId?, customerId? }
  // Note: customerId is FK to SalonCustomer (not the CRM Customer). Don't pass
  // ctx.customer?.id (which is the CRM Customer.id). Let addToWaitlist store null.
  const customerName = ctx.customer?.name || ctx.customerPhone
  const result = await addToWaitlist({
    tenantId: ctx.tenantId,
    customerName,
    customerPhone: ctx.customerPhone,
    serviceId: service.id,
    preferredDate: appointmentDate,
    preferredTimeWindow:
      entities.requestedTime === "morning"
        ? "morning"
        : entities.requestedTime === "afternoon"
          ? "afternoon"
          : entities.requestedTime === "evening"
            ? "evening"
            : undefined,
  })

  if (!result.success) {
    return {
      response: `I couldn't add you to the waitlist: ${result.error}. Please try again.`,
      escalated: false,
    }
  }

  const position = await getWaitlistPosition(ctx.tenantId, appointmentDate, service.id)

  const confirmationMessage = `✅ You're on the waitlist for ${service.name} on ${appointmentDate.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}.

Position${position ? ` #${position}` : ""}: I'll message you as soon as a slot opens. You'll have 15 minutes to claim it.

Reply CANCEL to leave the waitlist.`

  await sendMessage(params.customerPhone, confirmationMessage)

  return {
    response: null,
    escalated: false,
    updatedFlow: "waitlist",
    updatedFlowData: {
      step: "on_waitlist",
      waitlistId: (result.data as any)?.waitlistId,
      serviceId: service.id,
      serviceName: service.name,
      preferredDate: appointmentDate.toISOString(),
      position,
    } as WaitlistFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Continue a waitlist flow (handle YES / NO / CANCEL / interactive replies)
// ───────────────────────────────────────────────────────────────────────────

async function continueWaitlistFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
  _intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const flowData = ctx.flowData as WaitlistFlowState
  const lower = params.message.toLowerCase().trim()

  // Handle interactive reply (button press)
  if (params.isInteractiveReply && params.interactiveReplyId) {
    const replyId = params.interactiveReplyId
    if (replyId.startsWith("claim_waitlist:") && flowData.step === "notified_awaiting_response") {
      return claimSlot(ctx, params, flowData)
    }
    if (replyId.startsWith("decline_waitlist:")) {
      return declineSlot(ctx, params, flowData)
    }
  }

  // Free-text YES / NO / CANCEL
  if (["yes", "y", "confirm", "ok"].some((k) => lower === k) && flowData.step === "notified_awaiting_response") {
    return claimSlot(ctx, params, flowData)
  }
  if (["no", "n", "decline", "pass"].some((k) => lower === k) && flowData.step === "notified_awaiting_response") {
    return declineSlot(ctx, params, flowData)
  }
  if (["cancel", "stop", "exit", "leave"].some((k) => lower.includes(k))) {
    return cancelWaitlist(ctx, params, flowData)
  }

  return {
    response: `You're on the waitlist. I'll let you know when a slot opens. Anything else I can help with?`,
    escalated: false,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Claim a slot (called when the customer replies YES after being notified)
// ───────────────────────────────────────────────────────────────────────────

async function claimSlot(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: WaitlistFlowState,
): Promise<HandlerResult> {
  if (!flowData.waitlistId) {
    return {
      response: `I couldn't find your waitlist entry. Please try joining the waitlist again.`,
      escalated: false,
      updatedFlow: null,
    }
  }

  // Check if the waitlist entry is still "notified" (not "expired")
  const entry = await db.salonWaitlist.findUnique({
    where: { id: flowData.waitlistId },
    select: { status: true, notifiedSlotStart: true, notifiedSlotEnd: true },
  })
  if (!entry || entry.status === "expired") {
    return {
      response: `Sorry, that slot has expired. Let me add you back to the waitlist — I'll notify you when another slot opens.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: { ...flowData, step: "expired" } as WaitlistFlowState,
    }
  }

  // Call confirmWaitlistEntry (from salon-waitlist.ts)
  // Adaptation: confirmWaitlistEntry(waitlistId, scheduledAt) — takes only 2 params
  // (not the { customerName, customerPhone, ... } shape the prompt assumed).
  const slotStart = flowData.notifiedSlot
    ? new Date(flowData.notifiedSlot.start)
    : entry.notifiedSlotStart || new Date()

  const result: ServiceResult<any> = await confirmWaitlistEntry(
    flowData.waitlistId,
    slotStart,
  )

  if (!result.success) {
    return {
      response: `I couldn't book that slot: ${result.error || "the slot may have expired or been taken"}. Let me know if you'd like to try another time.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: { ...flowData, step: "expired" } as WaitlistFlowState,
    }
  }

  // Load the appointment (confirmWaitlistEntry returns it in the data)
  const appointment = (result.data as any)?.appointment
  const confirmationMessage = `✅ Booked! Your appointment is confirmed:

${flowData.serviceName}
${appointment?.scheduledAt ? new Date(appointment.scheduledAt).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }) : ""}
${appointment?.scheduledAt ? new Date(appointment.scheduledAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : ""}

I'll send you a reminder 24 hours before and 2 hours before.`

  await sendMessage(params.customerPhone, confirmationMessage)

  return {
    response: null,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "confirmed" } as WaitlistFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Decline a slot (called when the customer replies NO)
// ───────────────────────────────────────────────────────────────────────────

async function declineSlot(
  _ctx: ConversationContext,
  _params: HandleMessageParams,
  flowData: WaitlistFlowState,
): Promise<HandlerResult> {
  if (flowData.waitlistId) {
    await db.salonWaitlist
      .update({
        where: { id: flowData.waitlistId },
        data: { status: "expired" },
      })
      .catch((e: any) => console.warn("Failed to mark waitlist as expired:", e))
  }
  return {
    response: `No problem! I've passed the slot to the next person in line. Let me know if you'd like to join the waitlist for a different time.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "expired" } as WaitlistFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Cancel waitlist (customer explicitly leaves)
// ───────────────────────────────────────────────────────────────────────────

async function cancelWaitlist(
  _ctx: ConversationContext,
  _params: HandleMessageParams,
  flowData: WaitlistFlowState,
): Promise<HandlerResult> {
  if (flowData.waitlistId) {
    await db.salonWaitlist
      .update({
        where: { id: flowData.waitlistId },
        data: { status: "cancelled" },
      })
      .catch((e: any) => console.warn("Failed to cancel waitlist:", e))
  }
  return {
    response: `You've been removed from the waitlist. Let me know if you'd like to try a different time.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "cancelled" } as WaitlistFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Notify a waitlist person that a slot opened (called from the event bus handler)
// ───────────────────────────────────────────────────────────────────────────

export async function notifyWaitlistPersonOfOpenSlot(params: {
  tenantId: string
  waitlistId: string
  customerPhone: string
  serviceName: string
  slotStart: Date
  slotEnd: Date
}): Promise<{ notified: boolean }> {
  // Update the waitlist entry to "notified"
  await db.salonWaitlist.update({
    where: { id: params.waitlistId },
    data: {
      status: "notified",
      notifiedAt: new Date(),
      notifiedSlotStart: params.slotStart,
      notifiedSlotEnd: params.slotEnd,
    },
  })

  // Send the WhatsApp notification with Claim/Decline buttons
  const message = {
    text: `🎉 A slot just opened for ${params.serviceName}!

${params.slotStart.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} at ${params.slotStart.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}

You have 15 minutes to claim it. Reply YES to book, or NO to pass.`,
    rich: [
      {
        type: "buttons",
        title: "Slot opened",
        buttons: [
          { label: "✅ Claim", action: `claim_waitlist:${params.waitlistId}` },
          { label: "❌ Decline", action: `decline_waitlist:${params.waitlistId}` },
        ],
      },
    ],
  }
  await sendRichResponse(params.customerPhone, message, params.tenantId)

  // Also write to AiReminderLog (for tracking)
  await db.aiReminderLog.create({
    data: {
      tenantId: params.tenantId,
      customerPhone: params.customerPhone,
      reminderType: "waitlist_slot_open",
      status: "sent",
      sentAt: new Date(),
    },
  })

  return { notified: true }
}

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

async function resolveService(
  tenantId: string,
  businessType: string,
  serviceName?: string,
): Promise<any> {
  if (!serviceName) return null
  const lower = serviceName.toLowerCase()
  if (businessType === "salon") {
    const services = await db.salonService.findMany({ where: { tenantId } })
    return services.find((s) => s.name.toLowerCase().includes(lower))
  }
  return null
}

function resolveDate(dateStr: string): Date | null {
  const lower = dateStr.toLowerCase().trim()
  const now = new Date()
  if (lower === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (lower === "tomorrow") {
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)
    return new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate())
  }
  const parsed = new Date(dateStr)
  if (!isNaN(parsed.getTime())) return parsed
  return null
}

async function getWaitlistPosition(
  tenantId: string,
  date: Date,
  serviceId: string,
): Promise<number | undefined> {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  const count = await db.salonWaitlist.count({
    where: {
      tenantId,
      serviceId,
      preferredDate: { gte: start, lt: end },
      status: "waiting",
    },
  })
  return count + 1 // position is count + 1 (the new entry)
}
