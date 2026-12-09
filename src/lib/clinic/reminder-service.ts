// reminder-service.ts — schedule + dispatch clinic appointment reminders.
//
// Clinic Appointment Booking Module.
//
// Three reminders per appointment:
//   - 24h before slot → WhatsApp template "appointment_reminder_24h"
//   - 2h before slot  → SMS (stub in dev)
//   - 30min before slot → ASSET push (if contactId linked to AssetConsumer)
//
// Plus a post-visit review reminder 24h after slot end.
//
// Implementation: ClinicReminderLog rows with status="pending" + scheduledAt.
// A cron job (POST /api/v1/clinic/reminders/dispatch) picks them up every minute
// and dispatches.

import { db } from "../db"

// ─── Schedule reminders ──────────────────────────────────────────────────────

export async function scheduleReminders(appointmentId: string) {
  const appointment = await db.clinicAppointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true, tenantId: true, slotStartTime: true, slotEndTime: true,
      patientPhone: true, contactId: true, doctor: { select: { name: true } },
      service: { select: { name: true } },
    },
  })
  if (!appointment) throw new Error(`Appointment ${appointmentId} not found`)

  const slotStart = appointment.slotStartTime
  const reminders = [
    {
      reminderType: "24h",
      channel: "whatsapp",
      scheduledAt: new Date(slotStart.getTime() - 24 * 60 * 60 * 1000),
    },
    {
      reminderType: "2h",
      channel: "sms",
      scheduledAt: new Date(slotStart.getTime() - 2 * 60 * 60 * 1000),
    },
    {
      reminderType: "30min",
      channel: "asset_push",
      scheduledAt: new Date(slotStart.getTime() - 30 * 60 * 1000),
    },
    {
      reminderType: "post_visit_review",
      channel: "asset_push",
      scheduledAt: new Date(appointment.slotEndTime.getTime() + 24 * 60 * 60 * 1000),
    },
  ]

  const created = []
  for (const r of reminders) {
    const log = await db.clinicReminderLog.create({
      data: {
        tenantId: appointment.tenantId,
        appointmentId,
        reminderType: r.reminderType,
        channel: r.channel,
        scheduledAt: r.scheduledAt,
        status: "pending",
      },
    })
    created.push(log)
  }
  return created
}

// ─── Cancel pending reminders ────────────────────────────────────────────────

export async function cancelPendingReminders(appointmentId: string): Promise<void> {
  await db.clinicReminderLog.updateMany({
    where: { appointmentId, status: "pending" },
    data: { status: "cancelled" },
  })
}

// ─── Dispatch pending reminders (called by cron) ─────────────────────────────

export async function dispatchPendingReminders(): Promise<number> {
  const now = new Date()
  const pending = await db.clinicReminderLog.findMany({
    where: { status: "pending", scheduledAt: { lte: now } },
    take: 50,
    include: {
      appointment: {
        select: {
          id: true, patientName: true, patientPhone: true, slotStartTime: true,
          tokenNumber: true, doctor: { select: { name: true } },
          service: { select: { name: true } },
        },
      },
    },
  })

  let dispatched = 0
  for (const reminder of pending) {
    try {
      const result = await sendReminder(reminder.id)
      if (result.status === "sent") dispatched++
    } catch (err: any) {
      console.error(`[reminder-service] send failed for ${reminder.id}:`, err?.message)
    }
  }
  return dispatched
}

// ─── Send a single reminder ────────────────────────────────────────────────────

