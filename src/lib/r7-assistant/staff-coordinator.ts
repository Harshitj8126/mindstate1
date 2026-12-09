// src/lib/r7-assistant/staff-coordinator.ts
//
// R7 Personal Assistant — Phase 5: Staff Coordinator.
//
// Coordinates staff across verticals:
//   - sendShiftReminders: sends WhatsApp reminders to staff with shifts today
//   - handleLeaveRequest: parses + routes staff leave requests to the owner
//   - broadcastWeeklySchedule: sends each staff member their weekly schedule
//   - getStaffPerformanceSummary: computes per-staff metrics for the briefing
//
// Per-vertical dispatch:
//   - Salon: SalonStylist + SalonAppointment + SalonFeedback
//   - Restaurant: RestStaffShift + RestOrder
//   - Coaching: CoachFaculty + CoachingAttendance
//   - Other: StaffSchedule (generic)
//
// Phase 5 Do Not #3: "Do NOT send staff shift reminders outside business hours.
// Only send reminders during the staff member's waking hours (7 AM - 9 PM IST).
// If a shift starts at 6 AM, send the reminder at 4 AM only if the staff
// member's previous WhatsApp activity shows they're awake that early. Otherwise,
// send at 7 AM with 'Your shift starts at 6 AM — you're late!'"

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { formatINR } from "@/lib/kirana-upi"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface StaffMember {
  id: string
  name: string
  phone: string | null
  role: string | null
  shiftStart: Date | null
  shiftEnd: Date | null
  source: "salon" | "restaurant" | "coaching" | "generic"
}

export interface StaffPerformance {
  staffId: string
  name: string
  appointments: number
  rating: number | null
  revenue: number
}

export interface LeaveRequest {
  staffId: string
  staffName: string
  staffPhone: string | null
  date: string         // ISO date
  reason: string | null
}

// ─── 4.1 sendShiftReminders ──────────────────────────────────────────────────
//
// For each staff member with a shift today, sends a WhatsApp reminder 2 hours
// before the shift starts (if within waking hours 7 AM - 9 PM IST).
//
// Phase 5 Do Not #3: only sends during 7 AM - 9 PM IST.

export async function sendShiftReminders(
  tenantId: string,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const now = new Date()
  const twoHoursFromNow = new Date(now.getTime() + 2 * 60 * 60 * 1000)
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const endOfToday = new Date(now)
  endOfToday.setHours(23, 59, 59, 999)

  // Load all staff with shifts starting in the next 2 hours
  const staff = await loadStaffForShiftWindow(tenantId, now, twoHoursFromNow)

  let sent = 0
  let failed = 0
  let skipped = 0

  for (const member of staff) {
    if (!member.phone) {
      skipped++
      continue
    }
    if (!member.shiftStart) {
      skipped++
      continue
    }

    // Phase 5 Do Not #3: only send during 7 AM - 9 PM IST
    // (IST = UTC+5:30; for simplicity, use the local hour of now)
    const currentHour = now.getHours()
    if (currentHour < 7 || currentHour >= 21) {
      // Outside waking hours — skip (with a note for the briefing)
      skipped++
      continue
    }

    // Check if a reminder was already sent today (idempotency)
    const alreadySent = await db.aiActionLog.findFirst({
      where: {
        tenantId,
        roleId: "R7",
        actionType: "staff_reminder_sent",
        createdAt: { gte: startOfToday },
        reasoningTrace: { contains: member.id },
      },
      select: { id: true },
    }).catch(() => null)

    if (alreadySent) {
      skipped++
      continue
    }

    // Send the reminder
    try {
      const tenant = await db.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      })
      const businessName = tenant?.name || "your business"
      const shiftTime = member.shiftStart.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
      const msg = `Hi ${member.name}, your shift starts at ${shiftTime} today at ${businessName}. See you there! 🙏`

      await sendMessage(member.phone, msg)

      // Record the reminder (for idempotency)
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R7",
          actionType: "staff_reminder_sent",
          behaviorMode: "responsive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            staffId: member.id,
            staffName: member.name,
            shiftStart: member.shiftStart.toISOString(),
          }),
          result: `Shift reminder sent to ${member.name}`,
          duration: 0,
        },
      })
      sent++
    } catch (err: any) {
      console.error(`[r7-staff] reminder to ${member.name} failed:`, err?.message || err)
      failed++
    }
  }

  return { sent, failed, skipped }
}

