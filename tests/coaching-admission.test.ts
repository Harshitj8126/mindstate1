// tests/coaching-admission.test.ts
//
// Phase 2 — Coaching ERP Operations Core
// Tests: lead create + advance status + log followup + convert → admission +
// enroll → student + fee record + scholarship; transfer batch; funnel counts;
// conversion stats.
//
// Run via: `bun tests/coaching-admission.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  createLead, updateLead, logFollowup, convertLead, getFunnel, getConversionStats, listLeads, getLead,
} from "../src/lib/coaching-erp/lead-service"
import {
  createAdmission, advanceAdmissionStatus, enrollAdmission, transferBatch, listAdmissions, getAdmission,
} from "../src/lib/coaching-erp/admission-service"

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
  console.log("=== Phase 2 — Coaching Lead + Admission Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P2-Adm ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p2-adm-${unique}@test.com`, name: "P2 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const _token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  let lead1, lead2, lead3, admission1
  try {
    // ─── 1. Lead create + advance status ─────────────────────────────────
    console.log("\n1. Lead create + advance status...")
    {
      lead1 = await createLead(tenant.id, {
        name: "Aarav Lead", phone: "+919876520001", courseInterest: "JEE Main", source: "walk_in",
      })
      assert(!!lead1.id, "createLead returns a record")
      assertEqual(lead1.status, "new", "Lead status = new by default")
      assertEqual(lead1.source, "walk_in", "Source = walk_in default")

      // Advance: new → contacted
      const contacted = await updateLead(tenant.id, lead1.id, { status: "contacted", byUserId: user.id })
      assertEqual(contacted.status, "contacted", "Status advanced to 'contacted'")

      // Advance: contacted → visited
      const visited = await updateLead(tenant.id, lead1.id, { status: "visited", byUserId: user.id })
      assertEqual(visited.status, "visited", "Status advanced to 'visited'")

      // Advance: visited → demo_attended
      const demo = await updateLead(tenant.id, lead1.id, { status: "demo_attended", byUserId: user.id })
      assertEqual(demo.status, "demo_attended", "Status advanced to 'demo_attended'")
    }
    console.log()

    // ─── 2. logFollowup ────────────────────────────────────────────────────
    console.log("2. logFollowup (followupNotesJson append)...")
    {
      const before = await getLead(tenant.id, lead1.id)
      assertEqual(before?.followupNotesParsed?.length || 0, 0, "No followup notes yet")

      await logFollowup(tenant.id, lead1.id, {
        note: "Called — interested in JEE Main batch starting April",
        byUserId: user.id,
        followupDate: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(),
      })
      await logFollowup(tenant.id, lead1.id, {
        note: "Visited — attended demo class. Parent interested in 25% scholarship.",
        byUserId: user.id,
      })
      const after = await getLead(tenant.id, lead1.id)
      assertEqual(after?.followupNotesParsed?.length, 2, "followupNotesJson has 2 entries after 2 logFollowup calls")
      assert(!!after?.followupDate, "followupDate set from last logFollowup")
    }
    console.log()

    // ─── 3. Convert lead → admission ───────────────────────────────────────
    console.log("3. convertLead → creates CoachAdmission + marks lead as converted...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `P2-Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
      })
      const result = await convertLead(tenant.id, lead1.id, {
        proposedStartDate: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        feeQuoted: 100000,
        scholarshipPercent: 25,
        finalFee: 75000,
        batchId: batch.id,
      })
      assert(!!result.admissionId, "convertLead returns admissionId")
      assertEqual(result.lead.status, "converted", "Lead status set to converted")

      admission1 = await db.coachAdmission.findFirst({ where: { id: result.admissionId, tenantId: tenant.id } })
      assert(!!admission1, "Admission created")
      assertEqual(admission1!.leadId, lead1.id, "Admission linked to lead")
      assertEqual(admission1!.feeQuoted, 100000, "feeQuoted = 100000")
      assertEqual(admission1!.scholarshipPercent, 25, "scholarshipPercent = 25")
      assertEqual(admission1!.finalFee, 75000, "finalFee = 75000")
      assertEqual(admission1!.batchId, batch.id, "batchId set")
    }
    console.log()

    // ─── 4. Advance admission status ──────────────────────────────────────
    console.log("4. Advance admission status (initiated → documents_pending → fee_pending)...")
    {
      const dp = await advanceAdmissionStatus(tenant.id, admission1!.id, "documents_pending")
      assertEqual(dp.status, "documents_pending", "Advanced to documents_pending")

      const fp = await advanceAdmissionStatus(tenant.id, admission1!.id, "fee_pending")
      assertEqual(fp.status, "fee_pending", "Advanced to fee_pending")

      // Try to move backwards → should fail
      try {
        await advanceAdmissionStatus(tenant.id, admission1!.id, "initiated")
        assert(false, "Should throw on backward status")
      } catch (e: any) {
        assert(/backward|forward|Invalid/.test(e.message), `Throws on backward move (got: ${e.message})`)
      }
    }
    console.log()

    // ─── 5. Enroll → student + fee record + scholarship ─────────────────────
    console.log("5. enrollAdmission → student + fee record + scholarship...")
    {
      const enrollResult = await enrollAdmission(tenant.id, admission1!.id)
      assert(!!enrollResult.student.id, "Student created")
      assertEqual(enrollResult.student.name, "Aarav Lead", "Student name copied from lead")
      assertEqual(enrollResult.student.totalFees, 75000, "Student.totalFees = 75000")
      assertEqual(enrollResult.student.batchId, admission1!.batchId, "Student.batchId copied from admission")

      // Fee record created with status=pending
      const fee = await db.coachingFeeRecord.findFirst({
        where: { tenantId: tenant.id, studentId: enrollResult.student.id },
      })
      assert(!!fee, "Fee record created")
      assertEqual(fee?.status, "pending", "Fee record status = pending")
      assertEqual(fee?.amount, 75000, "Fee record amount = 75000 (finalFee)")

      // Scholarship applied
      assert(!!enrollResult.scholarshipId, "Scholarship created (25% > 0)")
      const scholarship = await db.coachScholarship.findFirst({ where: { id: enrollResult.scholarshipId } })
      assertEqual(scholarship?.percentage, 25, "Scholarship percentage = 25")
      const feeWithScholarship = await db.coachingFeeRecord.findFirst({
        where: { tenantId: tenant.id, studentId: enrollResult.student.id },
      })
      assertEqual(feeWithScholarship?.scholarshipId, enrollResult.scholarshipId, "Fee record linked to scholarship")
      // scholarshipAmount = finalFee * 25% = 18750
      assertEqual(feeWithScholarship?.scholarshipAmount, 18750, "scholarshipAmount = 18750 (75000 × 25%)")

      // Admission status → enrolled + studentId linked
      const admissionAfter = await db.coachAdmission.findFirst({ where: { id: admission1!.id } })
      assertEqual(admissionAfter?.status, "enrolled", "Admission status = enrolled")
      assertEqual(admissionAfter?.studentId, enrollResult.student.id, "Admission.studentId linked")
    }
    console.log()

    // ─── 6. Transfer batch ─────────────────────────────────────────────────
    console.log("6. transferBatch → student.batchId updated + transferHistoryJson...")
    {
      const newBatch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `P2-Batch2 ${unique}`, course: "JEE Main", startDate: new Date(), timing: "10:00-13:00" },
      })
      const admission = await db.coachAdmission.findFirst({ where: { id: admission1!.id }, select: { studentId: true } })
      const beforeStudent = await db.coachingStudent.findUnique({ where: { id: admission!.studentId! } })

      const result = await transferBatch(tenant.id, admission1!.id, newBatch.id, "Student request — change to morning batch")
      assertEqual(result.student.batchId, newBatch.id, "Student.batchId updated to new batch")

      const admissionAfter = await getAdmission(tenant.id, admission1!.id)
      assertEqual(admissionAfter?.transferHistoryParsed?.length, 1, "transferHistoryJson has 1 entry")
      assertEqual(admissionAfter?.transferHistoryParsed?.[0]?.toBatchId, newBatch.id, "transferHistory entry.toBatchId = new batch")
      assertEqual(admissionAfter?.transferHistoryParsed?.[0]?.fromBatchId, beforeStudent?.batchId, "transferHistory entry.fromBatchId = old batch")

      // No fee adjustment expected here — newBatch has no other enrolled admissions
      // to derive the new fee baseline from. So result.feeAdjustment should be null.
      assertEqual(result.feeAdjustment, null, "No fee adjustment when new batch has no comparison baseline")
    }
    console.log()

    // ─── 6b. Transfer to higher-fee batch → auto-creates top-up fee record ──
    console.log("6b. transferBatch to higher-fee batch → new pending CoachingFeeRecord for the delta...")
    {
      // Create a higher-fee batch (newBatch2). Manually insert an "enrolled"
      // CoachAdmission in newBatch2 with finalFee=90000 (vs admission1.finalFee=75000).
      // This gives transferBatch a comparison baseline to compute the delta from.
      const newBatch2 = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `P2-BatchHi ${unique}`, course: "JEE Advanced", startDate: new Date(), timing: "14:00-17:00" },
      })
      await db.coachAdmission.create({
        data: {
          tenantId: tenant.id,
          batchId: newBatch2.id,
          proposedStartDate: new Date(),
          feeQuoted: 90000,
          finalFee: 90000,
          status: "enrolled",
        },
      })

      // Refresh admission1 from DB so studentId is current (it was set by enrollAdmission in Step 5).
      const admissionFresh = await db.coachAdmission.findFirst({
        where: { id: admission1!.id },
        select: { studentId: true },
      })
      const studentId = admissionFresh!.studentId!
      const beforeAdjustmentFees = await db.coachingFeeRecord.findMany({
        where: { studentId, notes: { contains: "batch transfer" } },
      })
      assertEqual(beforeAdjustmentFees.length, 0, "No batch-transfer fee records before 6b transfer")

      const result = await transferBatch(tenant.id, admission1!.id, newBatch2.id, "Upgrade to JEE Advanced batch")
      assertEqual(result.student.batchId, newBatch2.id, "Student.batchId updated to newBatch2 (higher-fee)")
      // Delta = 90000 (newBatch2 baseline) − 75000 (admission1.finalFee) = 15000
      assert(!!result.feeAdjustment, "Fee adjustment created when transferring to higher-fee batch")
      assertEqual(result.feeAdjustment?.kind, "topup", "Fee adjustment kind = topup (higher fee)")
      assertEqual(result.feeAdjustment?.delta, 15000, "Top-up delta = 15000 (90000 − 75000)")

      // Verify the CoachingFeeRecord was actually persisted
      const afterAdjustmentFees = await db.coachingFeeRecord.findMany({
        where: { studentId, notes: { contains: "batch transfer" } },
      })
      assertEqual(afterAdjustmentFees.length, 1, "1 CoachingFeeRecord created for the top-up")
      const topUpFee = afterAdjustmentFees[0]
      assertEqual(topUpFee?.amount, 15000, "Top-up fee record amount = 15000")
      assertEqual(topUpFee?.status, "pending", "Top-up fee record status = pending")
      assert(!!topUpFee?.dueDate, "Top-up fee record has a dueDate (7 days from now)")

      // Verify the transferHistory entry includes the feeAdjustment
      const admissionAfter = await getAdmission(tenant.id, admission1!.id)
      assertEqual(admissionAfter?.transferHistoryParsed?.length, 2, "transferHistoryJson has 2 entries after second transfer")
      const lastEntry = admissionAfter?.transferHistoryParsed?.[1]
      assert(!!lastEntry?.feeAdjustment, "Second transferHistory entry includes feeAdjustment")
      assertEqual(lastEntry?.feeAdjustment?.kind, "topup", "transferHistory feeAdjustment.kind = topup")
      assertEqual(lastEntry?.feeAdjustment?.delta, 15000, "transferHistory feeAdjustment.delta = 15000")
    }
    console.log()

    // ─── 7. Funnel counts ─────────────────────────────────────────────────
    console.log("7. getFunnel counts...")
    {
      // Create more leads at different stages
      lead2 = await createLead(tenant.id, { name: "L2", phone: "+919876520002", source: "whatsapp" })
      await updateLead(tenant.id, lead2.id, { status: "contacted", byUserId: user.id })

      lead3 = await createLead(tenant.id, { name: "L3", phone: "+919876520003", source: "referral" })
      await updateLead(tenant.id, lead3.id, { status: "lost", byUserId: user.id })

      // Also create a 4th lead that just stays in "new"
      await createLead(tenant.id, { name: "L4", phone: "+919876520004", source: "walk_in" })

      const funnel = await getFunnel(tenant.id)
      // new=2 (lead2 + L4 initially... actually lead2 was advanced to contacted, L4 stays new)
      // new: 1 (L4 only — lead1 converted, lead2 contacted, lead3 lost)
      // contacted: 1 (lead2)
      // visited: 0
      // demo_attended: 0
      // converted: 1 (lead1)
      // lost: 1 (lead3)
      assert(funnel.total >= 4, `Funnel total ≥4 (got ${funnel.total})`)
      assert(funnel.funnel.converted >= 1, `Funnel.converted ≥1 (got ${funnel.funnel.converted})`)
      assert(funnel.funnel.lost >= 1, `Funnel.lost ≥1 (got ${funnel.funnel.lost})`)
      assert(funnel.funnel.new >= 1, `Funnel.new ≥1 (got ${funnel.funnel.new})`)
      assert(funnel.funnel.contacted >= 1, `Funnel.contacted ≥1 (got ${funnel.funnel.contacted})`)
    }
    console.log()

    // ─── 8. Conversion stats ──────────────────────────────────────────────
    console.log("8. getConversionStats (by source / by assignedTo / by courseInterest)...")
    {
      const stats = await getConversionStats(tenant.id, {})
      assert(Object.keys(stats.bySource).length >= 1, `bySource has ≥1 entry (got ${Object.keys(stats.bySource).length})`)
      // walk_in should be present (lead1 + L4)
      assert("walk_in" in stats.bySource, "bySource contains 'walk_in'")
      assertEqual(stats.bySource.walk_in.converted, 1, "1 walk_in lead converted")
      // referral should be present (lead3 — lost)
      assert("referral" in stats.bySource, "bySource contains 'referral'")
      // whatsapp should be present (lead2)
      assert("whatsapp" in stats.bySource, "bySource contains 'whatsapp'")

      // byAssignedTo: most leads are unassigned → "(none)"
      assert("(none)" in stats.byAssignedTo, "byAssignedTo contains '(none)' for unassigned")

      // byCourseInterest: JEE Main leads
      assert("JEE Main" in stats.byCourseInterest, "byCourseInterest contains 'JEE Main'")
      assert(stats.byCourseInterest["JEE Main"].converted >= 1, "JEE Main has ≥1 converted")
    }
    console.log()

    // ─── 9. Cannot convert already-converted lead ──────────────────────────
    console.log("9. convertLead on already-converted lead → error...")
    {
      try {
        await convertLead(tenant.id, lead1.id, {
          proposedStartDate: new Date().toISOString(), feeQuoted: 50000, finalFee: 50000,
        })
        assert(false, "Should throw on re-convert")
      } catch (e: any) {
        assert(/already converted/.test(e.message), `Throws 'already converted' (got: ${e.message})`)
      }
    }
    console.log()

    // ─── 10. List admissions ─────────────────────────────────────────────────
    console.log("10. listAdmissions...")
    {
      const list = await listAdmissions(tenant.id, { limit: 100 })
      assert(list.total >= 1, `listAdmissions returns ≥1 (got ${list.total})`)
      const enrolled = await listAdmissions(tenant.id, { status: "enrolled" })
      // 2 enrolled admissions: admission1 + the manual baseline admission created in Step 6b
      // (used to derive the higher-fee batch comparison for the auto-adjust test).
      assertEqual(enrolled.total, 2, "2 enrolled admissions (admission1 + Step 6b baseline)")
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    await db.coachScholarship.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingFeeRecord.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachAdmission.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachLead.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalPayment.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.analyticsEvent.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log(`  Cleanup done in ${Date.now() - cleanupStart}ms`)
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((e) => {
  console.error("Test crashed:", e)
  process.exit(1)
})
