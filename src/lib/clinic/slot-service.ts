// slot-service.ts — slot availability + 3-axis conflict detection (doctor + room + equipment).
//
// Clinic Appointment Booking Module — sub-vertical of medical_store.
//
// Reuses the salon-scheduling half-open interval overlap pattern (no overlap at boundary)
// but extends to 3 axes: doctor + room + equipment. Each axis is checked independently
// (e.g. an X-ray slot conflicts with another X-ray slot even if doctor is different).
//
// In-memory slot cache (1-second TTL, invalidated on booking/cancel/reschedule/leave/holiday).

import { db } from "../db"

// ─── Constants ───────────────────────────────────────────────────────────────

export const SLOT_GRID_MIN = 15
export const DEFAULT_BUFFER_MIN = 0
export const EMERGENCY_RESERVE_PER_HOUR_MIN = 10

const SLOT_CACHE_TTL_MS = 1000 // 1 second

// ─── Time helpers ──────────────────────────────────────────────────────────────

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function minutesToTime(min: number): string {
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

export function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function startOfDay(date: Date | string): Date {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

export function endOfDay(date: Date | string): Date {
  const d = new Date(date)
  d.setHours(23, 59, 59, 999)
  return d
}

// ─── Slot type ─────────────────────────────────────────────────────────────────

export interface Slot {
  start: string  // "09:00"
  end: string    // "09:15"
  startISO: string  // ISO 8601 UTC
  endISO: string
  available: boolean
  isEmergencyReserved: boolean
  conflictingWith?: { appointmentId: string; doctorName: string }
  reason?: string  // when available=false
}

// ─── Slot cache ────────────────────────────────────────────────────────────────

const slotCache = new Map<string, { ts: number; slots: Slot[] }>()

export function invalidateSlotCache(tenantId: string, doctorId: string, date: string) {
  slotCache.delete(`${tenantId}:${doctorId}:${date}`)
}

export function clearAllSlotCacheForTenant(tenantId: string) {
  for (const k of slotCache.keys()) {
    if (k.startsWith(`${tenantId}:`)) slotCache.delete(k)
  }
}

// ─── Schedule helpers ─────────────────────────────────────────────────────────

interface ScheduleBlock {
  scheduleId: string
  startTime: string  // "09:00"
  endTime: string    // "13:00"
  slotDurationMinutes: number
  bufferMinutes: number
  reserveEmergencyMinutesPerHour: number
  serviceId?: string
  roomId?: string
  equipmentId?: string
  isTelemedicine: boolean
  isAvailable: boolean
}

/**
 * Get the schedule for a doctor on a specific date.
 * Order of precedence:
 *   1. One-off override (ClinicSchedule.overrideDate = date) — takes priority over recurring
 *   2. Recurring weekly schedule (ClinicSchedule.dayOfWeek = date.getDay())
 *   3. If no schedule + no override → empty (doctor doesn't work that day)
 *   4. If doctor on leave (ClinicDoctorLeave) → returns isAvailable=false for all
 *   5. If holiday (ClinicHolidayCalendar.autoBlockAll=true) → returns empty
 */
export async function getDoctorScheduleForDate(
  tenantId: string,
  doctorId: string,
  date: Date,
): Promise<{ blocks: ScheduleBlock[]; isOnLeave: boolean; isHoliday: boolean; holidayName?: string }> {
  const dayOfWeek = date.getDay()
  const dateStart = startOfDay(date)
  const dateEnd = endOfDay(date)

  // Check leave.
  const leave = await db.clinicDoctorLeave.findUnique({
    where: { doctorId_leaveDate: { doctorId, leaveDate: dateStart } },
    select: { id: true },
  })
  const isOnLeave = !!leave

  // Check holiday.
  const holidays = await db.clinicHolidayCalendar.findMany({
    where: { tenantId, OR: [
      { holidayDate: { gte: dateStart, lte: dateEnd } },
      // Recurring holidays — match month + day
      { isRecurring: true },
    ] },
    select: { name: true, autoBlockAll: true, holidayDate: true, appliesToStates: true },
  })
  const isHoliday = holidays.some((h) => {
    if (!h.autoBlockAll) return false
    if (h.holidayDate.toDateString() === date.toDateString()) return true
    // Recurring — match month + day
    if (h.isRecurring) {
      const hd = new Date(h.holidayDate)
      return hd.getMonth() === date.getMonth() && hd.getDate() === date.getDate()
    }
    return false
  })
  const holidayName = holidays.find((h) => h.autoBlockAll)?.name

  if (isOnLeave || isHoliday) {
    return { blocks: [], isOnLeave, isHoliday, holidayName }
  }

  // Check for one-off override first.
  const overrides = await db.clinicSchedule.findMany({
    where: { tenantId, doctorId, overrideDate: { gte: dateStart, lte: dateEnd } },
  })
  if (overrides.length > 0) {
    return {
      blocks: overrides.map((o) => ({
        scheduleId: o.id,
        startTime: o.startTime,
        endTime: o.endTime,
        slotDurationMinutes: o.slotDurationMinutes,
        bufferMinutes: o.bufferMinutes,
        reserveEmergencyMinutesPerHour: o.reserveEmergencyMinutesPerHour,
        serviceId: o.serviceId || undefined,
        roomId: o.roomId || undefined,
        equipmentId: o.equipmentId || undefined,
        isTelemedicine: o.isTelemedicine,
        isAvailable: o.isAvailable,
      })),
      isOnLeave: false,
      isHoliday: false,
    }
  }

  // Fall back to weekly recurring.
  const weekly = await db.clinicSchedule.findMany({
    where: { tenantId, doctorId, dayOfWeek, overrideDate: null },
  })
  return {
    blocks: weekly.map((s) => ({
      scheduleId: s.id,
      startTime: s.startTime,
      endTime: s.endTime,
      slotDurationMinutes: s.slotDurationMinutes,
      bufferMinutes: s.bufferMinutes,
      reserveEmergencyMinutesPerHour: s.reserveEmergencyMinutesPerHour,
      serviceId: s.serviceId || undefined,
      roomId: s.roomId || undefined,
      equipmentId: s.equipmentId || undefined,
      isTelemedicine: s.isTelemedicine,
      isAvailable: s.isAvailable,
    })),
    isOnLeave: false,
    isHoliday: false,
  }
}

// ─── Slot grid generator ──────────────────────────────────────────────────────

/**
 * Generate the canonical slot grid for a schedule block.
 * E.g. 9:00-13:00 with 15-min slots + 10-min emergency reserve per hour
 * → 14 slots per 4-hour block (60min - 10min = 50min available / 15min = 3.33 → 3 slots + 1 emergency slot per hour).
 *
 * For simplicity, we mark the LAST `reserveEmergencyMinutesPerHour` minutes of each hour
 * as `isEmergencyReserved=true` (still generated but marked unavailable).
 *
 * Each slot is shifted by slotDurationMinutes + bufferMinutes.
 */
export function generateSlotGrid(
  startTime: string,
  endTime: string,
  slotDurationMin: number,
  bufferMin: number,
  emergencyReservePerHourMin: number,
): Array<{ start: string; end: string; isEmergencyReserved: boolean }> {
  const startMin = timeToMinutes(startTime)
  const endMin = timeToMinutes(endTime)
  const totalMin = endMin - startMin
  if (totalMin <= 0) return []

  const step = slotDurationMin + bufferMin
  const slots: Array<{ start: string; end: string; isEmergencyReserved: boolean }> = []

  for (let t = startMin; t + slotDurationMin <= endMin; t += step) {
    const slotStart = t
    const slotEnd = t + slotDurationMin
    // Mark as emergency-reserved if any part of this slot falls in the last
    // emergencyReservePerHourMin minutes of an hour.
    const hourStart = Math.floor(slotStart / 60) * 60
    const hourEnd = hourStart + 60
    const emergencyStart = hourEnd - emergencyReservePerHourMin
    const isEmergencyReserved =
      emergencyReservePerHourMin > 0 && slotStart < hourEnd && slotEnd > emergencyStart

    slots.push({
      start: minutesToTime(slotStart),
      end: minutesToTime(slotEnd),
      isEmergencyReserved,
    })
  }
  return slots
}

// ─── Available slots query ────────────────────────────────────────────────────

/**
 * Get available slots for a doctor on a date.
 *
 * 1. Get the doctor's schedule for that date (recurring or override).
 * 2. Generate the slot grid for each block.
 * 3. Mark emergency-reserved slots as unavailable.
 * 4. Fetch existing appointments for that date + doctor.
 * 5. Mark slots that overlap with existing appointments as unavailable.
 * 6. Cache result for 1 second (TTL).
 *
 * @returns array of Slot objects (both available + unavailable, with reasons).
 */
export async function getAvailableSlots(
  tenantId: string,
  doctorId: string,
  date: string,  // YYYY-MM-DD
  serviceId?: string,
): Promise<Slot[]> {
  // Check cache.
  const cacheKey = `${tenantId}:${doctorId}:${date}`
  const cached = slotCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < SLOT_CACHE_TTL_MS) {
    return cached.slots
  }

  const dateObj = new Date(date + "T00:00:00") // local
  const { blocks, isOnLeave, isHoliday } = await getDoctorScheduleForDate(tenantId, doctorId, dateObj)

  if (isOnLeave || isHoliday || blocks.length === 0) {
    const empty: Slot[] = []
    slotCache.set(cacheKey, { ts: Date.now(), slots: empty })
    return empty
  }

  // Fetch existing appointments for that doctor on that date (all statuses except cancelled/no_show).
  const dateStart = startOfDay(dateObj)
  const dateEnd = endOfDay(dateObj)
  const existing = await db.clinicAppointment.findMany({
    where: {
      tenantId,
      doctorId,
      slotStartTime: { gte: dateStart, lte: dateEnd },
      status: { in: ["scheduled", "checked_in", "in_consult"] },
    },
    select: { id: true, slotStartTime: true, slotEndTime: true, roomId: true, equipmentId: true },
  })

  // Helper: convert "YYYY-MM-DDTHH:MM:SS" local time to ISO UTC.
  // We work in local IST throughout (treat date + "HH:MM" as IST).
  function localToISO(dateStr: string, timeStr: string): string {
    return new Date(`${dateStr}T${timeStr}:00+05:30`).toISOString()
  }

  const allSlots: Slot[] = []
  for (const block of blocks) {
    if (!block.isAvailable) continue
    const grid = generateSlotGrid(
      block.startTime,
      block.endTime,
      block.slotDurationMinutes,
      block.bufferMinutes,
      block.reserveEmergencyMinutesPerHour,
    )
    for (const g of grid) {
      const startISO = localToISO(date, g.start)
      const endISO = localToISO(date, g.end)
      const startDate = new Date(startISO)
      const endDate = new Date(endISO)

      // Emergency-reserved slots are unavailable (visible but not bookable).
      if (g.isEmergencyReserved) {
        allSlots.push({
          start: g.start, end: g.end, startISO, endISO,
          available: false, isEmergencyReserved: true,
          reason: "Emergency reserve",
        })
        continue
      }

      // Check overlap with existing appointments (half-open interval).
      const conflicting = existing.find((a) => {
        return startDate < a.slotEndTime && endDate > a.slotStartTime
      })

      if (conflicting) {
        allSlots.push({
          start: g.start, end: g.end, startISO, endISO,
          available: false, isEmergencyReserved: false,
          reason: "Already booked",
          conflictingWith: {
            appointmentId: conflicting.id,
            doctorName: "", // not needed here
          },
        })
      } else {
        allSlots.push({
          start: g.start, end: g.end, startISO, endISO,
          available: true, isEmergencyReserved: false,
        })
      }
    }
  }

  slotCache.set(cacheKey, { ts: Date.now(), slots: allSlots })
  return allSlots
}

// ─── Range query (week view) ─────────────────────────────────────────────────

export async function getAvailableSlotsForRange(
  tenantId: string,
  doctorId: string,
  startDate: string,
  endDate: string,
  serviceId?: string,
): Promise<Record<string, Slot[]>> {
  const out: Record<string, Slot[]> = {}
  const start = new Date(startDate + "T00:00:00")
  const end = new Date(endDate + "T00:00:00")
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const key = dateKey(d)
    out[key] = await getAvailableSlots(tenantId, doctorId, key, serviceId)
  }
  return out
}

