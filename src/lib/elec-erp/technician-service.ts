// technician-service.ts — Technician CRUD + availability + ratings + productivity.
//
// Electronics ERP Phase 1.
//
// A technician is an in-house or contractor service engineer. Each technician
// has specialities (mobile, TV, AC, refrigerator, washing machine, laptop),
// zones (areas they serve), and weekly offs. Routing service requests to a
// technician uses findAvailableTechnician, which sorts by speciality match
// × zone match × rating × free slot.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TechnicianInput {
  name: string
  phone: string
  email?: string | null
  specialities: string[]
  zones: string[]
  weeklyOffDays?: string[] // e.g. ["sun", "mon"]
  workingHoursStart?: string // "09:00"
  workingHoursEnd?: string // "18:00"
}

export interface TechnicianListFilter {
  speciality?: string
  zone?: string
  isActive?: boolean
  page: number
  pageSize: number
}

export interface AvailabilityDay {
  date: string // YYYY-MM-DD
  workingHours: { start: string; end: string }
  isOnLeave: boolean
  isWeeklyOff: boolean
  bookedSlots: Array<{ start: string; end: string; type: string; refId: string }>
  freeSlots: Array<{ start: string; end: string }>
}

export interface ProductivityResult {
  jobsCompleted: number
  jobsOpen: number
  avgResponseMins: number
  avgResolutionMins: number
  slaBreachedCount: number
  ratingAvg: number
  ratingCount: number
}

// ─── CRUD ────────────────────────────────────────────────────────────────────

export async function createTechnician(tenantId: string, input: TechnicianInput) {
  return db.elecTechnician.create({
    data: {
      tenantId,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      specialities: JSON.stringify(input.specialities),
      zones: JSON.stringify(input.zones),
      weeklyOffDays: JSON.stringify(input.weeklyOffDays ?? []),
      workingHoursStart: input.workingHoursStart || "09:00",
      workingHoursEnd: input.workingHoursEnd || "18:00",
      rating: 4.0,
      ratingCount: 0,
      totalJobsCompleted: 0,
      totalJobsOpen: 0,
      isActive: true,
    },
  })
}

export async function getTechnicians(
  tenantId: string,
  filter: TechnicianListFilter,
): Promise<{ technicians: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.isActive !== undefined) where.isActive = filter.isActive
  if (filter.speciality) where.specialities = { contains: `"${filter.speciality}"` }
  if (filter.zone) where.zones = { contains: `"${filter.zone}"` }

  const [technicians, total] = await Promise.all([
    db.elecTechnician.findMany({
      where,
      orderBy: { rating: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      select: {
        id: true, name: true, phone: true, email: true, specialities: true,
        zones: true, rating: true, ratingCount: true, totalJobsCompleted: true,
        totalJobsOpen: true, isActive: true,
      },
    }),
    db.elecTechnician.count({ where }),
  ])

  return { technicians, total, page: filter.page, pageSize: filter.pageSize }
}

export async function getTechnician(tenantId: string, technicianId: string) {
  return db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    include: {
      assignments: {
        take: 10,
        orderBy: { assignedAt: "desc" },
        select: {
          id: true, status: true, assignedAt: true, slaBreached: true,
          serviceRequest: { select: { id: true, customerName: true, issueDescription: true } },
        },
      },
      installs: {
        take: 10,
        orderBy: { preferredDate: "desc" },
        select: { id: true, confirmationCode: true, status: true, preferredDate: true },
      },
    },
  })
}

export async function updateTechnician(
  tenantId: string,
  technicianId: string,
  patch: Partial<TechnicianInput> & { isActive?: boolean },
) {
  const existing = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error(`Technician ${technicianId} not found`)

  return db.elecTechnician.update({
    where: { id: technicianId },
    data: {
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.phone ? { phone: patch.phone } : {}),
      ...(patch.email !== undefined ? { email: patch.email } : {}),
      ...(patch.specialities ? { specialities: JSON.stringify(patch.specialities) } : {}),
      ...(patch.zones ? { zones: JSON.stringify(patch.zones) } : {}),
      ...(patch.weeklyOffDays ? { weeklyOffDays: JSON.stringify(patch.weeklyOffDays) } : {}),
      ...(patch.workingHoursStart ? { workingHoursStart: patch.workingHoursStart } : {}),
      ...(patch.workingHoursEnd ? { workingHoursEnd: patch.workingHoursEnd } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
    },
  })
}

