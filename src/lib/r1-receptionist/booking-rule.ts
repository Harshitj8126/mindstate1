// src/lib/r1-receptionist/booking-rule.ts
//
// R1 Receptionist — Phase 2: Booking Rule Engine.
//
// When a customer says "book a haircut for tomorrow 3pm", R1:
//   1. Parses the request (service + date + time) from the intent-detector's
//      extractedEntities (no extra LLM call).
//   2. Resolves the SalonService by name (fuzzy match).
//   3. Calls getAvailability(tenantId, date, serviceId) from salon-scheduling.ts.
//   4. Formats the available slots as a WhatsApp interactive list (each row's
//      id is `slot:<stylistId>:<startAtISO>`).
//   5. Sends the list + saves ConversationState.activeFlow = "booking" +
//      flowData = { serviceId, requestedDate, availableSlots, parsedEntities }.
//   6. Customer taps a slot → WhatsApp sends interactive.list_reply with the
//      slot id → R1 looks up the selected slot + calls bookAppointment from
//      salon-scheduling.ts (source: "ai_whatsapp").
//   7. R1 sends a confirmation message with Confirm/Cancel buttons.
//   8. Customer taps "Confirm" → R1 schedules reminders (24h + 2h before)
//      via the reminder-scheduler + runs no-show risk scoring (extra
//      reminder if risk > 60) + sends the final confirmation.
//
// This is a deterministic multi-turn flow — NO LLM in the critical path
// after intent detection. The LLM is used ONCE (in detectIntent) to extract
// the requested service + date + time. After that, getAvailability +
// bookAppointment + scheduleAppointmentReminders are direct service calls.
//
// For clinic (medical_store subType="clinic") + coaching, the flow is
// different — see clinic-booking-rule.ts + coaching-admission-rule.ts.

import { db } from "@/lib/db"
import { sendList, sendRichResponse, sendMessage } from "@/lib/whatsapp-service"
import {
  getAvailability,
  bookAppointment,
  cancelAppointment,
  type AvailableSlot,
} from "@/lib/salon-scheduling"
import { addToWaitlist } from "@/lib/salon-waitlist"
import { scoreNoShowRisk } from "@/lib/ai-employee-predictive"
import { scheduleAppointmentReminders } from "./reminder-scheduler"
import { createEscalation } from "./escalation-service"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

// ───────────────────────────────────────────────────────────────────────────
// Flow state shape (stored in ConversationState.flowData as JSON)
// ───────────────────────────────────────────────────────────────────────────
interface BookingFlowState {
  step:
    | "initiating"
    | "awaiting_slot_selection"
    | "awaiting_confirmation"
    | "completed"
    | "cancelled"
  serviceId?: string
  serviceName?: string
  requestedDate?: string // ISO date
  requestedDateLabel?: string // "tomorrow", "today", "Monday"
  requestedTime?: string
  stylistId?: string
  availableSlots?: Array<{
    stylistId: string
    stylistName: string
    startTime: string // ISO datetime (the slot's startAt)
    endTime: string // ISO datetime (the slot's endAt)
    label: string // "3:30 PM" (formatted from startTime HH:MM)
  }>
  selectedSlot?: {
    stylistId: string
    stylistName: string
    startTime: string
    label: string
  }
  appointmentId?: string
  appointmentIdentifier?: string // "APT-YYYY-NNNN"
  parsedEntities?: IntentDetectionResult["extractedEntities"]
}

// ───────────────────────────────────────────────────────────────────────────
// Entry point — called from conversation-manager when intent = "booking"
// ───────────────────────────────────────────────────────────────────────────

export async function handleBooking(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // If we're already in a booking flow, continue it
  if (ctx.activeFlow === "booking" && ctx.flowData) {
    return continueBookingFlow(ctx, params, intentResult)
  }

  // Otherwise, start a new booking flow
  return initiateBooking(ctx, params, intentResult)
}

