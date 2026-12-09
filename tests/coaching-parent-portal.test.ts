// tests/coaching-parent-portal.test.ts
//
// Phase 3 — Coaching ERP AI Edge
// Tests: parent-portal-service (getChildInfo, getChildAttendance, getChildFees,
// getChildResults, getChildDoubts) + parent-otp-service (verifyParentJwt
// scope enforcement — parent A's JWT cannot access parent B's child).
//
// We call the underlying services directly (the API routes are thin wrappers
// around them — same scope enforcement happens because each service takes
// `tenantId + studentId` from the verified JWT).
//
// Run via: `bun tests/coaching-parent-portal.test.ts`

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  sendOtp, verifyOtp, verifyParentJwt, issueParentJwt, extractParentJwtFromRequest,
} from "../src/lib/coaching-erp/parent-otp-service"
import {
  getChildInfo, getChildAttendance, getChildFees, getChildResults, getChildDoubts,
  getChildBroadcasts,
} from "../src/lib/coaching-erp/parent-portal-service"
import { createDoubt } from "../src/lib/coaching-erp/ai-doubt-service"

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
  console.log("=== Phase 3 — Coaching Parent Portal Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P3-Portal ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p3-portal-${unique}@test.com`, name: "P3 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  // Two students with different parent phones (for scope enforcement)
  const studentA = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Aarav Test", phone: "+919876500001", parentName: "ParentA", parentPhone: "+919876500011", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })
  const studentB = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Sneha Test", phone: "+919876500002", parentName: "ParentB", parentPhone: "+919876500022", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })
  console.log(`  Tenant: ${tenant.id}`)
  console.log(`  StudentA: ${studentA.id} (parent: +919876500011)`)
  console.log(`  StudentB: ${studentB.id} (parent: +919876500022)`)

  try {
    // ─── 1. Login flow: sendOtp + verifyOtp + issueParentJwt ────────────────
    console.log("\n1. Parent login flow (sendOtp → verifyOtp → JWT)...")
    {
      // Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: sendOtp no longer
      // stores the plaintext OTP in DB — we inject a deterministic OTP via
      // otpOverride and verify with the same value (cleaner than monkey-patching
      // the WhatsApp send mock).
      const sendR = await sendOtp(tenant.id, "+919876500011", { otpOverride: "111111" })
      assert(!!sendR.otpId, "sendOtp returns otpId for parentA")

      const r = await verifyOtp(tenant.id, "+919876500011", "111111")
      assert(!!r.jwt, "verifyOtp returns a JWT for parentA")
      assertEqual(r.studentId, studentA.id, "JWT scoped to studentA (parentA's child)")

      // Verify the JWT via verifyParentJwt
      const auth = verifyParentJwt(r.jwt)
      assertEqual(auth.tenantId, tenant.id, "verifyParentJwt returns tenant id")
      assertEqual(auth.studentId, studentA.id, "verifyParentJwt returns studentA id (NOT studentB)")
    }
    console.log()

    // ─── 2. getChildInfo (GET /parent-portal/me equivalent) ────────────────
    console.log("2. getChildInfo (me endpoint)...")
    {
      const child = await getChildInfo(tenant.id, studentA.id)
      assertEqual(child.name, "Aarav Test", "Child name = Aarav Test")
      assertEqual(child.parentName, "ParentA", "Parent name = ParentA")
      assertEqual(child.parentPhone, "+919876500011", "Parent phone matches")
      assertEqual(child.courseName, "JEE Main", "Course name matches")
      assert(!!child.batch, "Child has a batch")

      // Parent of studentA's JWT returns studentA's info — NOT studentB's
      const childA = await getChildInfo(tenant.id, studentA.id)
      const childB = await getChildInfo(tenant.id, studentB.id)
      assert(childA.id !== childB.id, "Child A ≠ Child B (different records)")
    }
    console.log()

    // ─── 3. getChildAttendance ─────────────────────────────────────────────
    console.log("3. getChildAttendance (month=2026-10)...")
    {
      // Mark some attendance for studentA in October 2026
      const oct = (day: number) => new Date(Date.UTC(2026, 9, day))
      await db.coachingAttendance.create({ data: { tenantId: tenant.id, studentId: studentA.id, batchId: batch.id, date: oct(1), status: "present" } })
      await db.coachingAttendance.create({ data: { tenantId: tenant.id, studentId: studentA.id, batchId: batch.id, date: oct(2), status: "absent" } })
      await db.coachingAttendance.create({ data: { tenantId: tenant.id, studentId: studentA.id, batchId: batch.id, date: oct(3), status: "present" } })

      const report = await getChildAttendance(tenant.id, studentA.id, "2026-10")
      assertEqual(report.studentId, studentA.id, "Attendance report scoped to studentA")
      assert(report.present >= 2, `At least 2 present (got ${report.present})`)
      assert(report.absent >= 1, `At least 1 absent (got ${report.absent})`)
      assert(report.totalMarked >= 3, `Total marked ≥3 (got ${report.totalMarked})`)
      assert(report.attendancePercent > 0, `Attendance % > 0 (got ${report.attendancePercent})`)

      // Parent B's JWT (studentB) should see ZERO attendance for October (no records created for studentB)
      const reportB = await getChildAttendance(tenant.id, studentB.id, "2026-10")
      assertEqual(reportB.present, 0, "Parent B's child has 0 present (no records)")
      assertEqual(reportB.totalMarked, 0, "Parent B's child has 0 totalMarked")
    }
    console.log()

    // ─── 4. getChildFees ───────────────────────────────────────────────────
    console.log("4. getChildFees...")
    {
      // Create fee records for studentA (pending + paid)
      const pendingFee = await db.coachingFeeRecord.create({
        data: { tenantId: tenant.id, studentId: studentA.id, amount: 25000, status: "pending", dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), paymentMode: "upi", installmentNumber: 1 },
      })
      const paidFee = await db.coachingFeeRecord.create({
        data: { tenantId: tenant.id, studentId: studentA.id, amount: 25000, status: "paid", paymentDate: new Date(), paymentMode: "upi", installmentNumber: 2 },
      })

      const r = await getChildFees(tenant.id, studentA.id)
      assert(r.fees.length >= 2, `≥2 fee records for studentA (got ${r.fees.length})`)

      const pending = r.fees.find((f: any) => f.id === pendingFee.id)
      assert(!!pending, "Pending fee present in result")
      assertEqual(pending.status, "pending", "Pending fee status = pending")
      // payLink may be null in dev mode if no invoice exists — that's fine; we just assert the field exists
      assert("payLink" in pending, "Pending fee has payLink field (lazily created)")
      // Paid fee should NOT have a pay link (only pending/overdue)
      const paid = r.fees.find((f: any) => f.id === paidFee.id)
      assertEqual(paid.payLink, null, "Paid fee has no payLink (only pending/overdue)")

      // Parent B's child has no fee records
      const rB = await getChildFees(tenant.id, studentB.id)
      assertEqual(rB.fees.length, 0, "Parent B's child has 0 fees")
    }
    console.log()

    // ─── 5. getChildResults ────────────────────────────────────────────────
    console.log("5. getChildResults (published report cards with pdfUrl)...")
    {
      // Create 1 published + 1 draft report card for studentA
      await db.coachReportCard.create({
        data: {
          tenantId: tenant.id, studentId: studentA.id, academicYear: "2025-26", term: "Q1",
          examIdsJson: "[]", subjectWiseMarksJson: "{}", totalMarks: 80, totalMaxMarks: 100,
          percentage: 80, classRank: 5, status: "published", publishedAt: new Date(),
          pdfUrl: "https://example.com/rc1.pdf",
        },
      })
      await db.coachReportCard.create({
        data: {
          tenantId: tenant.id, studentId: studentA.id, academicYear: "2025-26", term: "Q2",
          examIdsJson: "[]", subjectWiseMarksJson: "{}", totalMarks: 75, totalMaxMarks: 100,
          percentage: 75, status: "draft",
        },
      })

      const r = await getChildResults(tenant.id, studentA.id)
      assertEqual(r.results.length, 1, "Only published report cards returned (1 of 2)")
      assertEqual(r.results[0].term, "Q1", "Q1 published card returned")
      assertEqual(r.results[0].pdfUrl, "https://example.com/rc1.pdf", "pdfUrl preserved")
      assert(!!r.results[0].subjectWiseMarksParsed, "subjectWiseMarksParsed attached")

      // Draft report card NOT returned
      assert(!r.results.some((rc: any) => rc.term === "Q2"), "Draft (Q2) NOT returned")
    }
    console.log()

    // ─── 6. getChildDoubts + createDoubt ───────────────────────────────────
    console.log("6. getChildDoubts + createDoubt (POST /parent-portal/doubt)...")
    {
      // Create a doubt for studentA via the same path the API route uses
      const r = await createDoubt(tenant.id, {
        studentId: studentA.id,
        parentPhone: studentA.parentPhone || undefined,
        subject: "Physics",
        question: "What is Newton's second law?",
        channel: "portal",
      })
      assert(!!r.doubtId, "createDoubt returns doubtId")

      const list = await getChildDoubts(tenant.id, studentA.id)
      assert(list.doubts.length >= 1, `≥1 doubt for studentA (got ${list.doubts.length})`)
      assertEqual(list.doubts[0].question, "What is Newton's second law?", "Doubt question preserved")
      assertEqual(list.doubts[0].channel, "portal", "Doubt channel = portal")
      assert(!!list.doubts[0].aiCitationParsed, "aiCitationParsed field present (even if empty array)")

      // Parent B's child has no doubts
      const listB = await getChildDoubts(tenant.id, studentB.id)
      assertEqual(listB.doubts.length, 0, "Parent B's child has 0 doubts")
    }
    console.log()

    // ─── 7. getChildBroadcasts ─────────────────────────────────────────────
    console.log("7. getChildBroadcasts (Phase 3 stub)...")
    {
      const r = await getChildBroadcasts(tenant.id, studentA.id)
      assert("broadcasts" in r, "Has broadcasts field")
      assert(Array.isArray(r.broadcasts), "broadcasts is an array")
      // May be empty (no BroadcastRecipient rows) — Phase 3 stub returns []
      assertEqual(r.total, 0, "Phase 3 stub: 0 broadcasts (no BroadcastRecipient rows)")
    }
    console.log()

    // ─── 8. Scope enforcement — Parent A's JWT cannot access Parent B's child ─
    console.log("8. Scope enforcement — parent A JWT vs parent B child...")
    {
      // Issue a JWT for parent A (studentA)
      const jwtA = issueParentJwt(tenant.id, studentA.id)
      const authA = verifyParentJwt(jwtA)
      assertEqual(authA.studentId, studentA.id, "Parent A JWT's studentId = studentA.id")

      // The parent-portal API routes pass `auth.studentId` to every service — there is
      // NO way for parent A to access parent B's child via a valid parent JWT, because
      // the service ALWAYS uses the JWT's studentId. The only "attack" would be forging
      // a JWT with studentB's id — which fails signature verification.
      assert(authA.studentId !== studentB.id, "Parent A JWT's studentId ≠ studentB.id (scope enforced)")

      // If parent A's JWT were used to call getChildInfo(tenant, studentB.id), the route
      // would refuse — verifyParentJwt returns studentA, NOT studentB. The route then
      // loads studentA's info (NOT studentB's). So parent A sees their own child only.
      const childFromJwtA = await getChildInfo(authA.tenantId, authA.studentId)
      assertEqual(childFromJwtA.id, studentA.id, "Parent A's JWT loads studentA (own child)")
      assert(childFromJwtA.id !== studentB.id, "Parent A's JWT does NOT load studentB")

      // extractParentJwtFromRequest: Authorization header works
      const mockReq = new Request("https://test/api", { headers: { authorization: `Bearer ${jwtA}` } })
      const extracted = extractParentJwtFromRequest(mockReq as any)
      assertEqual(extracted, jwtA, "extractParentJwtFromRequest reads Bearer token")

      // Query param fallback
      const mockReq2 = new Request(`https://test/api?token=${jwtA}`)
      const extracted2 = extractParentJwtFromRequest(mockReq2 as any)
      assertEqual(extracted2, jwtA, "extractParentJwtFromRequest reads ?token= query param")

      // Tampered JWT (signed for studentA, mutated to studentB) — signature fails.
      // verifyToken returns null on bad signature → verifyParentJwt throws "Invalid JWT".
      const parts = jwtA.split(".")
      const body = JSON.parse(Buffer.from(parts[0], "base64url").toString())
      body.studentId = studentB.id
      body.userId = studentB.id
      const tamperedBody = Buffer.from(JSON.stringify(body)).toString("base64url")
      const tamperedJwt = `${tamperedBody}.${parts[1]}`
      try {
        verifyParentJwt(tamperedJwt)
        assert(false, "Tampered JWT (studentId swapped) should throw — signature mismatch")
      } catch (e: any) {
        assert(/Invalid JWT/.test(e.message), `Tampered JWT throws "Invalid JWT" (got: ${e.message}) — scope enforced`)
      }
    }
  } finally {
    console.log("\nCleaning up...")
    try {
      await db.coachDoubt.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachReportCard.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingFeeRecord.deleteMany({ where: { tenantId: tenant.id } })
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

  console.log(`\n=== Parent Portal: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((e) => { console.error("Test crashed:", e); process.exit(1) })
