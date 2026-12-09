// src/lib/coaching-erp/ai-analysis-service.ts
//
// Phase 3 — Coaching ERP AI Edge
// AI performance analysis: per-exam + weekly aggregation, weak/strong topics,
// DPP recommendation, predicted next-mock rank (linear regression), parent
// narrative generation (LLM), WhatsApp dispatch to parent.
//
// All functions are tenant-scoped.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.2
//
// LLM DI: `llmOverride` parameter lets tests inject a deterministic mock.

import { db } from "../db"
import { createChatWithRetry } from "../ai"
import { sendTemplateMessage } from "../whatsapp-service"
import { trackAiUsage } from "../usage-service-v2"
import { logEvent } from "../api-helpers"

export type LlmFn = (body: any) => Promise<any>

// ─── aggregatePerExamScores ──────────────────────────────────────────────────
// Walk the attempt's answersJson, join with CoachQuestion to get subject+topic,
// build subject-wise + topic-wise score maps.
async function aggregatePerExamScores(attempt: { answersJson: string; examId: string | null }) {
  const answers = JSON.parse(attempt.answersJson || "[]") as Array<{
    questionId: string
    answerText?: string
    awardedMarks?: number
    isCorrect?: boolean
  }>

  const questionIds = answers.map((a) => a.questionId).filter(Boolean)
  if (questionIds.length === 0) {
    return { subjectWise: {}, topicWise: {}, weakTopics: [], strongTopics: [] }
  }

  const questions = await db.coachQuestion.findMany({
    where: { id: { in: questionIds } },
    select: { id: true, subject: true, topic: true, marks: true },
  })
  const qMap = new Map(questions.map((q) => [q.id, q]))

  const subjectWise: Record<string, number> = {}
  const topicWise: Record<string, number> = {}
  const subjectMax: Record<string, number> = {}
  const topicMax: Record<string, number> = {}

  for (const a of answers) {
    const q = qMap.get(a.questionId)
    if (!q) continue
    const awarded = a.awardedMarks ?? (a.isCorrect ? q.marks : 0)
    subjectWise[q.subject] = (subjectWise[q.subject] || 0) + awarded
    subjectMax[q.subject] = (subjectMax[q.subject] || 0) + q.marks
    const topicKey = `${q.subject}|${q.topic}`
    topicWise[topicKey] = (topicWise[topicKey] || 0) + awarded
    topicMax[topicKey] = (topicMax[topicKey] || 0) + q.marks
  }

  const weakTopics: Array<{ subject: string; topic: string; scorePercent: number }> = []
  const strongTopics: Array<{ subject: string; topic: string; scorePercent: number }> = []
  for (const [key, score] of Object.entries(topicWise)) {
    const max = topicMax[key] || 0
    if (max === 0) continue
    const pct = (score / max) * 100
    const [subject, topic] = key.split("|")
    if (pct < 50) weakTopics.push({ subject, topic, scorePercent: Math.round(pct * 100) / 100 })
    if (pct > 80) strongTopics.push({ subject, topic, scorePercent: Math.round(pct * 100) / 100 })
  }

  return { subjectWise, topicWise, weakTopics, strongTopics, subjectMax, topicMax }
}

// ─── predictRankNextMock ─────────────────────────────────────────────────────
// Simple linear regression on last 4 attempts' ranks (most recent last).
// If <2 attempts have a rank, return null.
function predictRankNextMock(ranks: number[]): number | null {
  const validRanks = ranks.filter((r) => r != null && !Number.isNaN(r) && r > 0)
  if (validRanks.length < 2) return null
  // Use the most recent min(4, len) attempts
  const series = validRanks.slice(-4)
  const n = series.length
  const xs = series.map((_, i) => i)
  const ys = series
  const meanX = xs.reduce((a, b) => a + b, 0) / n
  const meanY = ys.reduce((a, b) => a + b, 0) / n
  let num = 0, den = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY)
    den += (xs[i] - meanX) ** 2
  }
  if (den === 0) return Math.round(meanY)
  const slope = num / den
  const intercept = meanY - slope * meanX
  const predicted = slope * n + intercept
  return Math.max(1, Math.round(predicted))
}

// ─── recommendDppsForWeakTopics ──────────────────────────────────────────────
async function recommendDppsForWeakTopics(
  tenantId: string,
  weakTopics: Array<{ subject: string; topic: string; scorePercent: number }>,
): Promise<Array<{ subject: string; topic: string; dppIds: string[] }>> {
  const result: Array<{ subject: string; topic: string; dppIds: string[] }> = []
  for (const wt of weakTopics) {
    const dpps = await db.coachDpp.findMany({
      where: { tenantId, subject: wt.subject, topic: wt.topic },
      take: 3,
      orderBy: { scheduledDate: "desc" },
    })
    result.push({ subject: wt.subject, topic: wt.topic, dppIds: dpps.map((d) => d.id) })
  }
  return result
}