// ───────────────────────────────────────────────────────────────────────────
// Initiate the booking flow
// ───────────────────────────────────────────────────────────────────────────

async function initiateBooking(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const entities = intentResult.extractedEntities || {}
  const requestedService = entities.requestedService
  const requestedDate = entities.requestedDate || "today"
  const requestedTime = entities.requestedTime

  // Resolve the service — find a SalonService matching the requested name
  const service = await resolveService(ctx.tenantId, ctx.businessType, requestedService)

  if (!service) {
    // Service not found — list available services and ask the customer to pick
    const services = await listAvailableServices(ctx.tenantId, ctx.businessType)
    if (services.length === 0) {
      return {
        response: `I couldn't find any services for ${ctx.businessName}. Let me connect you with them to book manually.`,
        escalated: true,
        escalationId: await createEscalation({
          tenantId: ctx.tenantId,
          conversationId: ctx.conversationId,
          customerPhone: ctx.customerPhone,
          customerMessage: params.message,
          aiConfidence: intentResult.confidence,
          triggerReason: "unsupported_flow",
        }),
      }
    }
    // Send a list of services for the customer to pick from
    await sendServiceList(ctx, params, services)
    const flowData: BookingFlowState = {
      step: "awaiting_slot_selection",
      parsedEntities: entities,
    }
    return {
      response: null,
      escalated: false,
      updatedFlow: "booking",
      updatedFlowData: flowData,
    }
  }

  // Resolve the requested date to an actual Date
  const appointmentDate = resolveDate(requestedDate)
  if (!appointmentDate) {
    return {
      response: `I couldn't understand the date "${requestedDate}". Could you try again with a specific date like "tomorrow" or "Monday"?`,
      escalated: false,
    }
  }

  // Look up availability
  const availability = await getAvailability(ctx.tenantId, appointmentDate, service.id)

  if (availability.length === 0) {
    // No slots available — offer waitlist (Phase 4 builds the full waitlist flow;
    // for Phase 2, just add to waitlist directly)
    return offerWaitlistFallback(ctx, params, service, appointmentDate, intentResult)
  }

  // Filter slots by the requested time (if specified)
  let filteredSlots = availability
  if (requestedTime) {
    filteredSlots = filterSlotsByRequestedTime(availability, requestedTime)
  }

  // Format as WhatsApp interactive list and send
  await sendSlotList(ctx, params, service, appointmentDate, filteredSlots, requestedDate)

  const flowData: BookingFlowState = {
    step: "awaiting_slot_selection",
    serviceId: service.id,
    serviceName: service.name,
    requestedDate: appointmentDate.toISOString(),
    requestedDateLabel: requestedDate,
    requestedTime,
    availableSlots: filteredSlots.map((s) => ({
      stylistId: s.stylistId,
      stylistName: s.stylistName || "Any stylist",
      startTime: s.startAt, // ISO string
      endTime: s.endAt, // ISO string
      label: formatSlotLabel(s.startTime), // "3:30 PM" from HH:MM
    })),
    parsedEntities: entities,
  }

  return {
    response: null,
    escalated: false,
    updatedFlow: "booking",
    updatedFlowData: flowData,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Continue an existing booking flow (slot selection, confirmation, cancel)
// ───────────────────────────────────────────────────────────────────────────

async function continueBookingFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const flowData = ctx.flowData as BookingFlowState

  // If this is an interactive reply (slot selection or button press)
  if (params.isInteractiveReply && params.interactiveReplyId) {
    const replyId = params.interactiveReplyId

    if (replyId.startsWith("slot:") && flowData.step === "awaiting_slot_selection") {
      return handleSlotSelection(ctx, params, flowData, replyId)
    }

    if (replyId.startsWith("confirm_booking:") && flowData.step === "awaiting_confirmation") {
      return handleBookingConfirmation(ctx, params, flowData)
    }

    if (replyId.startsWith("cancel_booking:")) {
      return handleBookingCancellation(ctx, params, flowData)
    }

    if (replyId.startsWith("service:") && flowData.step === "awaiting_slot_selection") {
      // Customer picked a service from the service list — look up availability for that service
      return handleServiceSelection(ctx, params, flowData, replyId)
    }

    if (replyId.startsWith("waitlist:")) {
      return handleWaitlistJoin(ctx, params, flowData)
    }
  }

  // Free-text message during a booking flow — check for cancel keywords
  const cancelKeywords = ["cancel", "stop", "exit", "never mind"]
  if (cancelKeywords.some((k) => params.message.toLowerCase().includes(k))) {
    return handleBookingCancellation(ctx, params, flowData)
  }

  // Free-text message — try to re-parse as a new request
  // (e.g. customer says "actually, what about Monday?")
  return initiateBooking(ctx, params, intentResult)
}

// ───────────────────────────────────────────────────────────────────────────
// Service selection (when the customer picked from the service list)
// ───────────────────────────────────────────────────────────────────────────
async function handleServiceSelection(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState,
  replyId: string,
): Promise<HandlerResult> {
  const serviceId = replyId.split(":")[1]
  const service = await db.salonService.findFirst({
    where: { id: serviceId, tenantId: ctx.tenantId },
  })
  if (!service) {
    return {
      response: `I couldn't find that service. Please try again.`,
      escalated: false,
    }
  }
  const appointmentDate = resolveDate(flowData.parsedEntities?.requestedDate || "today") || new Date()
  const availability = await getAvailability(ctx.tenantId, appointmentDate, service.id)
  if (availability.length === 0) {
    return offerWaitlistFallback(ctx, params, service, appointmentDate, {
      intent: "booking",
      confidence: 0.9,
      reasoning: "No slots after service selection",
    })
  }
  await sendSlotList(ctx, params, service, appointmentDate, availability, flowData.parsedEntities?.requestedDate || "today")
  return {
    response: null,
    escalated: false,
    updatedFlow: "booking",
    updatedFlowData: {
      ...flowData,
      step: "awaiting_slot_selection",
      serviceId: service.id,
      serviceName: service.name,
      requestedDate: appointmentDate.toISOString(),
      availableSlots: availability.map((s) => ({
        stylistId: s.stylistId,
        stylistName: s.stylistName || "Any stylist",
        startTime: s.startAt,
        endTime: s.endAt,
        label: formatSlotLabel(s.startTime),
      })),
    },
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Slot selection → confirmation
// ───────────────────────────────────────────────────────────────────────────

async function handleSlotSelection(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState,
  replyId: string,
): Promise<HandlerResult> {
  // replyId format: "slot:<stylistId>:<startAtISO>"
  // The startAt ISO may contain colons (e.g. 2026-10-22T15:00:00.000Z) so we
  // split on the first 2 colons only.
  const firstColon = replyId.indexOf(":")
  const secondColon = replyId.indexOf(":", firstColon + 1)
  if (secondColon === -1) {
    return {
      response: `I couldn't process that selection. Please try again.`,
      escalated: false,
    }
  }
  const stylistId = replyId.slice(firstColon + 1, secondColon)
  const startTimeISO = decodeURIComponent(replyId.slice(secondColon + 1))
  const selectedSlot = flowData.availableSlots?.find(
    (s) => s.stylistId === stylistId && s.startTime === startTimeISO,
  )
  if (!selectedSlot) {
    return {
      response: `That slot is no longer available. Please pick another from the list.`,
      escalated: false,
    }
  }

  // BOOK the appointment (using bookAppointment from salon-scheduling.ts)
  // Note: we do NOT pass customerId here — SalonAppointment.customerId is FK
  // to SalonCustomer (NOT the CRM Customer model). bookAppointment will look
  // up the SalonCustomer by phone (create one if missing) + link it.
  const customerName = ctx.customer?.name || ctx.customerPhone
  const bookResult = await bookAppointment({
    tenantId: ctx.tenantId,
    customerName,
    customerPhone: ctx.customerPhone,
    serviceId: flowData.serviceId!,
    stylistId: selectedSlot.stylistId,
    scheduledAt: new Date(selectedSlot.startTime),
    source: "ai_whatsapp",
    conversationId: ctx.conversationId,
    allowConflict: false,
  })

  if (!bookResult.success) {
    return {
      response: `I couldn't book that slot: ${bookResult.error || "unknown error"}. Please pick another.`,
      escalated: false,
    }
  }

  const appointment = bookResult.appointment
  const updatedFlowData: BookingFlowState = {
    ...flowData,
    step: "awaiting_confirmation",
    selectedSlot,
    appointmentId: appointment.id,
    appointmentIdentifier: appointment.identifier,
  }

  // Send confirmation message with Confirm/Cancel buttons
  const confirmationMessage = formatConfirmationMessage(ctx, appointment, selectedSlot)
  await sendRichResponse(params.customerPhone, confirmationMessage, ctx.tenantId)

  return {
    response: null,
    escalated: false,
    updatedFlow: "booking",
    updatedFlowData: updatedFlowData,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Booking confirmation → schedule reminders → no-show scoring → final message
// ───────────────────────────────────────────────────────────────────────────

async function handleBookingConfirmation(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState,
): Promise<HandlerResult> {
  if (!flowData.appointmentId) {
    return {
      response: `I couldn't find your booking. Please try again.`,
      escalated: false,
      updatedFlow: null,
    }
  }

  // Run no-show risk scoring FIRST (so we know whether to schedule the extra
  // reminder). NoShowRiskScore.riskScore is 0-100 (not 0-1). > 60 = high risk.
  let noShowRisk = 0
  let extraReminder = false
  try {
    const riskResult = await scoreNoShowRisk(ctx.tenantId, flowData.appointmentId)
    if (riskResult.success && riskResult.data) {
      noShowRisk = riskResult.data.riskScore ?? 0
      if (noShowRisk > 60) {
        extraReminder = true
      }
    }
  } catch (e) {
    console.warn("No-show risk scoring failed:", e)
  }

  // Schedule reminders (24h + 2h before the appointment). If high-risk,
  // also schedule the 36h extra reminder. Call scheduleAppointmentReminders
  // ONCE with the extraReminder flag (not twice — that would duplicate the
  // 24h + 2h jobs).
  await scheduleAppointmentReminders(flowData.appointmentId, { extraReminder })

  // Send final confirmation
  const finalMessage = formatFinalConfirmation(ctx, flowData, noShowRisk)
  await sendMessage(params.customerPhone, finalMessage)

  return {
    response: null,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "completed" },
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Booking cancellation
// ───────────────────────────────────────────────────────────────────────────

async function handleBookingCancellation(
  ctx: ConversationContext,
  _params: HandleMessageParams,
  flowData: BookingFlowState,
): Promise<HandlerResult> {
  // If an appointment was already created, cancel it
  if (flowData.appointmentId) {
    try {
      await cancelAppointment(ctx.tenantId, flowData.appointmentId, "customer_cancelled_via_whatsapp")
    } catch (e) {
      console.warn("Cancel failed:", e)
    }
  }
  return {
    response: `Your booking has been cancelled. Let me know if you'd like to try again.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "cancelled" },
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Waitlist fallback (when no slots are available) — full waitlist flow is Phase 4
// ───────────────────────────────────────────────────────────────────────────

async function offerWaitlistFallback(
  ctx: ConversationContext,
  params: HandleMessageParams,
  service: any,
  appointmentDate: Date,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // Add the customer to the waitlist directly (Phase 2 simplification — Phase 4
  // builds the full waitlist flow with notifications + slot-open replies)
  // Note: we do NOT pass customerId here — SalonWaitlist.customerId is FK to
  // SalonCustomer (NOT the CRM Customer model). addToWaitlist stores null.
  const customerName = ctx.customer?.name || ctx.customerPhone
  try {
    const result = await addToWaitlist({
      tenantId: ctx.tenantId,
      customerName,
      customerPhone: ctx.customerPhone,
      serviceId: service.id,
      preferredDate: appointmentDate,
    })

    if (result.success) {
      const position = await getWaitlistPosition(ctx.tenantId, appointmentDate, service.id)
      return {
        response: `That day is fully booked. I've added you to the waitlist${position ? ` (position #${position})` : ""}. I'll message you as soon as a slot opens!`,
        escalated: false,
        updatedFlow: null,
      }
    } else {
      return {
        response: `I couldn't add you to the waitlist: ${result.error}. Please try again or call ${ctx.businessName} directly.`,
        escalated: false,
      }
    }
  } catch (e: any) {
    return {
      response: `I had trouble adding you to the waitlist. Let me connect you with ${ctx.businessName}.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    }
  }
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
  // For clinic + coaching, add similar lookups (see STEP 6 + 7)
  return null
}

async function listAvailableServices(tenantId: string, businessType: string): Promise<any[]> {
  if (businessType === "salon") {
    return db.salonService.findMany({
      where: { tenantId, isAvailable: true },
      take: 10,
    })
  }
  return []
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
  if (lower === "monday") return getNextWeekday(now, 1)
  if (lower === "tuesday") return getNextWeekday(now, 2)
  if (lower === "wednesday") return getNextWeekday(now, 3)
  if (lower === "thursday") return getNextWeekday(now, 4)
  if (lower === "friday") return getNextWeekday(now, 5)
  if (lower === "saturday") return getNextWeekday(now, 6)
  if (lower === "sunday") return getNextWeekday(now, 0)
  // Try ISO date
  const parsed = new Date(dateStr)
  if (!isNaN(parsed.getTime())) return parsed
  return null
}

function getNextWeekday(from: Date, targetDay: number): Date {
  const result = new Date(from)
  const currentDay = result.getDay()
  let diff = targetDay - currentDay
  if (diff <= 0) diff += 7
  result.setDate(result.getDate() + diff)
  return new Date(result.getFullYear(), result.getMonth(), result.getDate())
}

// AvailableSlot.startTime is "HH:MM" (24h). Parse the hour for filtering.
function filterSlotsByRequestedTime(
  slots: AvailableSlot[],
  requestedTime: string,
): AvailableSlot[] {
  const lower = requestedTime.toLowerCase()
  const getHour = (s: AvailableSlot) => parseInt(s.startTime.split(":")[0], 10)
  if (lower === "morning") return slots.filter((s) => getHour(s) < 12)
  if (lower === "afternoon")
    return slots.filter((s) => {
      const h = getHour(s)
      return h >= 12 && h < 17
    })
  if (lower === "evening") return slots.filter((s) => getHour(s) >= 17)
  // Specific time like "3pm" or "15:00"
  const targetHour = parseHour(requestedTime)
  if (targetHour !== null) {
    return slots.filter((s) => {
      const slotHour = getHour(s)
      return Math.abs(slotHour - targetHour) <= 1 // within 1 hour
    })
  }
  return slots
}

function parseHour(time: string): number | null {
  const m = time.match(/(\d{1,2})\s*(am|pm)?/i)
  if (!m) return null
  let hour = parseInt(m[1], 10)
  if (m[2]?.toLowerCase() === "pm" && hour < 12) hour += 12
  if (m[2]?.toLowerCase() === "am" && hour === 12) hour = 0
  return hour
}

// Format "HH:MM" (24h) → "3:30 PM" (12h with AM/PM) for display.
function formatSlotLabel(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":")
  const h = parseInt(hStr, 10)
  const period = h >= 12 ? "PM" : "AM"
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${mStr} ${period}`
}

async function sendServiceList(
  ctx: ConversationContext,
  params: HandleMessageParams,
  services: any[],
): Promise<void> {
  const sections = [
    {
      title: "Available Services",
      rows: services.map((s) => ({
        id: `service:${s.id}`,
        title: s.name,
        description: `₹${s.price} • ${s.duration || 30} min`,
      })),
    },
  ]
  await sendList(
    params.customerPhone,
    `I found ${services.length} services. Which would you like to book?`,
    "Pick a service",
    `${ctx.businessName} Services`,
    sections,
  )
}

async function sendSlotList(
  ctx: ConversationContext,
  params: HandleMessageParams,
  service: any,
  date: Date,
  slots: AvailableSlot[],
  requestedDateLabel: string,
): Promise<void> {
  // WhatsApp list limit: 10 rows per section, max 1 section per message
  // If we have more than 10 slots, pick the first 10 + send a follow-up
  // message asking to narrow by time.
  const limitedSlots = slots.slice(0, 10)
  const sections = [
    {
      title: `Available Slots for ${requestedDateLabel}`,
      rows: limitedSlots.map((s) => ({
        id: `slot:${s.stylistId}:${encodeURIComponent(s.startAt)}`,
        title: formatSlotLabel(s.startTime),
        description: s.stylistName ? `with ${s.stylistName}` : undefined,
      })),
    },
  ]
  await sendList(
    params.customerPhone,
    `Great! Here are the available slots for ${service.name} on ${requestedDateLabel}:`,
    "Pick a slot",
    `${ctx.businessName} — ${service.name}`,
    sections,
  )
  if (slots.length > 10) {
    await sendMessage(
      params.customerPhone,
      `(Showing 10 of ${slots.length} available slots. Reply with a specific time like "afternoon" or "4pm" to see more.)`,
    )
  }
}

function formatConfirmationMessage(
  _ctx: ConversationContext,
  appointment: any,
  selectedSlot: any,
): any {
  return {
    text: `Please confirm your booking:
Service: ${appointment.serviceName || "Service"}
Stylist: ${selectedSlot.stylistName || "Any stylist"}
Date: ${new Date(selectedSlot.startTime).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
Time: ${selectedSlot.label}
Price: ₹${appointment.price}

Reply CONFIRM to book, or CANCEL to abort.`,
    rich: [
      {
        type: "buttons",
        title: "Confirm your booking",
        buttons: [
          { label: "✅ Confirm", action: `confirm_booking:${appointment.id}` },
          { label: "❌ Cancel", action: `cancel_booking:${appointment.id}` },
        ],
      },
    ],
  }
}

function formatFinalConfirmation(
  _ctx: ConversationContext,
  flowData: BookingFlowState,
  noShowRisk: number,
): string {
  const slot = flowData.selectedSlot!
  const date = new Date(slot.startTime)
  const extraRiskNote =
    noShowRisk > 60
      ? "\n\n(I'll send you an extra reminder the day before — please confirm so we don't lose your slot!)"
      : ""
  return `✅ Booked! Your appointment is confirmed:

${flowData.serviceName}
${date.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} at ${slot.label}
${slot.stylistName ? `with ${slot.stylistName}` : ""}

I'll send you a reminder 24 hours before and 2 hours before.${extraRiskNote}

Reply C to confirm, R to reschedule, or X to cancel.`
}

async function getWaitlistPosition(
  tenantId: string,
  date: Date,
  serviceId: string,
): Promise<number | null> {
  // Count how many waiting entries are ahead (older createdAt, same date, same service)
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
  return count
}

async function handleWaitlistJoin(
  ctx: ConversationContext,
  _params: HandleMessageParams,
  _flowData: BookingFlowState,
): Promise<HandlerResult> {
  // Phase 4 will implement the full waitlist flow — for Phase 2, return a
  // "coming soon" message + escalate.
  return {
    response: `I'd love to add you to the waitlist! Our waitlist flow is being upgraded. Let me connect you with ${ctx.businessName}.`,
    escalated: true,
    updatedFlow: null,
  }
}
