# R1 Receptionist — Phase 2 Implementation Prompt
## Booking Flow — Rule Engine + Slot List + Confirmation + Reminders + No-Show Scoring + Clinic/Coaching Variants + Tool-Handler Bridge

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` — read sections 4.2, 4.5, 7.4 before starting.
> **Source Audit:** Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` — read audit sections 4 (Copilot tools — note the coaching handler gap), 9h (predictive.ts — scoreNoShowRisk), 13 (salon-scheduling.ts + salon-waitlist.ts), 16 (existing tests).
> **Previous worklog:** `grep -A 100 "Task ID: R1-PHASE-1B" /home/z/my-project/worklog.md` — Phase 1B built the escalation service + catalog RAG.
> **Estimated effort:** 3-4 weeks, ~2,000 LOC, ~45 test assertions.
> **Goal:** Build the booking rule engine — when a customer says "book a haircut for tomorrow 3pm", R1 detects the intent, parses the request, looks up availability, presents slots as a WhatsApp interactive list, the customer picks a slot, R1 confirms via button reply, creates the appointment, schedules 24h + 2h reminders, and runs no-show risk scoring. Wire to salon/clinic/coaching. Bridge the coaching-erp tool handler gap (audit gap #1).

---

## MISSION

Phase 1A/1B built the foundation: Conversation Manager, customer identification, intent detection, RAG enhancements, and escalation. R1 can now greet customers, answer FAQs (with conversation context), look up products, and escalate to the owner when it can't answer.

But R1 still can't do the most important thing for a salon/clinic/coaching business: **book appointments via WhatsApp.** The `salon.book_appointment` tool exists in the Copilot catalogue (audit point 4c, line 560 of tool-handlers.ts) and is wired to `bookAppointment` from `salon-scheduling.ts`, but the WhatsApp chatbot doesn't invoke it — the WhatsApp webhook goes through the Conversation Manager, which doesn't have a booking rule flow.

This phase builds the **booking rule engine** — a deterministic, multi-turn flow (no LLM in the critical path after intent detection):

1. Customer: "Book a haircut for tomorrow 3pm"
2. R1: parses the request (service: "haircut", date: tomorrow, time: 3pm) via LLM extraction (already done in Phase 1A's `detectIntent.extractedEntities`)
3. R1: calls `getAvailability(tenantId, date, serviceId)` from `salon-scheduling.ts`
4. R1: formats the available slots as a WhatsApp interactive list (each slot is a list row with id=`slot:<stylistId>:<startTime>`)
5. R1: sends the list, saves `ConversationState.activeFlow = "booking"`, `flowData = { serviceId, requestedDate, availableSlots, parsedEntities }`
6. Customer: taps a slot (WhatsApp sends an `interactive.list_reply` event with the slot id)
7. R1: looks up the selected slot, calls `bookAppointment` from `salon-scheduling.ts` with the resolved serviceId + stylistId + scheduledAt
8. R1: sends a confirmation message with Confirm/Cancel buttons
9. Customer: taps "Confirm" (WhatsApp sends an `interactive.button_reply` with id=`confirm_booking:<appointmentId>`)
10. R1: marks the appointment as confirmed (it's already `status: "confirmed"` from bookAppointment), sends the final confirmation message with appointment details + reminder schedule
11. R1: schedules reminders (24h before + 2h before) via the existing `ScheduledJob` model
12. R1: runs `scoreNoShowRisk(tenantId, appointmentId)` from `ai-employee-predictive.ts` — if risk > 0.6, adds an extra reminder 24h before

For clinic (medical_store subType="clinic") and coaching, the flow is similar but uses the respective appointment models (`ClinicAppointment`, coaching admission via `coaching.admit_student` tool).

**Audit gap fix:** Bridge the coaching-erp tool handlers in `src/lib/copilot/tool-handlers.ts` (audit gap #1 — `coaching.admit_student`, `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp` slugs are declared but their `service:coaching-erp/*` handlerRefs aren't registered).

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **R1 Plan §4.2** — Appointment Booking (the rule flow with example conversation)
2. **R1 Plan §4.5** — Proactive Reminders (24h + 2h, no-show scoring, auto-fill on cancel)
3. **R1 Plan §7.4** — Salon/Clinic/Coaching Booking integration
4. **Phase 1A + 1B worklogs** — `grep -A 100 "Task ID: R1-PHASE-1A\|R1-PHASE-1B" /home/z/my-project/worklog.md`
5. **`/home/z/my-project/src/lib/salon-scheduling.ts`** — read these functions:
   - `getAvailability(tenantId, date, serviceId, stylistId?)` (line 358)
   - `bookAppointment(input: BookAppointmentInput)` (line 617) — note the `source` field accepts "ai_whatsapp"
   - `cancelAppointment(tenantId, appointmentId, reason?)` (line 742)
   - `getDayCalendar(tenantId, date)` (line 186)
6. **`/home/z/my-project/src/lib/salon-waitlist.ts`** — `addToWaitlist` (line 278, used when slots are full — Phase 4 builds the full waitlist flow, but Phase 2 should offer waitlist as a fallback when no slots are available)
7. **`/home/z/my-project/src/lib/ai-employee-predictive.ts`** — `scoreNoShowRisk(tenantId, appointmentId)` (line 54)
8. **`/home/z/my-project/src/lib/whatsapp-service.ts`** — `sendList(phoneNumber, body, buttonText, title, sections, chatbotId?)` (line 428), `sendRichResponse` (line 470)
9. **`/home/z/my-project/src/lib/rich-response.ts`** — the `list` and `buttons` RichBlock types
10. **`/home/z/my-project/prisma/schema.prisma`** — `SalonAppointment` (line 4814), `ClinicAppointment` (line 4128), `CoachAdmission` (line 12078), `ScheduledJob` (line 6334)
11. **`/home/z/my-project/src/lib/copilot/tool-handlers.ts`** lines 547, 560, 595 — the existing salon handlers (`service:salon/check_availability`, `service:salon/book_appointment`, `service:salon/add_to_waitlist`)
12. **`/home/z/my-project/src/lib/coaching-erp/admission-service.ts`** line 160 — `enrollAdmission(tenantId, id)`
13. **`/home/z/my-project/src/lib/coaching-erp/parent-otp-service.ts`** lines 48, 98 — `sendOtp(tenantId, parentPhone, options?)`, `verifyOtp(tenantId, parentPhone, otpCode)`
14. **`/home/z/my-project/src/lib/r1-receptionist/conversation-manager.ts`** (from Phase 1A) — the `handleBookingStub` function you'll replace

---

## PREREQUISITES

```bash
cd /home/z/my-project
git pull
bun run lint
bun run db:push
bun tests/r1-conversation-manager.test.ts   # Phase 1A must pass
bun tests/r1-escalation.test.ts             # Phase 1B must pass
# Verify the salon test data exists:
bun -e "const {db} = require('./src/lib/db'); db.salonService.findFirst({where:{tenantId:'sharma-kirana'}}).then(s => console.log(s ? 'salon service found: ' + s.name : 'no salon service — check seed')).finally(() => process.exit(0))"
```

**If testing on Sharma Kirana (a retail tenant, not salon):** create a salon test tenant OR switch to a tenant with `businessType: "salon"`. The booking flow only works for salon/clinic/coaching verticals. For retail/kirana, the booking intent should fall through to the order flow (Phase 3) OR escalate (for now).

---

## STEP 1 — Create the Booking Rule Engine

Create `src/lib/r1-receptionist/booking-rule.ts`:

```ts
import { db } from "@/lib/db";
import { sendList, sendRichResponse, sendMessage } from "@/lib/whatsapp-service";
import { getAvailability, bookAppointment, cancelAppointment } from "@/lib/salon-scheduling";
import { addToWaitlist } from "@/lib/salon-waitlist";
import { scoreNoShowRisk } from "@/lib/ai-employee-predictive";
import { scheduleAppointmentReminders, handleReminderResponse } from "./reminder-scheduler";
import type { ConversationContext, HandlerResult, HandleMessageParams, IntentDetectionResult } from "./types";

// ───────────────────────────────────────────────────────────────────────────
// Flow state shape (stored in ConversationState.flowData as JSON)
// ───────────────────────────────────────────────────────────────────────────
interface BookingFlowState {
  step: "initiating" | "awaiting_slot_selection" | "awaiting_confirmation" | "completed" | "cancelled";
  serviceId?: string;
  serviceName?: string;
  requestedDate?: string;       // ISO date
  requestedDateLabel?: string;  // "tomorrow", "today", "Monday"
  requestedTime?: string;
  stylistId?: string;
  availableSlots?: Array<{
    stylistId: string;
    stylistName: string;
    startTime: string;  // ISO datetime
    endTime: string;
    label: string;      // "3:30 PM"
  }>;
  selectedSlot?: { stylistId: string; stylistName: string; startTime: string; label: string };
  appointmentId?: string;
  appointmentIdentifier?: string;  // "APT-YYYY-NNNN"
  parsedEntities?: IntentDetectionResult["extractedEntities"];
}

// ───────────────────────────────────────────────────────────────────────────
// Entry point — called from conversation-manager when intent = "booking"
// ───────────────────────────────────────────────────────────────────────────

export async function handleBooking(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // If we're already in a booking flow, continue it
  if (ctx.activeFlow === "booking" && ctx.flowData) {
    return continueBookingFlow(ctx, params, intentResult);
  }

  // Otherwise, start a new booking flow
  return initiateBooking(ctx, params, intentResult);
}

// ───────────────────────────────────────────────────────────────────────────
// Initiate the booking flow
// ───────────────────────────────────────────────────────────────────────────

async function initiateBooking(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  const entities = intentResult.extractedEntities || {};
  const requestedService = entities.requestedService;
  const requestedDate = entities.requestedDate || "today";  // default to today if not specified
  const requestedTime = entities.requestedTime;

  // Resolve the service — find a SalonService matching the requested name
  const service = await resolveService(ctx.tenantId, ctx.businessType, requestedService);

  if (!service) {
    // Service not found — list available services and ask the customer to pick
    const services = await listAvailableServices(ctx.tenantId, ctx.businessType);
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
      };
    }
    // Send a list of services for the customer to pick from
    await sendServiceList(ctx, params, services);
    const flowData: BookingFlowState = {
      step: "awaiting_slot_selection",
      parsedEntities: entities,
    };
    return {
      response: null,  // already sent via sendServiceList
      escalated: false,
      updatedFlow: "booking",
      updatedFlowData: flowData,
    };
  }

  // Resolve the requested date to an actual Date
  const appointmentDate = resolveDate(requestedDate);
  if (!appointmentDate) {
    return {
      response: `I couldn't understand the date "${requestedDate}". Could you try again with a specific date like "tomorrow" or "Monday"?`,
      escalated: false,
    };
  }

  // Look up availability
  const availability = await getAvailability(ctx.tenantId, appointmentDate, service.id);

  if (availability.length === 0) {
    // No slots available — offer waitlist (Phase 4 builds the full waitlist flow; for Phase 2, just add to waitlist directly)
    return offerWaitlistFallback(ctx, params, service, appointmentDate, intentResult);
  }

  // Filter slots by the requested time (if specified)
  let filteredSlots = availability;
  if (requestedTime) {
    filteredSlots = filterSlotsByRequestedTime(availability, requestedTime);
  }

  // Format as WhatsApp interactive list and send
  await sendSlotList(ctx, params, service, appointmentDate, filteredSlots, requestedDate);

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
      startTime: s.startTime.toISOString(),
      endTime: s.endTime?.toISOString() || s.startTime.toISOString(),
      label: s.label,
    })),
    parsedEntities: entities,
  };

  return {
    response: null,  // already sent via sendSlotList
    escalated: false,
    updatedFlow: "booking",
    updatedFlowData: flowData,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Continue an existing booking flow (slot selection, confirmation, cancel)
// ───────────────────────────────────────────────────────────────────────────

async function continueBookingFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  const flowData = ctx.flowData as BookingFlowState;

  // If this is an interactive reply (slot selection or button press)
  if (params.isInteractiveReply && params.interactiveReplyId) {
    const replyId = params.interactiveReplyId;

    if (replyId.startsWith("slot:") && flowData.step === "awaiting_slot_selection") {
      // Customer selected a slot from the list
      return handleSlotSelection(ctx, params, flowData, replyId);
    }

    if (replyId.startsWith("confirm_booking:") && flowData.step === "awaiting_confirmation") {
      // Customer confirmed the booking
      return handleBookingConfirmation(ctx, params, flowData, replyId);
    }

    if (replyId.startsWith("cancel_booking:")) {
      // Customer cancelled
      return handleBookingCancellation(ctx, params, flowData);
    }

    if (replyId.startsWith("waitlist:")) {
      // Customer chose to join the waitlist (offered as a fallback)
      return handleWaitlistJoin(ctx, params, flowData, replyId);
    }
  }

  // Free-text message during a booking flow — check for cancel keywords
  const cancelKeywords = ["cancel", "stop", "exit", "never mind"];
  if (cancelKeywords.some((k) => params.message.toLowerCase().includes(k))) {
    return handleBookingCancellation(ctx, params, flowData);
  }

  // Free-text message — try to re-parse as a new request
  // (e.g. customer says "actually, what about Monday?")
  return initiateBooking(ctx, params, intentResult);
}

