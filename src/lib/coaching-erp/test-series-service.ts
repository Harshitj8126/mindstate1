// src/lib/coaching-erp/test-series-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Test series: create / list / get / update / enroll student.

import { db } from "../db"
import { logEvent } from "../api-helpers"

export interface CreateTestSeriesInput {
  name: string
  courseName: string
  description?: string | null
  totalExams?: number
  startDate: string | Date
  endDate: string | Date
  price?: number
  status?: string  // active|completed|archived
}

export interface ListTestSeriesFilter {
  courseName?: string
  status?: string
  limit?: number
  offset?: number
}

export async function createTestSeries(tenantId: string, input: CreateTestSeriesInput) {
  const ts = await db.coachTestSeries.create({
    data: {
      tenantId,
      name: input.name,
      courseName: input.courseName,
      description: input.description ?? null,
      totalExams: input.totalExams ?? 30,
      startDate: input.startDate instanceof Date ? input.startDate : new Date(input.startDate),
      endDate: input.endDate instanceof Date ? input.endDate : new Date(input.endDate),
      price: input.price ?? 0,
      status: input.status ?? "active",
      enrolledStudentIds: JSON.stringify([]),
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_test_series_created",
    properties: { testSeriesId: ts.id, name: input.name, courseName: input.courseName },
  })
  return ts
}

export async function listTestSeries(tenantId: string, filter: ListTestSeriesFilter = {}) {
  const where: any = { tenantId }
  if (filter.courseName) where.courseName = filter.courseName
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachTestSeries.findMany({
      where,
      include: { _count: { select: { exams: true } } },
      orderBy: { startDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachTestSeries.count({ where }),
  ])
  return { rows, total, limit, offset }
}

export async function getTestSeries(tenantId: string, id: string) {
  const ts = await db.coachTestSeries.findFirst({
    where: { id, tenantId },
    include: {
      exams: {
        select: { id: true, name: true, subject: true, examDate: true, status: true, totalMarks: true },
        orderBy: { examDate: "asc" },
      },
    },
  })
  if (!ts) return null
  return {
    ...ts,
    enrolledStudentIdsParsed: ts.enrolledStudentIds ? JSON.parse(ts.enrolledStudentIds) : [],
  }
}

export async function updateTestSeries(tenantId: string, id: string, patch: Partial<CreateTestSeriesInput>) {
  const ts = await db.coachTestSeries.findFirst({ where: { id, tenantId } })
  if (!ts) throw new Error("Test series not found")
  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.courseName !== undefined) data.courseName = patch.courseName
  if (patch.description !== undefined) data.description = patch.description
  if (patch.totalExams !== undefined) data.totalExams = patch.totalExams
  if (patch.startDate !== undefined) data.startDate = patch.startDate instanceof Date ? patch.startDate : new Date(patch.startDate)
  if (patch.endDate !== undefined) data.endDate = patch.endDate instanceof Date ? patch.endDate : new Date(patch.endDate)
  if (patch.price !== undefined) data.price = patch.price
  if (patch.status !== undefined) data.status = patch.status
  return db.coachTestSeries.update({ where: { id }, data })
}

export async function deleteTestSeries(tenantId: string, id: string) {
  const ts = await db.coachTestSeries.findFirst({ where: { id, tenantId } })
  if (!ts) throw new Error("Test series not found")
  await db.coachTestSeries.delete({ where: { id } })
  return { deleted: true }
}

// ─── enrollStudent ──────────────────────────────────────────────────────────
// Append studentId to enrolledStudentIds JSON (deduplicates).
export async function enrollStudent(tenantId: string, testSeriesId: string, studentId: string) {
  const ts = await db.coachTestSeries.findFirst({ where: { id: testSeriesId, tenantId } })
  if (!ts) throw new Error("Test series not found")
  const student = await db.coachingStudent.findFirst({ where: { id: studentId, tenantId } })
  if (!student) throw new Error("Student not found in this tenant")

  const enrolled: string[] = ts.enrolledStudentIds ? JSON.parse(ts.enrolledStudentIds) : []
  if (!enrolled.includes(studentId)) {
    enrolled.push(studentId)
  }
  const updated = await db.coachTestSeries.update({
    where: { id: testSeriesId },
    data: { enrolledStudentIds: JSON.stringify(enrolled) },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_test_series_enrolled",
    properties: { testSeriesId, studentId, totalEnrolled: enrolled.length },
  })
  return { testSeriesId, studentId, totalEnrolled: enrolled.length }
}
