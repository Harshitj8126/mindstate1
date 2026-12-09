// tests/coaching-questions.test.ts
//
// Phase 1 — Coaching ERP Academic Core
// Tests: Question CRUD for all 5 question types, importQuestions (bulk 50),
// searchByTopic, filter by difficulty + aiGenerated.
//
// Run via: `bun tests/coaching-questions.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  createQuestion, listQuestions, getQuestion, updateQuestion, deleteQuestion, importQuestions, searchByTopic,
} from "../src/lib/coaching-erp/question-service"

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
  console.log("=== Phase 1 — Coaching Questions Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P1Q Test ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p1q-${unique}@test.com`, name: "P1 Q Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })

  try {
    // ─── 1. Create + get + update + delete for all 5 types ─────────────────
    console.log("1. CRUD for all 5 question types...")
    {
      const types = ["mcq_single", "mcq_multiple", "subjective", "numerical", "assertion_reason"]
      for (const t of types) {
        const q = await createQuestion(tenant.id, {
          subject: "Physics",
          topic: "Test Topic",
          questionType: t,
          questionText: `Question of type ${t}`,
          optionsJson: t.startsWith("mcq") ? [{ key: "A", text: "Option A" }] : null,
          correctAnswerJson: t === "subjective" ? null : "A",
          marks: 4,
          negativeMarks: t === "subjective" ? 0 : 1,
          difficulty: "medium",
        })
        assertEqual(q.questionType, t, `Created question of type ${t}`)

        // Get
        const fetched = await getQuestion(tenant.id, q.id)
        assertEqual(fetched.questionType, t, `getQuestion returns type ${t}`)
      }

      // Also test the 6th type: match_the_following
      const mtf = await createQuestion(tenant.id, {
        subject: "Chemistry", topic: "Reactions", questionType: "match_the_following",
        questionText: "Match the following",
        marks: 4,
      })
      assertEqual(mtf.questionType, "match_the_following", "Created match_the_following question")
    }
    console.log()

    // ─── 2. Invalid question type → error ─────────────────────────────────
    console.log("2. Invalid question type → error...")
    {
      try {
        await createQuestion(tenant.id, {
          subject: "Physics", topic: "Test", questionType: "invalid_type",
          questionText: "Should fail", marks: 4,
        })
        assert(false, "Should have thrown for invalid questionType")
      } catch (e: any) {
        assert(/Invalid questionType/.test(e.message), "Throws for invalid questionType")
      }
    }
    console.log()

    // ─── 3. Invalid difficulty → error ────────────────────────────────────
    console.log("3. Invalid difficulty → error...")
    {
      try {
        await createQuestion(tenant.id, {
          subject: "Physics", topic: "Test", questionType: "mcq_single",
          questionText: "Should fail", difficulty: "impossible", marks: 4,
        })
        assert(false, "Should have thrown for invalid difficulty")
      } catch (e: any) {
        assert(/Invalid difficulty/.test(e.message), "Throws for invalid difficulty")
      }
    }
    console.log()

    // ─── 4. updateQuestion ───────────────────────────────────────────────
    console.log("4. updateQuestion...")
    {
      const q = await createQuestion(tenant.id, {
        subject: "Maths", topic: "Calculus", questionType: "mcq_single",
        questionText: "Original question", marks: 4, difficulty: "easy",
      })
      const updated = await updateQuestion(tenant.id, q.id, {
        questionText: "Updated question", difficulty: "hard", marks: 5,
      })
      assertEqual(updated.questionText, "Updated question", "Question text updated")
      assertEqual(updated.difficulty, "hard", "Difficulty updated to hard")
      assertEqual(updated.marks, 5, "Marks updated to 5")
    }
    console.log()

    // ─── 5. deleteQuestion ───────────────────────────────────────────────
    console.log("5. deleteQuestion...")
    {
      const q = await createQuestion(tenant.id, {
        subject: "Biology", topic: "Cells", questionType: "mcq_single",
        questionText: "To be deleted", marks: 4,
      })
      const result = await deleteQuestion(tenant.id, q.id)
      assertEqual(result.deleted, true, "deleteQuestion returns deleted:true")
      const after = await getQuestion(tenant.id, q.id)
      assertEqual(after, null, "getQuestion after delete returns null")
    }
    console.log()

    // ─── 6. listQuestions with subject filter ────────────────────────────
    console.log("6. listQuestions with subject filter...")
    {
      await createQuestion(tenant.id, {
        subject: "Maths", topic: "Algebra", questionType: "mcq_single",
        questionText: "Q1", marks: 4,
      })
      await createQuestion(tenant.id, {
        subject: "Maths", topic: "Trig", questionType: "numerical",
        questionText: "Q2", marks: 4,
      })
      await createQuestion(tenant.id, {
        subject: "Chemistry", topic: "Acids", questionType: "mcq_single",
        questionText: "Q3", marks: 4,
      })

      const mathsList = await listQuestions(tenant.id, { subject: "Maths" })
      assert(mathsList.total >= 2, `listQuestions Maths returns ≥2 (got ${mathsList.total})`)

      const chemList = await listQuestions(tenant.id, { subject: "Chemistry" })
      assert(chemList.total >= 1, "listQuestions Chemistry returns ≥1")
    }
    console.log()

    // ─── 7. listQuestions with difficulty filter ──────────────────────────
    console.log("7. listQuestions with difficulty filter...")
    {
      await createQuestion(tenant.id, {
        subject: "Physics", topic: "D Easy", questionType: "mcq_single",
        questionText: "Easy Q", marks: 4, difficulty: "easy",
      })
      await createQuestion(tenant.id, {
        subject: "Physics", topic: "D Hard", questionType: "mcq_single",
        questionText: "Hard Q", marks: 4, difficulty: "hard",
      })

      const easyList = await listQuestions(tenant.id, { subject: "Physics", difficulty: "easy" })
      assert(easyList.total >= 1, "listQuestions easy returns ≥1")
      const allEasy = easyList.rows.every((q: any) => q.difficulty === "easy")
      assert(allEasy, "All returned rows have difficulty=easy")
    }
    console.log()

    // ─── 8. listQuestions with aiGenerated filter ─────────────────────────
    console.log("8. listQuestions with aiGenerated filter...")
    {
      await createQuestion(tenant.id, {
        subject: "AI", topic: "AI Test", questionType: "mcq_single",
        questionText: "AI Q", marks: 4, aiGenerated: true,
      })
      await createQuestion(tenant.id, {
        subject: "AI", topic: "Human Test", questionType: "mcq_single",
        questionText: "Human Q", marks: 4, aiGenerated: false,
      })

      const aiList = await listQuestions(tenant.id, { aiGenerated: true })
      assert(aiList.total >= 1, `listQuestions aiGenerated=true returns ≥1 (got ${aiList.total})`)
      const allAi = aiList.rows.every((q: any) => q.aiGenerated === true)
      assert(allAi, "All returned rows have aiGenerated=true")

      const humanList = await listQuestions(tenant.id, { aiGenerated: false })
      assert(humanList.total >= 1, "listQuestions aiGenerated=false returns ≥1")
      const allHuman = humanList.rows.every((q: any) => q.aiGenerated === false)
      assert(allHuman, "All returned rows have aiGenerated=false")
    }
    console.log()

    // ─── 9. importQuestions (bulk 50) ─────────────────────────────────────
    console.log("9. importQuestions — bulk import 50...")
    {
      const before = await db.coachQuestion.count({ where: { tenantId: tenant.id } })
      const questions = Array.from({ length: 50 }, (_, i) => ({
        subject: "Bulk Physics",
        topic: `Topic ${i % 5}`,
        questionType: "mcq_single",
        questionText: `Bulk Q #${i}`,
        optionsJson: [{ key: "A", text: "Opt A" }, { key: "B", text: "Opt B" }],
        correctAnswerJson: "A",
        marks: 4,
        negativeMarks: 0,
        difficulty: i % 3 === 0 ? "easy" : i % 3 === 1 ? "medium" : "hard",
      }))

      const result = await importQuestions(tenant.id, questions)
      assertEqual(result.imported, 50, "All 50 imported")
      assertEqual(result.failed, 0, "0 failed")

      const after = await db.coachQuestion.count({ where: { tenantId: tenant.id } })
      assertEqual(after - before, 50, `DB count increased by 50 (was ${before}, now ${after})`)
    }
    console.log()

    // ─── 10. importQuestions with invalid → fails gracefully ─────────────
    console.log("10. importQuestions with some invalid → reports failures...")
    {
      const mixed = [
        { subject: "Valid", topic: "V", questionType: "mcq_single", questionText: "Valid", marks: 4 },
        { subject: "Invalid", topic: "I", questionType: "wrong_type", questionText: "Invalid", marks: 4 },
        { subject: "Valid2", topic: "V2", questionType: "numerical", questionText: "Valid2", marks: 4 },
      ]
      const result = await importQuestions(tenant.id, mixed)
      assertEqual(result.imported, 2, "Only 2 of 3 imported")
      assertEqual(result.failed, 1, "1 failed")
      assert(result.errors.length >= 1, "At least 1 error message reported")
    }
    console.log()

    // ─── 11. importQuestions empty → error ───────────────────────────────
    console.log("11. importQuestions empty array → 0 imported...")
    {
      const result = await importQuestions(tenant.id, [])
      assertEqual(result.imported, 0, "Empty import → 0 imported")
      assertEqual(result.failed, 0, "Empty import → 0 failed")
    }
    console.log()

    // ─── 12. searchByTopic ─────────────────────────────────────────────────
    console.log("12. searchByTopic...")
    {
      const result = await searchByTopic(tenant.id, "Bulk Physics", "Topic 0")
      assert(result.total >= 10, `searchByTopic Bulk Physics / Topic 0 returns ≥10 (got ${result.total})`)
      const allMatch = result.rows.every((q: any) => q.subject === "Bulk Physics" && q.topic === "Topic 0")
      assert(allMatch, "All returned rows match subject + topic")
    }
    console.log()

    // ─── 13. Question with tags + sourceTextbook ─────────────────────────
    console.log("13. Question with tags + sourceTextbook + sourceChapter...")
    {
      const q = await createQuestion(tenant.id, {
        subject: "Physics", topic: "Optics", questionType: "mcq_single",
        questionText: "Tagged Q",
        marks: 4, tagsJson: ["reflection", "mirror"],
        sourceTextbook: "HC Verma", sourceChapter: "Light",
      })
      assertEqual(q.sourceTextbook, "HC Verma", "sourceTextbook set correctly")
      assertEqual(q.sourceChapter, "Light", "sourceChapter set correctly")
      const fetched = await getQuestion(tenant.id, q.id)
      assertEqual(fetched.tagsParsed.length, 2, "Tags parsed to 2 items")
    }
    console.log()

    // ─── 14. createdBy populated from caller ────────────────────────────
    console.log("14. createdBy populated from caller...")
    {
      const q = await createQuestion(tenant.id, {
        subject: "Physics", topic: "CreatedBy", questionType: "mcq_single",
        questionText: "Test createdBy", marks: 4, createdBy: user.id,
      })
      assertEqual(q.createdBy, user.id, "createdBy set from caller")
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    await db.coachQuestion.deleteMany({ where: { tenantId: tenant.id } })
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