// ─── attendancePercentForStudent (last 30 days) ──────────────────────────────
async function attendancePercentForStudent(tenantId: string, studentId: string): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const rows = await db.coachingAttendance.findMany({
    where: { tenantId, studentId, date: { gte: since } },
    select: { status: true },
  })
  if (rows.length === 0) return 0
  const attended = rows.filter((r) => r.status === "present" || r.status === "late").length
  return Math.round((attended / rows.length) * 10000) / 100
}

// ─── generateParentNarrative ──────────────────────────────────────────────────
async function generateParentNarrative(
  studentName: string,
  subjectWise: Record<string, number>,
  attendancePercent: number,
  predictedRank: number | null,
  recommendedDppIds: Array<{ subject: string; topic: string; dppIds: string[] }>,
  llm: LlmFn,
): Promise<string> {
  const dppSummary = recommendedDppIds
    .filter((r) => r.dppIds.length > 0)
    .map((r) => `${r.subject}/${r.topic}: ${r.dppIds.length} DPP(s)`)
    .join(", ")
  const subjectSummary = Object.entries(subjectWise)
    .map(([s, m]) => `${s}: ${m}`)
    .join(", ")

  const prompt = `Generate a 2-3 sentence parent-friendly narrative for student ${studentName} based on this exam: subject-wise scores {${subjectSummary}}, attendance percent ${attendancePercent}%, predicted next mock rank ${predictedRank ?? "N/A"}. Recommended DPPs: ${dppSummary || "none"}. Tone: supportive, specific, action-oriented. Don't use jargon. Return only the narrative text, no preamble.`

  try {
    const response = await llm({
      messages: [
        { role: "system", content: "You are an academic counsellor writing short, parent-friendly performance narratives in English." },
        { role: "user", content: prompt },
      ],
      temperature: 0.5,
    })
    return (response?.choices?.[0]?.message?.content || "").trim() ||
      `${studentName} scored ${subjectSummary}. Attendance ${attendancePercent}%. Predicted next mock rank ${predictedRank ?? "N/A"}. Recommended DPPs: ${dppSummary || "none"}.`
  } catch (err: any) {
    console.error("[ai-analysis-service] narrative LLM failed:", err?.message || err)
    return `${studentName} scored ${subjectSummary}. Attendance ${attendancePercent}%. Predicted next mock rank ${predictedRank ?? "N/A"}. Recommended DPPs: ${dppSummary || "none"}.`
  }
}

// ─── generatePerExamAnalysis ──────────────────────────────────────────────────
export async function generatePerExamAnalysis(
  tenantId: string,
  input: { studentId: string; examId: string },
  llmOverride?: LlmFn,
): Promise<{ analysisId: string }> {
  const llm = llmOverride ?? createChatWithRetry

  const student = await db.coachingStudent.findFirst({ where: { id: input.studentId, tenantId }, select: { id: true, name: true } })
  if (!student) throw new Error("Student not found in this tenant")

  const attempt = await db.coachAttempt.findFirst({
    where: { tenantId, studentId: input.studentId, examId: input.examId, status: { in: ["submitted", "graded", "needs_manual_grading", "published"] } },
    orderBy: { submittedAt: "desc" },
  })
  if (!attempt) throw new Error("No attempt found for this student + exam")

  const agg = await aggregatePerExamScores(attempt)

  // Predict rank from last 4 attempts of this student
  const lastAttempts = await db.coachAttempt.findMany({
    where: { tenantId, studentId: input.studentId, status: { in: ["graded", "published"] }, rank: { not: null } },
    orderBy: { submittedAt: "asc" },
    select: { rank: true },
    take: 4,
  })
  const predictedRank = predictRankNextMock(lastAttempts.map((a) => a.rank ?? 0).filter((r) => r > 0))

  const recommendedDppIds = await recommendDppsForWeakTopics(tenantId, agg.weakTopics)
  const attendancePercent = await attendancePercentForStudent(tenantId, input.studentId)
  const parentNarrative = await generateParentNarrative(
    student.name,
    agg.subjectWise,
    attendancePercent,
    predictedRank,
    recommendedDppIds,
    llm,
  )

  const analysis = await db.coachAiAnalysis.create({
    data: {
      tenantId,
      studentId: input.studentId,
      analysisType: "per_exam",
      analysisPeriodJson: JSON.stringify({ examId: input.examId, attemptId: attempt.id }),
      subjectWiseScoreJson: JSON.stringify(agg.subjectWise),
      topicWiseScoreJson: JSON.stringify(agg.topicWise),
      weakTopicsJson: JSON.stringify(agg.weakTopics),
      strongTopicsJson: JSON.stringify(agg.strongTopics),
      predictedRankNextMock: predictedRank,
      parentNarrative,
      examId: input.examId,
    },
  })

  await trackAiUsage(tenantId, 1, { roleId: "R3" })
  await logEvent({
    tenantId,
    eventType: "coaching_ai_analysis_generated",
    properties: { analysisId: analysis.id, studentId: input.studentId, analysisType: "per_exam", examId: input.examId },
  })

  return { analysisId: analysis.id }
}

