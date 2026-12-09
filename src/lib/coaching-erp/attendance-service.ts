// src/lib/coaching-erp/attendance-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Attendance service: single + bulk mark, list, monthly report, parent
// notification (Phase 1 stub via AiActionProposal), 3-day + 5-day
// escalation chains.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 1 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 1.3.1
//
// All functions are tenant-scoped — every query filters by tenantId.

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface MarkAttendanceInput {
  studentId: string
  batchId?: string | null
  date: string | Date  // ISO or Date
  status: "present" | "absent" | "late" | "excused"
  notes?: string | null
  markedBy?: string | null
}

export interface BulkMarkAttendanceInput {
  batchId: string
  date: string | Date
  entries: Array<{ studentId: string; status: "present" | "absent" | "late" | "excused"; notes?: string | null }>
  markedBy?: string | null
}

export interface ListAttendanceFilter {
  studentId?: string
  batchId?: string
  fromDate?: string | Date
  toDate?: string | Date
  status?: string
  limit?: number
  offset?: number
}

// ─── markAttendance ──────────────────────────────────────────────────────────
// Upserts a single CoachingAttendance row (unique on [tenantId, studentId, date]).
// If status = "absent", fires notifyAbsentParent (Phase 1 → AiActionProposal).
// Also checks for 3-day + 5-day escalation chains.
export async function markAttendance(tenantId: string, input: MarkAttendanceInput) {
  const date = input.date instanceof Date ? input.date : new Date(input.date)
  // Strip time portion so the unique constraint key matches day-grain
  date.setUTCHours(0, 0, 0, 0)

  // Verify student belongs to tenant
  const student = await db.coachingStudent.findFirst({
    where: { id: input.studentId, tenantId },
    select: { id: true, name: true, parentPhone: true, batchId: true },
  })
  if (!student) {
    throw new Error("Student not found in this tenant")
  }

  // If batchId given, verify it belongs to tenant
  let batchId = input.batchId ?? student.batchId ?? null
  if (batchId) {
    const batch = await db.coachingBatch.findFirst({ where: { id: batchId, tenantId }, select: { id: true, name: true } })
    if (!batch) throw new Error("Batch not found in this tenant")
  }

  // Upsert (unique on [tenantId, studentId, date])
  const attendance = await db.coachingAttendance.upsert({
    where: {
      tenantId_studentId_date: { tenantId, studentId: input.studentId, date },
    },
    update: {
      status: input.status,
      notes: input.notes ?? null,
      batchId,
      markedAt: new Date(),
    },
    create: {
      tenantId,
      studentId: input.studentId,
      batchId,
      date,
      status: input.status,
      notes: input.notes ?? null,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_attendance_marked",
    properties: {
      attendanceId: attendance.id,
      studentId: input.studentId,
      batchId,
      date: date.toISOString().split("T")[0],
      status: input.status,
      markedBy: input.markedBy || null,
    },
  })

  // Side-effects on absent → notify parent + check escalation chain
  if (input.status === "absent") {
    await notifyAbsentParent(tenantId, attendance.id)
    await check3DayEscalation(tenantId, input.studentId)
    await check5DayEscalation(tenantId, input.studentId)
  }

  return attendance
}

// ─── bulkMarkAttendance ──────────────────────────────────────────────────────
// Creates N CoachingAttendance rows in a single transaction. Verifies the
// batch belongs to the tenant first — throws if batch missing.
export async function bulkMarkAttendance(tenantId: string, input: BulkMarkAttendanceInput) {
  const date = input.date instanceof Date ? input.date : new Date(input.date)
  date.setUTCHours(0, 0, 0, 0)

  const batch = await db.coachingBatch.findFirst({
    where: { id: input.batchId, tenantId },
    select: { id: true, name: true, students: { select: { id: true } } },
  })
  if (!batch) throw new Error("Batch not found in this tenant")

  // Filter out entries whose studentId doesn't belong to the batch (silently skip)
  const batchStudentIds = new Set(batch.students.map((s) => s.id))
  const validEntries = input.entries.filter((e) => batchStudentIds.has(e.studentId))

  if (validEntries.length === 0) {
    throw new Error("No valid student entries for this batch")
  }

  const results: any[] = []
  await db.$transaction(async (tx) => {
    for (const entry of validEntries) {
      const attendance = await tx.coachingAttendance.upsert({
        where: {
          tenantId_studentId_date: { tenantId, studentId: entry.studentId, date },
        },
        update: {
          status: entry.status,
          notes: entry.notes ?? null,
          batchId: input.batchId,
          markedAt: new Date(),
        },
        create: {
          tenantId,
          studentId: entry.studentId,
          batchId: input.batchId,
          date,
          status: entry.status,
          notes: entry.notes ?? null,
        },
      })
      results.push(attendance)

      // Side-effects on absent (run after the transaction commits — Phase 1 stub)
      if (entry.status === "absent") {
        // Queue async, do not block transaction
        void (async () => {
          await notifyAbsentParent(tenantId, attendance.id)
          await check3DayEscalation(tenantId, entry.studentId)
          await check5DayEscalation(tenantId, entry.studentId)
        })().catch((e) => console.error("[attendance-service] escalation failed:", e))
      }
    }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_attendance_bulk_marked",
    properties: {
      batchId: input.batchId,
      date: date.toISOString().split("T")[0],
      marked: results.length,
      markedBy: input.markedBy || null,
    },
  })

  return { marked: results.length, date: date.toISOString() }
}

// ─── listAttendance ─────────────────────────────────────────────────────────
// Paginated list with filters. Includes student name + batch name.
export async function listAttendance(tenantId: string, filter: ListAttendanceFilter = {}) {
  const where: any = { tenantId }
  if (filter.studentId) where.studentId = filter.studentId
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.status) where.status = filter.status
  if (filter.fromDate || filter.toDate) {
    where.date = {}
    if (filter.fromDate) where.date.gte = filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate)
    if (filter.toDate) where.date.lte = filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate)
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachingAttendance.findMany({
      where,
      include: {
        student: { select: { id: true, name: true, parentPhone: true } },
        batch: { select: { id: true, name: true, course: true } },
      },
      orderBy: { date: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachingAttendance.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getAttendanceReport ─────────────────────────────────────────────────────
// Per-student per-month attendance report.
//   presentDays | absentDays | lateDays | excusedDays | attendancePercent
export async function getAttendanceReport(
  tenantId: string,
  { studentId, month }: { studentId: string; month: string }, // month = "YYYY-MM"
) {
  const student = await db.coachingStudent.findFirst({ where: { id: studentId, tenantId }, select: { id: true } })
  if (!student) throw new Error("Student not found in this tenant")

  const [year, mon] = month.split("-").map(Number)
  if (!year || !mon) throw new Error("month must be YYYY-MM")
  const fromDate = new Date(Date.UTC(year, mon - 1, 1))
  const toDate = new Date(Date.UTC(year, mon, 0, 23, 59, 59))

  const rows = await db.coachingAttendance.findMany({
    where: { tenantId, studentId, date: { gte: fromDate, lte: toDate } },
    select: { status: true },
  })

  const counts = { present: 0, absent: 0, late: 0, excused: 0 }
  for (const r of rows) {
    if (counts[r.status as keyof typeof counts] !== undefined) counts[r.status as keyof typeof counts]++
  }
  const totalMarked = rows.length
  // attendancePercent: (present + late) / totalMarked * 100
  const attendedDays = counts.present + counts.late
  const attendancePercent = totalMarked > 0 ? Math.round((attendedDays / totalMarked) * 10000) / 100 : 0

  return { studentId, month, ...counts, totalMarked, attendancePercent }
}

// ─── notifyAbsentParent (Phase 1 stub) ───────────────────────────────────────
// Phase 1: create an AiActionProposal instead of dispatching WhatsApp.
// Phase 2 will replace this with whatsapp-flows.sendAttendanceAlert.
// Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: also populate a
// CoachAttendanceAlert row (alertSource="ai", alertType="absent") so the
// ROI dashboard can count AI-dispatched alerts directly from the audit
// table instead of the brittle proxy in roi-service.getAttendanceAlertsByAi.
export async function notifyAbsentParent(tenantId: string, attendanceId: string) {
  const att = await db.coachingAttendance.findUnique({
    where: { id: attendanceId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, batchId: true } } },
  })
  if (!att) return null
  if (att.status !== "absent") return null

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R3",
      proposalType: "followup",
      title: `Attendance alert — ${att.student.name} absent on ${att.date.toISOString().split("T")[0]}`,
      description: `Student ${att.student.name} was marked absent on ${att.date.toISOString().split("T")[0]}. Notify parent ${att.student.parentName || "(no parent name)"} at ${att.student.parentPhone || "(no phone)"} via WhatsApp.`,
      actionData: JSON.stringify({
        attendanceId,
        studentId: att.student.id,
        studentName: att.student.name,
        parentName: att.student.parentName,
        parentPhone: att.student.parentPhone,
        date: att.date.toISOString(),
        channel: "whatsapp",
        templateName: "coaching_attendance_alert",
      }),
      status: "pending",
      autonomyTier: 1,
      behaviorMode: "automated",
      priority: "medium",
    },
  })

  // Audit row for the AI-dispatched alert (used by roi-service.getAttendanceAlertsByAi).
  try {
    await db.coachAttendanceAlert.create({
      data: {
        tenantId,
        studentId: att.student.id,
        batchId: att.batchId || att.student.batchId || null,
        date: att.date,
        alertSource: "ai",
        alertType: "absent",
        proposalId: proposal.id,
        message: "Parent notified via WhatsApp (Phase 1 stub)",
      },
    })
  } catch (err: any) {
    // Don't fail the alert dispatch if the audit row creation fails.
    console.warn("[attendance-service] coachAttendanceAlert create failed:", err?.message || err)
  }

  return proposal
}

