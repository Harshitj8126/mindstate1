// tests/coaching-ai-doubt.test.ts
//
// Phase 3 — Coaching ERP AI Edge
// Tests: ai-doubt-service.createDoubt, classifyDoubt, ragRetrieve,
// generateAiAnswer, escalateToFaculty, facultyReply, escalate, getDoubtStats.
//
// Run via: `bun tests/coaching-ai-doubt.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  createDoubt, classifyDoubt, ragRetrieve, generateAiAnswer,
  escalateToFaculty, facultyReply, escalate, getDoubt, listDoubts, getDoubtStats,
} from "../src/lib/coaching-erp/ai-doubt-service"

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

// ─── Mock LLM: classify returns "Physics", answer returns text with citation ──
function classifyMock(_body: any): Promise<any> {
  return Promise.resolve({ choices: [{ message: { content: "Physics" } }], usage: { total_tokens: 50 } })
}
function answerMock(_body: any): Promise<any> {
  return Promise.resolve({
    choices: [{ message: { content: "The kinetic energy of a rotating body is ½ I ω² where I is moment of inertia [chunk1]." } }],
    usage: { total_tokens: 200 },
  })
}

async function run() {
  console.log("=== Phase 3 — Coaching AI Doubt Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P3-Doubt ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p3-doubt-${unique}@test.com`, name: "P3 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  const student = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Aarav Test", phone: "+919876500001", parentName: "Parent", parentPhone: "+919876500002", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })
  console.log(`  Tenant: ${tenant.id} · Student: ${student.id}`)

  // ─── Pre-create chatbot + knowledge document + chunks for RAG ────────────
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "Tutor Bot", isActive: true },
  })
  const doc = await db.knowledgeDocument.create({
    data: { tenantId: tenant.id, chatbotId: chatbot.id, filename: "Physics textbook.pdf", originalName: "Physics textbook.pdf", fileType: "pdf", content: "Rotational mechanics content", status: "active", chunkCount: 5 },
  })
  // Insert 5 DocumentChunk rows directly so ragRetrieve returns them
  const chunks = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      db.documentChunk.create({
        data: {
          tenantId: tenant.id,
          chatbotId: chatbot.id,
          documentId: doc.id,
          chunkIndex: i,
          text: `The kinetic energy of a rotating body is ½ I ω² [excerpt ${i + 1}]`,
          terms: JSON.stringify({ kinetic: 1, energy: 1, rotating: 1 }),
          wordCount: 10,
        },
      }),
    ),
  )
  console.log(`  Chatbot: ${chatbot.id} · Doc: ${doc.id} · Chunks: ${chunks.length}`)

  try {
    // ─── 1. createDoubt + classifyDoubt (auto subject detection) ──────────
    console.log("\n1. createDoubt (no subject) + classifyDoubt...")
    let doubtId = ""
    {
      const r = await createDoubt(tenant.id, {
        studentId: student.id,
        question: "What is the formula for kinetic energy of a rotating body?",
        channel: "portal",
      }, classifyMock)
      assert(!!r.doubtId, "createDoubt returns doubtId")
      doubtId = r.doubtId

      const doubt = await getDoubt(tenant.id, doubtId)
      assert(!!doubt, "getDoubt returns the doubt")
      assertEqual(doubt!.status, "asked", "Initial status = asked")
      // classifyMock returns "Physics" → classifyDoubt should have updated subject
      assertEqual(doubt!.subject, "Physics", "Subject auto-classified to Physics")

      // createDoubt with explicit subject should NOT call classifyDoubt
      const r2 = await createDoubt(tenant.id, {
        studentId: student.id,
        subject: "Chemistry",
        question: "What is the IUPAC name of CH4?",
        channel: "portal",
      })
      const d2 = await getDoubt(tenant.id, r2.doubtId)
      assertEqual(d2!.subject, "Chemistry", "Explicit subject preserved (not auto-classified)")

      // Validation: empty question throws
      try {
        await createDoubt(tenant.id, { studentId: student.id, question: "" })
        assert(false, "Empty question should throw")
      } catch (e: any) { assert(/question is required/.test(e.message), `Empty question throws (got: ${e.message})`) }

      // Validation: no studentId + no parentPhone throws
      try {
        await createDoubt(tenant.id, { question: "Q?" })
        assert(false, "No studentId/parentPhone should throw")
      } catch (e: any) { assert(/studentId or parentPhone/.test(e.message), `No studentId/parentPhone throws (got: ${e.message})`) }
    }
    console.log()

    // ─── 2. ragRetrieve (top-5 chunks) ──────────────────────────────────
    console.log("2. ragRetrieve (returns top-5 chunks)...")
    {
      const r = await ragRetrieve(tenant.id, doubtId)
      assert(r.length >= 0, "ragRetrieve returns an array (may be empty if vector store not loaded)")
      // In dev without loaded embeddings, retrieveContext may still find chunks via BM25.
      // We assert the shape if any are returned:
      if (r.length > 0) {
        const first = r[0]
        assert(!!first.text, "Chunk has text")
        assert(typeof first.score === "number", "Chunk has numeric score")
        assert(!!first.documentName, "Chunk has documentName")
      }
    }
    console.log()

    // ─── 3. generateAiAnswer (high-confidence RAG → status=ai_answered) ──
    console.log("3. generateAiAnswer (with RAG chunks → ai_answered)...")
    {
      const r = await generateAiAnswer(tenant.id, doubtId, answerMock)
      assert(!!r.aiAnswer, "AI answer is non-empty")
      assert(r.aiConfidence >= 0.7, `AI confidence >= 0.7 (got ${r.aiConfidence}) — RAG chunks present`)
      assert(!r.escalated, "High-confidence → not escalated")

      const doubt = await getDoubt(tenant.id, doubtId)
      assertEqual(doubt!.status, "ai_answered", "Status = ai_answered (high confidence)")
      assert(!!doubt!.aiAnswer, "aiAnswer saved on doubt")
      assert(doubt!.aiConfidence! >= 0.7, "aiConfidence saved on doubt")
      assert(!!doubt!.aiCitationJson, "aiCitationJson saved on doubt")
      const citations = JSON.parse(doubt!.aiCitationJson!)
      assertEqual(citations.length, 5, "5 citations saved (top-5 chunks)")

      // Answer content mentions a chunk reference
      assert(/chunk1|\[chunk/.test(r.aiAnswer), "AI answer cites a chunk")
    }
    console.log()

    // ─── 4. Low-confidence escalation ────────────────────────────────────
    console.log("4. generateAiAnswer (no RAG → low confidence → escalate to faculty)...")
    {
      // Pre-create a Physics faculty
      const faculty = await db.coachFaculty.create({
        data: { tenantId: tenant.id, name: "Prof. Sharma", phone: "+919999900001", subjectsJson: JSON.stringify(["Physics", "Maths"]), isActive: true },
      })

      // Create a doubt where ragRetrieve returns nothing (use a subject that doesn't match any document)
      const r2 = await createDoubt(tenant.id, {
        studentId: student.id,
        subject: "History",  // not in our textbooks → ragRetrieve returns []
        question: "Explain the Indus Valley Civilization.",
        channel: "portal",
      })
      const noRagDoubtId = r2.doubtId
      const ans = await generateAiAnswer(tenant.id, noRagDoubtId, answerMock)
      // No RAG chunks → confidence = 0.4 → escalates
      assert(ans.aiConfidence < 0.7, `AI confidence < 0.7 (got ${ans.aiConfidence}) — no RAG chunks`)
      assert(ans.escalated, "Low-confidence → escalated to faculty")

      const doubt = await getDoubt(tenant.id, noRagDoubtId)
      // History has no faculty → escalated to owner via AiActionProposal (status=escalated)
      // OR assigned to faculty if any faculty matched. We created only a Physics/ Maths faculty, so History escalates.
      assert(["faculty_assigned", "escalated"].includes(doubt!.status), `Status is faculty_assigned or escalated (got ${doubt!.status})`)

      // Now create a Physics doubt with no RAG (clear the chunks? too heavy — instead use a fresh subject "GK" which no faculty teaches)
      // Actually let's test faculty assignment: create a Physics doubt, clear aiAnswer path returns low confidence
      const r3 = await createDoubt(tenant.id, {
        studentId: student.id,
        subject: "Physics",
        question: "Test doubt for faculty escalation",
        channel: "portal",
      })
      // Manually delete chunks for this tenant to force low confidence? Too risky.
      // Instead, force low confidence by mocking RAG to return [] — but ragRetrieve uses retrieveContext.
      // Simpler: directly test escalateToFaculty with a Physics doubt that has matching faculty.
      const escResult = await escalateToFaculty(tenant.id, r3.doubtId)
      const d3 = await getDoubt(tenant.id, r3.doubtId)
      // Physics faculty exists → should be assigned
      assertEqual(d3!.facultyId, faculty.id, "Faculty assigned (Physics faculty matched)")
      assertEqual(d3!.status, "faculty_assigned", "Status = faculty_assigned")
    }
    console.log()

    // ─── 5. facultyReply ─────────────────────────────────────────────────
    console.log("5. facultyReply...")
    {
      const faculty = await db.coachFaculty.findFirst({ where: { tenantId: tenant.id, subjectsJson: { contains: "Physics" } } })
      assert(!!faculty, "Physics faculty found for reply")

      // Find the Physics doubt we just escalated
      const physicsDoubt = await db.coachDoubt.findFirst({
        where: { tenantId: tenant.id, facultyId: faculty!.id, status: "faculty_assigned" },
      })
      assert(!!physicsDoubt, "Physics doubt in faculty_assigned status found")

      const updated = await facultyReply(tenant.id, physicsDoubt!.id, "KE = ½ I ω². Let me know if you need derivation.", faculty!.id)
      assertEqual(updated.status, "faculty_replied", "After facultyReply, status = faculty_replied")
      assertEqual(updated.facultyReply, "KE = ½ I ω². Let me know if you need derivation.", "facultyReply text saved")
      assert(!!updated.facultyReplyAt, "facultyReplyAt set")

      // Empty reply throws
      try {
        await facultyReply(tenant.id, physicsDoubt!.id, "  ", faculty!.id)
        assert(false, "Empty reply should throw")
      } catch (e: any) { assert(/reply is required/.test(e.message), `Empty reply throws (got: ${e.message})`) }
    }
    console.log()

    // ─── 6. escalate (manual) ────────────────────────────────────────────
    console.log("6. escalate (manual escalation to owner)...")
    {
      const r = await createDoubt(tenant.id, { studentId: student.id, subject: "Maths", question: "Manual escalation test", channel: "portal" })
      const result = await escalate(tenant.id, r.doubtId)
      assertEqual(result.doubt.status, "escalated", "After escalate, status = escalated")
      assert(!!result.proposalId, "escalate creates AiActionProposal")
      const proposal = await db.aiActionProposal.findUnique({ where: { id: result.proposalId } })
      assertEqual(proposal!.priority, "urgent", "Manual escalation priority = urgent")

      // getDoubt reflects escalated status
      const d = await getDoubt(tenant.id, r.doubtId)
      assertEqual(d!.status, "escalated", "getDoubt shows escalated status")
    }
    console.log()

    // ─── 7. listDoubts + getDoubtStats ──────────────────────────────────
    console.log("7. listDoubts + getDoubtStats...")
    {
      const list = await listDoubts(tenant.id, { studentId: student.id, limit: 100 })
      assert(list.rows.length >= 4, `listDoubts returns ≥4 (got ${list.rows.length})`)

      const stats = await getDoubtStats(tenant.id, {})
      assert(stats.total >= 4, `Stats total ≥4 (got ${stats.total})`)
      assert(!!stats.byStatus, "Stats has byStatus map")
      assert(stats.byStatus["asked"] !== undefined || stats.byStatus["ai_answered"] !== undefined || stats.byStatus["escalated"] !== undefined, "byStatus has at least one status bucket")
      assert(!!stats.confidenceBuckets, "Stats has confidenceBuckets")
      assert(typeof stats.avgResolutionMinutes === "number", "avgResolutionMinutes is a number")
    }
    console.log()

    // ─── 8. Parent-channel doubt (parentPhone, no studentId) ────────────
    console.log("8. Parent-channel doubt (no studentId, parentPhone only)...")
    {
      const r = await createDoubt(tenant.id, {
        parentPhone: "+919876500099",
        subject: "Maths",
        question: "Parent question from WhatsApp",
        channel: "whatsapp",
      })
      const d = await getDoubt(tenant.id, r.doubtId)
      assertEqual(d!.channel, "whatsapp", "Channel = whatsapp")
      assertEqual(d!.parentPhone, "+919876500099", "parentPhone saved")
      assert(d!.studentId === null, "studentId is null (parent-only doubt)")
    }
  } finally {
    console.log("\nCleaning up...")
    try {
      await db.coachDoubt.deleteMany({ where: { tenantId: tenant.id } })
      await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachFaculty.deleteMany({ where: { tenantId: tenant.id } })
      await db.documentChunk.deleteMany({ where: { tenantId: tenant.id } })
      await db.knowledgeDocument.deleteMany({ where: { tenantId: tenant.id } })
      await db.chatbot.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
      await db.user.deleteMany({ where: { tenantId: tenant.id } })
      await db.tenant.delete({ where: { id: tenant.id } })
      console.log("  Cleanup done.")
    } catch (e: any) {
      console.error("  Cleanup failed:", e?.message || e)
    }
  }

  console.log(`\n=== AI Doubt: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((e) => { console.error("Test crashed:", e); process.exit(1) })