/**
 * Deactivate a technician. Refuses if they have open service assignments
 * (status in [assigned, accepted, en_route]) or open install bookings
 * (status in [requested, confirmed, scheduled, in_progress]).
 */
export async function deactivateTechnician(
  tenantId: string,
  technicianId: string,
): Promise<{ deactivated: boolean; openAssignments: number; openInstalls: number; reason?: string }> {
  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    select: { id: true, name: true, isActive: true },
  })
  if (!tech) throw new Error(`Technician ${technicianId} not found`)

  const openAssignments = await db.elecServiceAssignment.count({
    where: {
      tenantId,
      technicianId,
      status: { in: ["assigned", "accepted", "en_route"] },
    },
  })
  const openInstalls = await db.elecInstallBooking.count({
    where: {
      tenantId,
      assignedTechnicianId: technicianId,
      status: { in: ["requested", "confirmed", "scheduled", "in_progress"] },
    },
  })

  if (openAssignments > 0 || openInstalls > 0) {
    return {
      deactivated: false,
      openAssignments,
      openInstalls,
      reason: `Cannot deactivate — ${openAssignments} open assignment(s) + ${openInstalls} open install(s)`,
    }
  }

  await db.elecTechnician.update({
    where: { id: technicianId },
    data: { isActive: false },
  })

  return { deactivated: true, openAssignments: 0, openInstalls: 0 }
}

// ─── Leaves ───────────────────────────────────────────────────────────────────

export async function addLeave(
  tenantId: string,
  technicianId: string,
  input: { date: string; reason: string },
) {
  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    select: { id: true, leavesJson: true },
  })
  if (!tech) throw new Error(`Technician ${technicianId} not found`)

  const leaves = tech.leavesJson ? safeParse(tech.leavesJson, []) : []
  leaves.push({ date: input.date, reason: input.reason, addedAt: new Date().toISOString() })

  return db.elecTechnician.update({
    where: { id: technicianId },
    data: { leavesJson: JSON.stringify(leaves) },
  })
}

// ─── Availability calendar ───────────────────────────────────────────────────

/**
 * Build the availability calendar for a technician across a date range.
 * For each day:
 *   - workingHours = from technician profile
 *   - isOnLeave = leaves array contains the date
 *   - isWeeklyOff = weeklyOffDays contains the day name (lowercased)
 *   - bookedSlots = pulls from ElecServiceAssignment (with scheduled visit) +
 *     ElecInstallBooking (scheduledAt)
 *   - freeSlots = working hours minus bookedSlots (simplified: morning + afternoon
 *     slots, default 2-hour granularity)
 */