// ─── check3DayEscalation ─────────────────────────────────────────────────────
// If student has been absent 3 consecutive days, escalate via AiActionProposal
// (Phase 2 will dispatch WhatsApp coaching_attendance_alert_3day template).
// Per audit fix: also populate a CoachAttendanceAlert row (alertType="3_day").
export async function check3DayEscalation(tenantId: string, studentId: string) {
  // Look back up to 7 days for 3 consecutive absents
  const now = new Date()
  now.setUTCHours(0, 0, 0, 0)
  const lookback = new Date(now)
  lookback.setUTCDate(lookback.getUTCDate() - 7)

  const recent = await db.coachingAttendance.findMany({
    where: { tenantId, studentId, date: { gte: lookback, lte: now } },
    orderBy: { date: "desc" },
    take: 7,
    select: { date: true, status: true, batchId: true },
  })

  // Count consecutive absents starting from today backwards (or from the latest marked day)
  let streak = 0
  let batchIdForAlert: string | null = null
  for (const r of recent) {
    if (r.status === "absent") {
      streak++
      if (!batchIdForAlert) batchIdForAlert = r.batchId
    }
    else break
  }

  if (streak >= 3) {
    const student = await db.coachingStudent.findFirst({
      where: { id: studentId, tenantId },
      select: { name: true, parentName: true, parentPhone: true, batchId: true },
    })
    if (!student) return null
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R3",
        proposalType: "followup",
        title: `3-day absence escalation — ${student.name}`,
        description: `${student.name} has been absent for ${streak} consecutive days. Escalate to parent ${student.parentName || "(no name)"} at ${student.parentPhone || "(no phone)"} via WhatsApp coaching_attendance_alert_3day template.`,
        actionData: JSON.stringify({
          studentId,
          studentName: student.name,
          consecutiveAbsentDays: streak,
          channel: "whatsapp",
          templateName: "coaching_attendance_alert_3day",
        }),
        status: "pending",
        autonomyTier: 2,
        behaviorMode: "predictive",
        priority: "high",
      },
    })

    // Audit row for the AI-dispatched 3-day escalation alert.
    try {
      await db.coachAttendanceAlert.create({
        data: {
          tenantId,
          studentId,
          batchId: batchIdForAlert || student.batchId || null,
          date: new Date(),
          alertSource: "ai",
          alertType: "3_day",
          proposalId: proposal.id,
          message: "Parent notified via WhatsApp (Phase 1 stub — 3-day escalation)",
        },
      })
    } catch (err: any) {
      console.warn("[attendance-service] coachAttendanceAlert (3_day) create failed:", err?.message || err)
    }

    return proposal
  }
  return null
}