// ─── Authoritative conflict check ────────────────────────────────────────────

export interface ConflictResult {
  conflict: boolean
  reason?: string
  conflictingWith?: any
}

/**
 * Authoritative server-side conflict check. Used by booking-service before
 * creating an appointment.
 *
 * Checks:
 *   1. Doctor is on duty (has a schedule block that contains the slot) + not on leave + not holiday.
 *   2. No existing appointment for this doctor overlapping the slot.
 *   3. (Optional) No existing appointment for this room overlapping the slot.
 *   4. (Optional) No existing appointment for this equipment overlapping the slot.
 *   5. Slot is not emergency-reserved.
 *   6. `excludeAppointmentId` is used for reschedules (skip the appointment being moved).
 */
export async function checkConflict(
  tenantId: string,
  doctorId: string,
  startTime: Date,
  endTime: Date,
  serviceId: string,
  roomId?: string,
  equipmentId?: string,
  excludeAppointmentId?: string,
): Promise<ConflictResult> {
  const date = dateKey(startTime)
  const dateObj = new Date(date + "T00:00:00")
  const { blocks, isOnLeave, isHoliday } = await getDoctorScheduleForDate(tenantId, doctorId, dateObj)

  if (isOnLeave) return { conflict: true, reason: "Doctor is on leave on this date" }
  if (isHoliday) return { conflict: true, reason: "Clinic holiday on this date" }
  if (blocks.length === 0) return { conflict: true, reason: "Doctor has no schedule on this date" }

  // Convert each schedule block to UTC Date ranges (block.startTime + endTime are "HH:MM" IST).
  // IST = UTC + 5:30. So 09:00 IST = 03:30 UTC.
  function localToISO(dateStr: string, timeStr: string): string {
    return new Date(`${dateStr}T${timeStr}:00+05:30`).toISOString()
  }

  const matchingBlock = blocks.find((b) => {
    if (!b.isAvailable) return false
    const blockStart = new Date(localToISO(date, b.startTime))
    const blockEnd = new Date(localToISO(date, b.endTime))
    return startTime >= blockStart && endTime <= blockEnd
  })
  if (!matchingBlock) {
    return { conflict: true, reason: "Slot time is outside the doctor's working hours" }
  }

  // Check emergency reserve — convert slot start time to IST minutes-of-day.
  if (matchingBlock.reserveEmergencyMinutesPerHour > 0) {
    const slotStartIST = new Date(startTime.getTime() + (5 * 60 + 30) * 60 * 1000)
    const slotStartMin = slotStartIST.getUTCHours() * 60 + slotStartIST.getUTCMinutes()
    const hourStart = Math.floor(slotStartMin / 60) * 60
    const hourEnd = hourStart + 60
    const emergencyStart = hourEnd - matchingBlock.reserveEmergencyMinutesPerHour
    if (slotStartMin < hourEnd && (slotStartMin + (endTime.getTime() - startTime.getTime()) / 60000) > emergencyStart) {
      return { conflict: true, reason: "Slot is in the emergency-reserve window" }
    }
  }

  // Check existing appointments (doctor axis).
  const existing = await db.clinicAppointment.findMany({
    where: {
      tenantId,
      doctorId,
      slotStartTime: { lt: endTime },
      slotEndTime: { gt: startTime },
      status: { in: ["scheduled", "checked_in", "in_consult"] },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
    },
    select: { id: true, patientName: true, slotStartTime: true, slotEndTime: true, roomId: true, equipmentId: true },
  })
  if (existing.length > 0) {
    return { conflict: true, reason: "Doctor already has an appointment in this slot", conflictingWith: existing[0] }
  }

  // Room conflict.
  if (roomId) {
    const roomConflict = await db.clinicAppointment.findFirst({
      where: {
        tenantId,
        roomId,
        slotStartTime: { lt: endTime },
        slotEndTime: { gt: startTime },
        status: { in: ["scheduled", "checked_in", "in_consult"] },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { id: true, patientName: true, doctor: { select: { name: true } } },
    })
    if (roomConflict) {
      return { conflict: true, reason: `Room already booked by Dr. ${roomConflict.doctor.name}`, conflictingWith: roomConflict }
    }
  }

  // Equipment conflict.
  if (equipmentId) {
    const eqConflict = await db.clinicAppointment.findFirst({
      where: {
        tenantId,
        equipmentId,
        slotStartTime: { lt: endTime },
        slotEndTime: { gt: startTime },
        status: { in: ["scheduled", "checked_in", "in_consult"] },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { id: true, patientName: true, doctor: { select: { name: true } } },
    })
    if (eqConflict) {
      return { conflict: true, reason: `Equipment already in use by Dr. ${eqConflict.doctor.name}`, conflictingWith: eqConflict }
    }
  }

  return { conflict: false }
}

// ─── On-duty doctors ──────────────────────────────────────────────────────────

/**
 * Get all on-duty doctors on a given date (excluding on-leave + holiday-blocked).
 */
export async function getOnDutyDoctors(
  tenantId: string,
  date: string,
) {
  const dateObj = new Date(date + "T00:00:00")
  const dateStart = startOfDay(dateObj)
  const dateEnd = endOfDay(dateObj)

  const dayOfWeek = dateObj.getDay()

  // Get all active doctors.
  const doctors = await db.clinicDoctor.findMany({
    where: { tenantId, isActive: true },
    select: {
      id: true, name: true, specialization: true, consultationFee: true,
      averageConsultMinutes: true, photoUrl: true, languagesSpoken: true,
      offersTelemedicine: true, regNumber: true, regCouncil: true,
    },
  })

  // Filter out on-leave + check that they have a schedule for that date.
  const leaves = await db.clinicDoctorLeave.findMany({
    where: { tenantId, leaveDate: { gte: dateStart, lte: dateEnd } },
    select: { doctorId: true },
  })
  const leaveDoctorIds = new Set(leaves.map((l) => l.doctorId))

  // Check holidays (autoBlockAll=true).
  const holidays = await db.clinicHolidayCalendar.findMany({
    where: { tenantId, autoBlockAll: true, OR: [
      { holidayDate: { gte: dateStart, lte: dateEnd } },
      { isRecurring: true },
    ] },
    select: { holidayDate: true, isRecurring: true },
  })
  const isHoliday = holidays.some((h) => {
    if (h.holidayDate.toDateString() === dateObj.toDateString()) return true
    if (h.isRecurring) {
      const hd = new Date(h.holidayDate)
      return hd.getMonth() === dateObj.getMonth() && hd.getDate() === dateObj.getDate()
    }
    return false
  })

  if (isHoliday) return []

  const out = []
  for (const doc of doctors) {
    if (leaveDoctorIds.has(doc.id)) continue
    // Check schedule exists (recurring or override).
    const schedule = await db.clinicSchedule.findFirst({
      where: {
        tenantId, doctorId: doc.id, OR: [
          { dayOfWeek, overrideDate: null, isAvailable: true },
          { overrideDate: { gte: dateStart, lte: dateEnd }, isAvailable: true },
        ],
      },
      select: { id: true },
    })
    if (schedule) out.push(doc)
  }
  return out
}