export async function getAvailability(
  tenantId: string,
  technicianId: string,
  dateRange: { from: Date; to: Date },
): Promise<AvailabilityDay[]> {
  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    select: {
      id: true, weeklyOffDays: true, workingHoursStart: true, workingHoursEnd: true,
      leavesJson: true,
    },
  })
  if (!tech) throw new Error(`Technician ${technicianId} not found`)

  const weeklyOffDays: string[] = safeParse(tech.weeklyOffDays, [])
  const leaves: Array<{ date: string; reason: string }> = safeParse(tech.leavesJson, [])
  const workingHours = { start: tech.workingHoursStart, end: tech.workingHoursEnd }

  // Fetch all service assignments + installs overlapping the date range.
  const [assignments, installs] = await Promise.all([
    db.elecServiceAssignment.findMany({
      where: {
        tenantId,
        technicianId,
        status: { in: ["assigned", "accepted", "en_route"] },
      },
      include: {
        visit: { select: { scheduledAt: true, completedAt: true, status: true } },
      },
    }),
    db.elecInstallBooking.findMany({
      where: {
        tenantId,
        assignedTechnicianId: technicianId,
        status: { in: ["confirmed", "scheduled", "in_progress"] },
        scheduledAt: { gte: dateRange.from, lte: dateRange.to },
      },
      select: { id: true, scheduledAt: true, preferredSlot: true, status: true },
    }),
  ])

  // Build a per-date booking map.
  const bookingsByDate = new Map<string, Array<{ start: string; end: string; type: string; refId: string }>>()
  const recordBooking = (dateKey: string, slot: string, type: string, refId: string) => {
    const slots = bookingsByDate.get(dateKey) ?? []
    slots.push(parseSlot(slot, type, refId))
    bookingsByDate.set(dateKey, slots)
  }

  for (const a of assignments) {
    if (!a.visit?.scheduledAt) continue
    const dateKey = a.visit.scheduledAt.toISOString().slice(0, 10)
    recordBooking(dateKey, slotFromTime(a.visit.scheduledAt), "service", a.id)
  }
  for (const i of installs) {
    if (!i.scheduledAt) continue
    const dateKey = i.scheduledAt.toISOString().slice(0, 10)
    recordBooking(dateKey, i.preferredSlot || slotFromTime(i.scheduledAt), "install", i.id)
  }

  // Build the calendar.
  const days: AvailabilityDay[] = []
  const cursor = new Date(dateRange.from)
  while (cursor <= dateRange.to) {
    const dateKey = cursor.toISOString().slice(0, 10)
    const dayName = cursor.toLocaleDateString("en-US", { weekday: "short" }).toLowerCase()
    const isWeeklyOff = weeklyOffDays.includes(dayName)
    const isOnLeave = leaves.some((l) => l.date === dateKey)
    const bookedSlots = bookingsByDate.get(dateKey) ?? []

    // Free slots = working hours minus booked slots (simplified: produce AM/PM).
    const freeSlots = computeFreeSlots(workingHours.start, workingHours.end, bookedSlots)

    days.push({
      date: dateKey,
      workingHours,
      isOnLeave,
      isWeeklyOff,
      bookedSlots,
      freeSlots,
    })
    cursor.setDate(cursor.getDate() + 1)
  }

  return days
}

// ─── findAvailableTechnician ──────────────────────────────────────────────────

export async function findAvailableTechnician(
  tenantId: string,
  input: { speciality: string; zone: string; preferredDate: Date; preferredSlot: string },
): Promise<any[]> {
  // Pull all active technicians matching the speciality.
  const techs = await db.elecTechnician.findMany({
    where: {
      tenantId,
      isActive: true,
      specialities: { contains: `"${input.speciality}"` },
    },
    select: {
      id: true, name: true, phone: true, specialities: true, zones: true,
      rating: true, ratingCount: true, totalJobsOpen: true,
    },
  })

  // Score each: +3 zone match, +2 speciality match, +1 per rating star, -0.5 per open job.
  const scored = techs.map((t) => {
    const zones: string[] = safeParse(t.zones, [])
    const specialities: string[] = safeParse(t.specialities, [])
    let score = 0
    if (zones.some((z) => z.toLowerCase() === input.zone.toLowerCase())) score += 3
    if (specialities.some((s) => s.toLowerCase() === input.speciality.toLowerCase())) score += 2
    score += (t.rating || 0) * 1
    score -= (t.totalJobsOpen || 0) * 0.5
    return { ...t, score }
  })

  scored.sort((a, b) => b.score - a.score)
  return scored
}

// ─── Ratings ──────────────────────────────────────────────────────────────────

export async function updateRating(
  tenantId: string,
  technicianId: string,
  newRating: number, // 1-5
) {
  if (newRating < 1 || newRating > 5) {
    throw new Error(`Rating must be 1–5 (got ${newRating})`)
  }
  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    select: { id: true, rating: true, ratingCount: true },
  })
  if (!tech) throw new Error(`Technician ${technicianId} not found`)

  const newCount = (tech.ratingCount || 0) + 1
  const newAvg = ((tech.rating || 0) * (tech.ratingCount || 0) + newRating) / newCount

  return db.elecTechnician.update({
    where: { id: technicianId },
    data: {
      rating: Math.round(newAvg * 100) / 100,
      ratingCount: newCount,
    },
  })
}

// ─── Productivity ──────────────────────────────────────────────────────────────

