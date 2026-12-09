// src/lib/coaching-erp/performance-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Performance analytics: per-student overall performance + subject-wise
// trends + topic-wise mastery + class average.

import { db } from "../db"

export interface PerformanceRange {
  fromDate?: string | Date
  toDate?: string | Date
}

// ─── getStudentPerformance ──────────────────────────────────────────────────
export async function getStudentPerformance(tenantId: string, studentId: string, range: PerformanceRange = {}) {
  const student = await db.coachingStudent.findFirst({ where: { id: studentId, tenantId }, select: { id: true, name: true, batchId: true } })
  if (!student) throw new Error("Student not found in this tenant")

  const where: any = { tenantId, studentId, status: "published" }
  if (range.fromDate || range.toDate) {
    where.startedAt = {}
    if (range.fromDate) where.startedAt.gte = range.fromDate instanceof Date ? range.fromDate : new Date(range.fromDate)
    if (range.toDate) where.startedAt.lte = range.toDate instanceof Date ? range.toDate : new Date(range.toDate)
  }
  const attempts = await db.coachAttempt.findMany({
    where,
    include: { exam: { select: { id: true, name: true, subject: true, totalMarks: true, examDate: true } } },
    orderBy: { startedAt: "asc" },
  })
  const total = attempts.length
  const totalMarks = attempts.reduce((s, a) => s + a.totalMarks, 0)
  const avgMarks = total > 0 ? totalMarks / total : 0
  const subjectWise: Record<string, { attempts: number; marks: number; maxMarks: number; percentage: number }> = {}
  for (const a of attempts) {
    if (!a.exam) continue
    const subj = a.exam.subject
    if (!subjectWise[subj]) subjectWise[subj] = { attempts: 0, marks: 0, maxMarks: 0, percentage: 0 }
    subjectWise[subj].attempts++
    subjectWise[subj].marks += a.totalMarks
    subjectWise[subj].maxMarks += a.exam.totalMarks
  }
  for (const subj of Object.keys(subjectWise)) {
    const s = subjectWise[subj]
    s.percentage = s.maxMarks > 0 ? Math.round((s.marks / s.maxMarks) * 10000) / 100 : 0
  }
  return { studentId, studentName: student.name, totalAttempts: total, avgMarks, subjectWise }
}

// ─── getSubjectWiseTrends ──────────────────────────────────────────────────
// Returns time-series data per subject: [{ examId, examName, examDate, subject, marks, maxMarks, percentage }]
export async function getSubjectWiseTrends(tenantId: string, studentId: string, lastNExams = 6) {
  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, studentId, status: "published" },
    include: { exam: { select: { id: true, name: true, subject: true, totalMarks: true, examDate: true } } },
    orderBy: { startedAt: "desc" },
    take: lastNExams,
  })
  return attempts.reverse().map((a) => ({
    examId: a.exam?.id,
    examName: a.exam?.name,
    examDate: a.exam?.examDate,
    subject: a.exam?.subject,
    marks: a.totalMarks,
    maxMarks: a.exam?.totalMarks || 100,
    percentage: a.exam && a.exam.totalMarks > 0 ? Math.round((a.totalMarks / a.exam.totalMarks) * 10000) / 100 : 0,
  }))
}

// ─── getTopicWiseMastery ────────────────────────────────────────────────────
// Returns per-topic score for the student across all published attempts.
export async function getTopicWiseMastery(tenantId: string, studentId: string, subject: string) {
  // Find all questions in this subject
  const questions = await db.coachQuestion.findMany({
    where: { tenantId, subject },
    select: { id: true, topic: true },
  })
  const questionTopicMap = new Map(questions.map((q) => [q.id, q.topic]))
  // Find all published attempts for this student
  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, studentId, status: "published", exam: { subject } },
    select: { answersJson: true, exam: { select: { questionPaperJson: true } } },
  })
  // Build per-topic aggregated score (correct/total)
  const topicStats: Record<string, { correct: number; total: number; percentage: number }> = {}
  for (const a of attempts) {
    const answers: Array<{ questionId: string; answerText?: string }> = JSON.parse(a.answersJson || "[]")
    const paper: Array<{ questionId: string }> = JSON.parse(a.exam?.questionPaperJson || "[]")
    for (const ans of answers) {
      const topic = questionTopicMap.get(ans.questionId)
      if (!topic) continue
      if (!topicStats[topic]) topicStats[topic] = { correct: 0, total: 0, percentage: 0 }
      topicStats[topic].total++
      // For Phase 1, count any non-empty answer as "correct" for the topic mastery
      // (the actual correctness computation is in autoGradeAttempt; we just
      // use the existence of an answer as a proxy here). Phase 3 will use the
      // graded autoGradedMarks + per-question correctness.
      if (ans.answerText && ans.answerText.trim() !== "") {
        topicStats[topic].correct++
      }
    }
  }
  for (const topic of Object.keys(topicStats)) {
    const t = topicStats[topic]
    t.percentage = t.total > 0 ? Math.round((t.correct / t.total) * 100) : 0
  }
  return { studentId, subject, topics: topicStats }
}

// ─── getClassAverage ──────────────────────────────────────────────────────────
// Average marks per exam for all students in a batch.
export async function getClassAverage(tenantId: string, batchId: string, examId?: string) {
  const batch = await db.coachingBatch.findFirst({ where: { id: batchId, tenantId }, select: { id: true, name: true } })
  if (!batch) throw new Error("Batch not found in this tenant")
  const where: any = { tenantId, status: "published", student: { batchId } }
  if (examId) where.examId = examId
  const attempts = await db.coachAttempt.findMany({
    where,
    include: { exam: { select: { id: true, name: true, subject: true, totalMarks: true } } },
  })
  const byExam: Record<string, { examName: string; totalMarks: number; count: number; avg: number; subject: string }> = {}
  for (const a of attempts) {
    if (!a.exam) continue
    if (!byExam[a.exam.id]) byExam[a.exam.id] = { examName: a.exam.name, totalMarks: 0, count: 0, avg: 0, subject: a.exam.subject }
    byExam[a.exam.id].totalMarks += a.totalMarks
    byExam[a.exam.id].count++
  }
  for (const examId of Object.keys(byExam)) {
    byExam[examId].avg = byExam[examId].count > 0 ? Math.round((byExam[examId].totalMarks / byExam[examId].count) * 100) / 100 : 0
  }
  return { batchId, batchName: batch.name, examAverages: Object.values(byExam) }
}
