// src/lib/coaching-erp/parent-otp-service.ts
//
// Phase 3 — Coaching ERP AI Edge
// Parent OTP login via WhatsApp: send OTP → verify → issue parent JWT (scoped
// to one student) → parent-portal-service uses the JWT to read child's data.
//
// All functions are tenant-scoped.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.4

import { db } from "../db"
import { hashPassword, verifyPassword, signToken, verifyToken, type TokenPayload } from "../auth"
import { sendTemplateMessage } from "../whatsapp-service"
import { logEvent } from "../api-helpers"

const OTP_TTL_MS = 10 * 60 * 1000 // 10 minutes
const MAX_OTP_ATTEMPTS = 5
const PARENT_JWT_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

export interface ParentScope {
  canViewAttendance: boolean
  canViewFees: boolean
  canViewResults: boolean
  canRaiseDoubt: boolean
  canPayFees: boolean
}

// ─── generateOtpCode ───────────────────────────────────────────────────────────
// 6-digit string padded with leading zeros (e.g. "012345").
function generateOtpCode(): string {
  const n = Math.floor(Math.random() * 1_000_000)
  return n.toString().padStart(6, "0")
}

// ─── sendOtp ───────────────────────────────────────────────────────────────────
// Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: stop storing the plaintext
// OTP. The OTP is generated (or accepted via the `otpOverride` DI param for
// tests), hashed, and only the HASH is persisted to `CoachParentOtp.otpHash`.
// The `otpCode` column is set to "" (empty string) — the column exists in schema
// for backwards-compat, but is no longer populated. Tests must extract the OTP
// via the `otpOverride` DI parameter (or by capturing it from the WhatsApp send
// mock), not from the database row.
//
// Signature: sendOtp(tenantId, parentPhone, options?: { otpOverride?: string }).
// When `options.otpOverride` is provided, use it (for deterministic tests).
// Otherwise generate a random 6-digit code.
export async function sendOtp(
  tenantId: string,
  parentPhone: string,
  options?: { otpOverride?: string },
): Promise<{ otpId: string; dev: boolean }> {
  if (!parentPhone || parentPhone.replace(/[^\d]/g, "").length < 10) {
    throw new Error("Valid parentPhone is required (min 10 digits)")
  }

  const otpCode = options?.otpOverride ?? generateOtpCode()
  const otpHash = hashPassword(otpCode) // salted SHA-256
  const expiresAt = new Date(Date.now() + OTP_TTL_MS)

  // Look up student by parentPhone so the OTP record can carry the studentId
  const student = await db.coachingStudent.findFirst({
    where: { parentPhone, tenantId, status: "active" },
    select: { id: true },
  })

  const otp = await db.coachParentOtp.create({
    data: {
      tenantId,
      parentPhone,
      otpCode: "", // plaintext NOT stored (audit fix) — only the hash is kept
      otpHash,
      expiresAt,
      attemptCount: 0,
      studentId: student?.id || null,
    },
  })

  let dev = false
  try {
    const r = await sendTemplateMessage(parentPhone, "coaching_otp_login", [otpCode])
    dev = !!(r as any).dev
  } catch (err: any) {
    console.error("[parent-otp-service] WhatsApp send failed (non-fatal):", err?.message)
    dev = true // Dev mode — OTP is in the log for testing
  }

  await logEvent({
    tenantId,
    eventType: "coaching_parent_otp_sent",
    properties: { otpId: otp.id, parentPhone, studentId: student?.id || null, dev },
  })

  return { otpId: otp.id, dev }
}

// ─── verifyOtp ─────────────────────────────────────────────────────────────────
export async function verifyOtp(
  tenantId: string,
  parentPhone: string,
  otpCode: string,
): Promise<{ jwt: string; studentId: string | null; expiresAt: number }> {
  if (!otpCode || otpCode.length !== 6) throw new Error("OTP must be 6 digits")

  const otp = await db.coachParentOtp.findFirst({
    where: { tenantId, parentPhone, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  })
  if (!otp) throw new Error("OTP not found or already used")

  if (otp.expiresAt.getTime() < Date.now()) {
    throw new Error("OTP expired")
  }

  if (otp.attemptCount >= MAX_OTP_ATTEMPTS) {
    throw new Error("Max attempts exceeded")
  }

  // Verify hash
  if (!verifyPassword(otpCode, otp.otpHash)) {
    await db.coachParentOtp.update({
      where: { id: otp.id },
      data: { attemptCount: { increment: 1 } },
    })
    throw new Error("Invalid OTP")
  }

  // Success
  await db.coachParentOtp.update({
    where: { id: otp.id },
    data: { verifiedAt: new Date() },
  })

  // Look up student (in case the OTP record didn't have it)
  let studentId = otp.studentId
  if (!studentId) {
    const student = await db.coachingStudent.findFirst({
      where: { parentPhone, tenantId, status: "active" },
      select: { id: true },
    })
    studentId = student?.id || null
  }
  if (!studentId) {
    throw new Error("No active student found for this parent phone")
  }

  const jwt = issueParentJwt(tenantId, studentId)
  await logEvent({
    tenantId,
    eventType: "coaching_parent_otp_verified",
    properties: { otpId: otp.id, studentId },
  })
  return { jwt, studentId, expiresAt: Date.now() + PARENT_JWT_TTL_MS }
}

// ─── issueParentJwt ─────────────────────────────────────────────────────────────
// Sign a 7-day JWT. Payload is the existing TokenPayload shape — we put the
// studentId in the `userId` slot (parent JWTs don't have a real user) and
// stash an extra `studentId` field alongside via the object spread (TS object
// literal excess checks apply only to literal construction; we build via
// a typed cast). The verifyParentJwt helper extracts `studentId`.
export function issueParentJwt(tenantId: string, studentId: string): string {
  const payload = {
    userId: studentId,
    tenantId,
    email: "",
    role: "parent_portal",
    studentId,
  } as unknown as Omit<TokenPayload, "exp" | "iat">
  return signToken(payload, PARENT_JWT_TTL_MS)
}

// ─── verifyParentJwt ──────────────────────────────────────────────────────────
export function verifyParentJwt(jwt: string): { tenantId: string; studentId: string } {
  const payload = verifyToken(jwt)
  if (!payload) throw new Error("Invalid JWT")
  if (payload.role !== "parent_portal") throw new Error("Not a parent-portal JWT")
  // studentId is the primary field; fall back to userId for legacy tokens.
  const studentId = (payload as any).studentId || payload.userId
  if (!studentId) throw new Error("Invalid JWT — missing studentId")
  return { tenantId: payload.tenantId, studentId }
}

// ─── getParentScope ───────────────────────────────────────────────────────────
// Phase 3: parent has read-only access to attendance/fees/results + can raise
// doubts + can pay fees. No write access to records, no access to other
// students in the tenant.
export function getParentScope(_tenantId: string, _studentId: string): ParentScope {
  return {
    canViewAttendance: true,
    canViewFees: true,
    canViewResults: true,
    canRaiseDoubt: true,
    canPayFees: true,
  }
}

// ─── extractParentJwtFromRequest ─────────────────────────────────────────────
// Helper for the parent-portal API routes: pull the JWT from Authorization
// header (Bearer) OR `?token=` query param.
export function extractParentJwtFromRequest(req: Request): string | null {
  const auth = req.headers.get("authorization")
  if (auth?.startsWith("Bearer ")) return auth.slice(7)
  try {
    const url = new URL(req.url)
    const t = url.searchParams.get("token")
    if (t) return t
  } catch {}
  return null
}
