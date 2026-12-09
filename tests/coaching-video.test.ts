// tests/coaching-video.test.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Tests: video-service (uploadVideo, getVideo, listVideos, updateVideo,
// deleteVideo, getSignedStreamUrl, trackView, canStudentAccessVideo).
//
// Run via: `bun tests/coaching-video.test.ts`
//
// Note: tests use the LocalStorage backend (default). ffprobe/ffmpeg are
// available in the test env but we wrap them in try/catch — if they fail
// the test should still pass with durationSeconds=0 and no thumbnail.

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  uploadVideo, getVideo, listVideos, updateVideo, deleteVideo,
  getSignedStreamUrl, trackView, canStudentAccessVideo,
} from "../src/lib/coaching-erp/video-service"
import { promises as fs } from "fs"
import path from "path"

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
  console.log("=== Phase 4 — Coaching Video Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P4-Video ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p4-video-${unique}@test.com`, name: "P4 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  // Create 2 batches + 2 students (one in each batch)
  const batchA = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `BatchA ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  const batchB = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `BatchB ${unique}`, course: "NEET", startDate: new Date(), timing: "10:00-13:00" },
  })
  const studentA = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "StudentA", phone: "+919999000001", parentName: "P", parentPhone: "+919999000011", batchId: batchA.id, courseName: "JEE Main", status: "active" },
  })
  const studentB = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "StudentB", phone: "+919999000002", parentName: "P", parentPhone: "+919999000012", batchId: batchB.id, courseName: "NEET", status: "active" },
  })

  try {
    // ─── 1. Upload video ──────────────────────────────────────────────────
    console.log("\n1. uploadVideo (small fake MP4 file)...")
    let uploadedVideoId = ""
    let uploadedUrl = ""
    let uploadedThumb = ""
    {
      // Create a small fake MP4 file — just 1KB of random bytes with MP4
      // header bytes. ffprobe will fail to extract duration → fallback to 0.
      // ffmpeg will fail to extract thumbnail → thumbnailUrl = null.
      // Both are best-effort and the test should still pass.
      const buf = Buffer.alloc(1024)
      // Write a minimal ftyp box header so it looks like an MP4
      buf.writeUInt32BE(0x20, 0)        // box size
      buf.write("ftyp", 4, "ascii")     // box type
      buf.write("isom", 8, "ascii")    // major brand
      buf.write("0001", 12, "ascii")   // minor version
      buf.write("isom", 16, "ascii")   // compatible brands
      const tmpFile = path.join("/tmp", `p4-test-${unique}.mp4`)
      await fs.writeFile(tmpFile, buf)

      const result = await uploadVideo(tenant.id, {
        title: "Test Video 1",
        batchIds: [batchA.id],
        subject: "Physics",
        chapter: "Mechanics",
        topic: "Newton's Laws",
        fileBuffer: buf,
        fileName: "test-video-1.mp4",
        uploadedBy: user.id,
        description: "Test video for Phase 4",
      })
      uploadedVideoId = result.videoId
      uploadedUrl = result.videoUrl
      uploadedThumb = result.thumbnailUrl || ""
      assert(!!uploadedVideoId, "uploadVideo returns a videoId")
      assert(!!uploadedUrl, "uploadVideo returns a videoUrl")
      assert(uploadedUrl.startsWith("/videos/"), `videoUrl starts with /videos/ (got: ${uploadedUrl})`)
      // thumbnailUrl may be null if ffmpeg fails — but if ffprobe/ffmpeg worked, it should be non-empty
      console.log(`     videoId: ${uploadedVideoId}, url: ${uploadedUrl}, thumb: ${uploadedThumb || "(null)"}`)

      // Verify CoachVideo row created
      const videoRow = await db.coachVideo.findUnique({ where: { id: uploadedVideoId } })
      assert(!!videoRow, "CoachVideo row created")
      assertEqual(videoRow?.status, "ready", "Status is 'ready' (skip 'processing' in dev)")
      assert(!!videoRow?.videoUrl, "videoUrl is set")
      // fileSizeBytes should be > 0 (matches the buffer length)
      assert((videoRow?.fileSizeBytes || 0) > 0, `fileSizeBytes > 0 (got: ${videoRow?.fileSizeBytes})`)
      assertEqual(videoRow?.fileSizeBytes, 1024, "fileSizeBytes = 1024 (matches buffer)")

      // transcodedJson should have 4 entries
      let transcoded: any[] = []
      try { transcoded = JSON.parse(videoRow?.transcodedJson || "[]") } catch {}
      assert(Array.isArray(transcoded), "transcodedJson parses as array")
      assertEqual(transcoded.length, 4, `transcodedJson has 4 entries (got: ${transcoded.length})`)
      if (transcoded.length > 0) {
        assertEqual(transcoded[0].resolution, "240p", "First resolution is 240p")
      }

      // Clean up temp file
      try { await fs.unlink(tmpFile) } catch {}
    }

    // ─── 2. getVideo ──────────────────────────────────────────────────────
    console.log("\n2. getVideo...")
    {
      const v = await getVideo(tenant.id, uploadedVideoId)
      assert(!!v, "getVideo returns the video")
      assertEqual(v?.viewCount, 0, "viewCount is 0 on a fresh video")
      assertEqual(v?.title, "Test Video 1", "Title matches")
    }

    // ─── 3. listVideos with batchId filter ───────────────────────────────
    console.log("\n3. listVideos (batchId filter)...")
    {
      // Upload a second video restricted to batchB
      const buf = Buffer.alloc(512)
      const result2 = await uploadVideo(tenant.id, {
        title: "Test Video 2 (batchB only)",
        batchIds: [batchB.id],
        subject: "Biology",
        fileBuffer: buf,
        fileName: "test-video-2.mp4",
        uploadedBy: user.id,
      })

      // List with batchA filter — should return only video 1 (which has batchA in batchIdsJson)
      const listA = await listVideos(tenant.id, { batchId: batchA.id })
      assert(listA.total >= 1, `listVideos(batchA) returns >= 1 video (got: ${listA.total})`)
      const idsA = listA.rows.map((r: any) => r.id)
      assert(idsA.includes(uploadedVideoId), "listVideos(batchA) includes video 1")
      // Video 2 should NOT be in the batchA list (it's restricted to batchB)
      assert(!idsA.includes(result2.videoId), "listVideos(batchA) excludes video 2 (restricted to batchB)")

      // List with batchB filter — should return only video 2
      const listB = await listVideos(tenant.id, { batchId: batchB.id })
      const idsB = listB.rows.map((r: any) => r.id)
      assert(idsB.includes(result2.videoId), "listVideos(batchB) includes video 2")
      assert(!idsB.includes(uploadedVideoId), "listVideos(batchB) excludes video 1")
    }

    // ─── 4. updateVideo ──────────────────────────────────────────────────
    console.log("\n4. updateVideo (title)...")
    {
      const updated = await updateVideo(tenant.id, uploadedVideoId, { title: "Test Video 1 (Updated)" })
      assertEqual(updated.title, "Test Video 1 (Updated)", "updateVideo updates the title")
    }

    // ─── 5. getSignedStreamUrl ────────────────────────────────────────────
    console.log("\n5. getSignedStreamUrl (1-hour expiry)...")
    {
      const url = await getSignedStreamUrl(tenant.id, uploadedVideoId)
      assert(typeof url === "string", "getSignedStreamUrl returns a string")
      assert(url.includes("expires="), `URL contains 'expires=' (got: ${url})`)
      // Verify expires is in the future (within 1 hour + a few seconds)
      const match = url.match(/expires=(\d+)/)
      if (match) {
        const expires = parseInt(match[1], 10)
        const now = Date.now()
        assert(expires > now, "expires is in the future")
        assert(expires <= now + 3600 * 1000 + 5000, "expires is within 1 hour + 5s")
      }
    }

    // ─── 6. trackView — first + second call ──────────────────────────────
    console.log("\n6. trackView (view count)...")
    {
      // First view — should increment viewCount to 1
      const view1 = await trackView(tenant.id, {
        videoId: uploadedVideoId,
        studentId: studentA.id,
        watchedSeconds: 10,
        lastPosition: 10,
      })
      assert(!!view1.id, "trackView returns a view row")
      const v1 = await getVideo(tenant.id, uploadedVideoId)
      assertEqual(v1?.viewCount, 1, "viewCount = 1 after first view")

      // Second view by the SAME student — should NOT increment viewCount
      const view2 = await trackView(tenant.id, {
        videoId: uploadedVideoId,
        studentId: studentA.id,
        watchedSeconds: 20,
        lastPosition: 20,
      })
      assertEqual(view2.id, view1.id, "Upsert on same student returns the same view row")
      const v2 = await getVideo(tenant.id, uploadedVideoId)
      assertEqual(v2?.viewCount, 1, "viewCount stays 1 after second view by same student")

      // View by a DIFFERENT student — should increment viewCount to 2
      await trackView(tenant.id, {
        videoId: uploadedVideoId,
        studentId: studentB.id,
        watchedSeconds: 5,
        lastPosition: 5,
      })
      const v3 = await getVideo(tenant.id, uploadedVideoId)
      assertEqual(v3?.viewCount, 2, "viewCount = 2 after second unique student view")
    }

    // ─── 7. trackView — 90% watched → completedAt ─────────────────────────
    console.log("\n7. trackView (90% watched → completedAt)...")
    {
      // Create a fresh video with a known durationSeconds > 0
      // We can't easily get a real durationSeconds since ffprobe will fail
      // on the fake MP4 — so we set durationSeconds manually on the row.
      const buf = Buffer.alloc(256)
      const r = await uploadVideo(tenant.id, {
        title: "Test Video 3 (90% watched)",
        batchIds: [],
        subject: "Physics",
        fileBuffer: buf,
        fileName: "test-video-3.mp4",
        uploadedBy: user.id,
      })
      // Manually set durationSeconds = 100
      await db.coachVideo.update({ where: { id: r.videoId }, data: { durationSeconds: 100 } })

      // Track view with watchedSeconds = 95 (95% of 100) → should mark completed
      const view = await trackView(tenant.id, {
        videoId: r.videoId,
        studentId: studentA.id,
        watchedSeconds: 95,
        lastPosition: 95,
      })
      assert(!!view.completedAt, "watchedSeconds >= 90% sets completedAt")
      assert(view.completedAt instanceof Date, "completedAt is a Date")

      // Another view with watchedSeconds = 50 (50%) → should NOT mark completed
      // (use a different student to avoid upsert)
      const view2 = await trackView(tenant.id, {
        videoId: r.videoId,
        studentId: studentB.id,
        watchedSeconds: 50,
        lastPosition: 50,
      })
      assert(view2.completedAt === null, "watchedSeconds < 90% does NOT set completedAt")
    }

    // ─── 8. canStudentAccessVideo (batch restriction) ───────────────────
    console.log("\n8. canStudentAccessVideo (batch restriction)...")
    {
      // Video 1 is restricted to batchA
      const canA = await canStudentAccessVideo(tenant.id, uploadedVideoId, studentA.id)
      assertEqual(canA, true, "Student in batchA can access video restricted to batchA")
      const canB = await canStudentAccessVideo(tenant.id, uploadedVideoId, studentB.id)
      assertEqual(canB, false, "Student in batchB CANNOT access video restricted to batchA")

      // Empty batchIds → all students can access
      const buf = Buffer.alloc(256)
      const r = await uploadVideo(tenant.id, {
        title: "Test Video 4 (all batches)",
        batchIds: [],
        fileBuffer: buf,
        fileName: "test-video-4.mp4",
        uploadedBy: user.id,
      })
      const canAllA = await canStudentAccessVideo(tenant.id, r.videoId, studentA.id)
      const canAllB = await canStudentAccessVideo(tenant.id, r.videoId, studentB.id)
      assertEqual(canAllA, true, "Empty batchIdsJson → studentA can access")
      assertEqual(canAllB, true, "Empty batchIdsJson → studentB can access")
    }

    // ─── 9. deleteVideo ─────────────────────────────────────────────────
    console.log("\n9. deleteVideo (cascade)...")
    {
      // Track a view on the first video so we have a CoachVideoView row
      const buf = Buffer.alloc(256)
      const r = await uploadVideo(tenant.id, {
        title: "Test Video 5 (delete target)",
        batchIds: [],
        fileBuffer: buf,
        fileName: "test-video-5.mp4",
        uploadedBy: user.id,
      })
      await trackView(tenant.id, {
        videoId: r.videoId,
        studentId: studentA.id,
        watchedSeconds: 10,
        lastPosition: 10,
      })

      // Verify the view row exists
      const beforeViews = await db.coachVideoView.count({ where: { videoId: r.videoId } })
      assertEqual(beforeViews, 1, "1 view row exists before delete")

      // Delete the video
      await deleteVideo(tenant.id, r.videoId)

      // Verify the CoachVideo row is gone
      const after = await db.coachVideo.findUnique({ where: { id: r.videoId } })
      assert(after === null, "CoachVideo row deleted")

      // Verify the CoachVideoView row is gone (cascade)
      const afterViews = await db.coachVideoView.count({ where: { videoId: r.videoId } })
      assertEqual(afterViews, 0, "CoachVideoView rows cascaded (0 after delete)")
    }

    console.log()
  } finally {
    // ─── Cleanup ──────────────────────────────────────────────────────
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    // Clean up files written to public/videos/{tenantId}/...
    try {
      const videosDir = path.join(process.cwd(), "public", "videos", tenant.id)
      await fs.rm(videosDir, { recursive: true, force: true })
    } catch {}

    // Delete in dependency order
    await db.coachVideoView.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachVideo.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingAttendance.deleteMany({ where: { tenantId: tenant.id } })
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
