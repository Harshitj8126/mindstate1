// doctor-availability-service.ts — set weekly schedule + overrides + leave.
//
// Clinic Appointment Booking Module.

import { db } from "../db"
import { invalidateSlotCache, clearAllSlotCacheForTenant } from "./slot-service"
import { cancelBooking } from "./booking-service"
import { promoteNextWaitlistedPatient } from "./waitlist-service"

export interface WeeklyScheduleEntry {
  dayOfWeek: number // 0 = Sunday, 6 = Saturday
  startTime: string // "09:00"
  endTime: string   // "13:00"
  slotDurationMinutes: number
  bufferMinutes: number
  isTelemedicine: boolean
  serviceId?: string
  roomId?: string
  equipmentId?: string
  reserveEmergencyMinutesPerHour?: number
}

/**
 * Set a doctor's weekly recurring schedule — replaces existing recurring
 * schedules for this doctor (override rows are preserved).
 */
export async function setWeeklySchedule(
  tenantId: string,
  doctorId: string,
  weekly: WeeklyScheduleEntry[],
) {
  // Delete existing recurring schedules (preserve overrides).
  await db.clinicSchedule.deleteMany({
    where: { tenantId, doctorId, overrideDate: null },
  })

  // Insert new weekly schedules.
  const created = await Promise.all(
    weekly.map((entry) =>
      db.clinicSchedule.create({
        data: {
          tenantId,
          doctorId,
          dayOfWeek: entry.dayOfWeek,
          startTime: entry.startTime,
          endTime: entry.endTime,
          slotDurationMinutes: entry.slotDurationMinutes,
          bufferMinutes: entry.bufferMinutes,
          reserveEmergencyMinutesPerHour: entry.reserveEmergencyMinutesPerHour || 0,
          isTelemedicine: entry.isTelemedicine,
          serviceId: entry.serviceId || null,
          roomId: entry.roomId || null,
          equipmentId: entry.equipmentId || null,
          isAvailable: true,
          overrideDate: null,
          version: 1,
        },
      }),
    ),
  )

  // Clear cache.
  clearAllSlotCacheForTenant(tenantId)
  return created
}

/**
 * Add a one-off override for a date. If isAvailable=false, treats as leave.
 */
export async function addScheduleOverride(
  tenantId: string,
  doctorId: string,
  date: string,
  startTime: string | null,
  endTime: string | null,
  isAvailable: boolean,
  reason?: string,
) {
  const dateObj = new Date(date + "T00:00:00")
  const schedule = await db.clinicSchedule.create({
    data: {
      tenantId,
      doctorId,
      dayOfWeek: dateObj.getDay(),
      startTime: startTime || "00:00",
      endTime: endTime || "23:59",
      slotDurationMinutes: 15,
      bufferMinutes: 0,
      reserveEmergencyMinutesPerHour: 0,
      isTelemedicine: false,
      isAvailable,
      overrideDate: dateObj,
      version: 1,
    },
  })

  // If isAvailable=false, cancel all existing appointments on this date.
  if (!isAvailable) {
    await blockLeave(tenantId, doctorId, date, reason || "Schedule override")
  } else {
    invalidateSlotCache(tenantId, doctorId, date)
  }
  return schedule
}

/**
 * Block a doctor for a full date — creates ClinicDoctorLeave + cancels all
 * appointments that date + promotes waitlist.
 */
