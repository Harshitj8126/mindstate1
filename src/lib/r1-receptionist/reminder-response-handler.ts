// src/lib/r1-receptionist/reminder-response-handler.ts
//
// R1 Receptionist — Phase 2: Reminder Response Handler.
//
// After R1 sends a reminder (24h or 2h before the appointment), the customer
// can reply with a single letter:
//   C / "confirm"    → mark the appointment as confirmed (update confirmedAt +
//                      record the response in AiReminderLog)
//   R / "reschedule" → start a new booking flow (the customer will pick a new
//                      slot via the booking-rule's initiateBooking)
//   X / "cancel"     → call cancelAppointment + (Phase 4 will auto-fill from
//                      the waitlist via the booking.cancelled event)
//
// Called from the conversation-manager BEFORE the intent-detection switch.
// If the message is a single C/R/X (or the full words "confirm"/"reschedule"/
// "cancel"), this handler runs + the conversation-manager returns early (no
// intent detection, no LLM call).
//
// If the message is NOT a C/R/X reply (e.g. "what are your hours?"), the
// handler returns { handled: false } and the conversation-manager falls
// through to normal intent detection.
//
// Note: SalonAppointment.customerId is FK to SalonCustomer (NOT the CRM
// Customer model). For Phase 2, we look up the appointment by customerPhone
// (SalonAppointment.customerPhone is a direct field) — this avoids the
// Customer ↔ SalonCustomer linkage issue noted in Phase 1B.

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { cancelAppointment } from "@/lib/salon-scheduling"

/**
 * Handle the customer's reply to a reminder message.
 * Returns { handled: true, action } if the message was a C/R/X reply.
 * Returns { handled: false } if the message was something else (the
 * conversation-manager should fall through to normal intent detection).
 */
export async function handleReminderResponse(params: {
  tenantId: string
  conversationId: string
  customerPhone: string
  response: string
}): Promise<{ handled: boolean; action?: string }> {
  const lower = params.response.toLowerCase().trim()
  if (!["c", "r", "x", "confirm", "reschedule", "cancel"].includes(lower)) {
    return { handled: false }
  }

  // Find the most recent upcoming appointment for this customer's phone
  // (use customerPhone directly — SalonAppointment.customerPhone is a field).
  const appointment = await db.salonAppointment.findFirst({
    where: {
      tenantId: params.tenantId,
      customerPhone: params.customerPhone,
      status: { in: ["booked", "confirmed"] },
      scheduledAt: { gte: new Date() },
    },
    orderBy: { scheduledAt: "asc" },
  })
  if (!appointment) return { handled: false }

  if (lower === "c" || lower === "confirm") {
    // Confirm — mark as confirmed (already is, but update confirmedAt +
    // record the response in AiReminderLog)
    await db.salonAppointment.update({
      where: { id: appointment.id },
      data: { confirmedAt: new Date() },
    })
    await db.aiReminderLog.updateMany({
      where: {
        tenantId: params.tenantId,
        appointmentId: appointment.id,
        responseAction: null,
      },
      data: { responseAction: "confirmed", responseAt: new Date() },
    })
    await sendMessage(params.customerPhone, "✅ Thanks for confirming! See you then.")
    return { handled: true, action: "confirmed" }
  }

  if (lower === "r" || lower === "reschedule") {
    // Reschedule — record the response + prompt the customer for a new time.
    // The next message from the customer will be parsed by the intent-detector
    // as a new booking intent (the conversation-manager's activeFlow is null
    // after a completed booking, so the intent-detector runs fresh).
    await db.aiReminderLog.updateMany({
      where: {
        tenantId: params.tenantId,
        appointmentId: appointment.id,
        responseAction: null,
      },
      data: { responseAction: "rescheduled", responseAt: new Date() },
    })
    // Cancel the old appointment so the slot frees up for other customers
    try {
      await cancelAppointment(params.tenantId, appointment.id, "customer_rescheduled_via_reminder")
    } catch (e) {
      console.warn("cancelAppointment during reschedule failed:", e)
    }
    await sendMessage(
      params.customerPhone,
      `Sure! Let's find a new slot. What day works for you? (e.g. "tomorrow", "Monday", or a specific date)`,
    )
    return { handled: true, action: "reschedule_initiated" }
  }

  if (lower === "x" || lower === "cancel") {
    // Cancel — call cancelAppointment + record the response.
    // Phase 4 will auto-fill from the waitlist here (via the booking.cancelled
    // event bus subscription).
    await cancelAppointment(params.tenantId, appointment.id, "customer_cancelled_via_reminder")
    await db.aiReminderLog.updateMany({
      where: {
        tenantId: params.tenantId,
        appointmentId: appointment.id,
        responseAction: null,
      },
      data: { responseAction: "cancelled", responseAt: new Date() },
    })
    await sendMessage(
      params.customerPhone,
      "✅ Your appointment has been cancelled. We'll be in touch if a similar slot opens up.",
    )
    return { handled: true, action: "cancelled" }
  }

  return { handled: false }
}
