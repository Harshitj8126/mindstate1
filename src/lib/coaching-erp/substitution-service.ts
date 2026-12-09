// src/lib/coaching-erp/substitution-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Substitution service: create (manual or from leave), list, complete
// (auto-creates class log for substitute faculty), notify students via
// WhatsApp.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (substitution-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateSubstitutionInput {
  leaveRequestId?: string | null
  originalFacultyId: string
  substituteFacultyId: string
  timetableSlotId?: string | null
  batchId: string
  subject: string
  date: string | Date
  reason?: string | null
}

export interface ListSubstitutionFilter {
  batchId?: string
  originalFacultyId?: string
  substituteFacultyId?: string
  status?: string
  fromDate?: string | Date
  toDate?: string | Date
  limit?: number
  offset?: number
}

// ─── createSubstitution ─────────────────────────────────────────────────────
export async function createSubstitution(tenantId: string, input: CreateSubstitutionInput) {
  // Verify both faculties
  const [original, substitute, batch] = await Promise.all([
    db.coachFaculty.findFirst({ where: { id: input.originalFacultyId, tenantId }, select: { id: true, name: true, isActive: true } }),
    db.coachFaculty.findFirst({ where: { id: input.substituteFacultyId, tenantId }, select: { id: true, name: true, isActive: true } }),
    db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } }),
  ])
  if (!original) throw new Error("Original faculty not found in this tenant")
  if (!substitute) throw new Error("Substitute faculty not found in this tenant")
  if (!batch) throw new Error("Batch not found in this tenant")
  if (!substitute.isActive) throw new Error("Substitute faculty is not active")

  if (input.leaveRequestId) {
    const leave = await db.coachLeaveRequest.findFirst({ where: { id: input.leaveRequestId, tenantId }, select: { id: true, status: true } })
    if (!leave) throw new Error("Leave request not found in this tenant")
  }

  if (input.timetableSlotId) {
    const slot = await db.coachTimetableSlot.findFirst({ where: { id: input.timetableSlotId, tenantId }, select: { id: true } })
    if (!slot) throw new Error("Timetable slot not found in this tenant")
  }

  const date = input.date instanceof Date ? input.date : new Date(input.date)

  const substitution = await db.coachSubstitution.create({
    data: {
      tenantId,
      leaveRequestId: input.leaveRequestId ?? null,
      originalFacultyId: input.originalFacultyId,
      substituteFacultyId: input.substituteFacultyId,
      timetableSlotId: input.timetableSlotId ?? null,
      batchId: input.batchId,
      subject: input.subject,
      date,
      reason: input.reason ?? null,
      status: "scheduled",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_substitution_created",
    properties: {
      substitutionId: substitution.id,
      originalFacultyId: input.originalFacultyId,
      substituteFacultyId: input.substituteFacultyId,
      batchId: input.batchId,
      date: date.toISOString().split("T")[0],
    },
  })

  // Best-effort notify students via WhatsApp
  try {
    await notifyStudentsOfSubstitute(tenantId, substitution.id)
  } catch (e) {
    console.error("[substitution-service] notifyStudents failed:", e)
  }

  return substitution
}

// ─── listSubstitutions ──────────────────────────────────────────────────────
export async function listSubstitutions(tenantId: string, filter: ListSubstitutionFilter = {}) {
  const where: any = { tenantId }
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.originalFacultyId) where.originalFacultyId = filter.originalFacultyId
  if (filter.substituteFacultyId) where.substituteFacultyId = filter.substituteFacultyId
  if (filter.status) where.status = filter.status
  if (filter.fromDate || filter.toDate) {
    where.date = {}
    if (filter.fromDate) where.date.gte = filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate)
    if (filter.toDate) where.date.lte = filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate)
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachSubstitution.findMany({
      where,
      include: {
        originalFaculty: { select: { id: true, name: true } },
        substituteFaculty: { select: { id: true, name: true, phone: true } },
      },
      orderBy: { date: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachSubstitution.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── completeSubstitution ────────────────────────────────────────────────────
// Mark scheduled → completed. Auto-create a CoachFacultyClassLog for the
// substitute faculty (counts towards their payout).
export async function completeSubstitution(tenantId: string, substitutionId: string) {
  const sub = await db.coachSubstitution.findFirst({
    where: { id: substitutionId, tenantId },
    include: { substituteFaculty: { select: { id: true, name: true, isActive: true } } },
  })
  if (!sub) throw new Error("Substitution not found")
  if (sub.status !== "scheduled") throw new Error(`Cannot complete substitution in status "${sub.status}" — only scheduled can be completed`)
  if (!sub.substituteFaculty?.isActive) throw new Error("Substitute faculty is no longer active")

  const result = await db.$transaction(async (tx) => {
    // Auto-create class log for substitute faculty
    const classLog = await tx.coachFacultyClassLog.create({
      data: {
        tenantId,
        facultyId: sub.substituteFacultyId,
        batchId: sub.batchId,
        subject: sub.subject,
        topic: `Substituted for ${sub.originalFacultyId} on ${sub.date.toISOString().split("T")[0]}`,
        date: sub.date,
        durationMinutes: 60,
        timetableSlotId: sub.timetableSlotId ?? null,
      },
    })
    // Increment substitute faculty's classesTaken
    await tx.coachFaculty.update({
      where: { id: sub.substituteFacultyId },
      data: { classesTaken: { increment: 1 } },
    })
    // Mark substitution completed
    const updated = await tx.coachSubstitution.update({
      where: { id: substitutionId },
      data: { status: "completed" },
    })
    return { classLog, updated }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_substitution_completed",
    properties: {
      substitutionId,
      classLogId: result.classLog.id,
      substituteFacultyId: sub.substituteFacultyId,
    },
  })

  return result
}

// ─── notifyStudentsOfSubstitute ─────────────────────────────────────────────
// Calls whatsapp-flows.sendSubstituteNotification (best-effort, never throws).
export async function notifyStudentsOfSubstitute(tenantId: string, substitutionId: string) {
  const sub = await db.coachSubstitution.findFirst({
    where: { id: substitutionId, tenantId },
    include: {
      originalFaculty: { select: { name: true } },
      substituteFaculty: { select: { name: true } },
    },
  })
  if (!sub) throw new Error("Substitution not found")

  // Dynamic import to avoid circular dependency (whatsapp-flows imports this module indirectly)
  const { sendSubstituteNotification } = await import("./whatsapp-flows")
  return sendSubstituteNotification(
    tenantId,
    sub.batchId,
    sub.originalFaculty?.name || "Faculty",
    sub.substituteFaculty?.name || "Substitute",
    sub.date,
  )
}
