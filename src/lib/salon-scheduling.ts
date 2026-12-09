// ─────────────────────────────────────────────────────────────────────────────
// Salon scheduling service — availability algorithm + conflict detection.
// ─────────────────────────────────────────────────────────────────────────────
// Combines patterns from open-salon (half-open interval overlap detection +
// packLanes layout), Tangible (per-stylist weekly schedule + 30-min buffer +
// 30-min slot grid + cancellation restore logic), and pronto (customer +
// notification log dedup).
//
// Public API:
//   - getDayCalendar(tenantId, date)         → appointments + blocked slots + staff columns
//   - getAvailability(tenantId, date, serviceId, stylistId?) → available time slots
//   - isSlotBookable(tenantId, ...)          → server-side authoritative check
//   - packLanes(appointments)               → greedy lane assignment for overlap layout
//   - bookAppointment(...)                  → atomic booking with conflict check + identifier gen
//   - cancelAppointment(...)                → cancellation with reason + status tracking
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "./db"

// ─── Constants ───────────────────────────────────────────────────────────────

export const SLOT_INTERVAL_MIN = 30
export const BUFFER_AFTER_APPOINTMENT_MIN = 30
export const DEFAULT_OPEN_TIME = "09:00"
export const DEFAULT_CLOSE_TIME = "21:00"

const DAY_OF_WEEK_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

// ─── Time helpers ────────────────────────────────────────────────────────────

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

export function addDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

/**
 * Get the start of the ISO week (Monday) for a given date.
 */
export function startOfWeek(date: Date): Date {
  const d = startOfDay(date)
  const day = d.getDay() // 0=Sun, 1=Mon, ...
  const diff = day === 0 ? -6 : 1 - day // shift to Monday
  d.setDate(d.getDate() + diff)
  return d
}

/**
 * Get the start of the month for a given date.
 */
export function startOfMonth(date: Date): Date {
  const d = startOfDay(date)
  d.setDate(1)
  return d
}

// ─── Schedule helpers ────────────────────────────────────────────────────────

/**
 * Get the work schedule for a stylist on a specific day.
 * Falls back to workingDays/workingHours JSON if no SalonWorkSchedule rows exist.
 */
export async function getStylistScheduleForDate(stylistId: string, date: Date) {
  const stylist = await db.salonStylist.findUnique({
    where: { id: stylistId },
    select: { workingDays: true, workingHours: true, leavesJson: true },
  })
  if (!stylist) return { isWorking: false, startTime: "", endTime: "", breakStart: null, breakEnd: null }

  const dayOfWeek = date.getDay()
  const dayName = DAY_OF_WEEK_NAMES[dayOfWeek]

  // Check leaves first (highest priority)
  const leaves = stylist.leavesJson ? safeJsonParse(stylist.leavesJson, []) : []
  const onLeave = leaves.some((l: any) => {
    const start = new Date(l.startDate)
    const end = new Date(l.endDate)
    end.setHours(23, 59, 59, 999)
    return date >= start && date <= end
  })
  if (onLeave) return { isWorking: false, startTime: "", endTime: "", breakStart: null, breakEnd: null }

  // Per-day schedule (Tangible-style)
  const daySchedule = await db.salonWorkSchedule.findUnique({
    where: { stylistId_dayOfWeek: { stylistId, dayOfWeek } },
  })
  if (daySchedule) {
    return {
      isWorking: !daySchedule.isDayOff,
      startTime: daySchedule.startTime,
      endTime: daySchedule.endTime,
      breakStart: daySchedule.breakStart,
      breakEnd: daySchedule.breakEnd,
    }
  }

  // Fall back to workingDays/workingHours JSON (quick config)
  const workingDays = stylist.workingDays ? safeJsonParse(stylist.workingDays, []) : []
  const isWorking = workingDays.length === 0 || workingDays.includes(dayName)
  if (!isWorking || !stylist.workingHours) {
    return { isWorking: false, startTime: "", endTime: "", breakStart: null, breakEnd: null }
  }
  const [startTime, endTime] = stylist.workingHours.split("-").map(s => s.trim())
  return { isWorking: true, startTime, endTime, breakStart: null, breakEnd: null }
}

// ─── Public: getDayCalendar ──────────────────────────────────────────────────

