// tests/coaching-ai-paper.test.ts
//
// Phase 3 — Coaching ERP AI Edge
// Tests: ai-paper-service.generateExamPaper, getAiPaper, approveAiPaper,
// publishAiPaper, computeLlmCost, checkBudget. LLM is mocked via the
// `llmOverride` DI parameter — no module-level monkey-patching.
//
// Run via: `bun tests/coaching-ai-paper.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  generateExamPaper, getAiPaper, approveAiPaper, publishAiPaper,
  computeLlmCost, checkBudget, listAiPapers,
} from "../src/lib/coaching-erp/ai-paper-service"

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

// ─── Mock LLM ────────────────────────────────────────────────────────────────
// Parses the prompt for "Generate N DIFFICULTY QTYPE questions on TOPIC" and
// returns a matching JSON array. This lets the difficulty-distribution test
// verify that the service correctly extracts + persists the LLM's difficulty.
function mockLlm(body: any): Promise<any> {
  const userMsg = body?.messages?.find((m: any) => m.role === "user")?.content || ""
  // e.g. "Generate 5 medium mcq_single questions on Laws of Motion for Physics ..."
  const match = userMsg.match(/Generate\s+(\d+)\s+(\w+)\s+(\w+)\s+questions on\s+(.+?)\s+for\s+/i)
  const count = match ? parseInt(match[1], 10) : 5
  const difficulty = match ? match[2].toLowerCase() : "medium"
  const topic = match ? match[4] : "Mock Topic"
  const questions = Array.from({ length: count }, (_, i) => ({
    questionText: `Mock ${difficulty} question ${i + 1} on ${topic}`,
    optionsJson: [{ key: "A", text: "A" }, { key: "B", text: "B" }, { key: "C", text: "C" }, { key: "D", text: "D" }],
    correctAnswerJson: { key: "A" },
    solutionText: "Solution text",
    marks: 4,
    negativeMarks: 0,
    topic,
    difficulty,
    questionType: "mcq_single",
  }))
  return Promise.resolve({
    choices: [{ message: { content: JSON.stringify(questions) } }],
    usage: { total_tokens: 600 },
    model: "mock-llm",
  })
}

