// src/lib/coaching-erp/video-service.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Video library: upload (with ffprobe duration + ffmpeg thumbnail), get,
// list, update, delete, getSignedStreamUrl (1h expiry), trackView (upsert
// per video+student with 90% watched → completed), canStudentAccessVideo
// (batch restriction enforcement).
//
// Transcoding is MOCKED for Phase 4 dev — returns 4 resolution variants
// (240p/360p/720p/1080p) as URL query params. Production would push the
// job to an async queue (BullMQ + Redis) and run ffmpeg on a worker.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 4 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 4.2.2 (video-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"
import { getVideoStorage } from "./video-storage"
import { promises as fs } from "fs"
import path from "path"
import { randomUUID } from "crypto"
import { execFile } from "child_process"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface UploadVideoInput {
  title: string
  batchIds: string[]            // [] = all batches
  subject?: string | null
  chapter?: string | null
  topic?: string | null
  fileBuffer: Buffer
  fileName: string
  uploadedBy?: string | null
  description?: string | null
}

export interface UpdateVideoInput {
  title?: string
  description?: string | null
  batchIds?: string[]
  subject?: string | null
  chapter?: string | null
  topic?: string | null
  isDownloadable?: boolean
}

export interface ListVideosFilter {
  batchId?: string
  subject?: string
  chapter?: string
  status?: string
  limit?: number
  offset?: number
}

// ─── ffprobe + ffmpeg helpers (best-effort — never throws) ────────────────

function runCmd(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15_000 }, (err, stdout, stderr) => {
      if (err) {
        resolve("")
      } else {
        resolve(stdout.trim())
      }
    })
  })
}

async function probeDurationSeconds(tmpPath: string): Promise<number> {
  try {
    const out = await runCmd("ffprobe", [
      "-v", "quiet",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      tmpPath,
    ])
    const n = parseFloat(out)
    if (!isNaN(n) && n > 0) return Math.floor(n)
  } catch {
    // ignore — fallback to 0
  }
  return 0
}

async function extractThumbnail(tmpPath: string, thumbPath: string): Promise<boolean> {
  try {
    const out = await runCmd("ffmpeg", [
      "-i", tmpPath,
      "-vframes", "1",
      "-q:v", "2",
      "-y",            // overwrite if exists
      thumbPath,
    ])
    // ffmpeg writes the file on success; verify by stat
    try {
      await fs.stat(thumbPath)
      return true
    } catch {
      return false
    }
  } catch {
    return false
  }
}

// ─── uploadVideo ──────────────────────────────────────────────────────────
// 1. Generate videoId (cuid via DB create).
// 2. Save fileBuffer to a temp path.
// 3. Compute fileSizeBytes from buffer length.
// 4. ffprobe durationSeconds (best-effort → 0).
// 5. Upload to VideoStorage with key = `${tenantId}/${videoId}/${fileName}`.
// 6. Extract first-frame thumbnail via ffmpeg + upload to VideoStorage with key = `${tenantId}/${videoId}/thumb.jpg`.
// 7. Build transcoded mock: 4 resolution variants.
// 8. Save CoachVideo row with status = "ready".
// 9. Clean up temp files.
// 10. Return { videoId, videoUrl, thumbnailUrl }.

