// src/lib/coaching-erp/faculty-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Faculty service: CRUD + workload summary + class-log recording.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (faculty-service)
//
// All functions are tenant-scoped — every query filters by tenantId.

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateFacultyInput {
  name: string
  phone: string
  email?: string | null
  subjects: string[]            // ["Physics","Chemistry"]
  batches?: string[] | null     // batchId list
  branchId?: string | null
  joiningDate?: string | Date | null
  employmentType?: string       // full_time|part_time|per_class|visiting
  payoutType?: string            // monthly_salary|per_class|per_batch|per_student
  payoutAmount?: number
  bankAccount?: { accountNumber: string; ifsc: string; accountHolder: string } | null
  panNumber?: string | null
  availability?: any | null
}

export interface ListFacultyFilter {
  branchId?: string
  subject?: string
  isActive?: boolean
  search?: string
  limit?: number
  offset?: number
}

export interface RecordClassLogInput {
  facultyId: string
  batchId: string
  subject: string
  topic?: string | null
  date: string | Date
  durationMinutes?: number
  timetableSlotId?: string | null
}

// ─── createFaculty ───────────────────────────────────────────────────────────
export async function createFaculty(tenantId: string, input: CreateFacultyInput) {
  if (!input.name) throw new Error("Name is required")
  if (!input.phone) throw new Error("Phone is required")
  if (!input.subjects || input.subjects.length === 0) throw new Error("At least one subject is required")

  // Verify branch if given
  if (input.branchId) {
    const branch = await db.coachBranch.findFirst({ where: { id: input.branchId, tenantId }, select: { id: true } })
    if (!branch) throw new Error("Branch not found in this tenant")
  }

  // Verify batches if given
  let batchesJson: string | null = null
  if (input.batches && input.batches.length > 0) {
    const found = await db.coachingBatch.findMany({ where: { id: { in: input.batches }, tenantId }, select: { id: true } })
    if (found.length !== input.batches.length) throw new Error("One or more batches not found in this tenant")
    batchesJson = JSON.stringify(input.batches)
  }

  const faculty = await db.coachFaculty.create({
    data: {
      tenantId,
      branchId: input.branchId ?? null,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      subjectsJson: JSON.stringify(input.subjects),
      batchesJson,
      joiningDate: input.joiningDate ? (input.joiningDate instanceof Date ? input.joiningDate : new Date(input.joiningDate)) : new Date(),
      employmentType: input.employmentType || "full_time",
      payoutType: input.payoutType || "monthly_salary",
      payoutAmount: input.payoutAmount ?? 0,
      bankAccountJson: input.bankAccount ? JSON.stringify(input.bankAccount) : null,
      panNumber: input.panNumber ?? null,
      availabilityJson: input.availability ? JSON.stringify(input.availability) : null,
      isActive: true,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_faculty_created",
    properties: { facultyId: faculty.id, name: input.name, subjects: input.subjects },
  })
  return faculty
}

// ─── listFaculties ──────────────────────────────────────────────────────────
export async function listFaculties(tenantId: string, filter: ListFacultyFilter = {}) {
  const where: any = { tenantId }
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.isActive !== undefined) where.isActive = filter.isActive
  if (filter.subject) where.subjectsJson = { contains: filter.subject }
  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { phone: { contains: filter.search } },
      { email: { contains: filter.search } },
    ]
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachFaculty.findMany({
      where,
      include: { branch: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachFaculty.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getFaculty ─────────────────────────────────────────────────────────────
export async function getFaculty(tenantId: string, id: string) {
  const faculty = await db.coachFaculty.findFirst({
    where: { id, tenantId },
    include: {
      branch: { select: { id: true, name: true } },
      _count: { select: { classLogs: true, payrolls: true, leaveRequests: true } },
    },
  })
  if (!faculty) return null
  return {
    ...faculty,
    subjectsParsed: JSON.parse(faculty.subjectsJson || "[]"),
    batchesParsed: faculty.batchesJson ? JSON.parse(faculty.batchesJson) : [],
    bankAccountParsed: faculty.bankAccountJson ? JSON.parse(faculty.bankAccountJson) : null,
    availabilityParsed: faculty.availabilityJson ? JSON.parse(faculty.availabilityJson) : null,
  }
}

// ─── updateFaculty ─────────────────────────────────────────────────────────
export async function updateFaculty(tenantId: string, id: string, patch: Partial<CreateFacultyInput> & { isActive?: boolean }) {
  const faculty = await db.coachFaculty.findFirst({ where: { id, tenantId } })
  if (!faculty) throw new Error("Faculty not found")

  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.phone !== undefined) data.phone = patch.phone
  if (patch.email !== undefined) data.email = patch.email
  if (patch.branchId !== undefined) data.branchId = patch.branchId
  if (patch.subjects !== undefined) data.subjectsJson = JSON.stringify(patch.subjects)
  if (patch.batches !== undefined) data.batchesJson = patch.batches && patch.batches.length > 0 ? JSON.stringify(patch.batches) : null
  if (patch.employmentType !== undefined) data.employmentType = patch.employmentType
  if (patch.payoutType !== undefined) data.payoutType = patch.payoutType
  if (patch.payoutAmount !== undefined) data.payoutAmount = patch.payoutAmount
  if (patch.bankAccount !== undefined) data.bankAccountJson = patch.bankAccount ? JSON.stringify(patch.bankAccount) : null
  if (patch.panNumber !== undefined) data.panNumber = patch.panNumber
  if (patch.availability !== undefined) data.availabilityJson = patch.availability ? JSON.stringify(patch.availability) : null
  if (patch.isActive !== undefined) data.isActive = patch.isActive

  return db.coachFaculty.update({ where: { id }, data })
}

// ─── deactivateFaculty (soft delete) ─────────────────────────────────────────
export async function deactivateFaculty(tenantId: string, id: string) {
  const faculty = await db.coachFaculty.findFirst({ where: { id, tenantId }, select: { id: true, name: true, isActive: true } })
  if (!faculty) throw new Error("Faculty not found")
  if (!faculty.isActive) throw new Error("Faculty already deactivated")

  const updated = await db.coachFaculty.update({
    where: { id },
    data: { isActive: false, exitDate: new Date() },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_faculty_deactivated",
    properties: { facultyId: id, name: faculty.name },
  })
  return updated
}

// ─── getFacultyWorkload ─────────────────────────────────────────────────────
// Returns counts: classes taken this month + payouts this month.
export async function getFacultyWorkload(tenantId: string, facultyId: string, month: string) {
  // month = "YYYY-MM"
  const faculty = await db.coachFaculty.findFirst({ where: { id: facultyId, tenantId }, select: { id: true, name: true, classesTaken: true } })
  if (!faculty) throw new Error("Faculty not found")

  const [year, mon] = month.split("-").map(Number)
  if (!year || !mon) throw new Error("month must be YYYY-MM")
  const fromDate = new Date(Date.UTC(year, mon - 1, 1))
  const toDate = new Date(Date.UTC(year, mon, 0, 23, 59, 59))

  const [classesCount, payrolls] = await Promise.all([
    db.coachFacultyClassLog.count({
      where: { tenantId, facultyId, date: { gte: fromDate, lte: toDate } },
    }),
    db.coachPayroll.findMany({
      where: { tenantId, facultyId, payPeriod: month },
      select: { id: true, status: true, netPayout: true, totalPayout: true, classesCount: true },
    }),
  ])

  return {
    facultyId,
    name: faculty.name,
    month,
    totalClassesTaken: faculty.classesTaken,
    classesThisMonth: classesCount,
    payrolls,
  }
}

// ─── recordClassLog ─────────────────────────────────────────────────────────
// Creates a CoachFacultyClassLog + auto-increments CoachFaculty.classesTaken
// in a single transaction.
export async function recordClassLog(tenantId: string, input: RecordClassLogInput) {
  const faculty = await db.coachFaculty.findFirst({ where: { id: input.facultyId, tenantId }, select: { id: true, name: true, isActive: true } })
  if (!faculty) throw new Error("Faculty not found in this tenant")
  if (!faculty.isActive) throw new Error("Cannot log class for inactive faculty")

  const batch = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } })
  if (!batch) throw new Error("Batch not found in this tenant")

  const date = input.date instanceof Date ? input.date : new Date(input.date)

  const classLog = await db.$transaction(async (tx) => {
    const log = await tx.coachFacultyClassLog.create({
      data: {
        tenantId,
        facultyId: input.facultyId,
        batchId: input.batchId,
        subject: input.subject,
        topic: input.topic ?? null,
        date,
        durationMinutes: input.durationMinutes ?? 60,
        timetableSlotId: input.timetableSlotId ?? null,
      },
    })
    // Auto-increment classesTaken on the faculty
    await tx.coachFaculty.update({
      where: { id: input.facultyId },
      data: { classesTaken: { increment: 1 } },
    })
    return log
  })

  await logEvent({
    tenantId,
    eventType: "coaching_faculty_class_logged",
    properties: {
      classLogId: classLog.id,
      facultyId: input.facultyId,
      batchId: input.batchId,
      subject: input.subject,
      date: date.toISOString().split("T")[0],
    },
  })

  return classLog
}

// ─── listClassLogs ──────────────────────────────────────────────────────────
export async function listClassLogs(tenantId: string, facultyId: string, filter: { fromDate?: string | Date; toDate?: string | Date; limit?: number } = {}) {
  const where: any = { tenantId, facultyId }
  if (filter.fromDate || filter.toDate) {
    where.date = {}
    if (filter.fromDate) where.date.gte = filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate)
    if (filter.toDate) where.date.lte = filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate)
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  return db.coachFacultyClassLog.findMany({
    where,
    orderBy: { date: "desc" },
    take: limit,
  })
}