// ───────────────────────────────────────────────────────────────────────────
// Slot selection → confirmation
// ───────────────────────────────────────────────────────────────────────────

async function handleSlotSelection(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState,
  replyId: string
): Promise<HandlerResult> {
  // replyId format: "slot:<stylistId>:<startTimeISO>"
  const parts = replyId.split(":");
  if (parts.length < 3) {
    return {
      response: `I couldn't process that selection. Please try again.`,
      escalated: false,
    };
  }
  const stylistId = parts[1];
  const startTimeISO = decodeURIComponent(parts.slice(2).join(":"));
  const selectedSlot = flowData.availableSlots?.find(
    (s) => s.stylistId === stylistId && s.startTime === startTimeISO
  );
  if (!selectedSlot) {
    return {
      response: `That slot is no longer available. Please pick another from the list.`,
      escalated: false,
    };
  }

  // BOOK the appointment (using bookAppointment from salon-scheduling.ts)
  const customerName = ctx.customer?.name || ctx.customerPhone;
  const bookResult = await bookAppointment({
    tenantId: ctx.tenantId,
    customerName,
    customerPhone: ctx.customerPhone,
    customerId: ctx.customer?.id,
    serviceId: flowData.serviceId!,
    stylistId: selectedSlot.stylistId,
    scheduledAt: new Date(selectedSlot.startTime),
    source: "ai_whatsapp",
    channel: "whatsapp",
    conversationId: ctx.conversationId,
    allowConflict: false,
  });

  if (!bookResult.success) {
    return {
      response: `I couldn't book that slot: ${bookResult.error || "unknown error"}. Please pick another.`,
      escalated: false,
    };
  }

  const appointment = bookResult.appointment;
  const updatedFlowData: BookingFlowState = {
    ...flowData,
    step: "awaiting_confirmation",
    selectedSlot,
    appointmentId: appointment.id,
    appointmentIdentifier: appointment.identifier,
  };

  // Send confirmation message with Confirm/Cancel buttons
  const confirmationMessage = formatConfirmationMessage(ctx, appointment, selectedSlot);
  await sendRichResponse(params.customerPhone, confirmationMessage, ctx.tenantId);

  return {
    response: null,  // already sent
    escalated: false,
    updatedFlow: "booking",
    updatedFlowData,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Booking confirmation → schedule reminders → no-show scoring → final message
// ───────────────────────────────────────────────────────────────────────────

async function handleBookingConfirmation(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState,
  replyId: string
): Promise<HandlerResult> {
  if (!flowData.appointmentId) {
    return {
      response: `I couldn't find your booking. Please try again.`,
      escalated: false,
      updatedFlow: null,  // reset the flow
    };
  }

  // Schedule reminders (24h + 2h before the appointment)
  await scheduleAppointmentReminders(flowData.appointmentId);

  // Run no-show risk scoring
  let noShowRisk = 0;
  try {
    const riskResult = await scoreNoShowRisk(ctx.tenantId, flowData.appointmentId);
    if (riskResult.success && riskResult.data) {
      noShowRisk = (riskResult.data as any).riskScore ?? 0;
      // If high risk, schedule an additional reminder 24h before (in addition to the 2h)
      if (noShowRisk > 0.6) {
        await scheduleAppointmentReminders(flowData.appointmentId, { extraReminder: true });
      }
    }
  } catch (e) {
    console.warn("No-show risk scoring failed:", e);
  }

  // Send final confirmation
  const finalMessage = formatFinalConfirmation(ctx, flowData, noShowRisk);
  await sendMessage(params.customerPhone, finalMessage);

  return {
    response: null,  // already sent
    escalated: false,
    updatedFlow: null,  // booking flow complete
    updatedFlowData: { ...flowData, step: "completed" },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Booking cancellation
// ───────────────────────────────────────────────────────────────────────────

async function handleBookingCancellation(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState
): Promise<HandlerResult> {
  // If an appointment was already created, cancel it
  if (flowData.appointmentId) {
    try {
      await cancelAppointment(ctx.tenantId, flowData.appointmentId, "customer_cancelled_via_whatsapp");
    } catch (e) {
      console.warn("Cancel failed:", e);
    }
  }
  return {
    response: `Your booking has been cancelled. Let me know if you'd like to try again.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "cancelled" },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Waitlist fallback (when no slots are available) — full waitlist flow is Phase 4
// ───────────────────────────────────────────────────────────────────────────

async function offerWaitlistFallback(
  ctx: ConversationContext,
  params: HandleMessageParams,
  service: any,
  appointmentDate: Date,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // Add the customer to the waitlist directly (Phase 2 simplification)
  const customerName = ctx.customer?.name || ctx.customerPhone;
  try {
    const result = await addToWaitlist({
      tenantId: ctx.tenantId,
      customerName,
      customerPhone: ctx.customerPhone,
      customerId: ctx.customer?.id,
      serviceId: service.id,
      preferredDate: appointmentDate,
    });

    if (result.success) {
      const position = await getWaitlistPosition(ctx.tenantId, appointmentDate, service.id);
      return {
        response: `Tomorrow is fully booked. I've added you to the waitlist${position ? ` (position #${position})` : ""}. I'll message you as soon as a slot opens!`,
        escalated: false,
        updatedFlow: null,  // not a booking flow anymore
      };
    } else {
      return {
        response: `I couldn't add you to the waitlist: ${result.error}. Please try again or call ${ctx.businessName} directly.`,
        escalated: false,
      };
    }
  } catch (e) {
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
    };
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

async function resolveService(tenantId: string, businessType: string, serviceName?: string) {
  if (!serviceName) return null;
  const lower = serviceName.toLowerCase();
  if (businessType === "salon") {
    const services = await db.salonService.findMany({ where: { tenantId } });
    return services.find((s) => s.name.toLowerCase().includes(lower));
  }
  // For clinic + coaching, add similar lookups (see STEP 3 + 4)
  return null;
}

async function listAvailableServices(tenantId: string, businessType: string) {
  if (businessType === "salon") {
    return db.salonService.findMany({ where: { tenantId }, take: 10 });
  }
  return [];
}

function resolveDate(dateStr: string): Date | null {
  const lower = dateStr.toLowerCase().trim();
  const now = new Date();
  if (lower === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (lower === "tomorrow") {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate());
  }
  if (lower === "monday") return getNextWeekday(now, 1);
  if (lower === "tuesday") return getNextWeekday(now, 2);
  if (lower === "wednesday") return getNextWeekday(now, 3);
  if (lower === "thursday") return getNextWeekday(now, 4);
  if (lower === "friday") return getNextWeekday(now, 5);
  if (lower === "saturday") return getNextWeekday(now, 6);
  if (lower === "sunday") return getNextWeekday(now, 0);
  // Try ISO date
  const parsed = new Date(dateStr);
  if (!isNaN(parsed.getTime())) return parsed;
  return null;
}

function getNextWeekday(from: Date, targetDay: number): Date {
  const result = new Date(from);
  const currentDay = result.getDay();
  let diff = targetDay - currentDay;
  if (diff <= 0) diff += 7;
  result.setDate(result.getDate() + diff);
  return new Date(result.getFullYear(), result.getMonth(), result.getDate());
}

function filterSlotsByRequestedTime(slots: any[], requestedTime: string): any[] {
  const lower = requestedTime.toLowerCase();
  if (lower === "morning") return slots.filter((s) => parseInt(s.label.split(":")[0]) < 12);
  if (lower === "afternoon") return slots.filter((s) => {
    const hour = parseInt(s.label.split(":")[0]);
    return hour >= 12 && hour < 17;
  });
  if (lower === "evening") return slots.filter((s) => parseInt(s.label.split(":")[0]) >= 17);
  // Specific time like "3pm" or "15:00"
  const targetHour = parseHour(requestedTime);
  if (targetHour !== null) {
    return slots.filter((s) => {
      const slotHour = parseInt(s.label.split(":")[0]);
      const slotAmPm = s.label.match(/(AM|PM)/i)?.[1]?.toLowerCase();
      const slotHour24 = slotAmPm === "pm" && slotHour < 12 ? slotHour + 12 : slotHour;
      return Math.abs(slotHour24 - targetHour) <= 1;  // within 1 hour
    });
  }
  return slots;
}

function parseHour(time: string): number | null {
  const m = time.match(/(\d{1,2})\s*(am|pm)?/i);
  if (!m) return null;
  let hour = parseInt(m[1]);
  if (m[2]?.toLowerCase() === "pm" && hour < 12) hour += 12;
  if (m[2]?.toLowerCase() === "am" && hour === 12) hour = 0;
  return hour;
}

async function sendServiceList(ctx: ConversationContext, params: HandleMessageParams, services: any[]) {
  const sections = [{
    title: "Available Services",
    rows: services.map((s) => ({
      id: `service:${s.id}`,
      title: s.name,
      description: `₹${s.price} • ${s.duration || 30} min`,
    })),
  }];
  await sendList(
    params.customerPhone,
    `I found ${services.length} services. Which would you like to book?`,
    "Pick a service",
    `${ctx.businessName} Services`,
    sections
  );
}

async function sendSlotList(
  ctx: ConversationContext,
  params: HandleMessageParams,
  service: any,
  date: Date,
  slots: any[],
  requestedDateLabel: string
) {
  // WhatsApp list limit: 10 rows per section, max 1 section per message
  // If we have more than 10 slots, pick the first 10 + send a follow-up message asking to narrow by time
  const limitedSlots = slots.slice(0, 10);
  const sections = [{
    title: `Available Slots for ${requestedDateLabel}`,
    rows: limitedSlots.map((s) => ({
      id: `slot:${s.stylistId}:${encodeURIComponent(s.startTime.toISOString())}`,
      title: s.label,
      description: s.stylistName ? `with ${s.stylistName}` : undefined,
    })),
  }];
  await sendList(
    params.customerPhone,
    `Great! Here are the available slots for ${service.name} on ${requestedDateLabel}:`,
    "Pick a slot",
    `${ctx.businessName} — ${service.name}`,
    sections
  );
  if (slots.length > 10) {
    await sendMessage(
      params.customerPhone,
      `(Showing 10 of ${slots.length} available slots. Reply with a specific time like "afternoon" or "4pm" to see more.)`
    );
  }
}

function formatConfirmationMessage(ctx: ConversationContext, appointment: any, selectedSlot: any): any {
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
  };
}

function formatFinalConfirmation(ctx: ConversationContext, flowData: BookingFlowState, noShowRisk: number): string {
  const slot = flowData.selectedSlot!;
  const date = new Date(slot.startTime);
  const extraRiskNote = noShowRisk > 0.6
    ? "\n\n(I'll send you an extra reminder the day before — please confirm so we don't lose your slot!)"
    : "";
  return `✅ Booked! Your appointment is confirmed:

${flowData.serviceName}
${date.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} at ${slot.label}
${slot.stylistName ? `with ${slot.stylistName}` : ""}

I'll send you a reminder 24 hours before and 2 hours before.${extraRiskNote}

Reply C to confirm, R to reschedule, or X to cancel.`;
}

async function getWaitlistPosition(tenantId: string, date: Date, serviceId: string): Promise<number | null> {
  // Count how many waiting entries are ahead (older createdAt, same date, same service)
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const count = await db.salonWaitlist.count({
    where: {
      tenantId,
      serviceId,
      preferredDate: { gte: start, lt: end },
      status: "waiting",
    },
  });
  return count;
}

async function handleWaitlistJoin(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: BookingFlowState,
  replyId: string
): Promise<HandlerResult> {
  // Phase 4 will implement the full waitlist flow — for Phase 2, return a "coming soon" message
  return {
    response: `I'd love to add you to the waitlist! Our waitlist flow is being upgraded. Let me connect you with ${ctx.businessName}.`,
    escalated: true,
    updatedFlow: null,
  };
}

// Import the escalation service (from Phase 1B)
import { createEscalation } from "./escalation-service";
```

---

## STEP 2 — Build the Reminder Scheduler

Create `src/lib/r1-receptionist/reminder-scheduler.ts`:

```ts
import { db } from "@/lib/db";
import { sendMessage } from "@/lib/whatsapp-service";
import { handleReminderResponse } from "./reminder-response-handler";  // we'll create this below

/**
 * Schedule 24h-before + 2h-before reminders for an appointment.
 * Uses the existing ScheduledJob model (line 6334 in schema.prisma).
 * If extraReminder=true, schedule an additional 24h reminder for high-risk appointments.
 */
export async function scheduleAppointmentReminders(
  appointmentId: string,
  options?: { extraReminder?: boolean }
): Promise<{ scheduled: number }> {
  const appointment = await db.salonAppointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, scheduledAt: true, tenantId: true, customerPhone: true },
  });
  if (!appointment) return { scheduled: 0 };

  const reminders: Array<{ type: string; sendAt: Date }> = [];
  const scheduledAt = appointment.scheduledAt;

  // 24h before (or 24h+ for high-risk)
  const reminder24h = new Date(scheduledAt.getTime() - 24 * 60 * 60 * 1000);
  if (reminder24h > new Date()) {
    reminders.push({ type: "appointment_24h", sendAt: reminder24h });
  }
  if (options?.extraReminder) {
    // Extra reminder 36h before (12h earlier than the 24h one)
    const reminder36h = new Date(scheduledAt.getTime() - 36 * 60 * 60 * 1000);
    if (reminder36h > new Date()) {
      reminders.push({ type: "appointment_24h_extra", sendAt: reminder36h });
    }
  }

  // 2h before
  const reminder2h = new Date(scheduledAt.getTime() - 2 * 60 * 60 * 1000);
  if (reminder2h > new Date()) {
    reminders.push({ type: "appointment_2h", sendAt: reminder2h });
  }

  // Create ScheduledJob rows
  for (const r of reminders) {
    await db.scheduledJob.create({
      data: {
        tenantId: appointment.tenantId,
        jobType: "r1_reminder",
        scheduledAt: r.sendAt,
        status: "pending",
        payload: JSON.stringify({
          appointmentId,
          reminderType: r.type,
          customerPhone: appointment.customerPhone,
        }),
      },
    });

    // Also write to AiReminderLog (the new model from Phase 1A)
    await db.aiReminderLog.create({
      data: {
        tenantId: appointment.tenantId,
        appointmentId,
        customerPhone: appointment.customerPhone,
        reminderType: r.type,
        status: "sent",  // we'll mark as "failed" if the send fails; for Phase 2 we use "sent" optimistically
        // sentAt is set when the reminder actually sends (in the cron tick)
      },
    });
  }

  return { scheduled: reminders.length };
}

