// src/lib/r1-receptionist/clinic-booking-rule.ts
//
// R1 Receptionist — Phase 2: Clinic Booking Flow Variant.
//
// For clinic tenants (medical_store subType="clinic"), the booking flow uses
// ClinicAppointment + ClinicDoctor + ClinicSchedule (NOT SalonAppointment).
// The booking rule is similar to salon — slot lookup, selection, confirmation.
//
// For Phase 2, this is a stub: escalate to the owner so they can book the
// appointment manually via the clinic admin UI (the full clinic scheduling
// flow with doctor schedules + token numbers is a Phase 2 stretch goal).
//
// Phase 3+ will build the real clinic booking flow with:
//   - getDoctorAvailability (clinic schedule + leaves + holidays)
//   - ClinicAppointment creation (with token number + booking channel)
//   - Reminder scheduling (same pattern as salon)

import { db } from "@/lib/db"
import { createEscalation } from "./escalation-service"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

export async function handleClinicBooking(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // List the active doctors for this tenant (informational — used in the
  // escalation message so the owner knows which doctor the customer wants).
  const doctors = await db.clinicDoctor.findMany({
    where: { tenantId: ctx.tenantId, isActive: true },
    take: 10,
  })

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
    }
  }

  // Phase 2: escalate for actual booking. The full clinic scheduling flow
  // (with doctor availability + token numbers) is a Phase 2 stretch goal.
  const doctorNames = doctors.map((d) => d.name).join(", ")
  return {
    response: `I'd love to help you book an appointment with ${ctx.businessName}. Let me connect you with the clinic — they'll find the best slot for you with one of our doctors (${doctorNames}).`,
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
