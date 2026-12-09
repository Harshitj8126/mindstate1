// tests/coaching-ai-analysis.test.ts
//
// Phase 3 — Coaching ERP AI Edge
// Tests: ai-analysis-service.generatePerExamAnalysis, generateWeeklyAnalysis,
// getAnalysis, listAnalyses, recommendDpps, sendToParent. LLM mocked via DI.
//
// Run via: `bun tests/coaching-ai-analysis.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  generatePerExamAnalysis, generateWeeklyAnalysis, getAnalysis, listAnalyses,
  recommendDpps, sendToParent,
} from "../src/lib/coaching-erp/ai-analysis-service"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

// ─── Mock LLM for parent narrative ──────────────────────────────────────────
function mockLlm(_body: any): Promise<any> {
  return Promise.resolve({
    choices: [{ message: { content: "Aarav scored 75% in Physics — strong in Mechanics, weak in Optics. Predicted next mock rank: 45. Recommended DPPs: DPP #12, DPP #15." } }],
    usage: { total_tokens: 100 },
    model: "mock-llm",
  })
}

async function run() {
  console.log("=== Phase 3 — Coaching AI Analysis Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P3-Analysis ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p3-ana-${unique}@test.com`, name: "P3 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  const student = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Aarav Test", phone: "+919876500001", parentName: "Parent", parentPhone: "+919876500002", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })
  console.log(`  Tenant: ${tenant.id} · Student: ${student.id}`)

  try {
    // ─── 1. Per-exam analysis: setup attempt + verify aggregation ──────────
    console.log("\n1. generatePerExamAnalysis — subject + topic aggregation...")
    let analysisId = ""
    {
      // Create 4 questions across 4 subjects with topics
      const qPhysics = await db.coachQuestion.create({
        data: { tenantId: tenant.id, subject: "Physics", topic: "Mechanics", difficulty: "medium", questionType: "mcq_single", questionText: "Q1?", marks: 25, correctAnswerJson: JSON.stringify({ key: "A" }) },
      })
      const qMaths = await db.coachQuestion.create({
        data: { tenantId: tenant.id, subject: "Maths", topic: "Calculus", difficulty: "medium", questionType: "mcq_single", questionText: "Q2?", marks: 25, correctAnswerJson: JSON.stringify({ key: "B" }) },
      })
      const qChem = await db.coachQuestion.create({
        data: { tenantId: tenant.id, subject: "Chemistry", topic: "Organic", difficulty: "hard", questionType: "mcq_single", questionText: "Q3?", marks: 25, correctAnswerJson: JSON.stringify({ key: "C" }) },
      })
      const qBio = await db.coachQuestion.create({
        data: { tenantId: tenant.id, subject: "Biology", topic: "Genetics", difficulty: "easy", questionType: "mcq_single", questionText: "Q4?", marks: 25, correctAnswerJson: JSON.stringify({ key: "D" }) },
      })

      const exam = await db.coachExam.create({
        data: { tenantId: tenant.id, batchId: batch.id, name: "Mock 1", subject: "Physics", examDate: new Date(), totalMarks: 100, durationMinutes: 180, questionPaperJson: "[]", status: "results_published" },
      })

      // Attempt: 60/100 Physics, 80/100 Maths, 30/100 Chemistry, 90/100 Biology
      const attempt = await db.coachAttempt.create({
        data: {
          tenantId: tenant.id,
          examId: exam.id,
          studentId: student.id,
          submittedAt: new Date(),
          answersJson: JSON.stringify([
            { questionId: qPhysics.id, isCorrect: false, awardedMarks: 15 },  // 15/25 = 60% on Mechanics (medium)
            { questionId: qMaths.id, isCorrect: true, awardedMarks: 20 },      // 20/25 = 80% on Calculus (strong)
            { questionId: qChem.id, isCorrect: false, awardedMarks: 7 },       // 7/25 = 28% on Organic (weak)
            { questionId: qBio.id, isCorrect: true, awardedMarks: 22 },       // 22/25 = 88% on Genetics (strong)
          ]),
          totalMarks: 64,
          status: "published",
          rank: 50,
        },
      })

      // Mark some attendance (60% present — 3 present, 2 absent over 5 days)
      const today = new Date(); today.setUTCHours(0, 0, 0, 0)
      for (let i = 0; i < 5; i++) {
        const d = new Date(today); d.setUTCDate(d.getUTCDate() - i)
        await db.coachingAttendance.create({
          data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: d, status: i < 3 ? "present" : "absent" },
        }).catch(() => {}) // unique constraint may fire if previous test run leftover
      }

      const r = await generatePerExamAnalysis(tenant.id, { studentId: student.id, examId: exam.id }, mockLlm)
      assert(!!r.analysisId, "generatePerExamAnalysis returns analysisId")
      analysisId = r.analysisId

      const analysis = await getAnalysis(tenant.id, analysisId)
      assert(!!analysis, "getAnalysis returns the analysis")
      assertEqual(analysis!.analysisType, "per_exam", "analysisType = per_exam")
      assertEqual(analysis!.examId, exam.id, "examId matches")

      // Subject-wise aggregation
      const subjectWise = analysis!.subjectWiseScoreParsed
      assertEqual(subjectWise["Physics"], 15, "Physics score = 15")
      assertEqual(subjectWise["Maths"], 20, "Maths score = 20")
      assertEqual(subjectWise["Chemistry"], 7, "Chemistry score = 7")
      assertEqual(subjectWise["Biology"], 22, "Biology score = 22")

      // Topic-wise aggregation: keys are "subject|topic"
      const topicWise = analysis!.topicWiseScoreParsed
      assertEqual(topicWise["Physics|Mechanics"], 15, "Physics|Mechanics = 15")
      assertEqual(topicWise["Chemistry|Organic"], 7, "Chemistry|Organic = 7")

      // Weak topics: score < 50% of max
      const weak = analysis!.weakTopicsParsed
      assert(weak.length >= 1, `Weak topics ≥1 (got ${weak.length})`)
      const chemWeak = weak.find((w: any) => w.subject === "Chemistry" && w.topic === "Organic")
      assert(!!chemWeak, "Chemistry|Organic is weak (7/25 = 28%)")
      const bioStrong = analysis!.strongTopicsParsed.find((s: any) => s.subject === "Biology" && s.topic === "Genetics")
      assert(!!bioStrong, "Biology|Genetics is strong (22/25 = 88%)")

      // Parent narrative is non-empty
      assert(!!analysis!.parentNarrative && analysis!.parentNarrative.length > 10, "parentNarrative is a non-empty string")
      assert(/Aarav|scored/i.test(analysis!.parentNarrative), "parentNarrative mentions student/score")
    }
    console.log()

    // ─── 2. recommendDpps ────────────────────────────────────────────────
    console.log("2. recommendDpps (matches DPPs to weak topics)...")
    {
      // Create 2 DPPs for Chemistry/Organic (weak topic)
      const dpp1 = await db.coachDpp.create({
        data: { tenantId: tenant.id, batchId: batch.id, subject: "Chemistry", topic: "Organic", name: "DPP #12 - Organic", scheduledDate: new Date(), submissionDeadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), questionsJson: "[]", status: "scheduled" },
      })
      const dpp2 = await db.coachDpp.create({
        data: { tenantId: tenant.id, batchId: batch.id, subject: "Chemistry", topic: "Organic", name: "DPP #15 - Organic Advanced", scheduledDate: new Date(), submissionDeadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), questionsJson: "[]", status: "scheduled" },
      })
      // And one DPP for Maths (strong topic — should NOT be recommended)
      const dpp3 = await db.coachDpp.create({
        data: { tenantId: tenant.id, batchId: batch.id, subject: "Maths", topic: "Calculus", name: "DPP #99 - Calculus", scheduledDate: new Date(), submissionDeadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), questionsJson: "[]", status: "scheduled" },
      })

      const r = await recommendDpps(tenant.id, analysisId)
      assert(r.length >= 1, `recommendDpps returns ≥1 weak topic entry (got ${r.length})`)
      const chemEntry = r.find((e: any) => e.subject === "Chemistry" && e.topic === "Organic")
      assert(!!chemEntry, "Chemistry|Organic entry exists")
      assert(chemEntry!.dppIds.includes(dpp1.id), "Recommended DPPs include DPP #12")
      assert(chemEntry!.dppIds.includes(dpp2.id), "Recommended DPPs include DPP #15")
      assert(chemEntry!.dppIds.length <= 3, "Max 3 DPPs per weak topic")

      // Maths (strong topic) should not be in recommendations
      const mathsEntry = r.find((e: any) => e.subject === "Maths")
      assert(!mathsEntry || mathsEntry.dppIds.length === 0, "Maths (strong) is NOT in weak-topic recommendations")
    }
    console.log()

    // ─── 3. sendToParent ─────────────────────────────────────────────────
    console.log("3. sendToParent (WhatsApp dispatch + AiActionProposal audit)...")
    {
      const r = await sendToParent(tenant.id, analysisId)
      assertEqual(r.success, true, "sendToParent returns success=true")
      assertEqual(r.dev, true, "sendToParent dev mode (no WHATSAPP_TOKEN) returns dev=true")
      assert(!!r.proposalId, "sendToParent creates AiActionProposal (proposalId set)")

      const analysis = await getAnalysis(tenant.id, analysisId)
      assert(!!analysis!.sentToParentAt, "sentToParentAt set after sendToParent")

      const proposal = await db.aiActionProposal.findUnique({ where: { id: r.proposalId! } })
      assert(!!proposal, "AiActionProposal row exists")
      assertEqual(proposal!.status, "executed", "Proposal status = executed")
      assertEqual(proposal!.proposalType, "recommendation", "Proposal type = recommendation")
    }
    console.log()

    // ─── 4. listAnalyses ─────────────────────────────────────────────────
    console.log("4. listAnalyses...")
    {
      const list = await listAnalyses(tenant.id, { studentId: student.id })
      assert(list.rows.length >= 1, `listAnalyses returns ≥1 (got ${list.rows.length})`)
      const listByType = await listAnalyses(tenant.id, { analysisType: "per_exam" })
      assert(listByType.rows.length >= 1, "Filter by analysisType=per_exam works")
    }
    console.log()

    // ─── 5. Weekly analysis ──────────────────────────────────────────────
    console.log("5. generateWeeklyAnalysis (aggregates last 7 days of attempts)...")
    {
      // Create 3 attempts in the last 7 days + 1 attempt 14 days ago (should be excluded)
      const weekStart = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) // 5 days ago
      const farPast = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) // 14 days ago

      const mkAttempt = async (date: Date, marks: number, rank?: number) => {
        const exam = await db.coachExam.create({
          data: { tenantId: tenant.id, batchId: batch.id, name: `Exam ${date.toISOString()}`, subject: "Physics", examDate: date, totalMarks: 100, durationMinutes: 180, questionPaperJson: "[]", status: "results_published" },
        })
        // Reuse qPhysics from step 1
        const q = await db.coachQuestion.create({
          data: { tenantId: tenant.id, subject: "Physics", topic: "Mechanics", difficulty: "medium", questionType: "mcq_single", questionText: `WQ ${date.toISOString()}?`, marks: 100, correctAnswerJson: JSON.stringify({ key: "A" }) },
        })
        return db.coachAttempt.create({
          data: {
            tenantId: tenant.id,
            examId: exam.id,
            studentId: student.id,
            submittedAt: date,
            answersJson: JSON.stringify([{ questionId: q.id, awardedMarks: marks, isCorrect: marks > 50 }]),
            totalMarks: marks,
            status: "published",
            rank,
          },
        })
      }

      await mkAttempt(weekStart, 70, 40)
      await mkAttempt(new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), 80, 35)
      await mkAttempt(new Date(Date.now() - 1 * 24 * 60 * 60 * 1000), 90, 30)
      await mkAttempt(farPast, 60, 60) // should be EXCLUDED

      const r = await generateWeeklyAnalysis(tenant.id, { studentId: student.id, weekStart: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }, mockLlm)
      assert(!!r.analysisId, "generateWeeklyAnalysis returns analysisId")

      const analysis = await getAnalysis(tenant.id, r.analysisId)
      assertEqual(analysis!.analysisType, "weekly", "analysisType = weekly")
      assert(!!analysis!.analysisPeriodParsed.weekStart, "Weekly analysis has weekStart")
      assert(!!analysis!.analysisPeriodParsed.weekEnd, "Weekly analysis has weekEnd")
      assert(!!analysis!.parentNarrative, "Weekly analysis has parent narrative")

      // Predicted rank: at least 2 attempts have ranks → predictedRank should not be null
      // (We created 4 attempts in step 1 + weekly — total >2, so prediction should work.)
      assert(analysis!.predictedRankNextMock != null, `Predicted next mock rank is non-null (got ${analysis!.predictedRankNextMock})`)
      assert(analysis!.predictedRankNextMock! >= 1, "Predicted rank is ≥1")
    }
    console.log()

    // ─── 6. Per-exam analysis — no attempt ───────────────────────────────
    console.log("6. generatePerExamAnalysis with no attempt → error...")
    {
      const exam = await db.coachExam.create({
        data: { tenantId: tenant.id, batchId: batch.id, name: "Empty Exam", subject: "Physics", examDate: new Date(), totalMarks: 100, durationMinutes: 180, questionPaperJson: "[]", status: "results_published" },
      })
      try {
        await generatePerExamAnalysis(tenant.id, { studentId: student.id, examId: exam.id }, mockLlm)
        assert(false, "Should throw on no attempt")
      } catch (e: any) { assert(/No attempt/.test(e.message), `Throws "No attempt" (got: ${e.message})`) }
    }
  } finally {
    console.log("\nCleaning up...")
    try {
      await db.coachAiAnalysis.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachAttempt.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachDpp.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachQuestion.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachExam.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingAttendance.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachParentOtp.deleteMany({ where: { tenantId: tenant.id } })
      await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
      await db.user.deleteMany({ where: { tenantId: tenant.id } })
      await db.tenant.delete({ where: { id: tenant.id } })
      console.log("  Cleanup done.")
    } catch (e: any) {
      console.error("  Cleanup failed:", e?.message || e)
    }
  }

  console.log(`\n=== AI Analysis: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((e) => { console.error("Test crashed:", e); process.exit(1) })