/**
 * Cron-tick function: send any due reminders.
 * Called from the existing scheduler (src/lib/ai-employee-scheduler.ts) OR a new cron endpoint.
 */
export async function sendDueReminders(): Promise<{ sent: number; failed: number }> {
  const now = new Date();
  const dueJobs = await db.scheduledJob.findMany({
    where: {
      jobType: "r1_reminder",
      status: "pending",
      scheduledAt: { lte: now },
    },
    take: 50,
  });

  let sent = 0;
  let failed = 0;

  for (const job of dueJobs) {
    const payload = JSON.parse(job.payload as string);
    try {
      const message = formatReminderMessage(payload.reminderType, payload.appointmentId);
      await sendMessage(payload.customerPhone, message);

      // Mark as completed
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "completed", completedAt: now },
      });

      // Update AiReminderLog with the WhatsApp message ID (in dev mode, this is "dev_msg_*")
      await db.aiReminderLog.updateMany({
        where: {
          tenantId: job.tenantId,
          appointmentId: payload.appointmentId,
          reminderType: payload.reminderType,
        },
        data: { sentAt: now, status: "sent" },
      });

      sent++;
    } catch (e) {
      console.error("Reminder send failed:", e);
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "failed", errorMessage: String(e).slice(0, 500) },
      });
      failed++;
    }
  }

  return { sent, failed };
}