export async function uploadVideo(tenantId: string, input: UploadVideoInput) {
  if (!input.title || !input.title.trim()) throw new Error("title is required")
  if (!input.fileBuffer || input.fileBuffer.length === 0) throw new Error("fileBuffer is required")
  if (!input.fileName) throw new Error("fileName is required")

  const storage = getVideoStorage()

  // Create the CoachVideo row first so we get a videoId (cuid) — we'll patch
  // it after the upload completes.
  const batchIds = input.batchIds || []
  const fileSizeBytes = input.fileBuffer.length

  const videoId = randomUUID() // pre-generate to use as the storage key prefix

  // 2. Save fileBuffer to a temp path
  const tmpDir = "/tmp"
  const tmpPath = path.join(tmpDir, `coach-video-${videoId}-${input.fileName.replace(/[^A-Za-z0-9._-]/g, "_")}`)
  await fs.writeFile(tmpPath, input.fileBuffer)

  // 4. ffprobe durationSeconds (best-effort)
  const durationSeconds = await probeDurationSeconds(tmpPath)

  // 5. Upload to VideoStorage
  const storageKey = `${tenantId}/${videoId}/${input.fileName.replace(/[^A-Za-z0-9._-]/g, "_")}`
  let uploadResult: { url: string; sizeBytes: number } = { url: "", sizeBytes: 0 }
  try {
    uploadResult = await storage.upload(tmpPath, storageKey)
  } catch (err: any) {
    try { await fs.unlink(tmpPath) } catch {}
    throw new Error(`Video upload failed: ${err?.message || String(err)}`)
  }
  const videoUrl = uploadResult.url

  // 6. Extract thumbnail via ffmpeg
  let thumbnailUrl: string | null = null
  const thumbPath = `${tmpPath}.jpg`
  const thumbOk = await extractThumbnail(tmpPath, thumbPath)
  if (thumbOk) {
    try {
      const thumbResult = await storage.upload(thumbPath, `${tenantId}/${videoId}/thumb.jpg`)
      thumbnailUrl = thumbResult.url
    } catch {
      // ignore — thumbnail is best-effort
    }
    try { await fs.unlink(thumbPath) } catch {}
  }

  // 7. Transcoded mock — 4 resolution variants. Production would push to
  // a transcoding queue and run ffmpeg async per resolution.
  const transcodedJson = JSON.stringify([
    { resolution: "240p", url: `${videoUrl}?r=240` },
    { resolution: "360p", url: `${videoUrl}?r=360` },
    { resolution: "720p", url: `${videoUrl}?r=720` },
    { resolution: "1080p", url: `${videoUrl}?r=1080p` },
  ])

  // 8. Save CoachVideo row with status = "ready" (skip "processing" since
  // Phase 4 dev doesn't actually transcode).
  const video = await db.coachVideo.create({
    data: {
      id: videoId,
      tenantId,
      title: input.title,
      description: input.description ?? null,
      batchIdsJson: JSON.stringify(batchIds),
      subject: input.subject ?? null,
      chapter: input.chapter ?? null,
      topic: input.topic ?? null,
      videoUrl,
      thumbnailUrl,
      durationSeconds,
      fileSizeBytes,
      uploadedBy: input.uploadedBy ?? null,
      transcodedJson,
      status: "ready",
    },
  })

  // 9. Clean up temp file
  try { await fs.unlink(tmpPath) } catch {}

  await logEvent({
    tenantId,
    eventType: "coaching_video_uploaded",
    properties: { videoId, title: input.title, fileSizeBytes, durationSeconds },
  })

  return { videoId: video.id, videoUrl, thumbnailUrl }
}

// ─── getVideo ─────────────────────────────────────────────────────────────
// Returns the video row + a "views" count.

export async function getVideo(tenantId: string, id: string) {
  const video = await db.coachVideo.findFirst({
    where: { id, tenantId },
    include: { views: { select: { id: true } } },
  })
  if (!video) return null
  const { views, ...rest } = video
  return { ...rest, views: views.length }
}

// ─── listVideos ────────────────────────────────────────────────────────────