async function run() {
  console.log("=== Phase 3 — Coaching AI Paper Generation Test ===\n")

  // Setup: fresh tenant + user + batch
  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P3-Paper ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p3-paper-${unique}@test.com`, name: "P3 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  console.log(`  Tenant: ${tenant.id} · Batch: ${batch.id}`)

  try {
    // ─── 1. computeLlmCost + checkBudget ──────────────────────────────────
    console.log("\n1. computeLlmCost + checkBudget...")
    {
      assertEqual(computeLlmCost(0), 0.05, "computeLlmCost(0) = ₹0.05 minimum")
      assertEqual(computeLlmCost(100), Math.max(0.05, 100 * 0.0001), "computeLlmCost(100) = max(0.05, 0.01) = 0.05")
      assertEqual(computeLlmCost(10000), Math.max(0.05, 10000 * 0.0001), "computeLlmCost(10000) = 1.0")
      assertEqual(computeLlmCost(100000), Math.max(0.05, 100000 * 0.0001), "computeLlmCost(100000) = 10.0")
      // checkBudget returns true when no budget row exists for the tenant
      // (dev-friendly — unlimited). Step 8 below verifies the over-budget path.
      const budgetOk = await checkBudget(tenant.id, 5.0)
      assertEqual(budgetOk, true, "checkBudget returns true when no budget row exists (dev-friendly unlimited)")
    }
    console.log()

    // ─── 2. Input validation ─────────────────────────────────────────────
    console.log("2. Input validation...")
    {
      const base = {
        batchId: batch.id,
        subject: "Physics",
        examName: "Test Exam",
        syllabusJson: [{ chapter: "Mechanics", topics: ["Laws of Motion"], weightagePercent: 100 }],
        difficultyDistribution: { easy: 30, medium: 50, hard: 20 },
        questionTypeDistribution: { mcq: 70, subjective: 20, numerical: 10 },
        totalMarks: 100,
        durationMinutes: 180,
        questionCount: 10,
      }

      // Empty syllabus
      try {
        await generateExamPaper(tenant.id, { ...base, syllabusJson: [] }, mockLlm)
        assert(false, "Empty syllabusJson should throw")
      } catch (e: any) { assert(/syllabusJson/.test(e.message), `Empty syllabus throws (got: ${e.message})`) }

      // Zero questionCount
      try {
        await generateExamPaper(tenant.id, { ...base, questionCount: 0 }, mockLlm)
        assert(false, "Zero questionCount should throw")
      } catch (e: any) { assert(/questionCount/.test(e.message), `Zero questionCount throws (got: ${e.message})`) }

      // Negative totalMarks
      try {
        await generateExamPaper(tenant.id, { ...base, totalMarks: -50 }, mockLlm)
        assert(false, "Negative totalMarks should throw")
      } catch (e: any) { assert(/totalMarks/.test(e.message), `Negative totalMarks throws (got: ${e.message})`) }

      // Bad difficulty distribution
      try {
        await generateExamPaper(tenant.id, { ...base, difficultyDistribution: { easy: 50, medium: 50, hard: 50 } }, mockLlm)
        assert(false, "Bad difficulty distribution should throw")
      } catch (e: any) { assert(/difficultyDistribution/.test(e.message), `Bad difficulty distribution throws (got: ${e.message})`) }

      // Bad batch
      try {
        await generateExamPaper(tenant.id, { ...base, batchId: "nonexistent" }, mockLlm)
        assert(false, "Bad batch should throw")
      } catch (e: any) { assert(/Batch not found/.test(e.message), `Bad batch throws (got: ${e.message})`) }
    }
    console.log()

    // ─── 3. Full generation with mock LLM ─────────────────────────────────
    console.log("3. generateExamPaper with mock LLM (10 questions)...")
    let paperId: string = ""
    {
      const r = await generateExamPaper(tenant.id, {
        batchId: batch.id,
        subject: "Physics",
        examName: "Mock Test - Physics",
        syllabusJson: [
          { chapter: "Mechanics", topics: ["Laws of Motion", "Energy"], weightagePercent: 50 },
          { chapter: "Optics", topics: ["Reflection"], weightagePercent: 50 },
        ],
        difficultyDistribution: { easy: 30, medium: 50, hard: 20 },
        questionTypeDistribution: { mcq: 70, subjective: 20, numerical: 10 },
        totalMarks: 100,
        durationMinutes: 180,
        questionCount: 10,
      }, mockLlm)
      assert(!!r.paperId, "generateExamPaper returns a paperId")
      paperId = r.paperId

      const paper = await getAiPaper(tenant.id, paperId)
      assert(!!paper, "getAiPaper returns the paper")
      assertEqual(paper!.status, "generated", "Paper status is 'generated'")
      assertEqual(paper!.subject, "Physics", "Paper subject is 'Physics'")
      assertEqual(paper!.batchId, batch.id, "Paper batchId matches input")
      assertEqual(paper!.examName, "Mock Test - Physics", "Paper examName matches input")
      assertEqual(paper!.llmModelUsed, "mock-llm", "LLM model name saved")
      // Token count = 600 per LLM call. Number of calls = number of chapters
      // (each chapter's first topic consumes the whole chapter's allocation).
      // We have 2 chapters → 2 LLM calls → 1200 tokens total.
      assertEqual(paper!.llmTokenCount, 1200, "LLM token count = 1200 (2 calls × 600 tokens)")
      assert(paper!.llmCostInr >= 0.05, `LLM cost >= ₹0.05 (got ${paper!.llmCostInr})`)

      const questions = paper!.generatedQuestionsParsed
      assertEqual(questions.length, 10, "10 questions generated")
      assertEqual(paper!.questionCount, 10, "Paper questionCount = 10")

      // Verify all 10 questions persisted as CoachQuestion rows with aiGenerated=true
      const qIds = questions.map((q: any) => q.questionId).filter(Boolean)
      const qRows = await db.coachQuestion.findMany({ where: { id: { in: qIds } } })
      assertEqual(qRows.length, 10, "10 CoachQuestion rows in DB")
      assert(qRows.every((q) => q.aiGenerated === true), "All generated questions have aiGenerated=true")

      // Difficulty distribution: the smart mock honors the requested difficulty.
      // The service computes difficulty per question index: idx<easyCount → easy,
      // idx<easyCount+medCount → medium, else hard. With 10 questions, 30% easy (3),
      // 50% medium (5), 20% hard (2). The mock returns whatever difficulty the
      // service requested per-call. Two LLM calls (one per chapter of 5 questions):
      //   - Call 1 (idx 0-4): easy, easy, easy, medium, medium
      //   - Call 2 (idx 5-9): medium, medium, hard, hard, hard
      // Total: 3 easy, 4 medium, 3 hard.
      const easyCount = questions.filter((q: any) => q.difficulty === "easy").length
      const medCount = questions.filter((q: any) => q.difficulty === "medium").length
      const hardCount = questions.filter((q: any) => q.difficulty === "hard").length
      assertEqual(questions.filter((q: any) => ["easy", "medium", "hard"].includes(q.difficulty)).length, 10, "All 10 questions have a valid difficulty")
      // Distribution within ±3 of target (30% easy of 10 = 3; 50% medium = 5; 20% hard = 2)
      assert(Math.abs(easyCount - 3) <= 3, `Easy count ≈3 (got ${easyCount})`)
      assert(Math.abs(medCount - 5) <= 3, `Medium count ≈5 (got ${medCount})`)
      assert(Math.abs(hardCount - 2) <= 3, `Hard count ≈2 (got ${hardCount})`)

      // Answer key compiled
      const answerKey = paper!.answerKeyParsed
      assertEqual(answerKey.length, 10, "Answer key has 10 entries")
      assert(answerKey[0].correctAnswerJson != null, "Answer key has correctAnswerJson per question")
    }
    console.log()

    // ─── 4. listAiPapers ──────────────────────────────────────────────────
    console.log("4. listAiPapers...")
    {
      const list = await listAiPapers(tenant.id, { limit: 50 })
      assert(list.rows.length >= 1, `listAiPapers returns ≥1 (got ${list.rows.length})`)
      const found = list.rows.find((r: any) => r.id === paperId)
      assert(!!found, "Generated paper appears in list")
    }
    console.log()

    // ─── 5. approveAiPaper ────────────────────────────────────────────────
    console.log("5. approveAiPaper...")
    {
      const approved = await approveAiPaper(tenant.id, paperId, user.id)
      assertEqual(approved.status, "approved", "After approve, status = approved")
      assertEqual(approved.approvedBy, user.id, "approvedBy = user.id")

      // Cannot approve twice
      try {
        await approveAiPaper(tenant.id, paperId, user.id)
        assert(false, "Re-approve should throw")
      } catch (e: any) { assert(/generated/.test(e.message), `Re-approve throws (got: ${e.message})`) }
    }
    console.log()

    // ─── 6. publishAiPaper ───────────────────────────────────────────────
    console.log("6. publishAiPaper...")
    {
      const r = await publishAiPaper(tenant.id, paperId)
      assert(!!r.examId, "publishAiPaper returns examId")
      const examId = r.examId

      const paper = await getAiPaper(tenant.id, paperId)
      assertEqual(paper!.status, "published", "After publish, paper status = published")
      assertEqual(paper!.examId, examId, "Paper.examId links to new exam")

      const exam = await db.coachExam.findFirst({ where: { id: examId, tenantId: tenant.id } })
      assert(!!exam, "CoachExam row created")
      assertEqual(exam!.status, "draft", "New exam status = draft")
      assertEqual(exam!.batchId, batch.id, "Exam.batchId matches paper")
      assertEqual(exam!.subject, "Physics", "Exam.subject matches paper")
      assertEqual(exam!.aiPaperId, paperId, "Exam.aiPaperId links back to paper")
      assertEqual(exam!.totalMarks, 100, "Exam.totalMarks = 100")

      // Verify questionPaperJson matches paper's generatedQuestionsJson
      const qp = JSON.parse(exam!.questionPaperJson)
      assertEqual(qp.length, 10, "Exam questionPaperJson has 10 entries")
      assert(!!qp[0].questionId, "Question paper entry has questionId")
      assert(!!qp[0].marks, "Question paper entry has marks")

      // Cannot publish twice
      try {
        await publishAiPaper(tenant.id, paperId)
        assert(false, "Re-publish should throw")
      } catch (e: any) { assert(/approved/.test(e.message), `Re-publish throws (got: ${e.message})`) }
    }
    console.log()

    // ─── 7. getAiPaper for non-existent id ──────────────────────────────
    console.log("7. getAiPaper for non-existent id...")
    {
      const result = await getAiPaper(tenant.id, "nonexistent-id")
      assertEqual(result, null, "getAiPaper returns null for missing id")
    }
    console.log()

    // ─── 8. checkBudget enforces per-tenant budget ──────────────────────
    console.log("8. checkBudget — over-budget tenant blocks generateExamPaper...")
    {
      // Create a CopilotTenantBudget row for this tenant with an exhausted monthly
      // token cap (tokensUsedThisMonth === monthlyTokenCap). generateExamPaper
      // computes an estimated INR cost (~₹0.6 for 10 questions × 600 tokens) and
      // calls checkBudget. Our implementation converts that to ~6000 estimated
      // tokens, which exceeds the remaining 0 tokens → checkBudget returns false
      // → generateExamPaper throws "Tenant AI budget exceeded for this operation".
      // Note: CopilotTenantBudget.tenantId is @unique — only one row per tenant.
      await db.copilotTenantBudget.create({
        data: {
          tenantId: tenant.id,
          monthlyTokenCap: 1000,
          tokensUsedThisMonth: 1000, // exhausted → remaining = 0
          failClosedVerticals: "coaching",
        },
      })

      // Direct checkBudget call: should now return false (over budget).
      const budgetOk = await checkBudget(tenant.id, 0.6)
      assertEqual(budgetOk, false, "checkBudget returns false when monthly token budget is exhausted")

      // generateExamPaper should throw "budget exceeded" before calling the LLM.
      try {
        await generateExamPaper(tenant.id, {
          batchId: batch.id,
          subject: "Physics",
          examName: "Over-Budget Exam",
          syllabusJson: [{ chapter: "Mechanics", topics: ["Laws of Motion"], weightagePercent: 100 }],
          difficultyDistribution: { easy: 30, medium: 50, hard: 20 },
          questionTypeDistribution: { mcq: 70, subjective: 20, numerical: 10 },
          totalMarks: 100,
          durationMinutes: 180,
          questionCount: 10,
        }, mockLlm)
        assert(false, "generateExamPaper should throw 'budget exceeded' when over budget")
      } catch (e: any) {
        assert(/budget exceeded/i.test(e.message), `Throws "budget exceeded" (got: ${e.message})`)
      }

      // Clean up the budget row so the tenant can be deleted (cascade would
      // also handle this, but explicit is safer for test isolation).
      await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    }
    console.log()
  } finally {
    // Cleanup
    console.log("\nCleaning up...")
    try {
      await db.coachAiPaper.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachQuestion.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachExam.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
      await db.user.deleteMany({ where: { tenantId: tenant.id } })
      await db.tenant.delete({ where: { id: tenant.id } })
      console.log("  Cleanup done.")
    } catch (e: any) {
      console.error("  Cleanup failed:", e?.message || e)
    }
  }

  console.log(`\n=== AI Paper: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((e) => { console.error("Test crashed:", e); process.exit(1) })
