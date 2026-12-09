// src/lib/coaching-erp/exam-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Exam service: CRUD (draft-only edit/delete), publish, generate ranking,
// exam stats.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 1 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 1.3.2
//
// All functions are tenant-scoped.

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateExamInput {
  batchId: string
  testSeriesId?: string | null
  name: string
  subject: string
  examDate: string | Date
  totalMarks?: number
  durationMinutes?: number
  passPercentage?: number
  negativeMarkPerWrong?: number
  questionPaperJson: any  // [{questionId, marks, negativeMarks}]
  answerKeyJson?: any | null
  createdBy?: string | null
}

export interface ListExamFilter {
  batchId?: string
  subject?: string
  status?: string
  fromDate?: string | Date
  toDate?: string | Date
  limit?: number
  offset?: number
}

// ─── createExam ──────────────────────────────────────────────────────────────
// New exam starts in status = "draft". Must be published to be visible to
// students.
export async function createExam(tenantId: string, input: CreateExamInput) {
  // Verify batch
  const batch = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } })
  if (!batch) throw new Error("Batch not found in this tenant")

  if (input.testSeriesId) {
    const ts = await db.coachTestSeries.findFirst({ where: { id: input.testSeriesId, tenantId }, select: { id: true } })
    if (!ts) throw new Error("Test series not found in this tenant")
  }

  const exam = await db.coachExam.create({
    data: {
      tenantId,
      batchId: input.batchId,
      testSeriesId: input.testSeriesId ?? null,
      name: input.name,
      subject: input.subject,
      examDate: input.examDate instanceof Date ? input.examDate : new Date(input.examDate),
      totalMarks: input.totalMarks ?? 100,
      durationMinutes: input.durationMinutes ?? 180,
      passPercentage: input.passPercentage ?? 35,
      negativeMarkPerWrong: input.negativeMarkPerWrong ?? 0,
      questionPaperJson: typeof input.questionPaperJson === "string" ? input.questionPaperJson : JSON.stringify(input.questionPaperJson),
      answerKeyJson: input.answerKeyJson
        ? (typeof input.answerKeyJson === "string" ? input.answerKeyJson : JSON.stringify(input.answerKeyJson))
        : null,
      createdBy: input.createdBy ?? null,
      status: "draft",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_exam_created",
    properties: { examId: exam.id, batchId: input.batchId, name: input.name, subject: input.subject },
  })
  return exam
}

// ─── listExams ────────────────────────────────────────────────────────────────
export async function listExams(tenantId: string, filter: ListExamFilter = {}) {
  const where: any = { tenantId }
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.subject) where.subject = filter.subject
  if (filter.status) where.status = filter.status
  if (filter.fromDate || filter.toDate) {
    where.examDate = {}
    if (filter.fromDate) where.examDate.gte = filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate)
    if (filter.toDate) where.examDate.lte = filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate)
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachExam.findMany({
      where,
      include: {
        batch: { select: { id: true, name: true, course: true } },
        testSeries: { select: { id: true, name: true } },
        _count: { select: { attempts: true } },
      },
      orderBy: { examDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachExam.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getExam ──────────────────────────────────────────────────────────────────
export async function getExam(tenantId: string, id: string) {
  const exam = await db.coachExam.findFirst({
    where: { id, tenantId },
    include: {
      batch: { select: { id: true, name: true, course: true } },
      testSeries: { select: { id: true, name: true } },
      _count: { select: { attempts: true } },
      mockTest: true,
    },
  })
  if (!exam) return null
  return {
    ...exam,
    questionPaperParsed: JSON.parse(exam.questionPaperJson || "[]"),
    answerKeyParsed: exam.answerKeyJson ? JSON.parse(exam.answerKeyJson) : null,
  }
}

// ─── updateExam ──────────────────────────────────────────────────────────────
// Only allowed if status === "draft". Once published, edits are blocked.
export async function updateExam(tenantId: string, id: string, patch: Partial<CreateExamInput>) {
  const exam = await db.coachExam.findFirst({ where: { id, tenantId } })
  if (!exam) throw new Error("Exam not found")
  if (exam.status !== "draft") {
    throw new Error(`Cannot edit exam in status "${exam.status}" — only draft exams can be edited`)
  }
  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.subject !== undefined) data.subject = patch.subject
  if (patch.examDate !== undefined) data.examDate = patch.examDate instanceof Date ? patch.examDate : new Date(patch.examDate)
  if (patch.totalMarks !== undefined) data.totalMarks = patch.totalMarks
  if (patch.durationMinutes !== undefined) data.durationMinutes = patch.durationMinutes
  if (patch.passPercentage !== undefined) data.passPercentage = patch.passPercentage
  if (patch.negativeMarkPerWrong !== undefined) data.negativeMarkPerWrong = patch.negativeMarkPerWrong
  if (patch.questionPaperJson !== undefined) {
    data.questionPaperJson = typeof patch.questionPaperJson === "string" ? patch.questionPaperJson : JSON.stringify(patch.questionPaperJson)
  }
  if (patch.answerKeyJson !== undefined) {
    data.answerKeyJson = patch.answerKeyJson
      ? (typeof patch.answerKeyJson === "string" ? patch.answerKeyJson : JSON.stringify(patch.answerKeyJson))
      : null
  }
  if (patch.testSeriesId !== undefined) data.testSeriesId = patch.testSeriesId

  return db.coachExam.update({ where: { id }, data })
}

// ─── publishExam ────────────────────────────────────────────────────────────
// draft → scheduled. Once examDate arrives, a scheduler flips to "live".
// For Phase 1, the publish step only sets status = scheduled.
export async function publishExam(tenantId: string, id: string) {
  const exam = await db.coachExam.findFirst({ where: { id, tenantId } })
  if (!exam) throw new Error("Exam not found")
  if (exam.status !== "draft") {
    throw new Error(`Cannot publish exam in status "${exam.status}" — only draft exams can be published`)
  }
  const updated = await db.coachExam.update({ where: { id }, data: { status: "scheduled" } })
  await logEvent({
    tenantId,
    eventType: "coaching_exam_published",
    properties: { examId: id, name: exam.name, examDate: exam.examDate.toISOString() },
  })
  return updated
}

// ─── generateExamRanking ─────────────────────────────────────────────────────
// For all published/graded attempts of this exam, sort by totalMarks desc +
// tie-break by submittedAt asc. Set rank + percentile on each attempt.
export async function generateExamRanking(tenantId: string, examId: string) {
  const exam = await db.coachExam.findFirst({ where: { id: examId, tenantId }, select: { id: true, name: true, totalMarks: true } })
  if (!exam) throw new Error("Exam not found")

  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, examId, status: { in: ["graded", "published"] } },
    orderBy: [{ totalMarks: "desc" }, { submittedAt: "asc" }],
  })

  const total = attempts.length
  if (total === 0) return { ranked: 0, topThree: [] }

  let prevMarks: number | null = null
  let prevRank = 0
  let countAtRank = 0

  // First pass: assign ranks with ties (standard competition ranking — ties share the lower rank)
  const updates: Array<{ id: string; rank: number; percentile: number }> = []
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i]
    if (prevMarks !== null && a.totalMarks === prevMarks) {
      countAtRank++
    } else {
      prevRank = i + 1
      countAtRank = 0
      prevMarks = a.totalMarks
    }
    const rank = prevRank
    // percentile = (attempts below / total) * 100
    const below = total - rank - countAtRank
    const percentile = total > 1 ? Math.round((below / (total - 1)) * 10000) / 100 : 100
    updates.push({ id: a.id, rank, percentile })
  }

  await db.$transaction(
    updates.map((u) =>
      db.coachAttempt.update({
        where: { id: u.id },
        data: { rank: u.rank, percentile: u.percentile },
      }),
    ),
  )

  await logEvent({
    tenantId,
    eventType: "coaching_exam_ranking_generated",
    properties: { examId, ranked: total, topRank: updates[0]?.rank || 0 },
  })

  // Top-3 with student names
  const topThreeIds = updates.slice(0, 3).map((u) => u.id)
  const topAttempts = await db.coachAttempt.findMany({
    where: { id: { in: topThreeIds } },
    include: { student: { select: { id: true, name: true } } },
    orderBy: [{ rank: "asc" }],
  })

  return {
    ranked: total,
    topThree: topAttempts.map((a) => ({
      studentId: a.student.id,
      studentName: a.student.name,
      totalMarks: a.totalMarks,
      rank: a.rank,
      percentile: a.percentile,
    })),
  }
}