export interface DayCalendarResult {
  date: string
  stylists: Array<{
    id: string
    name: string
    color: string
    isActive: boolean
    isWorking: boolean
    workHours?: { startTime: string; endTime: string; breakStart?: string | null; breakEnd?: string | null }
  }>
  appointments: Array<DayAppointmentView>
  blockedSlots: Array<DayBlockedSlotView>
}

export interface DayAppointmentView {
  id: string
  identifier: string | null
  status: string
  scheduledAt: string
  endsAt: string | null
  duration: number
  customerName: string
  customerPhone: string
  customerId: string | null
  serviceId: string
  serviceName: string
  serviceCategory: string
  stylistId: string | null
  stylistName: string | null
  stylistColor: string | null
  price: number
  paymentStatus: string
  notes: string | null
  source: string
  lane: number // 0-based column index for overlap layout
  laneCount: number // total number of overlapping lanes
}

export interface DayBlockedSlotView {
  id: string
  stylistId: string | null
  stylistName: string | null
  startAt: string
  endAt: string
  reason: string | null
  isRecurring: boolean
  lane: number
  laneCount: number
}

export async function getDayCalendar(tenantId: string, date: Date): Promise<DayCalendarResult> {
  const dayStart = startOfDay(date)
  const dayEnd = endOfDay(date)

  const [stylists, appointments, blockedSlots] = await Promise.all([
    db.salonStylist.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, color: true, isActive: true },
      orderBy: { name: "asc" },
    }),
    db.salonAppointment.findMany({
      where: {
        tenantId,
        status: { in: ["booked", "confirmed", "completed"] },
        scheduledAt: { gte: dayStart, lte: dayEnd },
      },
      include: {
        service: { select: { name: true, category: true } },
        stylist: { select: { id: true, name: true, color: true } },
      },
      orderBy: { scheduledAt: "asc" },
    }),
    db.salonBlockedSlot.findMany({
      where: {
        tenantId,
        OR: [
          { startAt: { gte: dayStart, lte: dayEnd } },
          // recurring blocks fall on this dayOfWeek
          { isRecurring: true },
        ],
      },
      include: { stylist: { select: { id: true, name: true } } },
    }),
  ])

  // Compute work schedules per stylist
  const stylistsWithSchedule = await Promise.all(
    stylists.map(async (s) => {
      const schedule = await getStylistScheduleForDate(s.id, date)
      return {
        ...s,
        isWorking: schedule.isWorking,
        workHours: schedule.isWorking
          ? {
              startTime: schedule.startTime,
              endTime: schedule.endTime,
              breakStart: schedule.breakStart,
              breakEnd: schedule.breakEnd,
            }
          : undefined,
      }
    })
  )

  // Map appointments to view + assign lanes per stylist (packLanes algorithm)
  const appointmentsByStylist = new Map<string | null, any[]>()
  for (const a of appointments) {
    const key = a.stylistId
    if (!appointmentsByStylist.has(key)) appointmentsByStylist.set(key, [])
    appointmentsByStylist.get(key)!.push(a)
  }

  const apptViews: DayAppointmentView[] = []
  for (const [stylistId, appts] of appointmentsByStylist) {
    const lanes = packLanes(appts.map(a => ({
      id: a.id,
      start: a.scheduledAt.getTime(),
      end: a.scheduledAt.getTime() + a.duration * 60000,
    })))
    appts.forEach((a, idx) => {
      const lane = lanes[idx]
      apptViews.push({
        id: a.id,
        identifier: a.identifier,
        status: a.status,
        scheduledAt: a.scheduledAt.toISOString(),
        endsAt: a.endsAt?.toISOString() ?? new Date(a.scheduledAt.getTime() + a.duration * 60000).toISOString(),
        duration: a.duration,
        customerName: a.customerName,
        customerPhone: a.customerPhone,
        customerId: a.customerId,
        serviceId: a.serviceId,
        serviceName: a.service.name,
        serviceCategory: a.service.category,
        stylistId: a.stylistId,
        stylistName: a.stylist?.name ?? null,
        stylistColor: a.stylist?.color ?? null,
        price: a.price,
        paymentStatus: a.paymentStatus,
        notes: a.notes,
        source: a.source,
        lane: lane.lane,
        laneCount: lane.totalLanes,
      })
    })
  }

  // Map blocked slots to view + assign lanes (same packLanes algorithm)
  const blocksByStylist = new Map<string | null, any[]>()
  for (const b of blockedSlots) {
    // Filter recurring blocks to only those that fall on this day of week
    if (b.isRecurring) {
      const pattern = b.recurrencePattern ? safeJsonParse(b.recurrencePattern, null) : null
      if (pattern?.daysOfWeek && !pattern.daysOfWeek.includes(date.getDay())) continue
    }
    const key = b.stylistId
    if (!blocksByStylist.has(key)) blocksByStylist.set(key, [])
    blocksByStylist.get(key)!.push(b)
  }

  const blockViews: DayBlockedSlotView[] = []
  for (const [stylistId, blocks] of blocksByStylist) {
    const lanes = packLanes(blocks.map(b => ({
      id: b.id,
      start: b.startAt.getTime(),
      end: b.endAt.getTime(),
    })))
    blocks.forEach((b, idx) => {
      const lane = lanes[idx]
      blockViews.push({
        id: b.id,
        stylistId: b.stylistId,
        stylistName: b.stylist?.name ?? null,
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        reason: b.reason,
        isRecurring: b.isRecurring,
        lane: lane.lane,
        laneCount: lane.totalLanes,
      })
    })
  }

  return {
    date: dateKey(date),
    stylists: stylistsWithSchedule,
    appointments: apptViews.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()),
    blockedSlots: blockViews.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()),
  }
}

