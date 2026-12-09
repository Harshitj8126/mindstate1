// tests/coaching-live-class.test.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Tests: live-class-service (scheduleLiveClass, getLiveClass, listLiveClasses,
// startLiveClass, endLiveClass, saveRecording, captureAttendanceFromJitsi,
// processJitsiWebhook).
//
// Run via: `bun tests/coaching-live-class.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  scheduleLiveClass, getLiveClass, listLiveClasses, startLiveClass,
  endLiveClass, saveRecording, captureAttendanceFromJitsi,
  processJitsiWebhook,
} from "../src/lib/coaching-erp/live-class-service"
import { createHmac } from "crypto"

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
  console.log("=== Phase 4 — Coaching Live Class Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P4-Live ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p4-live-${unique}@test.com`, name: "P4 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  // Create a batch + faculty
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  const faculty = await db.coachFaculty.create({
    data: { tenantId: tenant.id, name: "Prof. Suresh Iyer", phone: "+919999000003", subjectsJson: JSON.stringify(["Physics"]), batchesJson: JSON.stringify([batch.id]) },
  })
  // Create 2 students
  const student1 = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Student1", phone: "+919999000001", parentName: "P", parentPhone: "+919999000011", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })
  const student2 = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Student2", phone: "+919999000002", parentName: "P", parentPhone: "+919999000012", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })

  try {
    // ─── 1. scheduleLiveClass ─────────────────────────────────────────────
    console.log("\n1. scheduleLiveClass (valid input)...")
    let liveClassId = ""
    {
      const now = new Date()
      const startAt = new Date(now.getTime() + 60 * 60 * 1000) // 1 hour from now
      const endAt = new Date(now.getTime() + 90 * 60 * 1000)    // 90 min from now (30-min class)

      const liveClass = await scheduleLiveClass(tenant.id, {
        batchId: batch.id,
        facultyId: faculty.id,
        title: "Test Live Class 1",
        subject: "Physics",
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        recordingEnabled: true,
      })
      liveClassId = liveClass.id
      assert(!!liveClass.id, "scheduleLiveClass returns a live class")
      assertEqual(liveClass.status, "scheduled", "status is 'scheduled'")
      assert(!!liveClass.jitsiRoomName, "jitsiRoomName is set")
      assert(liveClass.jitsiRoomName.includes(tenant.id), "jitsiRoomName contains tenantId")
      assert(liveClass.jitsiRoomName.includes(batch.id), "jitsiRoomName contains batchId")
      assert(!!liveClass.jitsiModeratorJwt, "jitsiModeratorJwt is set")
      assert(!!liveClass.jitsiStudentJwt, "jitsiStudentJwt is set")
      assert(liveClass.jitsiModeratorJwt !== liveClass.jitsiStudentJwt, "Moderator + student JWTs are different")
      assertEqual(liveClass.recordingEnabled, true, "recordingEnabled = true")
    }

    // ─── 2. scheduleLiveClass — 90 min max ──────────────────────────────
    console.log("\n2. scheduleLiveClass (duration > 90 min)...")
    {
      const now = new Date()
      const startAt = new Date(now.getTime() + 60 * 60 * 1000)
      const endAt = new Date(now.getTime() + 200 * 60 * 1000) // 200 min later = 140 min duration → > 90 min
      try {
        await scheduleLiveClass(tenant.id, {
          batchId: batch.id,
          facultyId: faculty.id,
          title: "Too Long",
          subject: "Physics",
          scheduledStartAt: startAt,
          scheduledEndAt: endAt,
        })
        assert(false, "Should have thrown 'Class duration cannot exceed 90 minutes'")
      } catch (e: any) {
        assert(/cannot exceed 90 minutes/i.test(e.message), `Throws "cannot exceed 90 minutes" (got: ${e.message})`)
      }
    }

    // ─── 3. getLiveClass ─────────────────────────────────────────────────
    console.log("\n3. getLiveClass (with join links)...")
    {
      const lc = await getLiveClass(tenant.id, liveClassId)
      assert(!!lc, "getLiveClass returns the class")
      assert(!!lc?.joinLinks, "getLiveClass returns joinLinks")
      assert(!!lc?.joinLinks?.moderator, "joinLinks.moderator is set")
      assert(!!lc?.joinLinks?.student, "joinLinks.student is set")
      assert(lc?.joinLinks?.moderator?.includes("jwt="), "Moderator link contains 'jwt=' param")
      assert(lc?.joinLinks?.student?.includes("jwt="), "Student link contains 'jwt=' param")
      assertEqual(lc?.faculty?.name, "Prof. Suresh Iyer", "Faculty name is joined")
    }

    // ─── 4. listLiveClasses ──────────────────────────────────────────────
    console.log("\n4. listLiveClasses (filter by batchId)...")
    {
      const result = await listLiveClasses(tenant.id, { batchId: batch.id })
      assert(result.total >= 1, `listLiveClasses(batchId) returns >= 1 (got: ${result.total})`)
      const ids = result.rows.map((r: any) => r.id)
      assert(ids.includes(liveClassId), "listLiveClasses includes the scheduled class")
    }

    // ─── 5. startLiveClass ──────────────────────────────────────────────
    console.log("\n5. startLiveClass (scheduled → live)...")
    {
      const updated = await startLiveClass(tenant.id, liveClassId)
      assertEqual(updated.status, "live", "status is 'live' after startLiveClass")
    }

    // ─── 6. endLiveClass (with recording → auto-creates CoachVideo) ──────
    console.log("\n6. endLiveClass (with recordingUrl → auto-creates CoachVideo)...")
    let recordingVideoId = ""
    {
      const recordingUrl = "https://recordings.example.com/test-recording.mp4"
      const attendanceJson = JSON.stringify([
        { participantId: student1.id, joinedAt: new Date().toISOString(), leftAt: new Date().toISOString(), durationSeconds: 1800 }, // >= 50% of 60-min class
        { participantId: student2.id, joinedAt: new Date().toISOString(), leftAt: new Date().toISOString(), durationSeconds: 600 },  // < 50%
      ])
      const updated = await endLiveClass(tenant.id, liveClassId, {
        recordingUrl,
        attendanceJson,
      })
      assertEqual(updated.status, "completed", "status is 'completed' after endLiveClass")
      assertEqual(updated.recordingUrl, recordingUrl, "recordingUrl is set")

      // Verify CoachVideo was auto-created
      const videos = await db.coachVideo.findMany({ where: { tenantId: tenant.id } })
      const recVideo = videos.find((v) => v.title.includes("(Recording)"))
      assert(!!recVideo, "CoachVideo auto-created with '(Recording)' in title")
      assertEqual(recVideo?.videoUrl, recordingUrl, "Recording video URL matches")
      recordingVideoId = recVideo?.id || ""

      // Verify the recording video's batchIdsJson includes the batch
      let batchIds: string[] = []
      try { batchIds = JSON.parse(recVideo?.batchIdsJson || "[]") } catch {}
      assert(batchIds.includes(batch.id), "Recording video includes the batch in batchIdsJson")
    }

    // ─── 7. captureAttendanceFromJitsi ───────────────────────────────────
    console.log("\n7. captureAttendanceFromJitsi (present vs late)...")
    {
      // The endLiveClass call above already triggered captureAttendance.
      // Verify the attendance rows: student1 should be "present" (>= 50%),
      // student2 should be "late" (< 50%).
      const att1 = await db.coachingAttendance.findFirst({
        where: { tenantId: tenant.id, studentId: student1.id },
        orderBy: { markedAt: "desc" },
      })
      assert(!!att1, "Attendance row created for student1")
      assertEqual(att1?.status, "present", `student1 status = "present" (duration >= 50%) — got: ${att1?.status}`)

      const att2 = await db.coachingAttendance.findFirst({
        where: { tenantId: tenant.id, studentId: student2.id },
        orderBy: { markedAt: "desc" },
      })
      assert(!!att2, "Attendance row created for student2")
      assertEqual(att2?.status, "late", `student2 status = "late" (duration < 50%) — got: ${att2?.status}`)
    }

    // ─── 8. processJitsiWebhook (valid signature) ──────────────────────
    console.log("\n8. processJitsiWebhook (valid signature + recording.statusChanged)...")
    {
      // Schedule a new live class to test webhook with a recording event
      const now = new Date()
      const lc2 = await scheduleLiveClass(tenant.id, {
        batchId: batch.id,
        facultyId: faculty.id,
        title: "Test Live Class 2",
        subject: "Physics",
        scheduledStartAt: now,
        scheduledEndAt: new Date(now.getTime() + 60 * 60 * 1000),
      })
      const payload = {
        event: "recording.statusChanged",
        data: { liveClassId: lc2.id },
        status: "completed",
        recordingUrl: "https://recordings.example.com/test-recording-2.mp4",
      }
      // Per audit fix: processJitsiWebhook now accepts the RAW body string
      // (not a parsed object) and verifies the HMAC over the raw string.
      const rawBody = JSON.stringify(payload)
      const signature = createHmac("sha256", process.env.JITSI_WEBHOOK_SECRET || "dev_secret")
        .update(rawBody)
        .digest("hex")

      const result = await processJitsiWebhook(tenant.id, rawBody, signature)
      assertEqual(result.handled, true, "processJitsiWebhook returns handled=true")
      assertEqual((result as any).recordingSaved, true, "recordingSaved=true after recording.statusChanged")

      // Verify the live class recordingUrl was updated
      const updatedLc = await db.coachLiveClass.findUnique({ where: { id: lc2.id } })
      assertEqual(updatedLc?.recordingUrl, "https://recordings.example.com/test-recording-2.mp4", "liveClass.recordingUrl updated by webhook")

      // Verify a CoachVideo was created
      const videos = await db.coachVideo.findMany({
        where: { tenantId: tenant.id, videoUrl: "https://recordings.example.com/test-recording-2.mp4" },
      })
      assert(videos.length >= 1, "CoachVideo auto-created by webhook recording.statusChanged event")
    }

    // ─── 9. processJitsiWebhook (INVALID signature) ─────────────────────
    console.log("\n9. processJitsiWebhook (invalid signature)...")
    {
      const payload = {
        event: "participant.joined",
        data: { liveClassId: liveClassId, participantId: student1.id, joinedAt: new Date().toISOString() },
      }
      const rawBody = JSON.stringify(payload)
      const invalidSig = "invalid-signature"
      try {
        await processJitsiWebhook(tenant.id, rawBody, invalidSig)
        assert(false, "Should have thrown 'Invalid webhook signature'")
      } catch (e: any) {
        assert(/Invalid webhook signature/i.test(e.message), `Throws "Invalid webhook signature" (got: ${e.message})`)
      }
    }

    // ─── 10. processJitsiWebhook (participant.joined/left) ──────────────
    console.log("\n10. processJitsiWebhook (participant.joined + left)...")
    {
      // Schedule a new live class
      const now = new Date()
      const lc3 = await scheduleLiveClass(tenant.id, {
        batchId: batch.id,
        title: "Test Live Class 3",
        subject: "Physics",
        scheduledStartAt: now,
        scheduledEndAt: new Date(now.getTime() + 60 * 60 * 1000),
      })

      const joinPayload = {
        event: "participant.joined",
        data: { liveClassId: lc3.id, participantId: student1.id, joinedAt: "2026-10-12T10:00:00Z" },
      }
      const joinRawBody = JSON.stringify(joinPayload)
      const joinSig = createHmac("sha256", process.env.JITSI_WEBHOOK_SECRET || "dev_secret").update(joinRawBody).digest("hex")
      await processJitsiWebhook(tenant.id, joinRawBody, joinSig)

      // Verify attendanceJson was updated
      const afterJoin = await db.coachLiveClass.findUnique({ where: { id: lc3.id } })
      let entries: any[] = []
      try { entries = JSON.parse(afterJoin?.attendanceJson || "[]") } catch {}
      assert(entries.length === 1, "attendanceJson has 1 entry after participant.joined")
      assertEqual(entries[0]?.participantId, student1.id, "Joined entry has the right participantId")

      const leftPayload = {
        event: "participant.left",
        data: { liveClassId: lc3.id, participantId: student1.id, leftAt: "2026-10-12T10:30:00Z" },
      }
      const leftRawBody = JSON.stringify(leftPayload)
      const leftSig = createHmac("sha256", process.env.JITSI_WEBHOOK_SECRET || "dev_secret").update(leftRawBody).digest("hex")
      await processJitsiWebhook(tenant.id, leftRawBody, leftSig)

      const afterLeft = await db.coachLiveClass.findUnique({ where: { id: lc3.id } })
      let entries2: any[] = []
      try { entries2 = JSON.parse(afterLeft?.attendanceJson || "[]") } catch {}
      assert(entries2.length === 1, "attendanceJson still has 1 entry after participant.left (upsert on same participantId)")
      assert(!!entries2[0]?.leftAt, "Left entry has leftAt set")
      assert(entries2[0]?.durationSeconds && entries2[0]?.durationSeconds > 0, `durationSeconds computed (got: ${entries2[0]?.durationSeconds})`)
    }

    console.log()
  } finally {
    // ─── Cleanup ──────────────────────────────────────────────────────
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    await db.coachVideoView.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachVideo.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachLiveClass.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingAttendance.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachFaculty.deleteMany({ where: { tenantId: tenant.id } })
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
