// tests/coaching-performance.test.ts
//
// Phase 1 — Coaching ERP Academic Core
// Tests: Report card generation + publish + PDF, performance trends, topic
// mastery, leaderboard refresh, scholarship CRUD + renewal eligibility + revoke.
//
// Run via: `bun tests/coaching-performance.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  generateReportCard, getReportCard, publishReportCard, sendToParent,
} from "../src/lib/coaching-erp/report-card-service"
import {
  getStudentPerformance, getSubjectWiseTrends, getTopicWiseMastery, getClassAverage,
} from "../src/lib/coaching-erp/performance-service"
import { refreshLeaderboard, getLeaderboard, getTopThree, broadcastTopThree } from "../src/lib/coaching-erp/leaderboard-service"
import {
  createScholarship, listScholarships, getScholarship, updateScholarship,
  revokeScholarship, checkRenewalEligibility,
} from "../src/lib/coaching-erp/scholarship-service"
import { createExam, publishExam, generateExamRanking } from "../src/lib/coaching-erp/exam-service"
import { publishAttempt } from "../src/lib/coaching-erp/attempt-service"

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

async function run() {
  console.log("=== Phase 1 — Coaching Performance Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P1Perf Test ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p1perf-${unique}@test.com`, name: "P1 Perf Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })

  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `PerfBatch ${unique}`, course: "JEE Main", startDate: new Date("2025-04-01"), endDate: new Date("2026-03-31"), timing: "07:00-10:00" },
  })
  // Create 5 students in the batch
  const students = await Promise.all([
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "Perf1", phone: "+919877700001", batchId: batch.id, courseName: "JEE Main", parentName: "P1", parentPhone: "+919877700010" } }),
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "Perf2", phone: "+919877700002", batchId: batch.id, courseName: "JEE Main", parentName: "P2", parentPhone: "+919877700020" } }),
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "Perf3", phone: "+919877700003", batchId: batch.id, courseName: "JEE Main", parentName: "P3", parentPhone: "+919877700030" } }),
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "Perf4", phone: "+919877700004", batchId: batch.id, courseName: "JEE Main", parentName: "P4", parentPhone: "+919877700040" } }),
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "Perf5", phone: "+919877700005", batchId: batch.id, courseName: "JEE Main", parentName: "P5", parentPhone: "+919877700050" } }),
  ])

  try {
    // ─── 1. Create 4 exams + 4 published attempts per student ─────────────
    console.log("1. Setup: 4 exams + 4 published attempts per student...")
    const exams: any[] = []
    for (let i = 0; i < 4; i++) {
      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: `PerfExam ${i + 1} - Physics`, subject: "Physics",
        examDate: new Date(`2025-0${i + 4}-15`),  // Apr..Jul 2025 (within 2025-26 academic year)
        totalMarks: 100, questionPaperJson: [{ questionId: "q1", marks: 100 }],
      })
      await publishExam(tenant.id, exam.id)
      exams.push(exam)
    }

    // Create + publish an attempt per student per exam with different marks
    // Each student gets a different "profile" — Perf1 strong (90+), Perf2 medium (60), Perf3 weak (30), Perf4 absent, Perf5 mixed
    for (const exam of exams) {
      const marksByStudent: Record<string, number> = {
        [students[0].id]: 90 + Math.floor(Math.random() * 10),
        [students[1].id]: 60 + Math.floor(Math.random() * 5),
        [students[2].id]: 30 + Math.floor(Math.random() * 10),
        [students[3].id]: 0,  // absent → no attempt at all
        [students[4].id]: 75 + Math.floor(Math.random() * 15),
      }
      for (const student of students) {
        const m = marksByStudent[student.id]
        if (m === 0) continue  // skip absent
        const now = new Date()
        const attempt = await db.coachAttempt.create({
          data: {
            tenantId: tenant.id, examId: exam.id, studentId: student.id,
            startedAt: now, submittedAt: new Date(now.getTime() + 60000),
            answersJson: "[]", autoGradedMarks: m, totalMarks: m, status: "graded",
          },
        })
        await publishAttempt(tenant.id, attempt.id)
      }
      // Generate ranks so checkRenewalEligibility can use latestAttempt.rank
      await generateExamRanking(tenant.id, exam.id)
    }
    console.log("  Setup done.")
    console.log()

    // ─── 2. Report card generation for Perf1 ──────────────────────────────
    console.log("2. Report card generation for Perf1 (4 exams)...")
    {
      const rc = await generateReportCard(tenant.id, {
        studentId: students[0].id, academicYear: "2025-26", term: "Q1",
      })
      assertEqual(rc.status, "draft", "New report card status is 'draft'")
      assert(rc.totalMarks > 0, `Total marks > 0 (got ${rc.totalMarks})`)
      assertEqual(rc.totalMaxMarks, 400, "Total max marks = 4 × 100 = 400")
      assert(rc.percentage >= 80, `Perf1 percentage ≥80 (got ${rc.percentage})`)

      // subjectWiseMarksJson should have "Physics"
      const subjects = JSON.parse(rc.subjectWiseMarksJson)
      assert(!!subjects.Physics, "subjectWiseMarks has Physics")
      assertEqual(subjects.Physics.maxMarks, 400, "Physics maxMarks = 400")

      // classRank / batchRank — Perf1 should be rank 1 (highest marks)
      assert(!!rc.classRank, "classRank is set")
      assert(!!rc.batchRank, "batchRank is set")
      assertEqual(rc.batchRank, 1, "Perf1 is rank 1 in batch (highest marks)")

      // percentile — Perf1 should have percentile 100 (best)
      assertEqual(rc.percentile, 100, "Perf1 percentile = 100 (best in batch)")
    }
    console.log()

    // ─── 3. Report card publish + PDF URL ──────────────────────────────────
    console.log("3. Report card publish + PDF URL...")
    {
      const rc = await generateReportCard(tenant.id, {
        studentId: students[0].id, academicYear: "2025-26", term: "Q2",
      })
      const published = await publishReportCard(tenant.id, rc.id)
      assertEqual(published.status, "published", "Published report card status")
      assert(!!published.pdfUrl, "PDF URL is set after publish")
      assert(/data:text\/html/.test(published.pdfUrl), "PDF URL is a data:text/html URL (Phase 1 stub)")
    }
    console.log()

    // ─── 4. sendToParent stub ───────────────────────────────────────────
    console.log("4. sendToParent stub → AiActionProposal...")
    {
      const rc = await generateReportCard(tenant.id, {
        studentId: students[1].id, academicYear: "2025-26", term: "Q1",
      })
      await publishReportCard(tenant.id, rc.id)
      const proposal = await sendToParent(tenant.id, rc.id)
      assert(!!proposal, "sendToParent returns a proposal")
      assertEqual(proposal.proposalType, "broadcast", "Proposal type is broadcast")
      assert(/coaching_result_published/.test(proposal.actionData), "Action data references template")
    }
    console.log()

    // ─── 5. Subject-wise trends (last 6 exams) ────────────────────────────
    console.log("5. Subject-wise trends (last 6 exams)...")
    {
      const trends = await getSubjectWiseTrends(tenant.id, students[0].id, 6)
      assert(trends.length === 4, `Perf1 has 4 attempts → 4 trends (got ${trends.length})`)
      assert(trends.every((t: any) => t.subject === "Physics"), "All trends are Physics (Phase 1 only Physics exams)")
      assert(trends.every((t: any) => t.percentage >= 0 && t.percentage <= 100), "All percentages 0-100")
    }
    console.log()

    // ─── 6. Topic-wise mastery ────────────────────────────────────────────
    console.log("6. Topic-wise mastery for Physics...")
    {
      // Create a question with topic "Mechanics" to ensure the topic exists
      await db.coachQuestion.create({
        data: {
          tenantId: tenant.id, subject: "Physics", topic: "Mechanics",
          questionType: "mcq_single", questionText: "Mechanics Q",
          correctAnswerJson: JSON.stringify("A"), marks: 4,
        },
      })
      const mastery = await getTopicWiseMastery(tenant.id, students[0].id, "Physics")
      assertEqual(mastery.subject, "Physics", "Mastery subject = Physics")
      // Even if there are no published attempts with answers referencing the question,
      // mastery.topics should be a dict (could be empty)
      assert(typeof mastery.topics === "object", "topics is an object")
    }
    console.log()

    // ─── 7. Class average for the batch ──────────────────────────────────
    console.log("7. Class average for the batch...")
    {
      const avg = await getClassAverage(tenant.id, batch.id)
      assertEqual(avg.batchId, batch.id, "Class average batchId matches")
      assert(Array.isArray(avg.examAverages), "examAverages is an array")
      assert(avg.examAverages.length >= 1, "At least 1 exam has averages")
    }
    console.log()

    // ─── 8. Leaderboard refresh + get ────────────────────────────────────
    console.log("8. Leaderboard refresh + get...")
    {
      const periodStart = new Date("2025-04-01")
      const periodEnd = new Date("2026-03-31")
      const refreshed = await refreshLeaderboard(tenant.id, {
        scope: "batch", scopeId: batch.id, period: "term", periodStart, periodEnd,
      })
      assertEqual(refreshed.ranked, 4, `4 students ranked (Perf4 had 0 attempts → excluded) (got ${refreshed.ranked})`)
      assert(refreshed.topThree.length >= 1, "Top-3 has entries")

      // Top scorer is Perf1
      assertEqual(refreshed.topThree[0].studentName, "Perf1", "Perf1 is rank 1")

      // getLeaderboard retrieves the row
      const rows = await getLeaderboard(tenant.id, { scope: "batch", scopeId: batch.id, period: "term" })
      assert(rows.length >= 1, "getLeaderboard returns ≥1 row")
      const rankings = JSON.parse(rows[0].rankingsJson || "[]")
      assertEqual(rankings.length, 4, "rankings JSON has 4 entries")

      // Verify rank 1 = Perf1
      assertEqual(rankings[0].rank, 1, "First ranking entry is rank 1")
      assertEqual(rankings[0].studentName, "Perf1", "First ranking entry is Perf1")
    }
    console.log()

    // ─── 9. getTopThree for an exam ──────────────────────────────────────
    console.log("9. getTopThree for an exam...")
    {
      const top = await getTopThree(tenant.id, batch.id, exams[0].id)
      assert(top.length >= 1, "Top-3 has entries")
      assertEqual(top[0].rank, 1, "Top scorer is rank 1")
    }
    console.log()

    // ─── 10. broadcastTopThree stub ──────────────────────────────────────
    console.log("10. broadcastTopThree stub → AiActionProposal...")
    {
      const proposal = await broadcastTopThree(tenant.id, batch.id, exams[0].id)
      assert(!!proposal, "broadcastTopThree returns a proposal")
      assertEqual(proposal.proposalType, "broadcast", "Proposal type is broadcast")
      assert(/Top-3/.test(proposal.title), "Title contains 'Top-3'")
    }
    console.log()

    // ─── 11. Scholarship create + list ───────────────────────────────────
    console.log("11. Scholarship create + list...")
    {
      const s = await createScholarship(tenant.id, {
        studentId: students[0].id, type: "merit", percentage: 50,
        validFrom: new Date("2025-04-01"), validTo: new Date("2026-03-31"),
        renewalCondition: "rank < 50 in next mock",
        approvedBy: user.id, notes: "Top performer scholarship",
      })
      assertEqual(s.status, "active", "New scholarship is active")
      assertEqual(s.type, "merit", "Type is merit")

      const list = await listScholarships(tenant.id, {})
      assert(list.total >= 1, "listScholarships returns ≥1")
    }
    console.log()

    // ─── 12. Scholarship renewal eligibility ─────────────────────────────
    console.log("12. Scholarship renewal eligibility (rank < 50)...")
    {
      const s = await createScholarship(tenant.id, {
        studentId: students[1].id, type: "merit", percentage: 25,
        validFrom: new Date("2025-04-01"), validTo: new Date("2026-03-31"),
        renewalCondition: "rank < 50 in next mock",
        approvedBy: user.id,
      })
      // Perf1 (rank 1) → eligible (rank < 50)
      // Need to link the scholarship to a student with rank 1 — we gave it to Perf2 (rank 2)
      // Actually we linked to students[1] = Perf2 → rank 2 → still < 50 → eligible
      const eligibility = await checkRenewalEligibility(tenant.id, s.id)
      assertEqual(eligibility.eligible, true, "Perf2 with rank 2 < 50 → eligible")
      assert(eligibility.latestRank !== undefined, "Latest rank is set")
    }
    console.log()

    // ─── 13. Scholarship renewal eligibility — NOT met ────────────────────
    console.log("13. Scholarship renewal eligibility — NOT met (rank > 50)...")
    {
      // Use a scholarship with condition rank < 2 but a student at rank 3 → not eligible
      // Actually all our students have rank 1-4. Set condition rank < 3 → Perf3 (rank 3) NOT eligible
      // Need a student with rank > 2. Use students[2] = Perf3 (lowest performer).
      const s = await createScholarship(tenant.id, {
        studentId: students[2].id, type: "merit", percentage: 10,
        validFrom: new Date("2025-04-01"), validTo: new Date("2026-03-31"),
        renewalCondition: "rank < 2 in next mock",
        approvedBy: user.id,
      })
      const eligibility = await checkRenewalEligibility(tenant.id, s.id)
      assertEqual(eligibility.eligible, false, "Perf3 (rank 3) NOT eligible for rank<2 condition")
      assert(/not < 2/.test(eligibility.reason), `Reason mentions "not < 2" (got: ${eligibility.reason})`)
    }
    console.log()

    // ─── 14. Scholarship revoke ──────────────────────────────────────────
    console.log("14. Scholarship revoke...")
    {
      const s = await createScholarship(tenant.id, {
        studentId: students[3].id, type: "financial_need", percentage: 75,
        validFrom: new Date("2025-04-01"), validTo: new Date("2026-03-31"),
        approvedBy: user.id,
      })
      const revoked = await revokeScholarship(tenant.id, s.id, "Student left the institute")
      assertEqual(revoked.status, "revoked", "Revoke sets status to 'revoked'")
      assert(!!revoked.validTo, "validTo is set on revoke")

      // Double-revoke → error
      try {
        await revokeScholarship(tenant.id, s.id, "Second revoke")
        assert(false, "Double revoke should have thrown")
      } catch (e: any) {
        assert(/already revoked/.test(e.message), "Double revoke throws 'already revoked'")
      }
    }
    console.log()

    // ─── 15. getScholarship + updateScholarship ──────────────────────────
    console.log("15. getScholarship + updateScholarship...")
    {
      const s = await createScholarship(tenant.id, {
        studentId: students[4].id, type: "talent", percentage: 30,
        validFrom: new Date("2025-04-01"), validTo: new Date("2026-03-31"),
        approvedBy: user.id,
      })
      const fetched = await getScholarship(tenant.id, s.id)
      assertEqual(fetched.type, "talent", "getScholarship returns type")

      const updated = await updateScholarship(tenant.id, s.id, { percentage: 40, notes: "Updated" })
      assertEqual(updated.percentage, 40, "Update percentage works")
      assertEqual(updated.notes, "Updated", "Update notes works")
    }
    console.log()

    // ─── 16. Scholarship invalid type ───────────────────────────────────
    console.log("16. Scholarship invalid type → error...")
    {
      try {
        await createScholarship(tenant.id, {
          studentId: students[0].id, type: "invalid_type", percentage: 50,
          validFrom: new Date("2025-04-01"),
        })
        assert(false, "Should have thrown for invalid type")
      } catch (e: any) {
        assert(/Invalid scholarship type/.test(e.message), "Throws for invalid scholarship type")
      }
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    await db.coachAttempt.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachReportCard.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachPerformanceAnalytics.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachLeaderboard.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachScholarship.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachExam.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachQuestion.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.analyticsEvent.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log("  Done.")
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((e) => {
  console.error("Fatal:", e)
  process.exit(1)
})
