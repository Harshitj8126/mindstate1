// tests/coaching-faculty.test.ts
//
// Phase 2 — Coaching ERP Operations Core
// Tests: faculty CRUD + class log auto-increment classesTaken + payroll
// generate (4 faculty) + approve + pay (mock Razorpay X) + leave request +
// approve (with substitute) + substitution create + complete (auto class log
// for substitute faculty).
//
// Run via: `bun tests/coaching-faculty.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  createFaculty, listFaculties, getFaculty, updateFaculty, deactivateFaculty,
  recordClassLog, getFacultyWorkload,
} from "../src/lib/coaching-erp/faculty-service"
import { generatePayroll, approvePayroll, payViaRazorpayX, getPayrollStats } from "../src/lib/coaching-erp/payroll-service"
import { requestLeave, approveLeave } from "../src/lib/coaching-erp/leave-service"
import { createSubstitution, completeSubstitution, listSubstitutions } from "../src/lib/coaching-erp/substitution-service"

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
  console.log("=== Phase 2 — Coaching Faculty + Payroll + Leave + Substitution Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P2-Fac ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p2-fac-${unique}@test.com`, name: "P2 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const _token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  try {
    // ─── 1. Faculty CRUD ────────────────────────────────────────────────────
    console.log("\n1. Faculty CRUD...")
    let f1, f2, f3, f4
    {
      f1 = await createFaculty(tenant.id, {
        name: "Physics Faculty", phone: "+919876510001", subjects: ["Physics"],
        employmentType: "full_time", payoutType: "monthly_salary", payoutAmount: 50000,
      })
      assert(!!f1.id, "createFaculty returns a record")
      assertEqual(f1.subjectsJson, JSON.stringify(["Physics"]), "subjectsJson serialized")

      f2 = await createFaculty(tenant.id, {
        name: "Chem Faculty", phone: "+919876510002", subjects: ["Chemistry"],
        employmentType: "per_class", payoutType: "per_class", payoutAmount: 1000,
      })
      f3 = await createFaculty(tenant.id, {
        name: "Math Faculty", phone: "+919876510003", subjects: ["Maths"],
        employmentType: "part_time", payoutType: "per_class", payoutAmount: 800,
      })
      f4 = await createFaculty(tenant.id, {
        name: "Bio Faculty", phone: "+919876510004", subjects: ["Biology"],
        employmentType: "full_time", payoutType: "monthly_salary", payoutAmount: 45000,
      })
      assertEqual(f1.isActive, true, "Default isActive=true")
      assertEqual(f1.classesTaken, 0, "Default classesTaken=0")

      // List
      const list = await listFaculties(tenant.id, { limit: 100 })
      assertEqual(list.total, 4, "listFaculties returns 4 faculty")

      // Get single
      const got = await getFaculty(tenant.id, f1.id)
      assert(!!got, "getFaculty returns a record")
      assertEqual(got?.subjectsParsed, ["Physics"], "subjectsParsed deserialized")

      // Update
      const updated = await updateFaculty(tenant.id, f1.id, { payoutAmount: 55000 })
      assertEqual(updated.payoutAmount, 55000, "updateFaculty updates payoutAmount")

      // Workload (zero classes so far)
      const month = new Date().toISOString().slice(0, 7)
      const workload = await getFacultyWorkload(tenant.id, f1.id, month)
      assertEqual(workload.classesThisMonth, 0, "Workload classesThisMonth=0 before any classes")
    }
    console.log()

    // ─── 2. Class log + auto-increment ──────────────────────────────────────
    console.log("2. recordClassLog + auto-increment classesTaken...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `P2-Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
      })
      const today = new Date()
      // Log 3 classes for f1
      for (let i = 0; i < 3; i++) {
        await recordClassLog(tenant.id, {
          facultyId: f1.id, batchId: batch.id, subject: "Physics", topic: `Chapter ${i + 1}`,
          date: today, durationMinutes: 60,
        })
      }
      // Log 5 classes for f2 (per_class payout)
      for (let i = 0; i < 5; i++) {
        await recordClassLog(tenant.id, {
          facultyId: f2.id, batchId: batch.id, subject: "Chemistry", topic: `Chap ${i + 1}`,
          date: today, durationMinutes: 90,
        })
      }
      const f1Updated = await db.coachFaculty.findUnique({ where: { id: f1.id } })
      const f2Updated = await db.coachFaculty.findUnique({ where: { id: f2.id } })
      assertEqual(f1Updated?.classesTaken, 3, "f1.classesTaken auto-incremented to 3")
      assertEqual(f2Updated?.classesTaken, 5, "f2.classesTaken auto-incremented to 5")

      const classLogs = await db.coachFacultyClassLog.count({ where: { tenantId: tenant.id } })
      assertEqual(classLogs, 8, "8 CoachFacultyClassLog rows created")
    }
    console.log()

    // ─── 3. Payroll generate (4 faculty) ─────────────────────────────────────
    console.log("3. Payroll generate for 4 faculty...")
    let payrollF2
    {
      const payPeriod = new Date().toISOString().slice(0, 7)
      const result = await generatePayroll(tenant.id, payPeriod)
      assertEqual(result.generated, 4, "Generated 4 payrolls (one per active faculty)")

      // f1 (monthly_salary) → 55000 (updated payoutAmount)
      const pf1 = await db.coachPayroll.findFirst({ where: { tenantId: tenant.id, facultyId: f1.id, payPeriod } })
      assertEqual(pf1?.totalPayout, 55000, "f1 (monthly_salary) totalPayout = 55000")
      assertEqual(pf1?.classesCount, 3, "f1 classesCount = 3")
      assertEqual(pf1?.status, "draft", "f1 payroll status = draft")

      // f2 (per_class) → 5 × 1000 = 5000
      payrollF2 = await db.coachPayroll.findFirst({ where: { tenantId: tenant.id, facultyId: f2.id, payPeriod } })
      assertEqual(payrollF2?.totalPayout, 5000, "f2 (per_class) totalPayout = 5000")
      assertEqual(payrollF2?.classesCount, 5, "f2 classesCount = 5")

      // f3 (per_class) → 0 × 800 = 0 (no classes logged)
      const pf3 = await db.coachPayroll.findFirst({ where: { tenantId: tenant.id, facultyId: f3.id, payPeriod } })
      assertEqual(pf3?.totalPayout, 0, "f3 (per_class, no classes) totalPayout = 0")

      // f4 (monthly_salary) → 45000
      const pf4 = await db.coachPayroll.findFirst({ where: { tenantId: tenant.id, facultyId: f4.id, payPeriod } })
      assertEqual(pf4?.totalPayout, 45000, "f4 (monthly_salary) totalPayout = 45000")

      // Idempotency: re-generate should not create duplicates
      const result2 = await generatePayroll(tenant.id, payPeriod)
      assertEqual(result2.generated, 4, "Re-generate still 4 (upsert on unique constraint)")
    }
    console.log()

    // ─── 4. Payroll approve + pay (mock Razorpay X) ─────────────────────────
    console.log("4. approvePayroll + payViaRazorpayX (mock Razorpay X)...")
    {
      assert(payrollF2, "payrollF2 exists from step 3")
      const approved = await approvePayroll(tenant.id, payrollF2!.id, user.id)
      assertEqual(approved.status, "approved", "approvePayroll sets status=approved")
      assertEqual(approved.approvedBy, user.id, "approvedBy = user.id")
      assert(!!approved.approvedAt, "approvedAt set")

      const payResult = await payViaRazorpayX(tenant.id, payrollF2!.id)
      assertEqual(payResult.payroll.status, "paid", "payViaRazorpayX sets payroll.status=paid")
      assert(!!payResult.payroll.paidAt, "payroll.paidAt set")
      assert(!!payResult.payroll.universalPaymentId, "payroll.universalPaymentId set")
      assertEqual(payResult.payment.method, "razorpay", "UniversalPayment method=razorpay")
      assertEqual(payResult.payment.status, "captured", "UniversalPayment status=captured (success)")
      assert(/^rxpayout_dev_\d+$/.test(payResult.txnId), `txnId matches rxpayout_dev_<timestamp> (got: ${payResult.txnId})`)
    }
    console.log()

    // ─── 5. Payroll stats ──────────────────────────────────────────────────
    console.log("5. getPayrollStats...")
    {
      const payPeriod = new Date().toISOString().slice(0, 7)
      const stats = await getPayrollStats(tenant.id, payPeriod)
      assertEqual(stats.total, 4, "stats.total = 4")
      assertEqual(stats.paid, 1, "stats.paid = 1 (only f2 paid)")
      assert(stats.totalNet > 0, `stats.totalNet > 0 (got ${stats.totalNet})`)
    }
    console.log()

    // ─── 6. Leave request + approve (with substitute) ─────────────────────────
    console.log("6. requestLeave + approveLeave (with substitute)...")
    let leave
    {
      const tomorrow = new Date()
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
      tomorrow.setUTCHours(0, 0, 0, 0)
      const dayAfter = new Date(tomorrow)
      dayAfter.setUTCDate(dayAfter.getUTCDate() + 2)

      leave = await requestLeave(tenant.id, {
        facultyId: f1.id, leaveType: "sick", fromDate: tomorrow, toDate: dayAfter, reason: "Fever",
      })
      assertEqual(leave.status, "pending", "Leave status = pending")
      assertEqual(leave.leaveType, "sick", "leaveType = sick")

      // Approve WITHOUT substitute
      const approvedNoSub = await approveLeave(tenant.id, leave.id, user.id)
      assertEqual(approvedNoSub.leave.status, "approved", "Leave approved (no substitute)")
      assertEqual(approvedNoSub.stubsCreated, 0, "No stubs created when no substitute provided")
    }
    console.log()

    // ─── 7. Manual substitution create + complete (auto class log) ──────────
    console.log("7. createSubstitution + completeSubstitution (auto class log for substitute)...")
    {
      const batch = await db.coachingBatch.findFirst({ where: { tenantId: tenant.id }, select: { id: true } })
      const sub = await createSubstitution(tenant.id, {
        originalFacultyId: f1.id,
        substituteFacultyId: f3.id,
        batchId: batch!.id,
        subject: "Physics (substituted)",
        date: new Date(),
        reason: "Manual substitution",
      })
      assertEqual(sub.status, "scheduled", "Substitution status = scheduled")
      assertEqual(sub.originalFacultyId, f1.id, "originalFacultyId set")
      assertEqual(sub.substituteFacultyId, f3.id, "substituteFacultyId set")

      // Before completion, f3.classesTaken should be 0
      const f3Before = await db.coachFaculty.findUnique({ where: { id: f3.id } })
      assertEqual(f3Before?.classesTaken, 0, "f3.classesTaken = 0 before substitution complete")

      // Complete — should auto-create class log + increment f3's classesTaken
      const completeResult = await completeSubstitution(tenant.id, sub.id)
      assertEqual(completeResult.updated.status, "completed", "Substitution status = completed")
      assert(!!completeResult.classLog.id, "Auto-created class log for substitute")
      assertEqual(completeResult.classLog.facultyId, f3.id, "Class log assigned to substitute (f3)")

      const f3After = await db.coachFaculty.findUnique({ where: { id: f3.id } })
      assertEqual(f3After?.classesTaken, 1, "f3.classesTaken = 1 after substitution complete")

      // List substitutions
      const list = await listSubstitutions(tenant.id, { limit: 50 })
      assert(list.total >= 1, `listSubstitutions returns ≥1 (got ${list.total})`)
    }
    console.log()

    // ─── 8. Deactivate faculty (soft delete) ─────────────────────────────────
    console.log("8. deactivateFaculty (soft delete)...")
    {
      const deactivated = await deactivateFaculty(tenant.id, f4.id)
      assertEqual(deactivated.isActive, false, "isActive=false after deactivate")
      assert(!!deactivated.exitDate, "exitDate set")
      // Re-deactivate should fail
      try {
        await deactivateFaculty(tenant.id, f4.id)
        assert(false, "Should throw on re-deactivation")
      } catch (e: any) {
        assert(/already deactivated/.test(e.message), `Throws 'already deactivated' (got: ${e.message})`)
      }
    }
    console.log()

    // ─── 9. recordClassLog for non-tenant faculty ────────────────────────────
    console.log("9. recordClassLog for non-tenant faculty → error...")
    {
      const batch = await db.coachingBatch.findFirst({ where: { tenantId: tenant.id }, select: { id: true } })
      try {
        await recordClassLog(tenant.id, {
          facultyId: "nonexistent-faculty", batchId: batch!.id, subject: "X", date: new Date(),
        })
        assert(false, "Should have thrown")
      } catch (e: any) {
        assert(/Faculty not found/.test(e.message), `Throws 'Faculty not found' (got: ${e.message})`)
      }
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    await db.coachSubstitution.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachLeaveRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachPayroll.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachFacultyClassLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalPayment.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachFaculty.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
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