// ─── Public: getAvailability ─────────────────────────────────────────────────

export interface AvailableSlot {
  startTime: string // HH:MM
  endTime: string   // HH:MM
  startAt: string   // ISO
  endAt: string     // ISO
  stylistId: string
  stylistName: string
  stylistColor: string
}

/**
 * Compute the list of available time slots for a service on a date.
 *
 * Algorithm (Tangible-inspired):
 *   1. For each stylist who can perform the service on that day:
 *      a. Resolve their work schedule (per-day or fallback).
 *      b. Skip if day-off or on leave.
 *      c. Iterate cursor from startTime to endTime - serviceDuration in
 *         SLOT_INTERVAL_MIN (30-min) steps.
 *      d. For each cursor position:
 *         - Skip if it's within the lunch break.
 *         - Skip if it's less than 30 min in the past (for today).
 *         - Skip if the slot [cursor, cursor+duration) conflicts with any
 *           existing appointment (with BUFFER_AFTER_APPOINTMENT_MIN padding)
 *           or any blocked slot.
 *   2. Return the list of valid slots.
 *
 * If stylistId is provided, only that stylist is checked.
 */
export async function getAvailability(
  tenantId: string,
  date: Date,
  serviceId: string,
  stylistId?: string
): Promise<AvailableSlot[]> {
  const service = await db.salonService.findFirst({
    where: { id: serviceId, tenantId, isAvailable: true },
  })
  if (!service) return []

  const where: any = { tenantId, isActive: true }
  if (stylistId) where.id = stylistId
  const stylists = await db.salonStylist.findMany({
    where,
    select: { id: true, name: true, color: true, specialties: true },
  })

  const slots: AvailableSlot[] = []
  const dayStart = startOfDay(date)
  const dayEnd = endOfDay(date)

  // Get all appointments + blocked slots for the day in one query
  const [existingAppts, blockedSlots] = await Promise.all([
    db.salonAppointment.findMany({
      where: {
        tenantId,
        status: { in: ["booked", "confirmed"] },
        scheduledAt: { gte: dayStart, lte: dayEnd },
      },
      select: { stylistId: true, scheduledAt: true, duration: true },
    }),
    db.salonBlockedSlot.findMany({
      where: {
        tenantId,
        OR: [
          { startAt: { gte: dayStart, lte: dayEnd } },
          { isRecurring: true },
        ],
      },
      select: { stylistId: true, startAt: true, endAt: true, recurrencePattern: true },
    }),
  ])

  const now = new Date()
  const isToday = dateKey(date) === dateKey(now)

  for (const stylist of stylists) {
    // Optional: filter stylists by specialty match (parse JSON specialties)
    // For now: any active stylist can do any service. AI/spec filter can be added later.

    const schedule = await getStylistScheduleForDate(stylist.id, date)
    if (!schedule.isWorking) continue

    const openMin = timeToMinutes(schedule.startTime || DEFAULT_OPEN_TIME)
    const closeMin = timeToMinutes(schedule.endTime || DEFAULT_CLOSE_TIME)
    const breakStart = schedule.breakStart ? timeToMinutes(schedule.breakStart) : null
    const breakEnd = schedule.breakEnd ? timeToMinutes(schedule.breakEnd) : null

    const serviceDuration = service.duration

    // Appts + blocks for this stylist
    const stylistAppts = existingAppts.filter(a => a.stylistId === stylist.id)
    const stylistBlocks = blockedSlots.filter(b => {
      if (b.isRecurring) {
        const pattern = b.recurrencePattern ? safeJsonParse(b.recurrencePattern, null) : null
        if (pattern?.daysOfWeek && !pattern.daysOfWeek.includes(date.getDay())) return false
      }
      return b.stylistId === stylist.id || b.stylistId === null // salon-wide blocks apply to all
    })

    for (let cursor = openMin; cursor + serviceDuration <= closeMin; cursor += SLOT_INTERVAL_MIN) {
      const slotStart = cursor
      const slotEnd = cursor + serviceDuration

      // Skip if cursor is in the lunch break
      if (breakStart != null && breakEnd != null && slotStart < breakEnd && slotEnd > breakStart) continue

      // Skip past slots if today
      if (isToday) {
        const nowMin = now.getHours() * 60 + now.getMinutes()
        if (slotStart < nowMin + 30) continue
      }

      const slotStartMs = dayStart.getTime() + slotStart * 60000
      const slotEndMs = dayStart.getTime() + slotEnd * 60000

      // Conflict check: half-open interval overlap, with buffer
      // [slotStart, slotEnd) conflicts with [apptStart - BUFFER, apptEnd + BUFFER)
      const hasConflict = stylistAppts.some(a => {
        const apptStart = a.scheduledAt.getTime()
        const apptEnd = apptStart + a.duration * 60000
        return slotStartMs < apptEnd + BUFFER_AFTER_APPOINTMENT_MIN * 60000 &&
               slotEndMs + BUFFER_AFTER_APPOINTMENT_MIN * 60000 > apptStart
      })
      if (hasConflict) continue

      // Blocked-slot check (no buffer)
      const isBlocked = stylistBlocks.some(b => {
        const blockStart = b.startAt.getTime()
        const blockEnd = b.endAt.getTime()
        return slotStartMs < blockEnd && slotEndMs > blockStart
      })
      if (isBlocked) continue

      slots.push({
        startTime: minutesToTime(slotStart),
        endTime: minutesToTime(slotEnd),
        startAt: new Date(slotStartMs).toISOString(),
        endAt: new Date(slotEndMs).toISOString(),
        stylistId: stylist.id,
        stylistName: stylist.name,
        stylistColor: stylist.color,
      })
    }
  }

  return slots.sort((a, b) => a.startAt.localeCompare(b.startAt))
}