export async function sendReminder(
  reminderLogId: string,
): Promise<{ status: "sent" | "failed"; externalMessageId?: string; errorMessage?: string }> {
  const reminder = await db.clinicReminderLog.findUnique({
    where: { id: reminderLogId },
    include: {
      appointment: {
        select: {
          id: true, patientName: true, patientPhone: true, slotStartTime: true,
          tokenNumber: true, doctor: { select: { name: true } },
          service: { select: { name: true } }, tenantId: true, contactId: true,
        },
      },
    },
  })

  if (!reminder) throw new Error(`Reminder ${reminderLogId} not found`)
  if (reminder.status === "cancelled") {
    return { status: "sent" } // no-op
  }

  const appt = reminder.appointment
  if (!appt) {
    await db.clinicReminderLog.update({
      where: { id: reminderLogId },
      data: { status: "failed", errorMessage: "Appointment not found" },
    })
    return { status: "failed", errorMessage: "Appointment not found" }
  }

  // Compose the message body.
  const slotTime = appt.slotStartTime.toLocaleString("en-IN", {
    weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  })
  const message =
    reminder.reminderType === "24h" ? `Reminder: ${appt.patientName}'s appointment with Dr. ${appt.doctor.name} for ${appt.service.name} is tomorrow at ${slotTime}. Token #${appt.tokenNumber}. Reply C to confirm, X to cancel.` :
    reminder.reminderType === "2h" ? `Reminder: Your appointment with Dr. ${appt.doctor.name} is in 2 hours at ${slotTime}. Token #${appt.tokenNumber}.` :
    reminder.reminderType === "30min" ? `Your appointment with Dr. ${appt.doctor.name} starts in 30 minutes. Please arrive at the clinic. Token #${appt.tokenNumber}.` :
    reminder.reminderType === "post_visit_review" ? `How was your visit with Dr. ${appt.doctor.name}? Rate your experience — tap to open.` :
    `Appointment reminder.`

  let externalMessageId: string | undefined
  let sendError: string | undefined

  try {
    // Route by channel.
    if (reminder.channel === "whatsapp") {
      // In production: call sendWhatsAppTemplateMessage.
      // In dev mode: stub — just log.
      console.log(`[reminder-service] WhatsApp → ${appt.patientPhone}: ${message}`)
      externalMessageId = `WA-${Date.now()}`
    } else if (reminder.channel === "sms") {
      console.log(`[reminder-service] SMS → ${appt.patientPhone}: ${message}`)
      externalMessageId = `SMS-${Date.now()}`
    } else if (reminder.channel === "asset_push") {
      // In production: look up the AssetConsumer linked to this contactId (or phone hash)
      // and call sendConsumerPushNotification([consumerId], { title, body, click_action }).
      console.log(`[reminder-service] ASSET push → ${appt.patientPhone || appt.contactId}: ${message}`)
      externalMessageId = `FCM-${Date.now()}`
    } else if (reminder.channel === "instagram") {
      console.log(`[reminder-service] Instagram DM: ${message}`)
      externalMessageId = `IG-${Date.now()}`
    }
  } catch (err: any) {
    sendError = err?.message
  }

  await db.clinicReminderLog.update({
    where: { id: reminderLogId },
    data: {
      status: sendError ? "failed" : "sent",
      sentAt: new Date(),
      externalMessageId,
      errorMessage: sendError,
      payloadJson: JSON.stringify({ message }),
    },
  })

  return sendError
    ? { status: "failed", errorMessage: sendError }
    : { status: "sent", externalMessageId }
}

// ─── Handle delivery webhook ────────────────────────────────────────────────

export async function handleReminderDeliveryStatus(
  reminderLogId: string,
  status: "delivered" | "read" | "failed",
  externalMessageId?: string,
  errorMessage?: string,
): Promise<void> {
  await db.clinicReminderLog.update({
    where: { id: reminderLogId },
    data: { status, externalMessageId: externalMessageId || undefined, errorMessage },
  })
}

// ─── Get reminders for an appointment ───────────────────────────────────────

export async function getRemindersForAppointment(appointmentId: string) {
  return db.clinicReminderLog.findMany({
    where: { appointmentId },
    orderBy: { scheduledAt: "asc" },
    select: {
      id: true, reminderType: true, channel: true, scheduledAt: true,
      sentAt: true, status: true, externalMessageId: true, errorMessage: true,
    },
  })
}
