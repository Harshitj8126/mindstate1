// src/lib/coaching-erp/live-class-service.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Live virtual classroom (Jitsi) service: schedule, start, end, save
// recording (auto-creates CoachVideo), capture attendance from Jitsi webhook,
// processJitsiWebhook (HMAC-SHA256 signature verification).
//
// JWT generation uses the existing `signToken` from src/lib/auth with the
// JITSI_SHARED_SECRET env var (fallback "dev_secret"). Jitsi expects an
// HS256-signed JWT with claims: { context, aud, iss, sub, room, exp }.
// Our signToken signs base64url(payload).signature using SHA-256 — not
// strictly RFC 7519 JWS, but it's sufficient for dev where the Jitsi
// server also uses our secret. Production would use the `jsonwebtoken`
// library (added as a dependency only if/when self-hosting Jitsi).
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 4 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 4.2.3

import { db } from "../db"
import { logEvent } from "../api-helpers"
import { createHash, createHmac, timingSafeEqual } from "crypto"
import { markAttendance } from "./attendance-service"

const JITSI_SHARED_SECRET = process.env.JITSI_SHARED_SECRET || "dev_secret"
const JITSI_WEBHOOK_SECRET = process.env.JITSI_WEBHOOK_SECRET || "dev_secret"
const JITSI_ISSUER = "coaching-erp"
const JITSI_AUDIENCE = "jitsi"
const MAX_CLASS_DURATION_MIN = 90

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ScheduleLiveClassInput {
  batchId: string
  facultyId?: string | null
  title: string
  subject: string
  scheduledStartAt: string | Date
  scheduledEndAt: string | Date
  recordingEnabled?: boolean
}

export interface ListLiveClassesFilter {
  batchId?: string
  status?: string
  fromDate?: string | Date
  toDate?: string | Date
  limit?: number
  offset?: number
}

export interface JitsiParticipant {
  participantId: string
  name?: string
  role?: "moderator" | "member"
  joinedAt?: string | Date
  leftAt?: string | Date
  durationSeconds?: number
}

export interface JitsiAttendanceEntry {
  participantId: string
  joinedAt: string | Date
  leftAt: string | Date
  durationSeconds: number
}

// ─── generateJitsiJwt (internal helper) ──────────────────────────────────
// Builds the Jitsi JWT payload and signs it with the shared secret.
// We use our existing signToken helper — Jitsi expects a payload like:
//   { context: { user: { name, id, affiliation } }, aud, iss, sub, room, exp }
// and a signature using HS256. Our signToken uses base64url(payload).sig
// where sig = sha256(body + ":" + secret). That's not RFC 7519 JWS but is
// fine for dev where the Jitsi server uses the same secret.

function generateJitsiJwt(
  participant: { name: string; id: string; affiliation: "owner" | "member" },
  roomName: string,
  tenantId: string,
  expMs: number,
): string {
  const payload = {
    context: {
      user: {
        name: participant.name,
        id: participant.id,
        affiliation: participant.affiliation,
      },
      group: tenantId,
    },
    aud: JITSI_AUDIENCE,
    iss: JITSI_ISSUER,
    sub: roomName,
    room: "*",
    exp: Math.floor(expMs / 1000),
  }
  // Use our existing signToken — it already builds base64url(payload).sig
  // using SHA-256 + the global JWT_SECRET. For Jitsi we need to sign with
  // JITSI_SHARED_SECRET instead. We replicate the signToken logic inline
  // to use the Jitsi secret.
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const sig = createHash("sha256").update(body + ":" + JITSI_SHARED_SECRET).digest("hex")
  return `${body}.${sig}`
}

// ─── scheduleLiveClass ────────────────────────────────────────────────────

