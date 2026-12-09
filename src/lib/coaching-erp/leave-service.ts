// src/lib/coaching-erp/leave-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Leave service: request, approve (optionally triggers substitution stubs),
// reject, list.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (leave-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface RequestLeaveInput {
  facultyId: string
  leaveType: string          // casual|sick|earned|unpaid|sabbatical
  fromDate: string | Date
  toDate: string | Date
  reason?: string | null
}

export interface ListLeaveFilter {
  facultyId?: string
  status?: string
  fromDate?: string | Date
  toDate?: string | Date
  limit?: number
  offset?: number
}

// ─── requestLeave ────────────────────────────────────────────────────────────
export async function requestLeave(tenantId: string, input: RequestLeaveInput) {
  const faculty = await db.coachFaculty.findFirst({ where: { id: input.facultyId, tenantId }, select: { id: true, name: true, isActive: true } })
  if (!faculty) throw new Error("Faculty not found in this tenant")

  const fromDate = input.fromDate instanceof Date ? input.fromDate : new Date(input.fromDate)
  fromDate.setUTCHours(0, 0, 0, 0)
  const toDate = input.toDate instanceof Date ? input.toDate : new Date(input.toDate)
  toDate.setUTCHours(23, 59, 59, 999)

  if (toDate < fromDate) throw new Error("toDate must be after fromDate")

  const leave = await db.coachLeaveRequest.create({
    data: {
      tenantId,
      facultyId: input.facultyId,
      leaveType: input.leaveType,
      fromDate,
      toDate,
      reason: input.reason ?? null,
      status: "pending",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_leave_requested",
    properties: { leaveId: leave.id, facultyId: input.facultyId, leaveType: input.leaveType },
  })
  return leave
}

// ─── approveLeave ────────────────────────────────────────────────────────────
// If substituteFacultyId provided, create placeholder CoachSubstitution rows
// for each timetable slot in the leave window (Phase 4 wires AI substitution).
// For Phase 2: stub substitutions with subject="TBD" if no slot info.
export async function approveLeave(tenantId: string, leaveId: string, userId: string, substituteFacultyId?: string) {
  const leave = await db.coachLeaveRequest.findFirst({
    where: { id: leaveId, tenantId },
    include: { faculty: { select: { id: true, name: true, subjectsJson: true, branchId: true } } },
  })
  if (!leave) throw new Error("Leave request not found")
  if (leave.status !== "pending") throw new Error(`Cannot approve leave in status "${leave.status}"`)

  // If substitute provided, verify it exists + is active
  let substitute: { id: string; name: string } | null = null
  if (substituteFacultyId) {
    const sub = await db.coachFaculty.findFirst({ where: { id: substituteFacultyId, tenantId, isActive: true }, select: { id: true, name: true } })
    if (!sub) throw new Error("Substitute faculty not found or inactive")
    substitute = sub
  }

  const updated = await db.coachLeaveRequest.update({
    where: { id: leaveId },
    data: {
      status: "approved",
      approvedBy: userId,
      approvedAt: new Date(),
      substituteFacultyId: substituteFacultyId ?? null,
    },
  })

  // If substitute provided, create placeholder substitutions for each timetable slot
  // in the leave window where the original faculty is scheduled.
  let stubsCreated = 0
  if (substitute) {
    // Find all active timetables for batches this faculty teaches (via batchesJson + all timetables in tenant)
    const slots = await db.coachTimetableSlot.findMany({
      where: {
        tenantId,
        facultyId: leave.facultyId,
        // Slots that fall within the leave window:
        // - recurring slots (dayOfWeek set): match if any date in window has that dayOfWeek
        // - one-off slots (specificDate set): match if specificDate is within window
        OR: [
          { specificDate: { gte: leave.fromDate, lte: leave.toDate } },
        ],
      },
    })

    // For recurring slots (dayOfWeek set, no specificDate), check if any date
    // in the leave window matches the dayOfWeek — if so, create a stub
    // substitution for the first matching date.
    const windowDays: Date[] = []
    const cursor = new Date(leave.fromDate)
    while (cursor <= leave.toDate) {
      windowDays.push(new Date(cursor))
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }

    const subjectsParsed: string[] = JSON.parse(leave.faculty.subjectsJson || "[]")
    const defaultSubject = subjectsParsed[0] || "TBD"

    for (const slot of slots) {
      // For one-off slots, slot.specificDate is the date
      // For recurring slots, find the first date in window with matching dayOfWeek
      let slotDate: Date | null = null
      if (slot.specificDate) {
        slotDate = slot.specificDate
      } else if (slot.dayOfWeek !== null && slot.dayOfWeek !== undefined) {
        slotDate = windowDays.find((d) => d.getUTCDay() === slot.dayOfWeek) || null
      }
      if (!slotDate) continue

      await db.coachSubstitution.create({
        data: {
          tenantId,
          leaveRequestId: leaveId,
          originalFacultyId: leave.facultyId,
          substituteFacultyId: substitute!.id,
          timetableSlotId: slot.id,
          batchId: slot.batchId,
          subject: slot.subject || defaultSubject,
          date: slotDate,
          reason: `Substituting for ${leave.faculty.name} on leave (${leave.leaveType})`,
          status: "scheduled",
        },
      })
      stubsCreated++
    }
  }

  await logEvent({
    tenantId,
    eventType: "coaching_leave_approved",
    properties: {
      leaveId,
      approvedBy: userId,
      substituteFacultyId: substituteFacultyId || null,
      stubsCreated,
    },
  })

  return { leave: updated, stubsCreated }
}

// ─── rejectLeave ────────────────────────────────────────────────────────────
export async function rejectLeave(tenantId: string, leaveId: string, userId: string) {
  const leave = await db.coachLeaveRequest.findFirst({ where: { id: leaveId, tenantId }, select: { id: true, status: true } })
  if (!leave) throw new Error("Leave request not found")
  if (leave.status !== "pending") throw new Error(`Cannot reject leave in status "${leave.status}"`)

  const updated = await db.coachLeaveRequest.update({
    where: { id: leaveId },
    data: {
      status: "rejected",
      approvedBy: userId,
      approvedAt: new Date(),
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_leave_rejected",
    properties: { leaveId, rejectedBy: userId },
  })
  return updated
}

// ─── listLeaves ──────────────────────────────────────────────────────────────
export async function listLeaves(tenantId: string, filter: ListLeaveFilter = {}) {
  const where: any = { tenantId }
  if (filter.facultyId) where.facultyId = filter.facultyId
  if (filter.status) where.status = filter.status
  if (filter.fromDate || filter.toDate) {
    where.OR = [
      { fromDate: { gte: filter.fromDate instanceof Date ? filter.fromDate : filter.fromDate ? new Date(filter.fromDate) : undefined } },
      { toDate: { lte: filter.toDate instanceof Date ? filter.toDate : filter.toDate ? new Date(filter.toDate) : undefined } },
    ]
    // Simplify: just filter by fromDate overlap
    where.OR = undefined
    if (filter.fromDate) where.fromDate = { gte: filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate) }
    if (filter.toDate) where.toDate = { lte: filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate) }
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachLeaveRequest.findMany({
      where,
      include: {
        faculty: { select: { id: true, name: true, phone: true } },
        substitute: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachLeaveRequest.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getLeave ────────────────────────────────────────────────────────────────
export async function getLeave(tenantId: string, id: string) {
  return db.coachLeaveRequest.findFirst({
    where: { id, tenantId },
    include: {
      faculty: { select: { id: true, name: true, phone: true } },
      substitute: { select: { id: true, name: true } },
      substitutions: { include: { substituteFaculty: { select: { name: true } } } },
    },
  })
}