// ─── generateWeeklyAnalysis ──────────────────────────────────────────────────
export async function generateWeeklyAnalysis(
  tenantId: string,
  input: { studentId: string; weekStart: string | Date },
  llmOverride?: LlmFn,
): Promise<{ analysisId: string }> {
  const llm = llmOverride ?? createChatWithRetry

  const student = await db.coachingStudent.findFirst({ where: { id: input.studentId, tenantId }, select: { id: true, name: true } })
  if (!student) throw new Error("Student not found in this tenant")

  const weekStart = input.weekStart instanceof Date ? input.weekStart : new Date(input.weekStart)
  const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000)

  const attempts = await db.coachAttempt.findMany({
    where: {
      tenantId,
      studentId: input.studentId,
      submittedAt: { gte: weekStart, lt: weekEnd },
      status: { in: ["submitted", "graded", "needs_manual_grading", "published"] },
    },
    orderBy: { submittedAt: "asc" },
  })

  if (attempts.length === 0) throw new Error("No attempts in the given week")

  // Aggregate subject + topic-wise across all attempts
  const subjectWise: Record<string, number> = {}
  const topicWise: Record<string, number> = {}
  for (const att of attempts) {
    const agg = await aggregatePerExamScores(att)
    for (const [s, m] of Object.entries(agg.subjectWise)) subjectWise[s] = (subjectWise[s] || 0) + m
    for (const [t, m] of Object.entries(agg.topicWise)) topicWise[t] = (topicWise[t] || 0) + m
  }

  // Compute weak/strong topics from the merged topic-wise map (against implied max = sum of question marks in those attempts)
  // For simplicity in Phase 3, derive weak/strong by relative ranking: bottom 30% by score → weak, top 30% → strong.
  const topicEntries = Object.entries(topicWise).sort((a, b) => a[1] - b[1])
  const n = topicEntries.length
  const weakCut = Math.max(1, Math.floor(n * 0.3))
  const strongCut = Math.max(1, Math.floor(n * 0.3))
  const weakTopics = topicEntries.slice(0, weakCut).map(([key, score]) => {
    const [subject, topic] = key.split("|")
    return { subject, topic, scorePercent: score }
  })
  const strongTopics = topicEntries.slice(-strongCut).map(([key, score]) => {
    const [subject, topic] = key.split("|")
    return { subject, topic, scorePercent: score }
  })

  // Predict rank from last 4 attempts (regardless of week)
  const lastAttempts = await db.coachAttempt.findMany({
    where: { tenantId, studentId: input.studentId, status: { in: ["graded", "published"] }, rank: { not: null } },
    orderBy: { submittedAt: "asc" },
    select: { rank: true },
    take: 4,
  })
  const predictedRank = predictRankNextMock(lastAttempts.map((a) => a.rank ?? 0).filter((r) => r > 0))

  const recommendedDppIds = await recommendDppsForWeakTopics(tenantId, weakTopics)
  const attendancePercent = await attendancePercentForStudent(tenantId, input.studentId)
  const parentNarrative = await generateParentNarrative(
    student.name,
    subjectWise,
    attendancePercent,
    predictedRank,
    recommendedDppIds,
    llm,
  )

  const analysis = await db.coachAiAnalysis.create({
    data: {
      tenantId,
      studentId: input.studentId,
      analysisType: "weekly",
      analysisPeriodJson: JSON.stringify({ weekStart: weekStart.toISOString(), weekEnd: weekEnd.toISOString() }),
      subjectWiseScoreJson: JSON.stringify(subjectWise),
      topicWiseScoreJson: JSON.stringify(topicWise),
      weakTopicsJson: JSON.stringify(weakTopics),
      strongTopicsJson: JSON.stringify(strongTopics),
      predictedRankNextMock: predictedRank,
      parentNarrative,
      examId: null,
    },
  })

  await trackAiUsage(tenantId, 1, { roleId: "R3" })
  await logEvent({
    tenantId,
    eventType: "coaching_ai_analysis_generated",
    properties: { analysisId: analysis.id, studentId: input.studentId, analysisType: "weekly" },
  })

  return { analysisId: analysis.id }
}

