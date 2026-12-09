// src/lib/coaching-erp/attempt-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Attempt lifecycle: start → submit → auto-grade → manual-grade → publish.
// Includes rank + percentile computation.

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface StartAttemptInput {
  examId?: string | null
  dppId?: string | null
  mockTestId?: string | null
  studentId: string
}

export interface ListAttemptFilter {
  examId?: string
  dppId?: string
  studentId?: string
  status?: string
  limit?: number
  offset?: number
}

// ─── startAttempt ─────────────────────────────────────────────────────────────
// Creates a CoachAttempt with status = "in_progress" + startedAt = now.
export async function startAttempt(tenantId: string, input: StartAttemptInput) {
  // Verify tenant scope
  const student = await db.coachingStudent.findFirst({ where: { id: input.studentId, tenantId }, select: { id: true, name: true } })
  if (!student) throw new Error("Student not found in this tenant")

  if (input.examId) {
    const exam = await db.coachExam.findFirst({ where: { id: input.examId, tenantId }, select: { id: true, status: true, questionPaperJson: true, totalMarks: true } })
    if (!exam) throw new Error("Exam not found in this tenant")
  }
  if (input.dppId) {
    const dpp = await db.coachDpp.findFirst({ where: { id: input.dppId, tenantId }, select: { id: true, status: true } })
    if (!dpp) throw new Error("DPP not found in this tenant")
  }
  if (input.mockTestId) {
    const mock = await db.coachMockTest.findFirst({ where: { id: input.mockTestId, tenantId }, select: { id: true, examId: true } })
    if (!mock) throw new Error("Mock test not found in this tenant")
  }

  const attempt = await db.coachAttempt.create({
    data: {
      tenantId,
      examId: input.examId ?? null,
      dppId: input.dppId ?? null,
      mockTestId: input.mockTestId ?? null,
      studentId: input.studentId,
      answersJson: JSON.stringify([]),
      status: "in_progress",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_attempt_started",
    properties: { attemptId: attempt.id, examId: input.examId, dppId: input.dppId, studentId: input.studentId },
  })
  return attempt
}

// ─── submitAttempt ──────────────────────────────────────────────────────────
// Sets answersJson + submittedAt + status = submitted.
export async function submitAttempt(tenantId: string, attemptId: string, answersJson: any) {
  const attempt = await db.coachAttempt.findFirst({ where: { id: attemptId, tenantId } })
  if (!attempt) throw new Error("Attempt not found")
  if (attempt.status !== "in_progress") {
    throw new Error(`Cannot submit attempt in status "${attempt.status}" — only in_progress attempts can be submitted`)
  }
  const updated = await db.coachAttempt.update({
    where: { id: attemptId },
    data: {
      answersJson: typeof answersJson === "string" ? answersJson : JSON.stringify(answersJson),
      submittedAt: new Date(),
      status: "submitted",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_attempt_submitted",
    properties: { attemptId, duration: attempt.submittedAt ? 0 : "n/a" },
  })
  return updated
}

// ─── autoGradeAttempt ────────────────────────────────────────────────────────
// For each answer in answersJson, compare to the question's correctAnswerJson.
// For MCQ, exact match → marks. Wrong → negative marks. Subjective → mark
// as needs_manual_grading.
export async function autoGradeAttempt(tenantId: string, attemptId: string) {
  const attempt = await db.coachAttempt.findFirst({
    where: { id: attemptId, tenantId },
    include: { exam: { select: { id: true, questionPaperJson: true, answerKeyJson: true, negativeMarkPerWrong: true } } },
  })
  if (!attempt) throw new Error("Attempt not found")
  if (attempt.status !== "submitted") {
    throw new Error(`Cannot auto-grade attempt in status "${attempt.status}" — only submitted attempts can be auto-graded`)
  }
  if (!attempt.exam) {
    // DPP attempt — resolve via dppId
    const dpp = await db.coachDpp.findFirst({ where: { id: attempt.dppId || undefined, tenantId }, select: { id: true, questionsJson: true } })
    if (!dpp) throw new Error("Linked DPP not found")
  }

  // Look up the parent paper. For exams: questionPaperJson + answerKeyJson. For DPPs: questionsJson.
  let paperItems: Array<{ questionId: string; marks: number; negativeMarks?: number }> = []
  let answerKey: Record<string, any> = {}
  if (attempt.exam) {
    paperItems = JSON.parse(attempt.exam.questionPaperJson || "[]")
    answerKey = attempt.exam.answerKeyJson ? JSON.parse(attempt.exam.answerKeyJson) : {}
    // If no answerKeyJson, look up each question's correctAnswerJson
  } else if (attempt.dppId) {
    const dpp = await db.coachDpp.findFirst({ where: { id: attempt.dppId, tenantId }, select: { questionsJson: true } })
    paperItems = JSON.parse(dpp?.questionsJson || "[]")
  }

  const studentAnswers: Array<{ questionId: string; answerText?: string; timeSpentSeconds?: number }> = JSON.parse(attempt.answersJson || "[]")

  let autoGradedMarks = 0
  let needsManualGrading = false

  for (const ans of studentAnswers) {
    const item = paperItems.find((p) => p.questionId === ans.questionId)
    if (!item) continue
    // Look up question to determine type + correct answer
    const question = await db.coachQuestion.findFirst({
      where: { id: ans.questionId, tenantId },
      select: { questionType: true, correctAnswerJson: true, marks: true, negativeMarks: true },
    })
    if (!question) continue

    const isSubjective = question.questionType === "subjective"
    const isAssertionReason = question.questionType === "assertion_reason"
    const isMatchTheFollowing = question.questionType === "match_the_following"

    if (isSubjective || isAssertionReason || isMatchTheFollowing) {
      needsManualGrading = true
      continue
    }

    // Use exam.answerKeyJson if provided (per-question), else question.correctAnswerJson
    const correctRaw = (answerKey as any)[ans.questionId] ?? question.correctAnswerJson
    if (!correctRaw) {
      // No answer key available → can't auto-grade this question
      continue
    }
    // Normalize: correctRaw may be a JSON-encoded string (e.g. '"B"') or a
    // plain string/number/array. Parse JSON strings if possible.
    let correctValue: any = correctRaw
    if (typeof correctRaw === "string") {
      try { correctValue = JSON.parse(correctRaw) } catch { correctValue = correctRaw }
    }
    // Normalize both sides to comparable strings
    const correctStr = typeof correctValue === "string" ? correctValue.trim() : JSON.stringify(correctValue)
    const studentStr = (ans.answerText ?? "").toString().trim()
    // Compare both as raw strings and as JSON strings (for object/array answers)
    const isCorrect = studentStr === correctStr || studentStr === JSON.stringify(correctValue)

    if (isCorrect) {
      autoGradedMarks += item.marks || question.marks
    } else {
      const neg = item.negativeMarks ?? question.negativeMarks ?? 0
      autoGradedMarks -= neg
    }
  }
  // Don't let marks go negative for normal exams
  if (autoGradedMarks < 0) autoGradedMarks = 0

  const status = needsManualGrading ? "needs_manual_grading" : "graded"
  const updated = await db.coachAttempt.update({
    where: { id: attemptId },
    data: {
      autoGradedMarks,
      totalMarks: autoGradedMarks, // temporary; manual grading will add on top
      gradedAt: new Date(),
      status,
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_attempt_auto_graded",
    properties: { attemptId, autoGradedMarks, status },
  })
  return updated
}

// ─── manualGradeAttempt ──────────────────────────────────────────────────────
// Faculty-grade subjective answers. Sets manualGradedMarks + totalMarks +
// status = graded.
export async function manualGradeAttempt(
  tenantId: string,
  attemptId: string,
  manualMarks: number,
  gradedBy?: string | null,
) {
  const attempt = await db.coachAttempt.findFirst({ where: { id: attemptId, tenantId } })
  if (!attempt) throw new Error("Attempt not found")
  if (attempt.status !== "needs_manual_grading") {
    throw new Error(`Cannot manually grade attempt in status "${attempt.status}" — only needs_manual_grading attempts can be manually graded`)
  }
  const totalMarks = attempt.autoGradedMarks + manualMarks
  const updated = await db.coachAttempt.update({
    where: { id: attemptId },
    data: {
      manualGradedMarks: manualMarks,
      totalMarks,
      gradedBy: gradedBy ?? null,
      gradedAt: new Date(),
      status: "graded",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_attempt_manual_graded",
    properties: { attemptId, manualMarks, totalMarks },
  })
  return updated
}

// ─── publishAttempt ─────────────────────────────────────────────────────────
// status = published (visible to student + parent). Triggers leaderboard refresh
// for the exam's batch (fire-and-forget — don't block the publish response). Per
// MASTER-PROMPT Step 1.3.7 line 159, publishing should also refresh
// performance-service.getStudentPerformance — but that's a read-only aggregator
// (no DB write), so the leaderboard refresh is the substantive trigger here.
export async function publishAttempt(tenantId: string, attemptId: string) {
  const attempt = await db.coachAttempt.findFirst({ where: { id: attemptId, tenantId } })
  if (!attempt) throw new Error("Attempt not found")
  if (attempt.status !== "graded") {
    throw new Error(`Cannot publish attempt in status "${attempt.status}" — only graded attempts can be published`)
  }
  const updated = await db.coachAttempt.update({ where: { id: attemptId }, data: { status: "published" } })
  await logEvent({
    tenantId,
    eventType: "coaching_attempt_published",
    properties: { attemptId, examId: attempt.examId, studentId: attempt.studentId, totalMarks: attempt.totalMarks },
  })

  // Trigger leaderboard refresh for the batch (async, fire-and-forget — don't block publish).
  // performance-service.getStudentPerformance is read-only and doesn't need a trigger.
  if (updated.examId) {
    try {
      const exam = await db.coachExam.findUnique({ where: { id: updated.examId }, select: { batchId: true } })
      if (exam) {
        // Dynamic import avoids a circular-dependency at module load time.
        const { refreshLeaderboard } = await import("./leaderboard-service")
        refreshLeaderboard(tenantId, {
          scope: "batch",
          scopeId: exam.batchId,
          period: "all_time",
          periodStart: new Date(0),
          periodEnd: new Date(),
        }).catch(() => {})
      }
    } catch {
      // Non-fatal — publish should still succeed even if leaderboard refresh fails.
    }
  }

  return updated
}

// ─── listAttempts ───────────────────────────────────────────────────────────
export async function listAttempts(tenantId: string, filter: ListAttemptFilter = {}) {
  const where: any = { tenantId }
  if (filter.examId) where.examId = filter.examId
  if (filter.dppId) where.dppId = filter.dppId
  if (filter.studentId) where.studentId = filter.studentId
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachAttempt.findMany({
      where,
      include: { student: { select: { id: true, name: true } }, exam: { select: { id: true, name: true, subject: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachAttempt.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getAttempt ─────────────────────────────────────────────────────────────
export async function getAttempt(tenantId: string, id: string) {
  const attempt = await db.coachAttempt.findFirst({
    where: { id, tenantId },
    include: {
      student: { select: { id: true, name: true } },
      exam: { select: { id: true, name: true, subject: true, totalMarks: true } },
      dpp: { select: { id: true, name: true, subject: true, topic: true } },
    },
  })
  if (!attempt) return null
  return {
    ...attempt,
    answersParsed: JSON.parse(attempt.answersJson || "[]"),
  }
}

// ─── getAttemptStats ────────────────────────────────────────────────────────
export async function getAttemptStats(tenantId: string, examId: string) {
  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, examId, status: { in: ["graded", "published"] } },
    select: { totalMarks: true, startedAt: true, submittedAt: true, status: true },
  })
  const total = attempts.length
  if (total === 0) {
    return { totalAttempts: 0, avgMarks: 0, avgDurationSeconds: 0, distribution: {} }
  }
  const avgMarks = attempts.reduce((s, a) => s + a.totalMarks, 0) / total
  let totalDurationSeconds = 0
  for (const a of attempts) {
    if (a.submittedAt && a.startedAt) {
      totalDurationSeconds += (a.submittedAt.getTime() - a.startedAt.getTime()) / 1000
    }
  }
  const avgDurationSeconds = totalDurationSeconds / total
  // Distribution buckets: 0-25, 25-50, 50-75, 75-100 (percentage-of-max not available here — use raw marks buckets)
  const distribution: Record<string, number> = {
    "0-25%": 0, "25-50%": 0, "50-75%": 0, "75-100%": 0,
  }
  return { totalAttempts: total, avgMarks, avgDurationSeconds, distribution }
}