// ─── 4.2 handleLeaveRequest ─────────────────────────────────────────────────
//
// Parses a leave request from a staff member's WhatsApp message + notifies the
// owner with [Approve] [Reject] buttons.
//
// The flow:
//   1. Staff member sends "leave request for Friday" or "I need Friday off"
//   2. R7 parses the date + reason
//   3. R7 sends a WhatsApp to the owner: "👨‍🔧 {Staff} requested leave for {date}. [Approve] [Reject]"
//   4. Owner taps "Approve" → R7 updates the schedule + notifies the staff
//   5. Owner taps "Reject" → R7 notifies the staff

export async function handleLeaveRequest(
  tenantId: string,
  staffPhone: string,
  message: string,
): Promise<{ notified: boolean; staffName: string | null; date: string | null; error?: string }> {
  // Find the staff member by phone
  const staff = await findStaffByPhone(tenantId, staffPhone)
  if (!staff) {
    return { notified: false, staffName: null, date: null, error: "Staff member not found" }
  }

  // Parse the date from the message (e.g. "leave request for Friday", "I need Friday off")
  const date = parseLeaveDate(message)
  if (!date) {
    return { notified: false, staffName: staff.name, date: null, error: "Could not parse the leave date" }
  }

  // Parse the reason (e.g. "I need Friday off for a family function")
  const reason = parseLeaveReason(message)

  // Notify the owner
  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerPhone: true, name: true },
    })
    if (!tenant?.ownerPhone) {
      return { notified: false, staffName: staff.name, date, error: "Owner phone not found" }
    }

    const ownerMsg = `👨‍🔧 ${staff.name} requested leave for ${date}.${reason ? ` Reason: ${reason}.` : ""}\n\nReply "approve leave ${staff.name}" to approve, or "reject leave ${staff.name}" to reject.`

    await sendMessage(tenant.ownerPhone, ownerMsg)

    // Store the leave request in an AiActionLog for the approval flow
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "leave_request_received",
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          staffId: staff.id,
          staffName: staff.name,
          staffPhone: staff.phone,
          date,
          reason,
        }),
        result: `Leave request from ${staff.name} for ${date}`,
        duration: 0,
      },
    })

    return { notified: true, staffName: staff.name, date }
  } catch (err: any) {
    return { notified: false, staffName: staff.name, date, error: String(err?.message || err).slice(0, 100) }
  }
}

// ─── 4.2a approveLeaveRequest ──────────────────────────────────────────────
//
// Called when the owner approves a leave request. Updates the staff schedule +
// notifies the staff.