// ─── Public: isSlotBookable (server-side authoritative check) ─────────────────

export interface ConflictDetail {
  type: "appointment" | "blocked_slot" | "outside_schedule" | "lunch_break" | "past_time"
  message: string
  conflictingAppointmentId?: string
  conflictingBlockId?: string
}

export async function isSlotBookable(
  tenantId: string,
  stylistId: string,
  startAt: Date,
  durationMin: number,
  excludeAppointmentId?: string,
  allowConflict = false
): Promise<{ bookable: boolean; conflicts: ConflictDetail[] }> {
  if (allowConflict) return { bookable: true, conflicts: [] }

  const conflicts: ConflictDetail[] = []

  // 1. Check stylist is working on this day + within schedule + not in lunch break
  const schedule = await getStylistScheduleForDate(stylistId, startAt)
  if (!schedule.isWorking) {
    conflicts.push({ type: "outside_schedule", message: "Stylist is not working on this day" })
    return { bookable: false, conflicts }
  }
  const openMin = timeToMinutes(schedule.startTime)
  const closeMin = timeToMinutes(schedule.endTime)
  const startMin = startAt.getHours() * 60 + startAt.getMinutes()
  const endMin = startMin + durationMin
  if (startMin < openMin || endMin > closeMin) {
    conflicts.push({ type: "outside_schedule", message: `Slot is outside working hours (${schedule.startTime}-${schedule.endTime})` })
    return { bookable: false, conflicts }
  }
  if (schedule.breakStart && schedule.breakEnd) {
    const bs = timeToMinutes(schedule.breakStart)
    const be = timeToMinutes(schedule.breakEnd)
    if (startMin < be && endMin > bs) {
      conflicts.push({ type: "lunch_break", message: `Slot overlaps lunch break (${schedule.breakStart}-${schedule.breakEnd})` })
      return { bookable: false, conflicts }
    }
  }

  // 2. Past time check (if today)
  const now = new Date()
  if (startAt.getTime() < now.getTime() + 30 * 60000) {
    conflicts.push({ type: "past_time", message: "Slot must be at least 30 minutes in the future" })
    return { bookable: false, conflicts }
  }

  // 3. Check for conflicting appointments (half-open interval + buffer)
  const slotStartMs = startAt.getTime()
  const slotEndMs = slotStartMs + durationMin * 60000
  const dayStart = startOfDay(startAt)
  const dayEnd = endOfDay(startAt)

  const existingAppts = await db.salonAppointment.findMany({
    where: {
      tenantId,
      stylistId,
      status: { in: ["booked", "confirmed"] },
      scheduledAt: { gte: dayStart, lte: dayEnd },
      ...(excludeAppointmentId ? { NOT: { id: excludeAppointmentId } } : {}),
    },
    select: { id: true, scheduledAt: true, duration: true, identifier: true, customerName: true },
  })

  for (const a of existingAppts) {
    const apptStart = a.scheduledAt.getTime()
    const apptEnd = apptStart + a.duration * 60000
    if (
      slotStartMs < apptEnd + BUFFER_AFTER_APPOINTMENT_MIN * 60000 &&
      slotEndMs + BUFFER_AFTER_APPOINTMENT_MIN * 60000 > apptStart
    ) {
      conflicts.push({
        type: "appointment",
        message: `Overlaps with ${a.identifier || a.customerName} (${new Date(apptStart).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} - ${new Date(apptEnd).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })})`,
        conflictingAppointmentId: a.id,
      })
    }
  }

  // 4. Check blocked slots
  const blockedSlots = await db.salonBlockedSlot.findMany({
    where: {
      tenantId,
      OR: [{ stylistId }, { stylistId: null }],
      startAt: { gte: dayStart, lte: dayEnd },
    },
  })
  for (const b of blockedSlots) {
    if (b.isRecurring) {
      const pattern = b.recurrencePattern ? safeJsonParse(b.recurrencePattern, null) : null
      if (pattern?.daysOfWeek && !pattern.daysOfWeek.includes(startAt.getDay())) continue
    }
    const blockStart = b.startAt.getTime()
    const blockEnd = b.endAt.getTime()
    if (slotStartMs < blockEnd && slotEndMs > blockStart) {
      conflicts.push({
        type: "blocked_slot",
        message: `Overlaps with blocked slot: ${b.reason || "unavailable"}`,
        conflictingBlockId: b.id,
      })
    }
  }

  return { bookable: conflicts.length === 0, conflicts }
}