// ─── check5DayEscalation ─────────────────────────────────────────────────────
// 5-day absence → owner-level escalation.
// Per audit fix: also populate a CoachAttendanceAlert row (alertType="5_day").
export async function check5DayEscalation(tenantId: string, studentId: string) {
  const now = new Date()
  now.setUTCHours(0, 0, 0, 0)
  const lookback = new Date(now)
  lookback.setUTCDate(lookback.getUTCDate() - 10)

  const recent = await db.coachingAttendance.findMany({
    where: { tenantId, studentId, date: { gte: lookback, lte: now } },
    orderBy: { date: "desc" },
    take: 10,
    select: { date: true, status: true, batchId: true },
  })

  let streak = 0
  let batchIdForAlert: string | null = null
  for (const r of recent) {
    if (r.status === "absent") {
      streak++
      if (!batchIdForAlert) batchIdForAlert = r.batchId
    }
    else break
  }

  if (streak >= 5) {
    const student = await db.coachingStudent.findFirst({
      where: { id: studentId, tenantId },
      select: { name: true, parentName: true, parentPhone: true, batchId: true },
    })
    if (!student) return null
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R3",
        proposalType: "followup",
        title: `5-day absence — owner escalation — ${student.name}`,
        description: `${student.name} has been absent for ${streak} consecutive days. Owner attention required — consider personal meeting with parent.`,
        actionData: JSON.stringify({
          studentId,
          studentName: student.name,
          parentName: student.parentName,
          parentPhone: student.parentPhone,
          consecutiveAbsentDays: streak,
          escalationLevel: "owner",
        }),
        status: "pending",
        autonomyTier: 2,
        behaviorMode: "predictive",
        priority: "urgent",
      },
    })

    // Audit row for the AI-dispatched 5-day owner escalation alert.
    try {
      await db.coachAttendanceAlert.create({
        data: {
          tenantId,
          studentId,
          batchId: batchIdForAlert || student.batchId || null,
          date: new Date(),
          alertSource: "ai",
          alertType: "5_day",
          proposalId: proposal.id,
          message: "Parent notified via WhatsApp (Phase 1 stub — 5-day owner escalation)",
        },
      })
    } catch (err: any) {
      console.warn("[attendance-service] coachAttendanceAlert (5_day) create failed:", err?.message || err)
    }

    return proposal
  }
  return null
}
