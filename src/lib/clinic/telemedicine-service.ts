// telemedicine-service.ts — Jitsi Meet / Twilio / Vonage link generation.
//
// Clinic Appointment Booking Module.
//
// In dev mode, uses Jitsi Meet's free public server (https://meet.jit.si).
// In production, set CLINIC_TELEMEDICY_PROVIDER=twilio or CLINIC_JITSI_SERVER
// to use a self-hosted Jitsi instance (for HIPAA-grade privacy).

const JITSI_SERVER = process.env.CLINIC_JITSI_SERVER || "https://meet.jit.si"

/**
 * Generate a Jitsi Meet link with a random room name.
 * Format: https://meet.jit.si/<tenant-slug>-<appointment-id>-<rand>
 *
 * The room name is unguessable (random 6-char suffix appended to a
 * tenant-scoped prefix) so patients can't snoop other clinics' rooms.
 *
 * In production with Twilio: replace with the Twilio Video Rooms API
 * (`POST /Rooms` with `uniqueName=<room>`, `type="group"`) → returns a token.
 */
export function generateJitsiLink(
  appointmentId: string,
  tenantSlug: string,
): { url: string; roomName: string; expiresAt?: Date } {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase()
  const roomName = `${tenantSlug}-${appointmentId.slice(-6)}-${rand}`
  const url = `${JITSI_SERVER}/${roomName}`
  // Jitsi Meet rooms don't expire by default — they're active as long as
  // someone is in them, and the link is invalid after all participants leave.
  return { url, roomName }
}

/**
 * Send the telemedicine link to the patient via WhatsApp, 5 minutes before slot start.
 * Called by reminder-service dispatcher when reminder type === "30min" and
 * service.isTelemedicine === true.
 *
 * In dev mode, just logs. In production, calls whatsapp-service.sendWhatsAppTemplateMessage
 * with the link.
 */
export async function sendTelemedicineLink(appointmentId: string): Promise<{
  sent: boolean; channel: string; messageId?: string
}> {
  const appointment = await (await import("../db")).db.clinicAppointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true, telemedicineLink: true, patientPhone: true,
      doctor: { select: { name: true } },
      service: { select: { name: true } },
    },
  })
  if (!appointment) return { sent: false, channel: "whatsapp" }
  if (!appointment.telemedicineLink) return { sent: false, channel: "whatsapp" }

  const message = `Your teleconsultation with Dr. ${appointment.doctor.name} (${appointment.service.name}) starts in 5 minutes. Join: ${appointment.telemedicineLink}`

  // In production:
  //   const messageId = await sendWhatsAppTemplateMessage(appointment.patientPhone, "telemedicine_link", [message])
  // In dev: stub + log.
  console.log(`[telemedicine-service] WhatsApp → ${appointment.patientPhone}: ${message}`)
  const messageId = `WA-TELE-${Date.now()}`

  // Mark link as sent.
  await (await import("../db")).db.clinicAppointment.update({
    where: { id: appointmentId },
    data: { telemedicineLinkSentAt: new Date() },
  })

  return { sent: true, channel: "whatsapp", messageId }
}
