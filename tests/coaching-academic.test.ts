// tests/coaching-academic.test.ts
//
// Phase 1 — Coaching ERP Academic Core
// Tests: markAttendance, bulkMarkAttendance, listAttendance, getAttendanceReport,
// 3-day + 5-day escalation, notifyAbsentParent stub, duplicate-attendance
// unique constraint, bulk mark for non-existent batch.
//
// Run via: `bun tests/coaching-academic.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  markAttendance, bulkMarkAttendance, listAttendance, getAttendanceReport,
  notifyAbsentParent, check3DayEscalation, check5DayEscalation,
} from "../src/lib/coaching-erp/attendance-service"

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
  console.log("=== Phase 1 — Coaching Academic (attendance) Test ===\n")

  // Setup: fresh tenant + user
  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P1 Test ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p1-${unique}@test.com`, name: "P1 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })
  console.log(`  Tenant: ${tenant.id} (token issued)`)

  try {
    // ─── 1. Mark + list + report ────────────────────────────────────────────
    console.log("\n1. markAttendance + listAttendance + getAttendanceReport...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
      })
      const student = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "Aarav Test", phone: "+919876500001", batchId: batch.id, courseName: "JEE Main", parentName: "Parent", parentPhone: "+919876500002" },
      })

      const today = new Date()
      today.setUTCHours(0, 0, 0, 0)

      // Mark present
      const att1 = await markAttendance(tenant.id, {
        studentId: student.id, batchId: batch.id, date: today, status: "present", markedBy: user.id,
      })
      assert(!!att1.id, "markAttendance returns a record")
      assertEqual(att1.status, "present", "Status is 'present'")

      // Mark absent on a different day → triggers notifyAbsentParent (Phase 1 → AiActionProposal)
      const yesterday = new Date(today)
      yesterday.setUTCDate(yesterday.getUTCDate() - 1)
      const att2 = await markAttendance(tenant.id, {
        studentId: student.id, batchId: batch.id, date: yesterday, status: "absent", markedBy: user.id,
      })
      assertEqual(att2.status, "absent", "Status is 'absent'")

      // Verify AiActionProposal row created for absent parent notify
      const proposals = await db.aiActionProposal.findMany({
        where: { tenantId: tenant.id, proposalType: "followup", title: { contains: "Attendance alert" } },
      })
      assert(proposals.length >= 1, "AiActionProposal created for absent parent notify (Phase 1 stub)")

      // Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: notifyAbsentParent
      // now also creates a CoachAttendanceAlert row (alertSource="ai", alertType="absent").
      const absentAlerts = await db.coachAttendanceAlert.findMany({
        where: { tenantId: tenant.id, studentId: student.id, alertType: "absent", alertSource: "ai" },
      })
      assert(absentAlerts.length >= 1, "CoachAttendanceAlert row created for absent (alertSource=ai, alertType=absent)")
      assertEqual(absentAlerts[0]?.alertSource, "ai", "CoachAttendanceAlert alertSource = 'ai'")
      assertEqual(absentAlerts[0]?.alertType, "absent", "CoachAttendanceAlert alertType = 'absent'")
      assert(!!absentAlerts[0]?.proposalId, "CoachAttendanceAlert.proposalId linked to AiActionProposal")

      // Upsert test: marking same day should update status, not create new row
      const att2again = await markAttendance(tenant.id, {
        studentId: student.id, batchId: batch.id, date: today, status: "late", markedBy: user.id,
      })
      assertEqual(att2again.id, att1.id, "Upsert on same day updates the existing row")
      assertEqual(att2again.status, "late", "Updated status is 'late'")

      // List attendance
      const list = await listAttendance(tenant.id, { studentId: student.id, limit: 100 })
      assert(list.total >= 2, `listAttendance returns ≥2 records (got ${list.total})`)

      // Monthly report — only one present/late + one absent in this month so far
      const month = today.toISOString().slice(0, 7)
      const report = await getAttendanceReport(tenant.id, { studentId: student.id, month })
      assert(report.present + report.late + report.absent + report.excused >= 2, `Report counts ≥2 entries (got present=${report.present}, late=${report.late}, absent=${report.absent})`)
      assert(report.attendancePercent >= 0 && report.attendancePercent <= 100, `Report % is 0-100 (got ${report.attendancePercent})`)
    }
    console.log()

    // ─── 2. Bulk mark ───────────────────────────────────────────────────────
    console.log("2. bulkMarkAttendance...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `Bulk ${unique}`, course: "NEET", startDate: new Date(), timing: "10:00-13:00" },
      })
      const students = await Promise.all([
        db.coachingStudent.create({ data: { tenantId: tenant.id, name: "S1", phone: "+919876500010", batchId: batch.id, courseName: "NEET" } }),
        db.coachingStudent.create({ data: { tenantId: tenant.id, name: "S2", phone: "+919876500011", batchId: batch.id, courseName: "NEET" } }),
        db.coachingStudent.create({ data: { tenantId: tenant.id, name: "S3", phone: "+919876500012", batchId: batch.id, courseName: "NEET" } }),
      ])

      const today = new Date(); today.setUTCHours(0, 0, 0, 0)
      const result = await bulkMarkAttendance(tenant.id, {
        batchId: batch.id, date: today, entries: [
          { studentId: students[0].id, status: "present" },
          { studentId: students[1].id, status: "absent" },
          { studentId: students[2].id, status: "late" },
        ],
        markedBy: user.id,
      })
      assertEqual(result.marked, 3, "bulkMarkAttendance marks 3 students")

      // Verify rows actually persisted
      const attRows = await db.coachingAttendance.findMany({ where: { tenantId: tenant.id, batchId: batch.id } })
      assertEqual(attRows.length, 3, "3 CoachingAttendance rows in DB")

      // Verify AiActionProposal created for the absent student
      const absentProposals = await db.aiActionProposal.findMany({
        where: { tenantId: tenant.id, proposalType: "followup", title: { contains: "absent on" } },
      })
      assert(absentProposals.length >= 1, "AiActionProposal for absent student")
    }
    console.log()

    // ─── 3. Bulk mark non-existent batch → error ─────────────────────────────
    console.log("3. bulkMarkAttendance with non-existent batch → error...")
    {
      const today = new Date(); today.setUTCHours(0, 0, 0, 0)
      try {
        await bulkMarkAttendance(tenant.id, {
          batchId: "nonexistent-batch-id", date: today, entries: [{ studentId: "x", status: "present" }],
        })
        assert(false, "bulkMarkAttendance should have thrown for non-existent batch")
      } catch (e: any) {
        assert(/Batch not found/.test(e.message), `Throws "Batch not found" (got: ${e.message})`)
      }
    }
    console.log()

    // ─── 4. Duplicate attendance per (studentId, date) ───────────────────────
    console.log("4. Duplicate attendance per (studentId, date) — unique constraint...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `Dup ${unique}`, course: "CET", startDate: new Date(), timing: "14:00-17:00" },
      })
      const student = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "DupStudent", phone: "+919876500020", batchId: batch.id, courseName: "CET" },
      })
      const today = new Date(); today.setUTCHours(0, 0, 0, 0)

      // First insert
      await db.coachingAttendance.create({
        data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: today, status: "present" },
      })
      // Second insert with same (studentId, date) — should throw P2002 unique
      try {
        await db.coachingAttendance.create({
          data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: today, status: "absent" },
        })
        assert(false, "Should have thrown unique constraint error")
      } catch (e: any) {
        const code = (e.code || e.message || "")
        assert(/P2002|unique|Unique/i.test(code), `Throws unique-constraint (code: ${code})`)
      }

      // But markAttendance upserts → should work fine
      const upserted = await markAttendance(tenant.id, { studentId: student.id, batchId: batch.id, date: today, status: "late", markedBy: user.id })
      assertEqual(upserted.status, "late", "markAttendance upserts to 'late'")
    }
    console.log()

    // ─── 5. notifyAbsentParent stub ──────────────────────────────────────────
    console.log("5. notifyAbsentParent stub creates AiActionProposal + CoachAttendanceAlert...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `Notify ${unique}`, course: "Foundation 11th", startDate: new Date(), timing: "16:00-19:00" },
      })
      const student = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "NotifyStudent", phone: "+919876500030", batchId: batch.id, parentName: "Parent X", parentPhone: "+919876500031", courseName: "Foundation 11th" },
      })
      const today = new Date(); today.setUTCHours(0, 0, 0, 0)
      const att = await db.coachingAttendance.create({
        data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: today, status: "absent" },
      })
      const proposal = await notifyAbsentParent(tenant.id, att.id)
      assert(!!proposal, "notifyAbsentParent returns a proposal")
      assertEqual(proposal.proposalType, "followup", "Proposal type is 'followup'")
      assert(/absent/.test(proposal.title + " " + proposal.description), "Title or description mentions 'absent'")

      // Per audit fix: a CoachAttendanceAlert row should also be created.
      const alerts = await db.coachAttendanceAlert.findMany({
        where: { tenantId: tenant.id, studentId: student.id, alertType: "absent" },
      })
      assert(alerts.length >= 1, "CoachAttendanceAlert row created for notifyAbsentParent")
      assertEqual(alerts[0]?.alertSource, "ai", "alertSource = 'ai'")
      assertEqual(alerts[0]?.alertType, "absent", "alertType = 'absent'")
      assertEqual(alerts[0]?.proposalId, proposal.id, "CoachAttendanceAlert.proposalId linked to AiActionProposal")

      // Calling on a present attendance → should return null (no proposal, no alert)
      const attPresent = await db.coachingAttendance.create({
        data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: new Date(today.getTime() + 86400_000), status: "present" },
      })
      const noProposal = await notifyAbsentParent(tenant.id, attPresent.id)
      assert(noProposal === null, "notifyAbsentParent on present → returns null")
      // Verify no NEW alert was created for the present attendance
      const alertsAfterPresent = await db.coachAttendanceAlert.findMany({
        where: { tenantId: tenant.id, studentId: student.id, alertType: "absent" },
      })
      assertEqual(alertsAfterPresent.length, alerts.length, "No new CoachAttendanceAlert created for present attendance")
    }
    console.log()

    // ─── 6. 3-day escalation ────────────────────────────────────────────────
    console.log("6. check3DayEscalation — 3 consecutive absents → AiActionProposal + CoachAttendanceAlert...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `3Day ${unique}`, course: "Foundation 10th", startDate: new Date(), timing: "18:00-21:00" },
      })
      const student = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "3DayStudent", phone: "+919876500040", batchId: batch.id, parentName: "Parent Y", parentPhone: "+919876500041", courseName: "Foundation 10th" },
      })
      const now = new Date(); now.setUTCHours(0, 0, 0, 0)
      // Create 3 absents today + yesterday + 2 days ago
      for (let i = 0; i < 3; i++) {
        const d = new Date(now); d.setUTCDate(d.getUTCDate() - i)
        await db.coachingAttendance.create({
          data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: d, status: "absent" },
        })
      }
      const proposal = await check3DayEscalation(tenant.id, student.id)
      assert(!!proposal, "check3DayEscalation returns a proposal for 3-day absence")
      assert(/3-day/.test(proposal.title), `Title contains "3-day" (got: ${proposal.title})`)
      assertEqual(proposal.priority, "high", "Priority is 'high'")

      // Per audit fix: a CoachAttendanceAlert row with alertType="3_day" should be created.
      const alerts = await db.coachAttendanceAlert.findMany({
        where: { tenantId: tenant.id, studentId: student.id, alertType: "3_day" },
      })
      assert(alerts.length >= 1, "CoachAttendanceAlert row created for 3-day escalation")
      assertEqual(alerts[0]?.alertSource, "ai", "alertSource = 'ai' (3_day)")
      assertEqual(alerts[0]?.alertType, "3_day", "alertType = '3_day'")
      assertEqual(alerts[0]?.proposalId, proposal.id, "CoachAttendanceAlert.proposalId linked")
    }
    console.log()

    // ─── 7. 5-day escalation ────────────────────────────────────────────────
    console.log("7. check5DayEscalation — 5 consecutive absents → owner escalation + CoachAttendanceAlert...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `5Day ${unique}`, course: "JEE Advanced", startDate: new Date(), timing: "07:00-10:00" },
      })
      const student = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "5DayStudent", phone: "+919876500050", batchId: batch.id, parentName: "Parent Z", parentPhone: "+919876500051", courseName: "JEE Advanced" },
      })
      const now = new Date(); now.setUTCHours(0, 0, 0, 0)
      for (let i = 0; i < 5; i++) {
        const d = new Date(now); d.setUTCDate(d.getUTCDate() - i)
        await db.coachingAttendance.create({
          data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: d, status: "absent" },
        })
      }
      const proposal = await check5DayEscalation(tenant.id, student.id)
      assert(!!proposal, "check5DayEscalation returns a proposal for 5-day absence")
      assert(/5-day|owner/.test(proposal.title), `Title mentions "5-day" or "owner" (got: ${proposal.title})`)
      assertEqual(proposal.priority, "urgent", "Priority is 'urgent'")

      // Per audit fix: a CoachAttendanceAlert row with alertType="5_day" should be created.
      const alerts = await db.coachAttendanceAlert.findMany({
        where: { tenantId: tenant.id, studentId: student.id, alertType: "5_day" },
      })
      assert(alerts.length >= 1, "CoachAttendanceAlert row created for 5-day owner escalation")
      assertEqual(alerts[0]?.alertSource, "ai", "alertSource = 'ai' (5_day)")
      assertEqual(alerts[0]?.alertType, "5_day", "alertType = '5_day'")
      assertEqual(alerts[0]?.proposalId, proposal.id, "CoachAttendanceAlert.proposalId linked")
    }
    console.log()

    // ─── 8. 3-day escalation NOT triggered (only 2 days) ─────────────────────
    console.log("8. check3DayEscalation — only 2 consecutive → no proposal...")
    {
      const batch = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `2Day ${unique}`, course: "JEE Main", startDate: new Date(), timing: "10:00-13:00" },
      })
      const student = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "2DayStudent", phone: "+919876500060", batchId: batch.id, courseName: "JEE Main" },
      })
      const now = new Date(); now.setUTCHours(0, 0, 0, 0)
      for (let i = 0; i < 2; i++) {
        const d = new Date(now); d.setUTCDate(d.getUTCDate() - i)
        await db.coachingAttendance.create({
          data: { tenantId: tenant.id, studentId: student.id, batchId: batch.id, date: d, status: "absent" },
        })
      }
      const result = await check3DayEscalation(tenant.id, student.id)
      assert(result === null, "check3DayEscalation returns null for only 2 consecutive absents")
    }
    console.log()

    // ─── 9. Mark for student not in tenant ──────────────────────────────────
    console.log("9. markAttendance for non-tenant student → error...")
    {
      const today = new Date(); today.setUTCHours(0, 0, 0, 0)
      try {
        await markAttendance(tenant.id, {
          studentId: "nonexistent-student", date: today, status: "present", markedBy: user.id,
        })
        assert(false, "Should have thrown 'Student not found in this tenant'")
      } catch (e: any) {
        assert(/Student not found/.test(e.message), `Throws "Student not found" (got: ${e.message})`)
      }
    }
    console.log()

  } finally {
    // ─── Cleanup ──────────────────────────────────────────────────────────
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    // Delete in dependency order
    await db.coachAttendanceAlert.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachAttempt.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachReportCard.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachPerformanceAnalytics.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachLeaderboard.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachScholarship.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachMockTest.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachExam.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachTestSeries.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachDpp.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachQuestion.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingAttendance.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingFeeRecord.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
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
  console.error("Fatal:", e)
  process.exit(1)
})