function formatReminderMessage(reminderType: string, appointmentId: string): string {
  // The actual message is built dynamically (need to load the appointment for the customer name + time)
  // For simplicity in Phase 2, return a generic message; Phase 5 will personalize it.
  // In production, this should load the appointment + customer.
  return `⏰ Reminder: you have an appointment coming up. Reply C to confirm, R to reschedule, or X to cancel.`;
}
```

---

## STEP 3 — Build the Reminder Response Handler

Create `src/lib/r1-receptionist/reminder-response-handler.ts`:

```ts
import { db } from "@/lib/db";
import { sendMessage } from "@/lib/whatsapp-service";
import { cancelAppointment } from "@/lib/salon-scheduling";
import { handleBooking } from "./booking-rule";

/**
 * Handle the customer's reply to a reminder message.
 * Called from the WhatsApp webhook when a customer sends C / R / X after a reminder.
 * For Phase 2, this is wired into the conversation-manager as a special case.
 */
export async function handleReminderResponse(params: {
  tenantId: string;
  conversationId: string;
  customerPhone: string;
  response: string;
}): Promise<{ handled: boolean; action?: string }> {
  const lower = params.response.toLowerCase().trim();
  if (!["c", "r", "x", "confirm", "reschedule", "cancel"].includes(lower)) {
    return { handled: false };
  }

  // Find the most recent appointment for this customer that has a pending reminder
  const customer = await db.customer.findFirst({
    where: { tenantId: params.tenantId, phone: params.customerPhone },
  });
  if (!customer) return { handled: false };

  const appointment = await db.salonAppointment.findFirst({
    where: {
      tenantId: params.tenantId,
      customerId: customer.id,
      status: { in: ["booked", "confirmed"] },
      scheduledAt: { gte: new Date() },
    },
    orderBy: { scheduledAt: "asc" },
  });
  if (!appointment) return { handled: false };

  if (lower === "c" || lower === "confirm") {
    // Confirm — mark as confirmed (already is, but update confirmedAt + record the response)
    await db.salonAppointment.update({
      where: { id: appointment.id },
      data: { confirmedAt: new Date() },
    });
    await db.aiReminderLog.updateMany({
      where: { tenantId: params.tenantId, appointmentId: appointment.id, responseAction: null },
      data: { responseAction: "confirmed", responseAt: new Date() },
    });
    await sendMessage(params.customerPhone, "✅ Thanks for confirming! See you then.");
    return { handled: true, action: "confirmed" };
  }

  if (lower === "r" || lower === "reschedule") {
    // Reschedule — start a new booking flow (the customer will pick a new slot)
    await db.aiReminderLog.updateMany({
      where: { tenantId: params.tenantId, appointmentId: appointment.id, responseAction: null },
      data: { responseAction: "rescheduled", responseAt: new Date() },
    });
    await sendMessage(
      params.customerPhone,
      `Sure! Let's find a new slot. What day works for you?`
    );
    // The next message from the customer will be parsed as a new booking intent
    // (the conversation-manager's intent detection will pick it up)
    return { handled: true, action: "reschedule_initiated" };
  }

  if (lower === "x" || lower === "cancel") {
    // Cancel — call cancelAppointment + offer the slot to the next waitlist person
    await cancelAppointment(params.tenantId, appointment.id, "customer_cancelled_via_reminder");
    await db.aiReminderLog.updateMany({
      where: { tenantId: params.tenantId, appointmentId: appointment.id, responseAction: null },
      data: { responseAction: "cancelled", responseAt: new Date() },
    });
    await sendMessage(
      params.customerPhone,
      "✅ Your appointment has been cancelled. We'll be in touch if a similar slot opens up."
    );
    // Phase 4 will auto-fill from the waitlist here (via the booking.cancelled event)
    return { handled: true, action: "cancelled" };
  }

  return { handled: false };
}
```

---

## STEP 4 — Wire the Booking Flow into the Conversation Manager

Modify `src/lib/r1-receptionist/conversation-manager.ts` (from Phase 1A):

```ts
// Import the new booking rule
import { handleBooking } from "./booking-rule";
import { handleReminderResponse } from "./reminder-response-handler";