// ─── getAnalysis ──────────────────────────────────────────────────────────────
export async function getAnalysis(tenantId: string, id: string) {
  const a = await db.coachAiAnalysis.findFirst({
    where: { id, tenantId },
    include: { student: { select: { id: true, name: true } }, exam: { select: { id: true, name: true, subject: true } } },
  })
  if (!a) return null
  return {
    ...a,
    subjectWiseScoreParsed: JSON.parse(a.subjectWiseScoreJson || "{}"),
    topicWiseScoreParsed: JSON.parse(a.topicWiseScoreJson || "{}"),
    weakTopicsParsed: a.weakTopicsJson ? JSON.parse(a.weakTopicsJson) : [],
    strongTopicsParsed: a.strongTopicsJson ? JSON.parse(a.strongTopicsJson) : [],
    analysisPeriodParsed: a.analysisPeriodJson ? JSON.parse(a.analysisPeriodJson) : {},
  }
}

// ─── listAnalyses ─────────────────────────────────────────────────────────────
export async function listAnalyses(
  tenantId: string,
  filter: { studentId?: string; analysisType?: string; limit?: number } = {},
) {
  const where: any = { tenantId }
  if (filter.studentId) where.studentId = filter.studentId
  if (filter.analysisType) where.analysisType = filter.analysisType
  const limit = Math.min(filter.limit ?? 20, 200)
  const rows = await db.coachAiAnalysis.findMany({
    where,
    include: { student: { select: { id: true, name: true } }, exam: { select: { id: true, name: true } } },
    orderBy: { generatedAt: "desc" },
    take: limit,
  })
  return { rows, total: rows.length, limit, offset: 0 }
}

// ─── recommendDpps ────────────────────────────────────────────────────────────
// Returns the saved recommended DPP IDs from the analysis's weakTopicsJson +
// re-queries the DPP table to enrich with names.
export async function recommendDpps(tenantId: string, analysisId: string) {
  const analysis = await db.coachAiAnalysis.findFirst({ where: { id: analysisId, tenantId } })
  if (!analysis) throw new Error("Analysis not found")
  const weakTopics = analysis.weakTopicsJson ? JSON.parse(analysis.weakTopicsJson) : []
  const enriched = await recommendDppsForWeakTopics(tenantId, weakTopics)
  // Attach DPP names
  const allDppIds = enriched.flatMap((e) => e.dppIds)
  const dppRows = await db.coachDpp.findMany({ where: { id: { in: allDppIds } }, select: { id: true, name: true, subject: true, topic: true, scheduledDate: true } })
  const dppMap = new Map(dppRows.map((d) => [d.id, d]))
  return enriched.map((e) => ({
    ...e,
    dpps: e.dppIds.map((id) => dppMap.get(id)).filter(Boolean),
  }))
}

// ─── sendToParent ─────────────────────────────────────────────────────────────
// Dispatches `coaching_performance_insight` WhatsApp template to parent +
// creates an AiActionProposal for audit + marks analysis.sentToParentAt.
export async function sendToParent(tenantId: string, analysisId: string): Promise<{ success: boolean; dev: boolean; messageId?: string; proposalId?: string; error?: string }> {
  const analysis = await db.coachAiAnalysis.findFirst({
    where: { id: analysisId, tenantId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true } } },
  })
  if (!analysis) throw new Error("Analysis not found")
  if (!analysis.student) throw new Error("Student not found")

  const phone = analysis.student.parentPhone || analysis.student.phone
  if (!phone) throw new Error("No parent phone on file")
  const parentName = analysis.student.parentName || "Parent"

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R3",
      proposalType: "recommendation",
      title: `Performance insight — ${analysis.student.name}`,
      description: `Send weekly performance narrative to ${parentName} for ${analysis.student.name}.`,
      actionData: JSON.stringify({
        analysisId,
        studentId: analysis.student.id,
        templateName: "coaching_performance_insight",
        channel: "whatsapp",
        parentNarrative: analysis.parentNarrative,
      }),
      status: "pending",
      autonomyTier: 1,
      behaviorMode: "automated",
      priority: "medium",
    },
  })

  let result
  try {
    result = await sendTemplateMessage(phone, "coaching_performance_insight", [
      parentName,
      analysis.student.name,
      analysis.parentNarrative || "",
    ])
  } catch (err: any) {
    result = { success: false, error: err?.message || String(err) }
  }

  await db.aiActionProposal.update({
    where: { id: proposal.id },
    data: { status: "executed", executedAt: new Date(), result: JSON.stringify(result) },
  })
  await db.coachAiAnalysis.update({
    where: { id: analysisId },
    data: { sentToParentAt: new Date() },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_ai_analysis_sent_to_parent",
    properties: { analysisId, studentId: analysis.student.id, success: result.success, dev: !!(result as any).dev },
  })

  return {
    success: result.success,
    dev: !!(result as any).dev,
    messageId: (result as any).messageId,
    error: (result as any).error,
    proposalId: proposal.id,
  }
}