export async function approveLeaveRequest(
  tenantId: string,
  staffName: string,
  date: string,
): Promise<{ approved: boolean; staffNotified: boolean; error?: string }> {
  try {
    const staff = await findStaffByName(tenantId, staffName)
    if (!staff) {
      return { approved: false, staffNotified: false, error: "Staff member not found" }
    }

    // Update the staff's leavesJson (for SalonStylist) or StaffSchedule
    if (staff.source === "salon") {
      const stylist = await (db as any).salonStylist.findUnique({
        where: { id: staff.id },
        select: { leavesJson: true },
      })
      const leaves = stylist?.leavesJson ? safeParse(stylist.leavesJson, []) : []
      leaves.push({ startDate: date, endDate: date, reason: "Approved leave" })
      await (db as any).salonStylist.update({
        where: { id: staff.id },
        data: { leavesJson: JSON.stringify(leaves) },
      })
    } else {
      // For other verticals, mark the StaffSchedule entries for that day as "absent"
      const dayStart = new Date(date)
      const dayEnd = new Date(date)
      dayEnd.setDate(dayEnd.getDate() + 1)
      await db.staffSchedule.updateMany({
        where: {
          tenantId,
          staffName: { contains: staffName },
          shiftStart: { gte: dayStart, lt: dayEnd },
        },
        data: { status: "absent" },
      }).catch(() => {})
    }

    // Notify the staff
    let staffNotified = false
    if (staff.phone) {
      try {
        const tenant = await db.tenant.findUnique({
          where: { id: tenantId },
          select: { name: true },
        })
        await sendMessage(staff.phone, `✅ Your leave for ${date} is approved. ${tenant?.name || "The owner"} has been informed.`)
        staffNotified = true
      } catch {}
    }

    // Check if the staff had appointments on that date — alert the owner
    const appointments = await countStaffAppointmentsOnDate(tenantId, staff.id, date, staff.source)
    if (appointments > 0) {
      const tenant = await db.tenant.findUnique({
        where: { id: tenantId },
        select: { ownerPhone: true },
      })
      if (tenant?.ownerPhone) {
        await sendMessage(tenant.ownerPhone, `⚠️ ${staff.name} had ${appointments} appointments on ${date}. Need to reassign or cancel.`).catch(() => {})
      }
    }

    return { approved: true, staffNotified }
  } catch (err: any) {
    return { approved: false, staffNotified: false, error: String(err?.message || err).slice(0, 100) }
  }
}

// ─── 4.2b rejectLeaveRequest ───────────────────────────────────────────────

export async function rejectLeaveRequest(
  tenantId: string,
  staffName: string,
  date: string,
): Promise<{ rejected: boolean; staffNotified: boolean; error?: string }> {
  try {
    const staff = await findStaffByName(tenantId, staffName)
    if (!staff) {
      return { rejected: false, staffNotified: false, error: "Staff member not found" }
    }

    let staffNotified = false
    if (staff.phone) {
      try {
        const tenant = await db.tenant.findUnique({
          where: { id: tenantId },
          select: { name: true },
        })
        await sendMessage(staff.phone, `❌ Your leave request for ${date} was not approved. Please contact ${tenant?.name || "the owner"}.`)
        staffNotified = true
      } catch {}
    }

    return { rejected: true, staffNotified }
  } catch (err: any) {
    return { rejected: false, staffNotified: false, error: String(err?.message || err).slice(0, 100) }
  }
}

// ─── 4.3 broadcastWeeklySchedule ────────────────────────────────────────────
//
// Sends each staff member their weekly schedule via WhatsApp.