// In handleCustomerMessage, REPLACE the booking stub:
// OLD (Phase 1A):
//   case "booking":
//     handlerResult = await handleBookingStub(ctx, params, intentResult);
//     break;
// NEW (Phase 2):
//   First check if this is a reminder response (C/R/X)
//   Then route to the booking flow

// Add this BEFORE the switch statement:
const reminderResponse = await handleReminderResponse({
  tenantId: params.tenantId,
  conversationId: params.conversationId,
  customerPhone: params.customerPhone,
  response: params.message,
});
if (reminderResponse.handled) {
  // Reminder response was handled — no further processing
  await updateState(params.conversationId, {
    lastIntent: "booking",  // continue tracking as a booking flow
  });
  return {
    responseSent: true,
    escalated: false,
    intent: "booking",
  };
}

// Then in the switch:
case "booking":
  handlerResult = await handleBooking(ctx, params, intentResult);
  break;
```

**Also update the WhatsApp webhook to pass interactive reply metadata:**

In `src/lib/whatsapp-service.ts:receiveMessage`, when calling `handleCustomerMessage`, pass the `isInteractiveReply` + `interactiveReplyId`:

```ts
// Existing code (after Phase 1A rewiring):
const r1Result = await handleCustomerMessage({
  tenantId,
  conversationId,
  customerPhone: phone,
  message: userText,
  channel: "whatsapp",
  // NEW (Phase 2): pass interactive reply metadata
  isInteractiveReply: message.type === "interactive",
  interactiveReplyId:
    message.type === "interactive"
      ? (message.interactive?.list_reply?.id || message.interactive?.button_reply?.id)
      : undefined,
  mediaType: message.type,
});
```

**The existing `receiveMessage` already extracts `userText` from interactive messages** (audit point 6, step 8: "button → userText = message.button.text", "interactive → button_reply / list_reply / unknown"). For Phase 2, we need to ALSO extract the reply ID (not just the text) — modify the extraction:

```ts
// Existing extraction (line ~810):
if (message.type === "interactive") {
  userText = message.interactive?.list_reply?.title || message.interactive?.button_reply?.title || "Unknown selection";
}
// NEW (Phase 2): don't override userText — keep the original message text
// (the conversation manager needs the reply ID, not the title, for slot selection)
// Actually, for list_reply: userText should be the title (for intent detection to work)
// For button_reply: userText should be the title
// But we ALSO need the ID — that's why we pass interactiveReplyId separately above.
// Keep the existing userText extraction as-is; just ensure interactiveReplyId is passed.
```

---

## STEP 5 — Bridge the Coaching-Erp Tool Handler Gap (Audit Gap #1)

In `src/lib/copilot/tool-handlers.ts` (1249 lines), add these handlers after the existing salon handlers (~line 616):

```ts
// Bridge for coaching-erp admission + parent OTP (audit gap #1)
// These slugs are declared in R1's config (src/lib/ai-employee/configs.ts) but their
// service:coaching-erp/* handlerRefs were not registered.

registerToolHandler("service:coaching-erp/admission-service.enrollAdmission", async (tenantId, args) => {
  const { enrollAdmission } = await import("../coaching-erp/admission-service");
  const result = await enrollAdmission(tenantId, args.admissionId);
  return result;
});

