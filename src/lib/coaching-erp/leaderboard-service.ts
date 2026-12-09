// src/lib/coaching-erp/leaderboard-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Leaderboard: refresh, get, top-3, broadcast (Phase 1 stub).

import { db } from "../db"
import { logEvent } from "../api-helpers"

export interface RefreshLeaderboardInput {
  scope: "batch" | "course" | "all_batches"
  scopeId?: string | null  // batchId | courseName | null
  period: "weekly" | "monthly" | "term" | "all_time"
  periodStart: string | Date
  periodEnd: string | Date
}

// ─── refreshLeaderboard ──────────────────────────────────────────────────────
// Recompute rankings from published attempts in the period. Upserts the
// CoachLeaderboard row (unique on [tenantId, scope, scopeId, period, periodStart]).
export async function refreshLeaderboard(tenantId: string, input: RefreshLeaderboardInput) {
  const periodStart = input.periodStart instanceof Date ? input.periodStart : new Date(input.periodStart)
  const periodEnd = input.periodEnd instanceof Date ? input.periodEnd : new Date(input.periodEnd)

  // Build the attempt filter — use exam.examDate (which is fixed at exam
  // creation time) rather than attempt.startedAt (which is whenever the
  // student actually started the attempt — could be later than examDate
  // for async/take-home exams).
  const where: any = {
    tenantId,
    status: "published",
    exam: { examDate: { gte: periodStart, lte: periodEnd } },
  }
  if (input.scope === "batch") {
    if (!input.scopeId) throw new Error("scope=batch requires scopeId=batchId")
    where.exam.batchId = input.scopeId
  } else if (input.scope === "course") {
    if (!input.scopeId) throw new Error("scope=course requires scopeId=courseName")
    where.student = { courseName: input.scopeId }
  }
  // scope=all_batches → no extra filter

  const attempts = await db.coachAttempt.findMany({
    where,
    include: { student: { select: { id: true, name: true, batchId: true } } },
  })

  // Aggregate per student
  const totals = new Map<string, { studentId: string; studentName: string; totalMarks: number; attemptCount: number }>()
  for (const a of attempts) {
    const existing = totals.get(a.studentId) || { studentId: a.studentId, studentName: a.student.name, totalMarks: 0, attemptCount: 0 }
    existing.totalMarks += a.totalMarks
    existing.attemptCount++
    totals.set(a.studentId, existing)
  }
  const ranked = Array.from(totals.values()).sort((a, b) => b.totalMarks - a.totalMarks)
  const total = ranked.length
  const rankings = ranked.map((r, i) => ({
    studentId: r.studentId,
    studentName: r.studentName,
    totalMarks: r.totalMarks,
    attemptCount: r.attemptCount,
    rank: i + 1,
    percentile: total > 1 ? Math.round(((total - i - 1) / (total - 1)) * 10000) / 100 : 100,
  }))

  // Upsert leaderboard row
  const leaderboard = await db.coachLeaderboard.upsert({
    where: {
      tenantId_scope_scopeId_period_periodStart: {
        tenantId,
        scope: input.scope,
        scopeId: input.scopeId || null,
        period: input.period,
        periodStart,
      },
    },
    update: {
      periodEnd,
      rankingsJson: JSON.stringify(rankings),
    },
    create: {
      tenantId,
      scope: input.scope,
      scopeId: input.scopeId || null,
      period: input.period,
      periodStart,
      periodEnd,
      rankingsJson: JSON.stringify(rankings),
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_leaderboard_refreshed",
    properties: { leaderboardId: leaderboard.id, scope: input.scope, period: input.period, ranked: total },
  })
  return { leaderboardId: leaderboard.id, ranked: total, topThree: rankings.slice(0, 3) }
}

// ─── getLeaderboard ──────────────────────────────────────────────────────────
export async function getLeaderboard(
  tenantId: string,
  input: { scope: string; scopeId?: string | null; period: string },
) {
  const where: any = { tenantId, scope: input.scope, period: input.period }
  if (input.scopeId) where.scopeId = input.scopeId
  const rows = await db.coachLeaderboard.findMany({
    where,
    orderBy: { periodStart: "desc" },
    take: 10,
  })
  return rows.map((r) => ({
    ...r,
    rankingsParsed: JSON.parse(r.rankingsJson || "[]"),
  }))
}

// ─── getTopThree ─────────────────────────────────────────────────────────────
// Returns top-3 students for a specific exam (computed from attempts).
export async function getTopThree(tenantId: string, batchId: string, examId: string) {
  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, examId, status: "published" },
    include: { student: { select: { id: true, name: true, batchId: true } } },
    orderBy: [{ totalMarks: "desc" }, { submittedAt: "asc" }],
    take: 3,
  })
  return attempts.map((a, i) => ({
    studentId: a.student.id,
    studentName: a.student.name,
    totalMarks: a.totalMarks,
    rank: i + 1,
  }))
}

// ─── broadcastTopThree ──────────────────────────────────────────────────────
// Phase 1 STUB: logs to AiActionProposal. Phase 2 wires to WhatsApp broadcast.
export async function broadcastTopThree(tenantId: string, batchId: string, examId: string) {
  const topThree = await getTopThree(tenantId, batchId, examId)
  if (topThree.length === 0) throw new Error("No published attempts to broadcast")
  const batch = await db.coachingBatch.findFirst({ where: { id: batchId, tenantId }, select: { name: true, course: true } })
  const exam = await db.coachExam.findFirst({ where: { id: examId, tenantId }, select: { name: true } })

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R5",
      proposalType: "broadcast",
      title: `Top-3 leaderboard — ${exam?.name || "Exam"} (${batch?.name || "Batch"})`,
      description: `Broadcast top-3 results to all parents of the batch.\n1. ${topThree[0]?.studentName} (${topThree[0]?.totalMarks})\n2. ${topThree[1]?.studentName} (${topThree[1]?.totalMarks})\n3. ${topThree[2]?.studentName} (${topThree[2]?.totalMarks})`,
      actionData: JSON.stringify({
        batchId,
        examId,
        examName: exam?.name,
        batchName: batch?.name,
        course: batch?.course,
        topThree,
        channel: "whatsapp",
      }),
      status: "pending",
      autonomyTier: 2,
      behaviorMode: "predictive",
      priority: "medium",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_top_three_broadcast_proposed",
    properties: { proposalId: proposal.id, batchId, examId },
  })
  return proposal
}
