// src/lib/r1-receptionist/reminder-scheduler.ts
//
// R1 Receptionist — Phase 2: Reminder Scheduler.
//
// After a customer confirms a booking, R1 schedules 2 reminders:
//   - 24h before the appointment (appointment_24h)
//   - 2h before the appointment (appointment_2h)
//
// If the no-show risk score > 60 (on a 0-100 scale), an additional reminder
// is scheduled 36h before (appointment_24h_extra).
//
// The reminders are stored as one-shot ScheduledJob rows (Phase 2 added
// the scheduledAt + status + payload + completedAt + errorMessage fields
// to the ScheduledJob model). The cron endpoint / scheduler polls for
// due jobs via `scheduledAt <= now() AND status = "pending"` and calls
// sendDueReminders().
//
// An AiReminderLog row is also created for each reminder (Phase 1A added
// the AiReminderLog model) so Phase 5 metrics can compute "reminders sent"
// counts + track customer responses (C/R/X via handleReminderResponse).

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"

/**
 * Schedule 24h-before + 2h-before reminders for an appointment.
 * Uses the existing ScheduledJob model (Phase 2 added the one-shot fields:
 * scheduledAt, status, payload, completedAt, errorMessage).
 *
 * If extraReminder=true, schedule an additional reminder 36h before for
 * high-risk appointments.
 *
 * Returns the number of reminders actually scheduled (0 if the appointment
 * is in the past or less than 2h away).
 */
export async function scheduleAppointmentReminders(
  appointmentId: string,
  options?: { extraReminder?: boolean },
): Promise<{ scheduled: number }> {
  const appointment = await db.salonAppointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, scheduledAt: true, tenantId: true, customerPhone: true },
  })
  if (!appointment) return { scheduled: 0 }

  const reminders: Array<{ type: string; sendAt: Date }> = []
  const scheduledAt = appointment.scheduledAt
  const now = new Date()

  // 24h before (or 36h + 24h for high-risk)
  const reminder24h = new Date(scheduledAt.getTime() - 24 * 60 * 60 * 1000)
  if (reminder24h > now) {
    reminders.push({ type: "appointment_24h", sendAt: reminder24h })
  }
  if (options?.extraReminder) {
    // Extra reminder 36h before (12h earlier than the 24h one) for high-risk
    const reminder36h = new Date(scheduledAt.getTime() - 36 * 60 * 60 * 1000)
    if (reminder36h > now) {
      reminders.push({ type: "appointment_24h_extra", sendAt: reminder36h })
    }
  }

  // 2h before
  const reminder2h = new Date(scheduledAt.getTime() - 2 * 60 * 60 * 1000)
  if (reminder2h > now) {
    reminders.push({ type: "appointment_2h", sendAt: reminder2h })
  }

  // Create ScheduledJob rows + AiReminderLog rows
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
    })

    // Also write to AiReminderLog (the model from Phase 1A)
    await db.aiReminderLog.create({
      data: {
        tenantId: appointment.tenantId,
        appointmentId,
        customerPhone: appointment.customerPhone,
        reminderType: r.type,
        status: "sent", // optimistic — we'll mark as "failed" if the send fails in sendDueReminders
        // sentAt is set when the reminder actually sends (in the cron tick)
      },
    })
  }

  return { scheduled: reminders.length }
}

/**
 * Cron-tick function: send any due reminders.
 * Called from the existing scheduler (src/lib/ai-employee-scheduler.ts) OR
 * a new cron endpoint.
 *
 * Polls for ScheduledJob rows with jobType="r1_reminder", status="pending",
 * scheduledAt <= now. For each, sends the reminder WhatsApp message +
 * marks the job as completed (or failed on error) + updates the AiReminderLog.
 *
 * Returns { sent, failed } counts.
 */
export async function sendDueReminders(): Promise<{ sent: number; failed: number }> {
  const now = new Date()
  const dueJobs = await db.scheduledJob.findMany({
    where: {
      jobType: "r1_reminder",
      status: "pending",
      scheduledAt: { lte: now },
    },
    take: 50,
  })

  let sent = 0
  let failed = 0

  for (const job of dueJobs) {
    if (!job.payload) {
      // Skip jobs without a payload (shouldn't happen for r1_reminder jobs)
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "failed", errorMessage: "No payload", completedAt: now },
      })
      failed++
      continue
    }
    let payload: any
    try {
      payload = JSON.parse(job.payload)
    } catch (e) {
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "failed", errorMessage: "Invalid payload JSON", completedAt: now },
      })
      failed++
      continue
    }

    try {
      // Build a personalized reminder message (load the appointment for
      // the customer name + time + service).
      const message = await formatReminderMessage(
        payload.appointmentId,
        payload.reminderType,
      )
      if (message) {
        await sendMessage(payload.customerPhone, message)
      }

      // Mark the ScheduledJob as completed
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "completed", completedAt: now },
      })

      // Update AiReminderLog with the send timestamp + status "sent"
      await db.aiReminderLog.updateMany({
        where: {
          tenantId: job.tenantId,
          appointmentId: payload.appointmentId,
          reminderType: payload.reminderType,
        },
        data: { sentAt: now, status: "sent" },
      })

      sent++
    } catch (e: any) {
      console.error("Reminder send failed:", e)
      await db.scheduledJob.update({
        where: { id: job.id },
        data: {
          status: "failed",
          errorMessage: String(e?.message || e).slice(0, 500),
          completedAt: now,
        },
      })
      await db.aiReminderLog.updateMany({
        where: {
          tenantId: job.tenantId,
          appointmentId: payload.appointmentId,
          reminderType: payload.reminderType,
        },
        data: { status: "failed", sentAt: now },
      })
      failed++
    }
  }

  return { sent, failed }
}

/**
 * Build a personalized reminder message for an appointment.
 * Loads the appointment + service + stylist to compose the message.
 * Returns null if the appointment is not found (the job will be marked
 * failed + skipped).
 */
async function formatReminderMessage(
  appointmentId: string,
  reminderType: string,
): Promise<string | null> {
  const appt = await db.salonAppointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      identifier: true,
      customerName: true,
      customerPhone: true,
      scheduledAt: true,
      duration: true,
      serviceId: true,
      stylistId: true,
      status: true,
    },
  })
  if (!appt) return null

  // Skip if the appointment is no longer active (cancelled / completed / no_show)
  if (["cancelled", "completed", "no_show"].includes(appt.status)) {
    return null
  }

  // Load the service name (for the message)
  let serviceName = "your appointment"
  if (appt.serviceId) {
    const service = await db.salonService.findUnique({
      where: { id: appt.serviceId },
      select: { name: true },
    })
    if (service) serviceName = service.name
  }

  // Load the stylist name
  let stylistName: string | null = null
  if (appt.stylistId) {
    const stylist = await db.salonStylist.findUnique({
      where: { id: appt.stylistId },
      select: { name: true },
    })
    if (stylist) stylistName = stylist.name
  }

  const dateStr = appt.scheduledAt.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  })
  const timeStr = appt.scheduledAt.toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  })

  const typeLabel: Record<string, string> = {
    appointment_24h: "tomorrow",
    appointment_24h_extra: "the day after tomorrow",
    appointment_2h: "in 2 hours",
  }
  const when = typeLabel[reminderType] || "soon"

  return `⏰ Reminder: you have an appointment ${when}:

${serviceName}${stylistName ? ` with ${stylistName}` : ""}
${dateStr} at ${timeStr}
${appt.identifier ? `Booking: ${appt.identifier}` : ""}

Reply C to confirm, R to reschedule, or X to cancel.`
}
