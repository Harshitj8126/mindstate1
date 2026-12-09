// tests/coaching-exams.test.ts
//
// Phase 1 — Coaching ERP Academic Core
// Tests: Exam CRUD with draft-only edit/delete constraint, publishExam,
// generateExamRanking, Test series CRUD + enroll, DPP CRUD + submit + auto-grade,
// Mock test create + generateRanks, Exam stats.
//
// Run via: `bun tests/coaching-exams.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  createExam, listExams, getExam, updateExam, publishExam, generateExamRanking, getExamStats, deleteExam,
} from "../src/lib/coaching-erp/exam-service"
import {
  createTestSeries, listTestSeries, getTestSeries, updateTestSeries, deleteTestSeries, enrollStudent,
} from "../src/lib/coaching-erp/test-series-service"
import {
  createDpp, listDpps, getDpp, updateDpp, deleteDpp, submitDppAttempt,
} from "../src/lib/coaching-erp/dpp-service"
import { createMockTest, listMockTests, getMockTest, generateRanks } from "../src/lib/coaching-erp/mock-test-service"
import { startAttempt, submitAttempt, autoGradeAttempt, publishAttempt } from "../src/lib/coaching-erp/attempt-service"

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
  console.log("=== Phase 1 — Coaching Exams Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P1Exam Test ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p1exam-${unique}@test.com`, name: "P1 Exam Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  // Pre-create a batch + a few students
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `ExamBatch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  const students = await Promise.all([
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "S1", phone: "+919876600001", batchId: batch.id, courseName: "JEE Main" } }),
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "S2", phone: "+919876600002", batchId: batch.id, courseName: "JEE Main" } }),
    db.coachingStudent.create({ data: { tenantId: tenant.id, name: "S3", phone: "+919876600003", batchId: batch.id, courseName: "JEE Main" } }),
  ])

  try {
    // ─── 1. Exam CRUD with draft-only edit/delete ────────────────────────────
    console.log("1. Exam CRUD with draft-only edit/delete constraint...")
    {
      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: "Test 1 - Physics", subject: "Physics", examDate: new Date("2026-04-15"),
        totalMarks: 100, durationMinutes: 180, questionPaperJson: [{ questionId: "q1", marks: 100, negativeMarks: 0 }],
      })
      assertEqual(exam.status, "draft", "New exam status is 'draft'")
      assert(!!exam.id, "Exam ID is set")

      // Get
      const fetched = await getExam(tenant.id, exam.id)
      assertEqual(fetched.name, "Test 1 - Physics", "getExam returns the exam")

      // Update (allowed in draft)
      const updated = await updateExam(tenant.id, exam.id, { name: "Test 1 - Physics v2", totalMarks: 80 })
      assertEqual(updated.name, "Test 1 - Physics v2", "Update name works in draft")
      assertEqual(updated.totalMarks, 80, "Update totalMarks works")

      // Publish → status = scheduled
      const published = await publishExam(tenant.id, exam.id)
      assertEqual(published.status, "scheduled", "publishExam sets status to scheduled")

      // Update after publish → error
      try {
        await updateExam(tenant.id, exam.id, { name: "Should Fail" })
        assert(false, "Update after publish should have thrown")
      } catch (e: any) {
        assert(/Cannot edit exam/.test(e.message), "Update after publish throws (draft-only edit)")
      }

      // Delete after publish → error
      try {
        await deleteExam(tenant.id, exam.id)
        assert(false, "Delete after publish should have thrown")
      } catch (e: any) {
        assert(/Cannot delete exam/.test(e.message), "Delete after publish throws (draft-only delete)")
      }
    }
    console.log()

    // ─── 2. Draft exam can be deleted ───────────────────────────────────────
    console.log("2. Draft exam can be deleted...")
    {
      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: "Draft Delete Me", subject: "Chemistry", examDate: new Date("2026-04-20"),
        questionPaperJson: [],
      })
      const result = await deleteExam(tenant.id, exam.id)
      assertEqual(result.deleted, true, "deleteExam returns deleted:true")

      const after = await getExam(tenant.id, exam.id)
      assertEqual(after, null, "getExam after delete returns null")
    }
    console.log()

    // ─── 3. listExams with filters ──────────────────────────────────────────
    console.log("3. listExams with subject filter...")
    {
      await createExam(tenant.id, { batchId: batch.id, name: "Maths 1", subject: "Maths", examDate: new Date("2026-05-01"), questionPaperJson: [] })
      await createExam(tenant.id, { batchId: batch.id, name: "Bio 1", subject: "Biology", examDate: new Date("2026-05-02"), questionPaperJson: [] })
      const mathsList = await listExams(tenant.id, { subject: "Maths" })
      assertEqual(mathsList.total, 1, "listExams with subject=Maths returns 1")

      const allList = await listExams(tenant.id, {})
      assert(allList.total >= 2, `listExams without filter returns ≥2 (got ${allList.total})`)
    }
    console.log()

    // ─── 4. generateExamRanking + Exam stats ─────────────────────────────────
    console.log("4. generateExamRanking + getExamStats...")
    {
      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: "Rank Test", subject: "Physics", examDate: new Date("2026-04-15"),
        totalMarks: 100, passPercentage: 35,
        questionPaperJson: [{ questionId: "q1", marks: 100, negativeMarks: 0 }],
        answerKeyJson: { q1: "A" },
      })
      await publishExam(tenant.id, exam.id)

      // Create 3 attempts for 3 students with different marks
      // Direct insert via db (skip the full attempt lifecycle for simplicity)
      const now = new Date()
      const attemptS1 = await db.coachAttempt.create({
        data: { tenantId: tenant.id, examId: exam.id, studentId: students[0].id, startedAt: now, submittedAt: new Date(now.getTime() + 60000), answersJson: "[]", autoGradedMarks: 90, totalMarks: 90, status: "graded" },
      })
      const attemptS2 = await db.coachAttempt.create({
        data: { tenantId: tenant.id, examId: exam.id, studentId: students[1].id, startedAt: now, submittedAt: new Date(now.getTime() + 30000), answersJson: "[]", autoGradedMarks: 90, totalMarks: 90, status: "graded" },
      })
      const attemptS3 = await db.coachAttempt.create({
        data: { tenantId: tenant.id, examId: exam.id, studentId: students[2].id, startedAt: now, submittedAt: new Date(now.getTime() + 90000), answersJson: "[]", autoGradedMarks: 70, totalMarks: 70, status: "graded" },
      })

      const rankResult = await generateExamRanking(tenant.id, exam.id)
      assertEqual(rankResult.ranked, 3, "generateExamRanking ranked 3 attempts")
      assertEqual(rankResult.topThree.length, 3, "Top-3 length is 3")
      // Top scorer should be S1 or S2 (both 90 marks) — tie broken by submittedAt asc → S2 (earlier submit)
      const topRank = rankResult.topThree[0]
      assertEqual(topRank.totalMarks, 90, "Top ranker has 90 marks")
      // Both S1 and S2 should be rank 1 (tie)
      assert(rankResult.topThree.some((t: any) => t.studentId === students[1].id && t.rank === 1), "S2 is rank 1 (tie)")
      assert(rankResult.topThree.some((t: any) => t.studentId === students[0].id && t.rank === 1), "S1 is rank 1 (tie)")
      assert(rankResult.topThree.some((t: any) => t.studentId === students[2].id && t.rank === 3), "S3 is rank 3")

      // Exam stats
      const stats = await getExamStats(tenant.id, exam.id)
      assertEqual(stats.totalAttempts, 3, "Stats: totalAttempts=3")
      assertEqual(stats.maxMarks, 90, "Stats: maxMarks=90")
      assertEqual(stats.minMarks, 70, "Stats: minMarks=70")
      assert(stats.avgMarks > 0, `Stats: avgMarks > 0 (got ${stats.avgMarks})`)
    }
    console.log()

    // ─── 5. Test series CRUD + enroll ────────────────────────────────────────
    console.log("5. Test series CRUD + enroll...")
    {
      const ts = await createTestSeries(tenant.id, {
        name: "JEE Main 2026 Series", courseName: "JEE Main", totalExams: 10,
        startDate: new Date("2026-04-01"), endDate: new Date("2026-12-31"), price: 5000,
      })
      assertEqual(ts.status, "active", "Test series defaults to 'active'")

      // List
      const list = await listTestSeries(tenant.id, {})
      assert(list.total >= 1, "listTestSeries returns ≥1")

      // Get
      const fetched = await getTestSeries(tenant.id, ts.id)
      assertEqual(fetched.name, "JEE Main 2026 Series", "getTestSeries returns correct name")

      // Update
      const updated = await updateTestSeries(tenant.id, ts.id, { name: "JEE Main 2026 Series v2", price: 6000 })
      assertEqual(updated.name, "JEE Main 2026 Series v2", "Update name works")
      assertEqual(updated.price, 6000, "Update price works")

      // Enroll
      const enrolled = await enrollStudent(tenant.id, ts.id, students[0].id)
      assertEqual(enrolled.totalEnrolled, 1, "Enroll 1 student → totalEnrolled=1")
      // Re-enroll same student → no duplicate
      const reEnrolled = await enrollStudent(tenant.id, ts.id, students[0].id)
      assertEqual(reEnrolled.totalEnrolled, 1, "Re-enroll same student → no duplicate")

      // Enroll 2nd student
      await enrollStudent(tenant.id, ts.id, students[1].id)
      const tsAfter = await getTestSeries(tenant.id, ts.id)
      assertEqual(tsAfter.enrolledStudentIdsParsed.length, 2, "2 students enrolled in JSON")

      // Delete
      const deleted = await deleteTestSeries(tenant.id, ts.id)
      assertEqual(deleted.deleted, true, "deleteTestSeries returns deleted:true")
    }
    console.log()

    // ─── 6. DPP CRUD ─────────────────────────────────────────────────────────
    console.log("6. DPP CRUD...")
    {
      const dpp = await createDpp(tenant.id, {
        batchId: batch.id, subject: "Physics", topic: "Calculus - Limits",
        name: "DPP #1 - Limits", scheduledDate: new Date("2026-04-15"),
        submissionDeadline: new Date("2026-04-15T23:59:59"),
        questionsJson: [{ questionId: "q1", marks: 4 }],
      })
      assertEqual(dpp.status, "scheduled", "DPP defaults to scheduled")

      // List
      const list = await listDpps(tenant.id, { batchId: batch.id })
      assert(list.total >= 1, "listDpps returns ≥1")

      // Get
      const fetched = await getDpp(tenant.id, dpp.id)
      assertEqual(fetched.name, "DPP #1 - Limits", "getDpp returns correct name")
      assertEqual(fetched.questionsParsed.length, 1, "Questions parsed correctly")

      // Update
      const updated = await updateDpp(tenant.id, dpp.id, { name: "DPP #1 v2", durationMinutes: 45 })
      assertEqual(updated.name, "DPP #1 v2", "Update DPP name works")
      assertEqual(updated.durationMinutes, 45, "Update DPP duration works")

      // Delete
      const deleted = await deleteDpp(tenant.id, dpp.id)
      assertEqual(deleted.deleted, true, "deleteDpp returns deleted:true")
    }
    console.log()

    // ─── 7. DPP attempt submit + auto-grade ──────────────────────────────────
    console.log("7. DPP attempt + submit + auto-grade...")
    {
      // Create a question for the DPP to reference
      const q = await db.coachQuestion.create({
        data: {
          tenantId: tenant.id, subject: "Physics", topic: "Calculus - Limits",
          questionType: "mcq_single", questionText: "What is 2+2?",
          optionsJson: JSON.stringify([{ key: "A", text: "3" }, { key: "B", text: "4" }]),
          correctAnswerJson: JSON.stringify("B"),
          marks: 4, negativeMarks: 1,
        },
      })

      const dpp = await createDpp(tenant.id, {
        batchId: batch.id, subject: "Physics", topic: "Calculus - Limits",
        name: "DPP Attempt Test", scheduledDate: new Date("2026-04-15"),
        submissionDeadline: new Date("2026-04-15T23:59:59"),
        questionsJson: [{ questionId: q.id, marks: 4, negativeMarks: 1 }],
        gradingMode: "auto",
      })

      // Submit attempt for student 0 with correct answer "B"
      const submitted = await submitDppAttempt(tenant.id, dpp.id, students[0].id, [
        { questionId: q.id, answerText: "B" },
      ])
      assertEqual(submitted.status, "submitted", "submitDppAttempt sets status to submitted")

      // Auto-grade
      const graded = await autoGradeAttempt(tenant.id, submitted.id)
      assertEqual(graded.status, "graded", "autoGradeAttempt sets status to graded (no subjective)")
      assert(graded.autoGradedMarks > 0, `Auto-graded marks > 0 (got ${graded.autoGradedMarks})`)
      // Correct answer = "B" → 4 marks
      assertEqual(graded.totalMarks, 4, "Correct MCQ answer → 4 marks")
    }
    console.log()

    // ─── 8. DPP attempt wrong answer → negative marks ───────────────────────
    console.log("8. DPP attempt with wrong answer → negative marks...")
    {
      const q = await db.coachQuestion.create({
        data: {
          tenantId: tenant.id, subject: "Physics", topic: "Mechanics",
          questionType: "mcq_single", questionText: "What is 5+5?",
          optionsJson: JSON.stringify([{ key: "A", text: "10" }, { key: "B", text: "11" }]),
          correctAnswerJson: JSON.stringify("A"),
          marks: 4, negativeMarks: 1,
        },
      })
      const dpp = await createDpp(tenant.id, {
        batchId: batch.id, subject: "Physics", topic: "Mechanics",
        name: "DPP Wrong Test", scheduledDate: new Date("2026-04-16"),
        submissionDeadline: new Date("2026-04-16T23:59:59"),
        questionsJson: [{ questionId: q.id, marks: 4, negativeMarks: 1 }],
        gradingMode: "auto",
      })
      const submitted = await submitDppAttempt(tenant.id, dpp.id, students[1].id, [
        { questionId: q.id, answerText: "B" },  // wrong answer
      ])
      const graded = await autoGradeAttempt(tenant.id, submitted.id)
      // Wrong answer → -1 negative → marks can't go below 0 in Phase 1
      assertEqual(graded.autoGradedMarks, 0, "Wrong answer with floor 0 (negative capped at 0)")
    }
    console.log()

    // ─── 9. Mock test create + generateRanks ───────────────────────────────
    console.log("9. Mock test create + generateRanks...")
    {
      const result = await createMockTest(tenant.id, {
        batchId: batch.id, name: "Full Syllabus Mock 1", subject: "Physics",
        examDate: new Date("2026-04-20"), totalMarks: 300, durationMinutes: 180,
        questionPaperJson: [{ questionId: "q1", marks: 300, negativeMarks: 0 }],
        simulatedExamPattern: "JEE_MAIN",
      })
      assert(!!result.exam.id, "Mock test creates parent exam")
      assert(!!result.mock.id, "Mock test creates CoachMockTest row")

      // List
      const list = await listMockTests(tenant.id)
      assert(list.total >= 1, "listMockTests returns ≥1")

      // Get
      const fetched = await getMockTest(tenant.id, result.mock.id)
      assertEqual(fetched.simulatedExamPattern, "JEE_MAIN", "getMockTest returns pattern")

      // Publish the parent exam
      await publishExam(tenant.id, result.exam.id)
      // Create attempts + grade them
      const now = new Date()
      await db.coachAttempt.create({
        data: { tenantId: tenant.id, examId: result.exam.id, studentId: students[0].id, startedAt: now, submittedAt: now, answersJson: "[]", autoGradedMarks: 280, totalMarks: 280, status: "graded" },
      })
      await db.coachAttempt.create({
        data: { tenantId: tenant.id, examId: result.exam.id, studentId: students[1].id, startedAt: now, submittedAt: now, answersJson: "[]", autoGradedMarks: 250, totalMarks: 250, status: "graded" },
      })

      // Generate ranks for the mock
      const rankResult = await generateRanks(tenant.id, result.mock.id)
      assertEqual(rankResult.ranked, 2, "generateRanks ranked 2 attempts")
      assert(rankResult.topThree.length >= 1, "Top-3 has entries")
      assertEqual(rankResult.topThree[0].studentName, students[0].name, "Top scorer is students[0]")

      // Verify rankGeneratedAt was stamped
      const mockAfter = await getMockTest(tenant.id, result.mock.id)
      assert(!!mockAfter.rankGeneratedAt, "rankGeneratedAt is set after generateRanks")
    }
    console.log()

    // ─── 10. Exam with negative mark per wrong ──────────────────────────────
    console.log("10. Exam with negativeMarkPerWrong configuration...")
    {
      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: "Neg Exam", subject: "Maths", examDate: new Date("2026-05-01"),
        totalMarks: 100, negativeMarkPerWrong: 0.25, passPercentage: 50,
        questionPaperJson: [{ questionId: "q1", marks: 4, negativeMarks: 1 }],
      })
      assertEqual(exam.negativeMarkPerWrong, 0.25, "Negative mark per wrong = 0.25")
      assertEqual(exam.passPercentage, 50, "Pass percentage = 50")
    }
    console.log()

    // ─── 11. Attempt lifecycle: start → submit → auto-grade → publish ───────
    console.log("11. Attempt lifecycle (start → submit → auto-grade → publish)...")
    {
      // Create a question BEFORE creating the exam so the exam can reference it
      const q = await db.coachQuestion.create({
        data: {
          tenantId: tenant.id, subject: "Physics", topic: "Mechanics",
          questionType: "mcq_single", questionText: "Test Q",
          optionsJson: JSON.stringify([{ key: "A", text: "Opt A" }]),
          correctAnswerJson: JSON.stringify("A"), marks: 100, negativeMarks: 0,
        },
      })

      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: "Lifecycle Exam", subject: "Physics", examDate: new Date("2026-05-02"),
        totalMarks: 100, questionPaperJson: [{ questionId: q.id, marks: 100 }],
        answerKeyJson: { [q.id]: "A" },
      })
      await publishExam(tenant.id, exam.id)

      // startAttempt
      const attempt = await startAttempt(tenant.id, { examId: exam.id, studentId: students[0].id })
      assertEqual(attempt.status, "in_progress", "startAttempt sets status to in_progress")

      // submitAttempt with wrong answer "B" (correct is "A")
      const submitted = await submitAttempt(tenant.id, attempt.id, [
        { questionId: q.id, answerText: "B" },
      ])
      assertEqual(submitted.status, "submitted", "submitAttempt sets status to submitted")

      // autoGradeAttempt — wrong answer → 0 marks (no negative here)
      const graded = await autoGradeAttempt(tenant.id, submitted.id)
      assertEqual(graded.status, "graded", "Auto-grade sets graded")
      assertEqual(graded.autoGradedMarks, 0, "Wrong answer with 0 negative → 0 marks")

      // publishAttempt
      const published = await publishAttempt(tenant.id, graded.id)
      assertEqual(published.status, "published", "publishAttempt sets status to published")

      // Try a correct answer too
      const attempt2 = await startAttempt(tenant.id, { examId: exam.id, studentId: students[2].id })
      await submitAttempt(tenant.id, attempt2.id, [{ questionId: q.id, answerText: "A" }])
      const graded2 = await autoGradeAttempt(tenant.id, attempt2.id)
      assertEqual(graded2.autoGradedMarks, 100, "Correct answer → 100 marks")
    }
    console.log()

    // ─── 12. publishAttempt on non-graded → error ───────────────────────────
    console.log("12. publishAttempt on submitted (non-graded) → error...")
    {
      const exam = await createExam(tenant.id, {
        batchId: batch.id, name: "PubErr Exam", subject: "Biology", examDate: new Date("2026-05-03"),
        questionPaperJson: [{ questionId: "q1", marks: 100 }],
      })
      await publishExam(tenant.id, exam.id)
      const attempt = await startAttempt(tenant.id, { examId: exam.id, studentId: students[1].id })
      await submitAttempt(tenant.id, attempt.id, [{ questionId: "q1", answerText: "A" }])
      try {
        await publishAttempt(tenant.id, attempt.id)
        assert(false, "publishAttempt on submitted (non-graded) should have thrown")
      } catch (e: any) {
        assert(/Cannot publish/.test(e.message), "publishAttempt on non-graded throws")
      }
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    await db.coachAttempt.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachMockTest.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachExam.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachTestSeries.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachDpp.deleteMany({ where: { tenantId: tenant.id } })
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