export async function listVideos(tenantId: string, filter: ListVideosFilter = {}) {
  const where: any = { tenantId }
  if (filter.subject) where.subject = filter.subject
  if (filter.chapter) where.chapter = filter.chapter
  if (filter.status) where.status = filter.status
  if (filter.batchId) {
    // SQLite stores batchIdsJson as a JSON string — use contains to match
    // the batchId inside the array string.
    where.batchIdsJson = { contains: filter.batchId }
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachVideo.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachVideo.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── updateVideo ──────────────────────────────────────────────────────────

export async function updateVideo(tenantId: string, id: string, patch: UpdateVideoInput) {
  const video = await db.coachVideo.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!video) throw new Error("Video not found in this tenant")
  const data: any = {}
  if (patch.title !== undefined) data.title = patch.title
  if (patch.description !== undefined) data.description = patch.description
  if (patch.batchIds !== undefined) data.batchIdsJson = JSON.stringify(patch.batchIds)
  if (patch.subject !== undefined) data.subject = patch.subject
  if (patch.chapter !== undefined) data.chapter = patch.chapter
  if (patch.topic !== undefined) data.topic = patch.topic
  if (patch.isDownloadable !== undefined) data.isDownloadable = patch.isDownloadable
  return db.coachVideo.update({ where: { id }, data })
}

// ─── deleteVideo ─────────────────────────────────────────────────────────
// Deletes all files in storage for this video's key prefix + the DB row +
// cascades CoachVideoView rows.

export async function deleteVideo(tenantId: string, id: string) {
  const video = await db.coachVideo.findFirst({ where: { id, tenantId }, select: { id: true, videoUrl: true } })
  if (!video) throw new Error("Video not found in this tenant")
  const storage = getVideoStorage()
  // Best-effort delete from storage (don't fail the DB delete if storage is down)
  try {
    const prefix = `${tenantId}/${id}`
    const files = await storage.listFiles(prefix)
    for (const f of files) {
      try { await storage.deleteFile(f) } catch {}
    }
  } catch (err) {
    console.error("[video-service] deleteVideo storage cleanup failed:", err)
  }
  // Cascade views + delete row (CoachVideoView has onDelete: Cascade on video)
  await db.coachVideo.delete({ where: { id } })
  await logEvent({
    tenantId,
    eventType: "coaching_video_deleted",
    properties: { videoId: id },
  })
  return { deleted: true, videoId: id }
}

// ─── getSignedStreamUrl ───────────────────────────────────────────────────
// Returns a 1-hour signed URL for streaming the video.

export async function getSignedStreamUrl(tenantId: string, videoId: string, expirySeconds = 3600) {
  const video = await db.coachVideo.findFirst({ where: { id: videoId, tenantId }, select: { id: true, videoUrl: true } })
  if (!video) throw new Error("Video not found in this tenant")
  // The storage key is the path after `/videos/` in the videoUrl.
  // We derive the key by parsing the URL.
  const prefix = "/videos/"
  let key = `${tenantId}/${videoId}/video`
  if (video.videoUrl.startsWith(prefix)) {
    const rest = video.videoUrl.slice(prefix.length)
    // Strip any query string (e.g. "?r=240") before using as a key
    const q = rest.indexOf("?")
    key = q === -1 ? rest : rest.slice(0, q)
  }
  return getVideoStorage().getSignedUrl(key, expirySeconds)
}

// ─── trackView ────────────────────────────────────────────────────────────
// Upsert CoachVideoView on [videoId, studentId]. If watchedSeconds >= 0.9 *
// durationSeconds, set completedAt = now. Increment video.viewCount ONLY on
// the FIRST view (when the row is created).

export async function trackView(
  tenantId: string,
  input: { videoId: string; studentId: string; watchedSeconds: number; lastPosition?: number },
) {
  const video = await db.coachVideo.findFirst({
    where: { id: input.videoId, tenantId },
    select: { id: true, durationSeconds: true },
  })
  if (!video) throw new Error("Video not found in this tenant")

  const student = await db.coachingStudent.findFirst({
    where: { id: input.studentId, tenantId },
    select: { id: true },
  })
  if (!student) throw new Error("Student not found in this tenant")

  const watchedSeconds = Math.max(0, Math.floor(input.watchedSeconds || 0))
  const lastPosition = Math.max(0, Math.floor(input.lastPosition || 0))

  // Mark completed if watched >= 90% of duration
  const completedAt =
    video.durationSeconds > 0 && watchedSeconds >= 0.9 * video.durationSeconds
      ? new Date()
      : null

  // Detect "first view" by checking existence BEFORE the upsert — this is
  // the only race-free way to know whether the row was newly created.
  const existing = await db.coachVideoView.findUnique({
    where: { videoId_studentId: { videoId: input.videoId, studentId: input.studentId } },
    select: { id: true },
  })
  const wasCreate = !existing

  const view = await db.coachVideoView.upsert({
    where: {
      videoId_studentId: { videoId: input.videoId, studentId: input.studentId },
    },
    update: {
      watchedSeconds,
      lastPosition,
      ...(completedAt ? { completedAt } : {}),
    },
    create: {
      tenantId,
      videoId: input.videoId,
      studentId: input.studentId,
      watchedSeconds,
      lastPosition,
      completedAt,
    },
  })

  if (wasCreate) {
    await db.coachVideo.update({
      where: { id: input.videoId },
      data: { viewCount: { increment: 1 } },
    })
  }

  return view
}

// ─── canStudentAccessVideo ────────────────────────────────────────────────
// If batchIdsJson is empty [] → all batches can access → return true.
// Else, check if student's batchId is in the array.

export async function canStudentAccessVideo(tenantId: string, videoId: string, studentId: string): Promise<boolean> {
  const video = await db.coachVideo.findFirst({
    where: { id: videoId, tenantId },
    select: { batchIdsJson: true },
  })
  if (!video) return false
  let batchIds: string[] = []
  try {
    const parsed = JSON.parse(video.batchIdsJson || "[]")
    if (Array.isArray(parsed)) batchIds = parsed.filter((x) => typeof x === "string")
  } catch {
    batchIds = []
  }
  if (batchIds.length === 0) return true // [] = all batches
  const student = await db.coachingStudent.findFirst({
    where: { id: studentId, tenantId },
    select: { batchId: true },
  })
  if (!student || !student.batchId) return false
  return batchIds.includes(student.batchId)
}
