// waitlist-service.ts — patient waitlist + auto-promote on slot cancellation.
//
// Clinic Appointment Booking Module.

import { db } from "../db"
import { bookSlot } from "./booking-service"
import { dateKey } from "./slot-service"

export interface JoinWaitlistInput {
  tenantId: string
  doctorId: string
  serviceId?: string
  contactId?: string
  patientName: string
  patientPhone?: string
  preferredDate: string // YYYY-MM-DD
  preferredTimeWindowStart?: string // "17:00"
  preferredTimeWindowEnd?: string // "19:00"
  priority?: number
  notificationChannel?: "whatsapp" | "sms" | "asset_push"
}

export async function joinWaitlist(input: JoinWaitlistInput): Promise<{ waitlist: any; positionInQueue: number }> {
  const waitlist = await db.clinicWaitlist.create({
    data: {
      tenantId: input.tenantId,
      doctorId: input.doctorId,
      serviceId: input.serviceId || null,
      contactId: input.contactId || null,
      patientName: input.patientName,
      patientPhone: input.patientPhone || null,
      preferredDate: new Date(input.preferredDate + "T00:00:00"),
      preferredTimeWindowStart: input.preferredTimeWindowStart || null,
      preferredTimeWindowEnd: input.preferredTimeWindowEnd || null,
      priority: input.priority ?? 100,
      notificationChannel: input.notificationChannel || "whatsapp",
      status: "waiting",
    },
  })

  // Count how many are ahead in queue (same doctor + same date + lower priority).
  const ahead = await db.clinicWaitlist.count({
    where: {
      doctorId: input.doctorId,
      status: "waiting",
      preferredDate: waitlist.preferredDate,
      OR: [
        { priority: { lt: waitlist.priority } },
        {
          priority: waitlist.priority,
          createdAt: { lt: waitlist.createdAt },
        },
      ],
    },
  })
  return { waitlist, positionInQueue: ahead + 1 }
}

/**
 * On slot cancel/free, find the highest-priority waiting patient whose
 * preferredTimeWindow contains the freed slot. Promote → create ClinicAppointment
 * + send notification.
 *
 * @returns the new appointment (or null if no matching waitlist entry).
 */
export async function promoteNextWaitlistedPatient(
  tenantId: string,
  doctorId: string,
  freedSlotStart: Date,
  freedSlotEnd: Date,
): Promise<any | null> {
  // Find all waiting entries for this doctor + this date.
  const dateStart = new Date(freedSlotStart)
  dateStart.setHours(0, 0, 0, 0)
  const dateEnd = new Date(freedSlotStart)
  dateEnd.setHours(23, 59, 59, 999)

  const candidates = await db.clinicWaitlist.findMany({
    where: {
      tenantId,
      doctorId,
      status: "waiting",
      preferredDate: { gte: dateStart, lte: dateEnd },
    },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  })

  if (candidates.length === 0) return null

  // Find the first candidate whose preferredTimeWindow contains the freed slot.
  // If no time window specified, accept any slot.
  for (const candidate of candidates) {
    if (!candidate.preferredTimeWindowStart || !candidate.preferredTimeWindowEnd) {
      return await promoteWaitlistEntry(candidate, freedSlotStart)
    }
    // Convert preferredTimeWindow (HH:MM IST) to UTC.
    const slotDate = dateKey(freedSlotStart)
    const windowStartISO = new Date(`${slotDate}T${candidate.preferredTimeWindowStart}:00+05:30`)
    const windowEndISO = new Date(`${slotDate}T${candidate.preferredTimeWindowEnd}:00+05:30`)
    if (freedSlotStart >= windowStartISO && freedSlotStart < windowEndISO) {
      return await promoteWaitlistEntry(candidate, freedSlotStart)
    }
  }
  return null
}

async function promoteWaitlistEntry(waitlist: any, slotStartTime: Date): Promise<any> {
  // Book the slot for this patient via bookSlot (so idempotency + reminders work).
  const idempotencyKey = `waitlist-promo-${waitlist.id}-${Date.now()}`
  const { appointment } = await bookSlot(
    waitlist.tenantId,
    {
      doctorId: waitlist.doctorId,
      serviceId: waitlist.serviceId || undefined,
      slotStartTime,
      contactId: waitlist.contactId || undefined,
      patientName: waitlist.patientName,
      patientPhone: waitlist.patientPhone || undefined,
      promotedFromWaitlistId: waitlist.id,
    },
    "manual",
    idempotencyKey,
  )

  // Mark waitlist as promoted.
  await db.clinicWaitlist.update({
    where: { id: waitlist.id },
    data: {
      status: "promoted",
      promotedAt: new Date(),
      promotedAppointmentId: appointment.id,
      notificationSentAt: new Date(),
    },
  })

  return appointment
}

export async function getWaitlist(
  tenantId: string,
  doctorId: string,
  date?: string,
): Promise<any[]> {
  const where: any = { tenantId, doctorId, status: "waiting" }
  if (date) {
    const dateStart = new Date(date + "T00:00:00")
    const dateEnd = new Date(date + "T23:59:59")
    where.preferredDate = { gte: dateStart, lte: dateEnd }
  }
  return db.clinicWaitlist.findMany({
    where,
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, patientName: true, patientPhone: true, preferredDate: true,
      preferredTimeWindowStart: true, preferredTimeWindowEnd: true,
      priority: true, status: true, notificationChannel: true, createdAt: true,
    },
  })
}

export async function cancelWaitlistEntry(waitlistId: string, reason?: string): Promise<any> {
  return db.clinicWaitlist.update({
    where: { id: waitlistId, status: "waiting" },
    data: { status: "cancelled" },
  })
}

export async function expireStaleWaitlist(tenantId?: string): Promise<number> {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const result = await db.clinicWaitlist.updateMany({
    where: {
      status: "waiting",
      preferredDate: { lt: today },
      ...(tenantId ? { tenantId } : {}),
    },
    data: { status: "expired" },
  })
  return result.count
}