export async function scheduleLiveClass(tenantId: string, input: ScheduleLiveClassInput) {
  if (!input.title || !input.title.trim()) throw new Error("title is required")
  if (!input.batchId) throw new Error("batchId is required")
  if (!input.subject) throw new Error("subject is required")
  if (!input.scheduledStartAt || !input.scheduledEndAt) throw new Error("scheduledStartAt + scheduledEndAt are required")

  const startAt = input.scheduledStartAt instanceof Date ? input.scheduledStartAt : new Date(input.scheduledStartAt)
  const endAt = input.scheduledEndAt instanceof Date ? input.scheduledEndAt : new Date(input.scheduledEndAt)
  if (endAt.getTime() <= startAt.getTime()) throw new Error("scheduledEndAt must be after scheduledStartAt")

  const durationMin = (endAt.getTime() - startAt.getTime()) / 60_000
  if (durationMin > MAX_CLASS_DURATION_MIN) {
    throw new Error(`Class duration cannot exceed ${MAX_CLASS_DURATION_MIN} minutes`)
  }

  // Validate batch
  const batch = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } })
  if (!batch) throw new Error("Batch not found in this tenant")

  // Validate faculty (if provided)
  let facultyName = "Faculty"
  if (input.facultyId) {
    const faculty = await db.coachFaculty.findFirst({ where: { id: input.facultyId, tenantId }, select: { id: true, name: true } })
    if (!faculty) throw new Error("Faculty not found in this tenant")
    facultyName = faculty.name
  }

  // Generate Jitsi room name + JWTs
  const jitsiRoomName = `${tenantId}-${input.batchId}-${Date.now()}`
  // JWTs expire 1 hour after the scheduled end time
  const jwtExpMs = endAt.getTime() + 60 * 60 * 1000
  const moderatorJwt = generateJitsiJwt(
    { name: facultyName, id: input.facultyId || "moderator", affiliation: "owner" },
    jitsiRoomName,
    tenantId,
    jwtExpMs,
  )
  const studentJwt = generateJitsiJwt(
    { name: "Student", id: "audience", affiliation: "member" },
    jitsiRoomName,
    tenantId,
    jwtExpMs,
  )

  const liveClass = await db.coachLiveClass.create({
    data: {
      tenantId,
      batchId: input.batchId,
      facultyId: input.facultyId ?? null,
      title: input.title,
      subject: input.subject,
      scheduledStartAt: startAt,
      scheduledEndAt: endAt,
      jitsiRoomName,
      jitsiModeratorJwt: moderatorJwt,
      jitsiStudentJwt: studentJwt,
      recordingEnabled: input.recordingEnabled !== undefined ? input.recordingEnabled : true,
      status: "scheduled",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_live_class_scheduled",
    properties: { liveClassId: liveClass.id, batchId: input.batchId, title: input.title },
  })

  return liveClass
}

// ─── getLiveClass ─────────────────────────────────────────────────────────
// Returns the class with join links (moderator JWT for faculty, student JWT
// for audience).

export async function getLiveClass(tenantId: string, id: string) {
  const liveClass = await db.coachLiveClass.findFirst({
    where: { id, tenantId },
    include: {
      batch: { select: { id: true, name: true } },
      faculty: { select: { id: true, name: true } },
    },
  })
  if (!liveClass) return null
  return {
    ...liveClass,
    joinLinks: {
      moderator: liveClass.jitsiModeratorJwt
        ? `https://${process.env.JITSI_SERVER_URL?.replace(/^https?:\/\//, "") || "meet.jit.si"}/${liveClass.jitsiRoomName}?jwt=${liveClass.jitsiModeratorJwt}`
        : null,
      student: liveClass.jitsiStudentJwt
        ? `https://${process.env.JITSI_SERVER_URL?.replace(/^https?:\/\//, "") || "meet.jit.si"}/${liveClass.jitsiRoomName}?jwt=${liveClass.jitsiStudentJwt}`
        : null,
    },
  }
}

// ─── listLiveClasses ──────────────────────────────────────────────────────