export async function blockLeave(
  tenantId: string,
  doctorId: string,
  date: string,
  reason: string,
) {
  const dateObj = new Date(date + "T00:00:00")
  const dateStart = new Date(dateObj)
  dateStart.setHours(0, 0, 0, 0)
  const dateEnd = new Date(dateObj)
  dateEnd.setHours(23, 59, 59, 999)

  // Create the leave record.
  const leave = await db.clinicDoctorLeave.upsert({
    where: { doctorId_leaveDate: { doctorId, leaveDate: dateStart } },
    create: { tenantId, doctorId, leaveDate: dateStart, reason },
    update: { reason },
  })

  // Cancel all appointments on this date.
  const appointments = await db.clinicAppointment.findMany({
    where: {
      tenantId,
      doctorId,
      slotStartTime: { gte: dateStart, lte: dateEnd },
      status: { in: ["scheduled", "checked_in"] },
    },
    select: { id: true, slotStartTime: true, slotEndTime: true },
  })

  let cancelledCount = 0
  const promotedAppointments = []
  for (const appt of appointments) {
    try {
      const result = await cancelBooking(appt.id, reason, "doctor_leave")
      cancelledCount++
      if (result.promotedAppointmentId) {
        promotedAppointments.push(result.promotedAppointmentId)
      }
    } catch (err: any) {
      console.error(`[doctor-availability] cancel failed for ${appt.id}:`, err?.message)
    }
  }

  // Update the leave record with the auto-cancelled count.
  await db.clinicDoctorLeave.update({
    where: { id: leave.id },
    data: { autoCancelledCount: cancelledCount },
  })

  // Invalidate cache for this date.
  invalidateSlotCache(tenantId, doctorId, date)

  return { leave, cancelledAppointments: appointments, promotedAppointments }
}

/**
 * Get doctor's full schedule for a week (recurring + overrides + leaves).
 */
export async function getDoctorScheduleForWeek(
  tenantId: string,
  doctorId: string,
  weekStartDate: string,
) {
  const start = new Date(weekStartDate + "T00:00:00")
  const out = []
  for (let i = 0; i < 7; i++) {
    const date = new Date(start)
    date.setDate(start.getDate() + i)
    const dateKey = date.toISOString().slice(0, 10)

    const dateStart = new Date(date)
    dateStart.setHours(0, 0, 0, 0)
    const dateEnd = new Date(date)
    dateEnd.setHours(23, 59, 59, 999)

    const dayOfWeek = date.getDay()

    // Check leave.
    const leave = await db.clinicDoctorLeave.findUnique({
      where: { doctorId_leaveDate: { doctorId, leaveDate: dateStart } },
      select: { id: true, reason: true },
    })

    // Check holiday.
    const holidays = await db.clinicHolidayCalendar.findMany({
      where: { tenantId, OR: [
        { holidayDate: { gte: dateStart, lte: dateEnd }, autoBlockAll: true },
        { isRecurring: true, autoBlockAll: true },
      ] },
      select: { name: true, holidayDate: true, isRecurring: true },
    })
    const isHoliday = holidays.some((h) => {
      if (h.holidayDate.toDateString() === date.toDateString()) return true
      if (h.isRecurring) {
        const hd = new Date(h.holidayDate)
        return hd.getMonth() === date.getMonth() && hd.getDate() === date.getDate()
      }
      return false
    })

    // Get schedules (override takes priority).
    let schedules = await db.clinicSchedule.findMany({
      where: { tenantId, doctorId, overrideDate: { gte: dateStart, lte: dateEnd } },
    })
    if (schedules.length === 0) {
      schedules = await db.clinicSchedule.findMany({
        where: { tenantId, doctorId, dayOfWeek, overrideDate: null },
      })
    }

    out.push({
      dayOfWeek,
      date: dateKey,
      schedules: schedules.map((s) => ({
        id: s.id,
        startTime: s.startTime,
        endTime: s.endTime,
        slotDurationMinutes: s.slotDurationMinutes,
        bufferMinutes: s.bufferMinutes,
        reserveEmergencyMinutesPerHour: s.reserveEmergencyMinutesPerHour,
        isTelemedicine: s.isTelemedicine,
        isAvailable: s.isAvailable,
        serviceId: s.serviceId,
        roomId: s.roomId,
        equipmentId: s.equipmentId,
      })),
      isOnLeave: !!leave,
      leaveReason: leave?.reason,
      isHoliday,
      holidayName: isHoliday ? holidays[0]?.name : undefined,
    })
  }
  return out
}