// ─── getExamStats ────────────────────────────────────────────────────────────
// Returns avg/max/min marks, pass %, top-3 + subject-wise average.
export async function getExamStats(tenantId: string, examId: string) {
  const exam = await db.coachExam.findFirst({
    where: { id: examId, tenantId },
    select: { id: true, name: true, totalMarks: true, passPercentage: true, subject: true },
  })
  if (!exam) throw new Error("Exam not found")

  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, examId, status: { in: ["graded", "published"] } },
    include: { student: { select: { id: true, name: true } } },
    orderBy: [{ totalMarks: "desc" }, { submittedAt: "asc" }],
  })

  const total = attempts.length
  if (total === 0) {
    return { examId, name: exam.name, totalAttempts: 0, avgMarks: 0, maxMarks: 0, minMarks: 0, passPercent: 0, topThree: [], subjectWiseAvg: {} }
  }
  const marksList = attempts.map((a) => a.totalMarks)
  const avg = marksList.reduce((s, m) => s + m, 0) / total
  const max = Math.max(...marksList)
  const min = Math.min(...marksList)
  const passCount = attempts.filter((a) => (a.totalMarks / exam.totalMarks) * 100 >= exam.passPercentage).length
  const passPercent = Math.round((passCount / total) * 1000) / 10

  const topThree = attempts.slice(0, 3).map((a, i) => ({
    studentId: a.student.id,
    studentName: a.student.name,
    totalMarks: a.totalMarks,
    rank: i + 1,
  }))

  return {
    examId,
    name: exam.name,
    totalAttempts: total,
    avgMarks: Math.round(avg * 100) / 100,
    maxMarks: max,
    minMarks: min,
    passPercent,
    topThree,
    subjectWiseAvg: { [exam.subject]: Math.round(avg * 100) / 100 },
  }
}

// ─── deleteExam ──────────────────────────────────────────────────────────────
// Only allowed if status === "draft".
export async function deleteExam(tenantId: string, id: string) {
  const exam = await db.coachExam.findFirst({ where: { id, tenantId }, select: { id: true, status: true, name: true } })
  if (!exam) throw new Error("Exam not found")
  if (exam.status !== "draft") {
    throw new Error(`Cannot delete exam in status "${exam.status}" — only draft exams can be deleted`)
  }
  await db.coachExam.delete({ where: { id } })
  await logEvent({
    tenantId,
    eventType: "coaching_exam_deleted",
    properties: { examId: id, name: exam.name },
  })
  return { deleted: true }
}