// ─── Public: bookAppointment ────────────────────────────────────────────────

export interface BookAppointmentInput {
  tenantId: string
  customerName: string
  customerPhone: string
  customerEmail?: string
  customerId?: string
  serviceId: string
  stylistId?: string
  scheduledAt: Date
  notes?: string
  source?: string
  conversationId?: string
  allowConflict?: boolean
  // Optional multi-service: array of {serviceId, stylistId?}
  additionalServices?: Array<{ serviceId: string; stylistId?: string }>
  paymentStatus?: string
  paymentMode?: string
  paidAmount?: number
}

export interface BookAppointmentResult {
  success: boolean
  appointment?: any
  conflicts?: ConflictDetail[]
  error?: string
}

export async function bookAppointment(input: BookAppointmentInput): Promise<BookAppointmentResult> {
  // Resolve primary service
  const service = await db.salonService.findFirst({
    where: { id: input.serviceId, tenantId: input.tenantId, isAvailable: true },
  })
  if (!service) return { success: false, error: "Service not found or unavailable" }

  // Resolve stylist (fallback to any active stylist if not specified)
  let stylistId = input.stylistId
  if (!stylistId) {
    const anyStylist = await db.salonStylist.findFirst({
      where: { tenantId: input.tenantId, isActive: true },
      orderBy: { rating: "desc" },
    })
    if (!anyStylist) return { success: false, error: "No active stylists available" }
    stylistId = anyStylist.id
  }

  // Compute total duration (primary + additional services sequentially)
  const additionalServices = input.additionalServices || []
  const additionalServicesResolved = await Promise.all(
    additionalServices.map(async s => {
      const svc = await db.salonService.findFirst({
        where: { id: s.serviceId, tenantId: input.tenantId, isAvailable: true },
        select: { duration: true, price: true, name: true },
      })
      return { ...s, duration: svc?.duration || 0, price: svc?.price || 0, name: svc?.name || "" }
    })
  )
  const totalDurationMin = service.duration + additionalServicesResolved.reduce((sum, s) => sum + s.duration, 0)
  const totalPrice = service.price + additionalServicesResolved.reduce((sum, s) => sum + s.price, 0)

  // Authoritative conflict check
  const conflictCheck = await isSlotBookable(
    input.tenantId,
    stylistId,
    input.scheduledAt,
    totalDurationMin,
    undefined,
    input.allowConflict
  )
  if (!conflictCheck.bookable) {
    return { success: false, conflicts: conflictCheck.conflicts }
  }

  // Generate identifier: APT-YYYY-NNNN
  const year = new Date().getFullYear()
  const count = await db.salonAppointment.count({
    where: { tenantId: input.tenantId, createdAt: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31T23:59:59`) } },
  })
  const identifier = `APT-${year}-${String(count + 1).padStart(4, "0")}`

  // Resolve customer (auto-create if phone matches but name is different, or create new)
  let customerId = input.customerId
  if (!customerId && input.customerPhone) {
    const existing = await db.salonCustomer.findUnique({
      where: { tenantId_phone: { tenantId: input.tenantId, phone: input.customerPhone } },
    })
    if (existing) {
      customerId = existing.id
      // Update name if missing
      if (!existing.name && input.customerName) {
        await db.salonCustomer.update({ where: { id: existing.id }, data: { name: input.customerName } })
      }
    } else {
      const newCustomer = await db.salonCustomer.create({
        data: { tenantId: input.tenantId, phone: input.customerPhone, name: input.customerName, email: input.customerEmail },
      })
      customerId = newCustomer.id
    }
  }

  // Create the appointment atomically
  const endsAt = new Date(input.scheduledAt.getTime() + totalDurationMin * 60000)

  const appointment = await db.salonAppointment.create({
    data: {
      tenantId: input.tenantId,
      customerId: customerId || null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerEmail: input.customerEmail,
      serviceId: input.serviceId,
      stylistId,
      scheduledAt: input.scheduledAt,
      endsAt,
      duration: totalDurationMin,
      price: totalPrice,
      notes: input.notes,
      source: input.source || "ai",
      conversationId: input.conversationId,
      allowConflict: input.allowConflict || false,
      identifier,
      confirmedAt: new Date(),
      paymentStatus: input.paymentStatus || "pending",
      paymentMode: input.paymentMode,
      paidAmount: input.paidAmount || 0,
      // Multi-service entries
      appointmentServices: {
        create: [
          { tenantId: input.tenantId, serviceId: input.serviceId, stylistId, duration: service.duration, price: service.price, sequence: 0 },
          ...additionalServicesResolved.map((s, idx) => ({
            tenantId: input.tenantId,
            serviceId: s.serviceId,
            stylistId: s.stylistId || stylistId,
            duration: s.duration,
            price: s.price,
            sequence: idx + 1,
          })),
        ],
      },
    },
    include: {
      service: true,
      stylist: true,
      customer: true,
      appointmentServices: { include: { service: true } },
    },
  })

  return { success: true, appointment }
}

// ─── Public: cancelAppointment ──────────────────────────────────────────────

export async function cancelAppointment(
  tenantId: string,
  appointmentId: string,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  const appt = await db.salonAppointment.findFirst({
    where: { id: appointmentId, tenantId },
  })
  if (!appt) return { success: false, error: "Appointment not found" }
  if (appt.status === "cancelled") return { success: false, error: "Already cancelled" }
  if (appt.status === "completed") return { success: false, error: "Cannot cancel a completed appointment" }

  await db.salonAppointment.update({
    where: { id: appointmentId },
    data: {
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledReason: reason,
    },
  })
  return { success: true }
}

// ─── Public: restoreAppointment (cancellation → booked, re-checks conflicts) ─

export async function restoreAppointment(
  tenantId: string,
  appointmentId: string
): Promise<{ success: boolean; error?: string; conflicts?: ConflictDetail[] }> {
  const appt = await db.salonAppointment.findFirst({
    where: { id: appointmentId, tenantId },
  })
  if (!appt) return { success: false, error: "Appointment not found" }
  if (appt.status !== "cancelled") return { success: false, error: "Only cancelled appointments can be restored" }
  if (appt.scheduledAt.getTime() < Date.now()) {
    return { success: false, error: "Cannot restore a past appointment" }
  }

  // Re-check conflicts
  const check = await isSlotBookable(tenantId, appt.stylistId!, appt.scheduledAt, appt.duration, appt.id)
  if (!check.bookable) return { success: false, conflicts: check.conflicts }

  await db.salonAppointment.update({
    where: { id: appointmentId },
    data: {
      status: "booked",
      cancelledAt: null,
      cancelledReason: null,
    },
  })
  return { success: true }
}

// ─── Helper: packLanes (open-salon greedy lane assignment) ───────────────────

/**
 * Given a list of { id, start, end } intervals, assign each a lane index
 * such that overlapping intervals are placed in different lanes.
 * Returns an array of { id, lane, totalLanes } aligned with the input order.
 *
 * Algorithm:
 *   1. Sort by (start, end).
 *   2. Greedily assign each to the lowest lane number whose last interval
 *      ends before this one starts.
 *   3. totalLanes = max lane + 1 across the cluster (transitive overlap group).
 */
function packLanes<T extends { id: string; start: number; end: number }>(items: T[]): Array<{ id: string; lane: number; totalLanes: number }> {
  if (items.length === 0) return []

  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end)
  const lanes: Array<{ lastEnd: number; items: string[] }> = []
  const itemLaneMap = new Map<string, number>()

  for (const item of sorted) {
    let assigned = -1
    for (let i = 0; i < lanes.length; i++) {
      // half-open: item.start >= lane.lastEnd means no overlap
      if (item.start >= lanes[i].lastEnd) {
        assigned = i
        break
      }
    }
    if (assigned === -1) {
      lanes.push({ lastEnd: item.end, items: [item.id] })
      assigned = lanes.length - 1
    } else {
      lanes[assigned].lastEnd = item.end
      lanes[assigned].items.push(item.id)
    }
    itemLaneMap.set(item.id, assigned)
  }

  // Compute totalLanes per "cluster" of overlapping items
  // Two items are in the same cluster if they are transitively overlapping.
  const visited = new Set<string>()
  const result = new Map<string, { lane: number; totalLanes: number }>()

  for (const item of sorted) {
    if (visited.has(item.id)) continue
    // BFS to find the cluster
    const cluster: string[] = []
    const queue = [item.id]
    while (queue.length > 0) {
      const id = queue.shift()!
      if (visited.has(id)) continue
      visited.add(id)
      cluster.push(id)
      const current = sorted.find(s => s.id === id)!
      for (const other of sorted) {
        if (visited.has(other.id)) continue
        if (current.start < other.end && current.end > other.start) {
          queue.push(other.id)
        }
      }
    }
    const maxLane = Math.max(...cluster.map(id => itemLaneMap.get(id)!))
    const totalLanes = maxLane + 1
    for (const id of cluster) {
      result.set(id, { lane: itemLaneMap.get(id)!, totalLanes })
    }
  }

  // Preserve original input order
  return items.map(item => ({ id: item.id, lane: result.get(item.id)!.lane, totalLanes: result.get(item.id)!.totalLanes }))
}

// ─── Helper: safe JSON parse ────────────────────────────────────────────────

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}