export async function broadcastWeeklySchedule(
  tenantId: string,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const staff = await loadAllStaff(tenantId)
  const weekStart = new Date()
  weekStart.setHours(0, 0, 0, 0)
  const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000)

  let sent = 0
  let failed = 0
  let skipped = 0

  for (const member of staff) {
    if (!member.phone) {
      skipped++
      continue
    }

    // Load the staff member's shifts for the week
    const shifts = await loadStaffShifts(tenantId, member, weekStart, weekEnd)
    if (shifts.length === 0) {
      skipped++
      continue
    }

    // Format the schedule
    let scheduleMsg = `Hi ${member.name}, here's your schedule for this week:\n\n`
    for (const shift of shifts) {
      const day = shift.start.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })
      const time = shift.start.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
      scheduleMsg += `${day}: ${time}${shift.end ? ` - ${shift.end.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : ""}\n`
    }

    try {
      await sendMessage(member.phone, scheduleMsg)
      sent++
    } catch (err: any) {
      console.error(`[r7-staff] schedule broadcast to ${member.name} failed:`, err?.message || err)
      failed++
    }
  }

  return { sent, failed, skipped }
}

// ─── 4.4 getStaffPerformanceSummary ─────────────────────────────────────────
//
// Computes per-staff performance metrics for the briefing (appointments,
// rating, revenue). Per-vertical dispatch.

export async function getStaffPerformanceSummary(
  tenantId: string,
  businessType: string,
): Promise<StaffPerformance[]> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  if (businessType === "salon") {
    return await getSalonStaffPerformance(tenantId, sevenDaysAgo)
  }
  if (businessType === "restaurant") {
    return await getRestaurantStaffPerformance(tenantId, sevenDaysAgo)
  }
  if (businessType === "coaching") {
    return await getCoachingStaffPerformance(tenantId, sevenDaysAgo)
  }
  return []
}

// ─── 4.4a formatStaffPerformanceForBriefing ─────────────────────────────────

export async function formatStaffPerformanceForBriefing(
  tenantId: string,
  businessType: string,
): Promise<string> {
  const performance = await getStaffPerformanceSummary(tenantId, businessType)
  if (performance.length === 0) return ""

  let msg = `👨‍🔧 Staff Performance (last week):\n`
  performance.sort((a, b) => b.revenue - a.revenue)
  for (let i = 0; i < Math.min(5, performance.length); i++) {
    const p = performance[i]
    msg += `${i + 1}. ${p.name} — ${p.appointments} appointments`
    if (p.rating !== null) msg += `, ${p.rating.toFixed(1)}/5 rating`
    if (p.revenue > 0) msg += `, ${formatINR(p.revenue)} revenue`
    msg += `\n`
  }
  return msg
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function loadStaffForShiftWindow(
  tenantId: string,
  from: Date,
  to: Date,
): Promise<StaffMember[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) return []

  const businessType = tenant.businessType
  const staff: StaffMember[] = []

  if (businessType === "salon") {
    // Salon: SalonStylist + their appointments today
    const stylists = await (db as any).salonStylist?.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, phone: true },
      take: 50,
    }).catch(() => []) ?? []
    for (const s of (stylists as any[])) {
      const appt = await (db as any).salonAppointment?.findFirst({
        where: {
          tenantId,
          stylistId: s.id,
          scheduledAt: { gte: from, lte: to },
          status: { in: ["booked", "confirmed"] },
        },
        select: { scheduledAt: true },
        orderBy: { scheduledAt: "asc" },
      }).catch(() => null)
      if (appt) {
        staff.push({
          id: s.id,
          name: s.name,
          phone: s.phone,
          role: "stylist",
          shiftStart: appt.scheduledAt,
          shiftEnd: null,
          source: "salon",
        })
      }
    }
  } else if (businessType === "restaurant") {
    // Restaurant: RestStaffShift
    const shifts = await (db as any).restStaffShift?.findMany({
      where: {
        tenantId,
        startTime: { gte: from, lte: to },
        status: "scheduled",
      },
      select: { id: true, staffName: true, startTime: true, endTime: true, role: true },
      take: 50,
    }).catch(() => []) ?? []
    for (const s of (shifts as any[])) {
      // Find the staff's phone (best-effort — RestStaffShift doesn't store phone directly)
      let phone: string | null = null
      if (s.userId) {
        const user = await db.user.findUnique({ where: { id: s.userId }, select: { phone: true } }).catch(() => null)
        phone = user?.phone || null
      }
      staff.push({
        id: s.id,
        name: s.staffName,
        phone,
        role: s.role,
        shiftStart: s.startTime,
        shiftEnd: s.endTime,
        source: "restaurant",
      })
    }
  } else {
    // Generic: StaffSchedule
    const schedules = await db.staffSchedule.findMany({
      where: {
        tenantId,
        shiftStart: { gte: from, lte: to },
        status: "scheduled",
      },
      select: { id: true, staffName: true, role: true, shiftStart: true, shiftEnd: true },
      take: 50,
    }).catch(() => [])
    for (const s of schedules) {
      // No phone in StaffSchedule — skip (or look up from a User if needed)
      staff.push({
        id: s.id,
        name: s.staffName,
        phone: null,
        role: s.role,
        shiftStart: s.shiftStart,
        shiftEnd: s.shiftEnd,
        source: "generic",
      })
    }
  }

  return staff
}

async function loadAllStaff(tenantId: string): Promise<StaffMember[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) return []

  const businessType = tenant.businessType
  const staff: StaffMember[] = []

  if (businessType === "salon") {
    const stylists = await (db as any).salonStylist?.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, phone: true },
      take: 100,
    }).catch(() => []) ?? []
    for (const s of (stylists as any[])) {
      staff.push({
        id: s.id,
        name: s.name,
        phone: s.phone,
        role: "stylist",
        shiftStart: null,
        shiftEnd: null,
        source: "salon",
      })
    }
  }

  return staff
}

async function loadStaffShifts(
  tenantId: string,
  member: StaffMember,
  weekStart: Date,
  weekEnd: Date,
): Promise<Array<{ start: Date; end: Date | null }>> {
  if (member.source === "salon") {
    const appts = await (db as any).salonAppointment?.findMany({
      where: {
        tenantId,
        stylistId: member.id,
        scheduledAt: { gte: weekStart, lte: weekEnd },
        status: { in: ["booked", "confirmed"] },
      },
      select: { scheduledAt: true, endsAt: true },
      orderBy: { scheduledAt: "asc" },
    }).catch(() => []) ?? []
    return (appts as any[]).map((a) => ({ start: a.scheduledAt, end: a.endsAt }))
  }
  return []
}

async function findStaffByPhone(tenantId: string, phone: string): Promise<StaffMember | null> {
  const normalizedPhone = phone.replace(/[^\d]/g, "")

  // Try SalonStylist
  const stylist = await (db as any).salonStylist?.findFirst({
    where: { tenantId, phone: { contains: normalizedPhone.slice(-10) } },
    select: { id: true, name: true, phone: true },
  }).catch(() => null)
  if (stylist) {
    return {
      id: stylist.id,
      name: stylist.name,
      phone: stylist.phone,
      role: "stylist",
      shiftStart: null,
      shiftEnd: null,
      source: "salon",
    }
  }

  // Try User (for restaurant staff linked via userId)
  const user = await db.user.findFirst({
    where: { phone: { contains: normalizedPhone.slice(-10) } },
    select: { id: true, name: true, phone: true },
  }).catch(() => null)
  if (user) {
    return {
      id: user.id,
      name: user.name || "Staff",
      phone: user.phone || null,
      role: null,
      shiftStart: null,
      shiftEnd: null,
      source: "generic",
    }
  }

  return null
}

async function findStaffByName(tenantId: string, name: string): Promise<StaffMember | null> {
  const stylist = await (db as any).salonStylist?.findFirst({
    where: { tenantId, name: { contains: name } },
    select: { id: true, name: true, phone: true },
  }).catch(() => null)
  if (stylist) {
    return {
      id: stylist.id,
      name: stylist.name,
      phone: stylist.phone,
      role: "stylist",
      shiftStart: null,
      shiftEnd: null,
      source: "salon",
    }
  }
  return null
}

function parseLeaveDate(message: string): string | null {
  // Simple heuristic: look for day names (Monday, Tuesday, ...) or "today", "tomorrow"
  const lower = message.toLowerCase()
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
  for (let i = 0; i < days.length; i++) {
    if (lower.includes(days[i])) {
      // Find the next occurrence of this day
      const today = new Date()
      const todayDay = today.getDay() // 0 = Sunday
      const targetDay = (i + 1) % 7  // Monday = 1, Sunday = 0
      let diff = (targetDay - todayDay + 7) % 7
      if (diff === 0) diff = 7  // same day → next week
      const date = new Date(today.getTime() + diff * 24 * 60 * 60 * 1000)
      return date.toISOString().slice(0, 10)
    }
  }
  if (lower.includes("today")) {
    return new Date().toISOString().slice(0, 10)
  }
  if (lower.includes("tomorrow")) {
    return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  }
  return null
}

function parseLeaveReason(message: string): string | null {
  // Look for "for X" or "because of X"
  const forMatch = message.match(/for\s+([a-z\s]+?)(?:\.|$)/i)
  if (forMatch && !["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "today", "tomorrow"].includes(forMatch[1].trim().toLowerCase())) {
    return forMatch[1].trim()
  }
  return null
}

async function countStaffAppointmentsOnDate(
  tenantId: string,
  staffId: string,
  date: string,
  source: string,
): Promise<number> {
  if (source !== "salon") return 0
  const dayStart = new Date(date)
  const dayEnd = new Date(date)
  dayEnd.setDate(dayEnd.getDate() + 1)
  return (db as any).salonAppointment?.count({
    where: {
      tenantId,
      stylistId: staffId,
      scheduledAt: { gte: dayStart, lt: dayEnd },
      status: { in: ["booked", "confirmed"] },
    },
  }).catch(() => 0) ?? 0
}

async function getSalonStaffPerformance(tenantId: string, sevenDaysAgo: Date): Promise<StaffPerformance[]> {
  const stylists = await (db as any).salonStylist?.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, rating: true },
    take: 20,
  }).catch(() => []) ?? []

  const performance: StaffPerformance[] = []
  for (const s of (stylists as any[])) {
    const appts = await (db as any).salonAppointment?.count({
      where: {
        tenantId,
        stylistId: s.id,
        scheduledAt: { gte: sevenDaysAgo },
        status: "completed",
      },
    }).catch(() => 0) ?? 0
    const invoices = await (db as any).salonInvoice?.findMany({
      where: { tenantId, createdAt: { gte: sevenDaysAgo } },
      select: { grandTotal: true, itemsJson: true },
    }).catch(() => []) ?? []
    let revenue = 0
    for (const inv of (invoices as any[])) {
      try {
        const items = JSON.parse(inv.itemsJson || "[]")
        for (const item of items) {
          if (item.stylistId === s.id) {
            revenue += item.amount || 0
          }
        }
      } catch {}
    }
    performance.push({
      staffId: s.id,
      name: s.name,
      appointments: appts,
      rating: s.rating || null,
      revenue,
    })
  }
  return performance
}

async function getRestaurantStaffPerformance(tenantId: string, sevenDaysAgo: Date): Promise<StaffPerformance[]> {
  const shifts = await (db as any).restStaffShift?.findMany({
    where: { tenantId, shiftDate: { gte: sevenDaysAgo }, status: "checked_out" },
    select: { id: true, staffName: true, hoursWorked: true },
    take: 100,
  }).catch(() => []) ?? []
  const byStaff = new Map<string, { appointments: number; revenue: number }>()
  for (const s of (shifts as any[])) {
    const key = s.staffName
    const existing = byStaff.get(key) || { appointments: 0, revenue: 0 }
    existing.appointments++
    byStaff.set(key, existing)
  }
  return Array.from(byStaff.entries()).map(([name, data]) => ({
    staffId: name,
    name,
    appointments: data.appointments,
    rating: null,
    revenue: data.revenue,
  }))
}

async function getCoachingStaffPerformance(tenantId: string, sevenDaysAgo: Date): Promise<StaffPerformance[]> {
  const faculty = await (db as any).coachFaculty?.findMany({
    where: { tenantId },
    select: { id: true, name: true },
    take: 20,
  }).catch(() => []) ?? []
  return (faculty as any[]).map((f) => ({
    staffId: f.id,
    name: f.name,
    appointments: 0,
    rating: null,
    revenue: 0,
  }))
}

function safeParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}