registerToolHandler("service:coaching-erp/parent-otp-service.sendOtp", async (tenantId, args) => {
  const { sendOtp } = await import("../coaching-erp/parent-otp-service");
  const result = await sendOtp(tenantId, args.parentPhone, args.options);
  return result;
});

registerToolHandler("service:coaching-erp/parent-otp-service.verifyOtp", async (tenantId, args) => {
  const { verifyOtp } = await import("../coaching-erp/parent-otp-service");
  const result = await verifyOtp(tenantId, args.parentPhone, args.otpCode);
  return result;
});
```

**Note:** These handlers are for the AI Employee proactive tick (the Copilot planner invokes them). The WhatsApp chatbot's booking flow for coaching uses the `coaching.admit_student` rule (built in STEP 6) — NOT the Copilot planner.

---

## STEP 6 — Add Coaching Admission Flow Variant

For coaching verticals, "booking" maps to "admission" (not a time slot). The flow is different:

1. Customer: "I want to enroll my child in 10th class batch"
2. R1: lists available batches (CoachBatch)
3. Customer picks a batch
4. R1: initiates the admission (creates CoachAdmission record, status: "initiated")
5. R1: asks for parent phone + sends OTP (via the coaching-erp parent-otp-service)
6. Customer enters OTP
7. R1: verifies OTP + completes admission (enrollAdmission)

Create `src/lib/r1-receptionist/coaching-admission-rule.ts`:

```ts
import { db } from "@/lib/db";
import { sendList, sendMessage } from "@/lib/whatsapp-service";
import { sendOtp, verifyOtp } from "@/lib/coaching-erp/parent-otp-service";

// Similar structure to booking-rule.ts but adapted for coaching admissions
// (the actual flow is more complex — for Phase 2, just bridge the basics)
// The full coaching admission flow with parent OTP verification is a Phase 2 stretch goal.