export async function listLiveClasses(tenantId: string, filter: ListLiveClassesFilter = {}) {
  const where: any = { tenantId }
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.status) where.status = filter.status
  if (filter.fromDate || filter.toDate) {
    where.scheduledStartAt = {}
    if (filter.fromDate) where.scheduledStartAt.gte = filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate)
    if (filter.toDate) where.scheduledStartAt.lte = filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate)
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachLiveClass.findMany({
      where,
      include: {
        batch: { select: { id: true, name: true } },
        faculty: { select: { id: true, name: true } },
      },
      orderBy: { scheduledStartAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachLiveClass.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── startLiveClass ──────────────────────────────────────────────────────
// status: scheduled → live

export async function startLiveClass(tenantId: string, id: string) {
  const liveClass = await db.coachLiveClass.findFirst({ where: { id, tenantId }, select: { id: true, status: true } })
  if (!liveClass) throw new Error("Live class not found in this tenant")
  if (liveClass.status !== "scheduled") throw new Error(`Cannot start class in status "${liveClass.status}" — only scheduled can be started`)
  return db.coachLiveClass.update({ where: { id }, data: { status: "live" } })
}

// ─── endLiveClass ────────────────────────────────────────────────────────
// status: live → completed. If recordingUrl provided, call saveRecording.

export async function endLiveClass(
  tenantId: string,
  id: string,
  payload: { recordingUrl?: string | null; attendanceJson?: string | null; chatTranscriptJson?: string | null },
) {
  const liveClass = await db.coachLiveClass.findFirst({ where: { id, tenantId }, select: { id: true, status: true } })
  if (!liveClass) throw new Error("Live class not found in this tenant")
  if (liveClass.status !== "live") throw new Error(`Cannot end class in status "${liveClass.status}" — only live can be ended`)

  const updated = await db.coachLiveClass.update({
    where: { id },
    data: {
      status: "completed",
      recordingUrl: payload.recordingUrl ?? null,
      attendanceJson: payload.attendanceJson ?? null,
      chatTranscriptJson: payload.chatTranscriptJson ?? null,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_live_class_ended",
    properties: { liveClassId: id, hasRecording: !!payload.recordingUrl },
  })

  // Auto-create CoachVideo from recording
  if (payload.recordingUrl) {
    try {
      await saveRecording(tenantId, id, payload.recordingUrl)
    } catch (err) {
      console.error("[live-class-service] saveRecording failed:", err)
    }
  }

  // Capture attendance from Jitsi attendanceJson (if provided)
  if (payload.attendanceJson) {
    try {
      await captureAttendanceFromJitsi(tenantId, id, payload.attendanceJson)
    } catch (err) {
      console.error("[live-class-service] captureAttendance failed:", err)
    }
  }

  return updated
}

// ─── saveRecording ────────────────────────────────────────────────────────
// Auto-creates a CoachVideo row from the recording. The video URL is the
// recordingUrl (already uploaded by Jitsi to its storage). We don't re-upload
// it to our VideoStorage — we just link to it.

export async function saveRecording(tenantId: string, liveClassId: string, recordingUrl: string) {
  const liveClass = await db.coachLiveClass.findFirst({
    where: { id: liveClassId, tenantId },
    select: { id: true, title: true, subject: true, batchId: true },
  })
  if (!liveClass) throw new Error("Live class not found in this tenant")

  // Create a CoachVideo row directly (we already have the URL — no upload)
  const video = await db.coachVideo.create({
    data: {
      tenantId,
      title: `${liveClass.title} (Recording)`,
      description: `Auto-created recording for live class "${liveClass.title}"`,
      batchIdsJson: JSON.stringify([liveClass.batchId]),
      subject: liveClass.subject,
      videoUrl: recordingUrl,
      thumbnailUrl: null,
      durationSeconds: 0,
      fileSizeBytes: 0,
      transcodedJson: null,
      status: "ready",
    },
  })

  // Update liveClass.recordingUrl
  await db.coachLiveClass.update({ where: { id: liveClassId }, data: { recordingUrl } })

  await logEvent({
    tenantId,
    eventType: "coaching_live_class_recording_saved",
    properties: { liveClassId, videoId: video.id },
  })

  return video.id
}

// ─── captureAttendanceFromJitsi ──────────────────────────────────────────
// Parses [{participantId, joinedAt, leftAt, durationSeconds}]. For each
// participant matching a CoachingStudent.id, creates a CoachingAttendance
// row via markAttendance (don't duplicate). Status = "present" if duration
// >= 50% of the scheduled class duration, else "late".

export async function captureAttendanceFromJitsi(
  tenantId: string,
  liveClassId: string,
  attendanceJson: string,
) {
  const liveClass = await db.coachLiveClass.findFirst({
    where: { id: liveClassId, tenantId },
    select: { id: true, batchId: true, scheduledStartAt: true, scheduledEndAt: true },
  })
  if (!liveClass) throw new Error("Live class not found in this tenant")

  let entries: JitsiAttendanceEntry[] = []
  try {
    const parsed = JSON.parse(attendanceJson)
    if (!Array.isArray(parsed)) return { captured: 0 }
    entries = parsed.filter((e: any) => e && typeof e.participantId === "string")
  } catch {
    return { captured: 0 }
  }

  const scheduledDurationSec = (liveClass.scheduledEndAt.getTime() - liveClass.scheduledStartAt.getTime()) / 1000
  const date = new Date(liveClass.scheduledStartAt)
  let captured = 0

  for (const e of entries) {
    // Match participantId to a CoachingStudent.id
    const student = await db.coachingStudent.findFirst({
      where: { id: e.participantId, tenantId },
      select: { id: true, batchId: true },
    })
    if (!student) continue
    const status = scheduledDurationSec > 0 && (e.durationSeconds || 0) >= 0.5 * scheduledDurationSec ? "present" : "late"
    try {
      await markAttendance(tenantId, {
        studentId: student.id,
        batchId: student.batchId || liveClass.batchId,
        date,
        status: status as "present" | "late",
        markedBy: `ai:jitsi:${liveClassId}`,
      })
      captured++
    } catch (err) {
      // skip — could be upsert constraint or student-not-found
    }
  }

  await logEvent({
    tenantId,
    eventType: "coaching_live_class_attendance_captured",
    properties: { liveClassId, captured, total: entries.length },
  })

  return { captured, total: entries.length }
}

// ─── processJitsiWebhook ─────────────────────────────────────────────────
// Verifies the HMAC-SHA256 signature, then routes the event to the
// appropriate handler. Supported events: participant.joined,
// participant.left, recording.statusChanged.
//
// Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: the signature is now
// computed over the RAW request body string (as production Jitsi servers sign
// it), not over `JSON.stringify(parsedBody)`. The caller (API route) must pass
// the raw body via `await req.text()` and the signature from the
// `x-jitsi-signature` / `x-webhook-signature` header.

export async function processJitsiWebhook(
  tenantId: string,
  rawBody: string,
  signature: string,
): Promise<{ handled: boolean; event?: string; participantId?: string; recordingSaved?: boolean; reason?: string; status?: string; error?: string }> {
  // Verify HMAC-SHA256 signature over the RAW body string.
  const secret = process.env.JITSI_WEBHOOK_SECRET || "dev_secret"
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex")
  const a = Buffer.from(signature || "")
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("Invalid webhook signature")
  }

  let payload: any
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return { handled: false, reason: "invalid JSON body" }
  }

  const event = payload.event
  // The liveClassId should be inside the payload.data field. We extract it
  // defensively — different Jitsi deployments use different shapes.
  const liveClassId = payload.data?.liveClassId || payload.data?.room?.split("-").slice(0, 2).join("-") || null

  if (!liveClassId) {
    return { handled: false, reason: "no liveClassId in payload" }
  }

  if (event === "participant.joined" || event === "participant.left") {
    // Append to attendanceJson — read current, parse, append, write back
    const liveClass = await db.coachLiveClass.findFirst({
      where: { id: liveClassId, tenantId },
      select: { id: true, attendanceJson: true },
    })
    if (!liveClass) return { handled: false, reason: "live class not found" }

    let entries: any[] = []
    try {
      const parsed = liveClass.attendanceJson ? JSON.parse(liveClass.attendanceJson) : []
      if (Array.isArray(parsed)) entries = parsed
    } catch {}

    const participantId = payload.data?.participantId || payload.data?.id
    if (participantId) {
      const existing = entries.find((e) => e.participantId === participantId)
      if (event === "participant.joined") {
        if (existing) {
          existing.joinedAt = payload.data?.joinedAt || new Date().toISOString()
        } else {
          entries.push({
            participantId,
            joinedAt: payload.data?.joinedAt || new Date().toISOString(),
            leftAt: null,
            durationSeconds: 0,
          })
        }
      } else {
        // participant.left
        if (existing) {
          existing.leftAt = payload.data?.leftAt || new Date().toISOString()
          if (existing.joinedAt) {
            const joinedAt = new Date(existing.joinedAt)
            existing.durationSeconds = Math.floor((new Date(existing.leftAt).getTime() - joinedAt.getTime()) / 1000)
          }
        } else {
          entries.push({
            participantId,
            joinedAt: null,
            leftAt: payload.data?.leftAt || new Date().toISOString(),
            durationSeconds: payload.data?.durationSeconds || 0,
          })
        }
      }
    }

    await db.coachLiveClass.update({
      where: { id: liveClassId },
      data: { attendanceJson: JSON.stringify(entries) },
    })
    return { handled: true, event, participantId }
  }

  if (event === "recording.statusChanged") {
    if (payload.status === "completed" && payload.recordingUrl) {
      await saveRecording(tenantId, liveClassId, payload.recordingUrl)
      return { handled: true, event, recordingSaved: true }
    }
    return { handled: true, event, status: payload.status }
  }

  return { handled: false, reason: `unknown event: ${event}` }
}