export async function getTechnicianProductivity(
  tenantId: string,
  technicianId: string,
  dateRange: { from: Date; to: Date },
): Promise<ProductivityResult> {
  const assignments = await db.elecServiceAssignment.findMany({
    where: {
      tenantId,
      technicianId,
      assignedAt: { gte: dateRange.from, lte: dateRange.to },
    },
    include: {
      serviceRequest: { select: { id: true, status: true } },
      visit: { select: { arrivedAt: true, completedAt: true } },
    },
  })

  let jobsCompleted = 0
  let jobsOpen = 0
  let slaBreachedCount = 0
  const responseMinsList: number[] = []
  const resolutionMinsList: number[] = []

  for (const a of assignments) {
    if (a.status === "completed" || a.serviceRequest.status === "completed") {
      jobsCompleted++
    } else if (["assigned", "accepted", "en_route"].includes(a.status)) {
      jobsOpen++
    }
    if (a.slaBreached) slaBreachedCount++

    if (a.visit?.arrivedAt && a.assignedAt) {
      responseMinsList.push((a.visit.arrivedAt.getTime() - a.assignedAt.getTime()) / 60000)
    }
    if (a.visit?.completedAt && a.visit?.arrivedAt) {
      resolutionMinsList.push((a.visit.completedAt.getTime() - a.visit.arrivedAt.getTime()) / 60000)
    }
  }

  const avg = (arr: number[]) =>
    arr.length ? Math.round(arr.reduce((s, n) => s + n, 0) / arr.length) : 0

  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId },
    select: { rating: true, ratingCount: true },
  })

  return {
    jobsCompleted,
    jobsOpen,
    avgResponseMins: avg(responseMinsList),
    avgResolutionMins: avg(resolutionMinsList),
    slaBreachedCount,
    ratingAvg: tech?.rating ?? 0,
    ratingCount: tech?.ratingCount ?? 0,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseSlot(slot: string, type: string, refId: string): {
  start: string; end: string; type: string; refId: string
} {
  // slot format expected: "09:00-11:00" or just "AM" / "PM".
  if (/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(slot)) {
    const [start, end] = slot.split("-")
    return { start, end, type, refId }
  }
  if (slot.toUpperCase() === "AM") return { start: "09:00", end: "12:00", type, refId }
  if (slot.toUpperCase() === "PM") return { start: "13:00", end: "17:00", type, refId }
  // Fallback: assume a 2-hour window starting at the given hour.
  const m = slot.match(/^(\d{1,2}):?(\d{2})?/)
  if (m) {
    const start = `${m[1].padStart(2, "0")}:${m[2] || "00"}`
    const endHour = (parseInt(m[1], 10) + 2) % 24
    const end = `${String(endHour).padStart(2, "0")}:${m[2] || "00"}`
    return { start, end, type, refId }
  }
  return { start: "09:00", end: "11:00", type, refId }
}

function slotFromTime(date: Date): string {
  const h = date.getHours()
  const m = date.getMinutes()
  const end = new Date(date)
  end.setHours(h + 2)
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}-${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`
}

function computeFreeSlots(
  start: string,
  end: string,
  booked: Array<{ start: string; end: string }>,
): Array<{ start: string; end: string }> {
  // Simplified: divide working hours into 2-hour slots, drop any that overlap a booking.
  const slots: Array<{ start: string; end: string }> = []
  const [sh, sm] = start.split(":").map(Number)
  const [eh, em] = end.split(":").map(Number)
  const startMin = sh * 60 + sm
  const endMin = eh * 60 + em
  for (let t = startMin; t + 120 <= endMin; t += 120) {
    const slotStart = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`
    const slotEnd = `${String(Math.floor((t + 120) / 60)).padStart(2, "0")}:${String((t + 120) % 60).padStart(2, "0")}`
    const overlaps = booked.some((b) => timesOverlap(slotStart, slotEnd, b.start, b.end))
    if (!overlaps) slots.push({ start: slotStart, end: slotEnd })
  }
  return slots
}

function timesOverlap(s1: string, e1: string, s2: string, e2: string): boolean {
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number)
    return h * 60 + m
  }
  return toMin(s1) < toMin(e2) && toMin(s2) < toMin(e1)
}