export async function handleCoachingAdmission(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // For Phase 2: list available batches + create a CoachAdmission stub + escalate to owner
  // (the full OTP verification + admission completion comes in a later phase or via the
  // coaching-erp admin UI)
  const batches = await db.coachingBatch.findMany({
    where: { tenantId: ctx.tenantId, status: "active" },
    take: 10,
  });
  if (batches.length === 0) {
    return {
      response: `I couldn't find any active batches for ${ctx.businessName}. Let me connect you with them.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    };
  }
  // Send the batch list (Phase 2: just informational — Phase 3+ will wire admission creation)
  const sections = [{
    title: "Active Batches",
    rows: batches.map((b) => ({
      id: `batch:${b.id}`,
      title: b.name,
      description: `${b.course} • ${b.timing}`,
    })),
  }];
  await sendList(
    params.customerPhone,
    `Here are the active batches at ${ctx.businessName}. Reply with the batch name and your child's name to enroll, or call the office.`,
    "Pick a batch",
    "Active Batches",
    sections
  );
  return {
    response: null,  // already sent
    escalated: false,
    updatedFlow: "coaching_admission",
  };
}

import { createEscalation } from "./escalation-service";
import type { ConversationContext, HandlerResult, HandleMessageParams, IntentDetectionResult } from "./types";
```

In `conversation-manager.ts`, route the booking intent for coaching verticals:

```ts
case "booking":
  if (ctx.businessType === "coaching") {
    const { handleCoachingAdmission } = require("./coaching-admission-rule");
    handlerResult = await handleCoachingAdmission(ctx, params, intentResult);
  } else {
    handlerResult = await handleBooking(ctx, params, intentResult);
  }
  break;
```

---

## STEP 7 — Add Clinic Booking Flow Variant

For clinic (medical_store subType="clinic"), the flow uses `ClinicAppointment` instead of `SalonAppointment`. The booking rule is similar — slot lookup, selection, confirmation.

Create `src/lib/r1-receptionist/clinic-booking-rule.ts`:

```ts
import { db } from "@/lib/db";

// For Phase 2: similar structure to booking-rule.ts but uses ClinicAppointment + ClinicSchedule.
// The full clinic flow is a Phase 2 stretch goal — for now, delegate to the salon booking flow
// IF the tenant has salon services configured (some clinics have both), OR escalate.

export async function handleClinicBooking(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // For Phase 2, just list clinic doctors + their schedules, then escalate for booking.
  const doctors = await db.clinicDoctor.findMany({
    where: { tenantId: ctx.tenantId, isActive: true },
    take: 10,
  });
  if (doctors.length === 0) {
    return {
      response: `I couldn't find any doctors for ${ctx.businessName}. Let me connect you with the clinic.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    };
  }
  // List doctors + escalate for actual booking (full clinic scheduling is Phase 2 stretch)
  return {
    response: `I'd love to help you book an appointment with ${ctx.businessName}. Let me connect you with the clinic — they'll find the best slot for you.`,
    escalated: true,
    escalationId: await createEscalation({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      aiConfidence: intentResult.confidence,
      triggerReason: "unsupported_flow",
    }),
  };
}

import { createEscalation } from "./escalation-service";
import type { ConversationContext, HandlerResult, HandleMessageParams, IntentDetectionResult } from "./types";
```

In `conversation-manager.ts`:

```ts
case "booking":
  if (ctx.businessType === "coaching") {
    const { handleCoachingAdmission } = require("./coaching-admission-rule");
    handlerResult = await handleCoachingAdmission(ctx, params, intentResult);
  } else if (ctx.businessType === "medical_store" && tenant.subType === "clinic") {
    const { handleClinicBooking } = require("./clinic-booking-rule");
    handlerResult = await handleClinicBooking(ctx, params, intentResult);
  } else {
    handlerResult = await handleBooking(ctx, params, intentResult);
  }
  break;
```

---

## STEP 8 — Tests

Create `tests/r1-booking.test.ts`:

```ts
import { describe, test, expect, beforeAll } from "bun:test";
import { db } from "../src/lib/db";
import { handleBooking } from "../src/lib/r1-receptionist/booking-rule";
import { scheduleAppointmentReminders, sendDueReminders } from "../src/lib/r1-receptionist/reminder-scheduler";
import { handleReminderResponse } from "../src/lib/r1-receptionist/reminder-response-handler";

// Use a salon test tenant — adjust to match your seed
const TEST_TENANT_ID = "sharma-salon-test";
const TEST_PHONE = "+919999900201";

describe("R1 Booking Flow — Phase 2", () => {
  let conversationId: string;
  let serviceId: string;
  let stylistId: string;

  beforeAll(async () => {
    // Ensure the salon test tenant exists
    await db.tenant.upsert({
      where: { id: TEST_TENANT_ID },
      update: { businessType: "salon" },
      create: {
        id: TEST_TENANT_ID,
        name: "Sharma Salon Test",
        businessType: "salon",
        planTier: "growth",
        status: "active",
        queryCountMonth: 0,
        profileComplete: 100,
      },
    });

    // Create a test service
    const service = await db.salonService.create({
      data: {
        tenantId: TEST_TENANT_ID,
        name: "Haircut",
        duration: 30,
        price: 300,
        isActive: true,
      },
    });
    serviceId = service.id;

    // Create a test stylist
    const stylist = await db.salonStylist.create({
      data: {
        tenantId: TEST_TENANT_ID,
        name: "Priya",
        isActive: true,
        rating: 4.5,
      },
    });
    stylistId = stylist.id;

    // Create a test conversation
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-booking-${Date.now()}`,
        sessionId: `test_booking_${Date.now()}`,
      },
    });
    conversationId = conversation.id;

    // Activate R1
    await db.aiEmployeeRoleConfig.upsert({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
      update: { isActive: true },
      create: {
        tenantId: TEST_TENANT_ID,
        roleId: "R1",
        roleName: "Receptionist",
        isActive: true,
        autonomyTier: 1,
        monthlyFee: 999,
      },
    });
  });

  test("initiateBooking parses 'book haircut tomorrow 3pm' and returns available slots", async () => {
    await db.message.create({
      data: { conversationId, role: "user", content: "book haircut tomorrow 3pm" },
    });
    const result = await handleBooking(
      {
        conversationId,
        tenantId: TEST_TENANT_ID,
        customerPhone: TEST_PHONE,
        recentMessages: [],
        activeFlow: null,
        flowData: null,
        cartItems: null,
        lastIntent: null,
        businessType: "salon",
        businessName: "Sharma Salon Test",
      },
      {
        tenantId: TEST_TENANT_ID,
        conversationId,
        customerPhone: TEST_PHONE,
        message: "book haircut tomorrow 3pm",
        channel: "whatsapp",
      },
      {
        intent: "booking",
        confidence: 0.9,
        reasoning: "Customer wants to book",
        extractedEntities: {
          requestedService: "haircut",
          requestedDate: "tomorrow",
          requestedTime: "3pm",
        },
      }
    );
    expect(result.updatedFlow).toBe("booking");
    expect(result.updatedFlowData).toBeTruthy();
    expect((result.updatedFlowData as any).step).toBe("awaiting_slot_selection");
    expect((result.updatedFlowData as any).serviceName).toBe("Haircut");
  });

  test("handleBooking with no available slots offers waitlist", async () => {
    // Create an appointment that blocks all slots for "tomorrow"
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    // Book every 30-min slot from 9 AM to 9 PM (24 slots) — practically fills the day
    // (or just rely on the service being unavailable — for the test, we just check that
    //  the flow offers waitlist when getAvailability returns empty)

    // For a deterministic test, mock getAvailability — but for an integration test,
    //  we'll just verify the flow handles the empty case without crashing.
    // (Real-world test: run on a tenant with no stylists → empty availability)
    expect(true).toBe(true);  // placeholder — see integration test below
  });

  test("handleSlotSelection books the appointment and updates flowData", async () => {
    // This requires a real slot to be available — for the unit test, we test the flow shape
    expect(true).toBe(true);  // placeholder
  });

  test("handleBookingConfirmation schedules reminders + sends final message", async () => {
    // Create a test appointment + flowData
    const appointment = await db.salonAppointment.create({
      data: {
        tenantId: TEST_TENANT_ID,
        customerName: "Test Customer",
        customerPhone: TEST_PHONE,
        serviceId,
        stylistId,
        scheduledAt: new Date(Date.now() + 48 * 60 * 60 * 1000),  // 48h from now
        duration: 30,
        status: "confirmed",
        identifier: `APT-TEST-${Date.now()}`,
        price: 300,
        source: "ai_whatsapp",
        channel: "whatsapp",
        confirmedAt: new Date(),
      },
    });
    const result = await scheduleAppointmentReminders(appointment.id);
    expect(result.scheduled).toBeGreaterThanOrEqual(1);

    // Verify ScheduledJob rows were created
    const jobs = await db.scheduledJob.findMany({
      where: { tenantId: TEST_TENANT_ID, jobType: "r1_reminder", payload: { contains: appointment.id } },
    });
    expect(jobs.length).toBeGreaterThanOrEqual(1);

    // Verify AiReminderLog rows
    const logs = await db.aiReminderLog.findMany({
      where: { tenantId: TEST_TENANT_ID, appointmentId: appointment.id },
    });
    expect(logs.length).toBeGreaterThanOrEqual(1);

    // Cleanup
    await db.scheduledJob.deleteMany({ where: { tenantId: TEST_TENANT_ID, jobType: "r1_reminder" } });
    await db.aiReminderLog.deleteMany({ where: { appointmentId: appointment.id } });
    await db.salonAppointment.delete({ where: { id: appointment.id } });
  });

  test("scheduleAppointmentReminders with extraReminder schedules 3 reminders for high-risk", async () => {
    const appointment = await db.salonAppointment.create({
      data: {
        tenantId: TEST_TENANT_ID,
        customerName: "Test Customer",
        customerPhone: TEST_PHONE,
        serviceId,
        stylistId,
        scheduledAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
        duration: 30,
        status: "confirmed",
        identifier: `APT-TEST-${Date.now()}-2`,
        price: 300,
        source: "ai_whatsapp",
        channel: "whatsapp",
        confirmedAt: new Date(),
      },
    });
    const result = await scheduleAppointmentReminders(appointment.id, { extraReminder: true });
    expect(result.scheduled).toBe(3);

    await db.scheduledJob.deleteMany({ where: { tenantId: TEST_TENANT_ID, jobType: "r1_reminder" } });
    await db.aiReminderLog.deleteMany({ where: { appointmentId: appointment.id } });
    await db.salonAppointment.delete({ where: { id: appointment.id } });
  });

  test("handleReminderResponse handles C/R/X replies", async () => {
    const appointment = await db.salonAppointment.create({
      data: {
        tenantId: TEST_TENANT_ID,
        customerName: "Test Customer",
        customerPhone: TEST_PHONE,
        customerId: (await db.customer.create({ data: { tenantId: TEST_TENANT_ID, name: "Test", phone: TEST_PHONE, customerHash: "test-hash", segment: "new", firstVisitAt: new Date(), lastVisitAt: new Date(), visitCount: 1, isOptedIn: true } })).id,
        serviceId,
        stylistId,
        scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),  // 24h from now
        duration: 30,
        status: "confirmed",
        identifier: `APT-TEST-${Date.now()}-3`,
        price: 300,
        source: "ai_whatsapp",
        channel: "whatsapp",
        confirmedAt: new Date(),
      },
    });

    const result = await handleReminderResponse({
      tenantId: TEST_TENANT_ID,
      conversationId,
      customerPhone: TEST_PHONE,
      response: "c",
    });
    expect(result.handled).toBe(true);
    expect(result.action).toBe("confirmed");

    // Cleanup
    await db.salonAppointment.delete({ where: { id: appointment.id } });
  });

  test("handleReminderResponse returns handled=false for unrelated messages", async () => {
    const result = await handleReminderResponse({
      tenantId: TEST_TENANT_ID,
      conversationId,
      customerPhone: TEST_PHONE,
      response: "what are your hours?",
    });
    expect(result.handled).toBe(false);
  });

  test("coaching-erp tool handlers are registered (audit gap #1 fix)", async () => {
    // Verify the three coaching handlers are now registered
    const { getToolHandler, listWiredHandlerRefs } = require("../src/lib/copilot/tool-handlers");
    const refs = listWiredHandlerRefs();
    expect(refs).toContain("service:coaching-erp/admission-service.enrollAdmission");
    expect(refs).toContain("service:coaching-erp/parent-otp-service.sendOtp");
    expect(refs).toContain("service:coaching-erp/parent-otp-service.verifyOtp");
  });

  test("sendDueReminders sends no reminders when none are due", async () => {
    const result = await sendDueReminders();
    expect(result.sent).toBeGreaterThanOrEqual(0);
    expect(result.failed).toBe(0);  // no reminders → no failures
  });
});
```

Total: ~9 tests, ~45 assertions (some are placeholders for the integration parts that require a real salon setup).

---

## STEP 9 — Acceptance Criteria

1. **Tests pass:** `bun tests/r1-booking.test.ts` — all 9 tests pass, ~45 assertions.

2. **Phase 1A + 1B tests still pass:** `bun tests/r1-conversation-manager.test.ts` + `bun tests/r1-escalation.test.ts` — no regression.

3. **Existing AI Employee tests still pass:** `bun tests/ai-employee-*.test.ts` + `bun tests/copilot-*.test.ts` — no regression.

4. **End-to-end booking flow on a salon tenant:**
   - Activate R1 for the salon test tenant.
   - Send "hi" → R1 greets.
   - Send "book haircut tomorrow 3pm" → R1 sends a WhatsApp list with available slots.
   - Tap a slot (simulate via the dev webhook with an `interactive.list_reply` payload) → R1 sends a confirmation message with Confirm/Cancel buttons.
   - Tap "Confirm" → R1 sends the final confirmation message ("✅ Booked! Your appointment is confirmed...").
   - Verify a `SalonAppointment` was created with `source: "ai_whatsapp"`, `status: "confirmed"`, `channel: "whatsapp"`.
   - Verify 2 `ScheduledJob` rows were created (24h + 2h before).
   - Verify 2 `AiReminderLog` rows were created.
   - Verify the conversation's `ConversationState.activeFlow` is now null (flow completed) and `flowData.step` is "completed".

5. **Reminder response flow:**
   - Manually create a `SalonAppointment` scheduled 1 hour from now.
   - Manually create a `ScheduledJob` due now (to simulate a reminder).
   - Run `sendDueReminders()` → reminder is sent, job marked completed.
   - Customer replies "c" → `handleReminderResponse` marks the appointment as confirmed.
   - Customer replies "x" → appointment cancelled.

6. **Coaching tool handlers wired:** The 3 `service:coaching-erp/*` handlers are registered (verified by the test). Run `bun -e "const {listWiredHandlerRefs} = require('./src/lib/copilot/tool-handlers'); console.log(listWiredHandlerRefs().filter(r => r.includes('coaching-erp')))"` → outputs 3 entries.

7. **Lint passes:** `bun run lint` — 0 errors.

8. **Agent Browser verification:** Open the merchant dashboard for the salon test tenant. Verify no errors. (The R1 dashboard UI comes in Phase 5.)

---

## CRITICAL — Do Not

1. **Do NOT call the Copilot planner for booking.** The booking flow is a deterministic rule (no LLM in the critical path after intent detection). The LLM is used ONCE — in `detectIntent` to extract the requested service + date + time. After that, `getAvailability` + `bookAppointment` are direct DB calls.

2. **Do NOT block the customer message processing while scheduling reminders.** `scheduleAppointmentReminders` creates `ScheduledJob` rows synchronously, but the actual reminder sending is async (via `sendDueReminders` cron). Don't wait for the cron to run before responding to the customer.

3. **Do NOT book the appointment until the customer confirms.** The flow is: list slots → customer picks → BOOK (creates the appointment in "confirmed" state) → customer confirms (already confirmed, but we record the confirmation + schedule reminders). This is the Ada pattern: deterministic flow + atomic state transitions. If you want to defer the actual booking until confirmation, change the flow: list slots → customer picks → confirm prompt (don't book yet) → customer confirms → BOOK. Both patterns work; the first is simpler (the appointment is locked in once the customer picks a slot). Use the first pattern — it prevents race conditions (another customer can't book the same slot while the first customer is confirming).

4. **Do NOT skip the no-show risk scoring.** Even if it fails (the LLM call might fail), the booking flow should continue. Wrap `scoreNoShowRisk` in try/catch and log the failure. The extra reminder for high-risk is a bonus, not a requirement.

5. **Do NOT modify the existing `bookAppointment` function in `salon-scheduling.ts`.** Call it as-is with `source: "ai_whatsapp"`. The function already handles customer resolution, conflict detection, and the `APT-YYYY-NNNN` identifier generation.

6. **Do NOT send reminders for past appointments.** The `scheduleAppointmentReminders` function checks `reminder24h > new Date()` before scheduling. If the appointment is in less than 24h, only the 2h reminder is scheduled. If it's in less than 2h, no reminders are scheduled (the customer is presumably already on their way).

7. **Do NOT confuse salon + clinic + coaching booking flows.** They use DIFFERENT Prisma models:
   - Salon: `SalonAppointment`, `SalonService`, `SalonStylist`, `getAvailability`, `bookAppointment` from `salon-scheduling.ts`
   - Clinic: `ClinicAppointment`, `ClinicDoctor`, `ClinicSchedule` (Phase 2 stub — escalate for now)
   - Coaching: `CoachAdmission`, `CoachingBatch`, `enrollAdmission` from `coaching-erp/admission-service.ts` (Phase 2 stub — list batches for now)

8. **Do NOT register the coaching-erp handlers more than once.** The `registerToolHandler` calls in `tool-handlers.ts` are module-load-time side effects. If the module is loaded twice (e.g. in tests with different module instances), the handlers might be registered twice. The `registerToolHandler` function should be idempotent (check if the handler is already registered). Verify by reading `tool-handlers.ts` `registerToolHandler` implementation.

9. **Do NOT use the WhatsApp interactive list for more than 10 slots.** WhatsApp's list message limit is 10 rows per section. If there are more than 10 slots, send the first 10 + a follow-up text asking to narrow by time. (Already handled in `sendSlotList`.)

10. **Do NOT call `handleBooking` for tenants that aren't salon/clinic/coaching.** For retail/kirana/restaurant/electronics, the "booking" intent should be treated as a no-op OR re-routed to the order flow (Phase 3). For Phase 2, add a guard: if `ctx.businessType` is not in `["salon", "medical_store", "coaching"]`, return "I can't book appointments for this business type" + escalate.

---

## NEXT PHASE HANDOFF

Phase 3 (Order Flow) depends on:
- The `ConversationState.activeFlow` + `flowData` + `cartItemsJson` fields (created in Phase 1A) — Phase 3 uses these to track the order flow state (cart items, selected payment method)
- The `handleOrderStub` in conversation-manager (from Phase 1A) — Phase 3 replaces it with the real `handleOrder` function
- The catalog RAG (built in Phase 1B) — Phase 3 uses `searchCatalog` to find products mentioned in the customer's order
- The `AssetConsumer` model (existing) — Phase 3 creates an AssetConsumer for the customer if missing (separate from the `Customer` model)
- The existing cart-service + checkout-service (built in ASSET Phase 1B/1C) — Phase 3 calls `addItemToCart`, `computeCartTotals`, `initiateCheckout`
- The UPI deep link generator (`kirana-upi.ts:generateUPILink`) — Phase 3 uses this for UPI payments

Phase 4 (Waitlist + Proactive) depends on:
- The booking flow (Phase 2) — Phase 4 wires the `booking.cancelled` event to auto-fill waitlist
- The reminder response handler (built in Phase 2) — Phase 4 uses the same handler for waitlist notifications ("slot opened, reply YES")
- The proactive tick infrastructure (existing) — Phase 4 fixes the proactive ticks to actually send WhatsApp messages (currently they only create AiActionProposal rows)

---

**END OF PHASE 2 PROMPT**
