// src/lib/admin/auth-service.ts
//
// Admin Panel Phase 1 — Admin authentication service.
// SEPARATE from tenant auth (src/lib/auth.ts). Uses the same SECRET + signToken
// pattern but with a distinct payload shape (isAdmin: true) so tenant + admin
// JWTs are distinguishable.
//
// Reuses: hashPassword, verifyPassword, signToken, verifyToken from src/lib/auth.ts.

import { hashPassword, verifyPassword, signToken, verifyToken, sha256, generateToken } from "../auth"
import { db } from "../db"

// ─── Password helpers ─────────────────────────────────────────────────────

export function hashAdminPassword(password: string): string {
  return hashPassword(password)
}

export function verifyAdminPassword(password: string, hashedPassword: string): boolean {
  return verifyPassword(password, hashedPassword)
}

// ─── Password policy ──────────────────────────────────────────────────────

export function enforcePasswordPolicy(password: string): { valid: boolean; errors: string[] } {
  const errors: string[] = []
  if (!password || password.length < 12) errors.push("Password must be at least 12 characters")
  if (!/[A-Z]/.test(password)) errors.push("Password must contain at least 1 uppercase letter")
  if (!/[0-9]/.test(password)) errors.push("Password must contain at least 1 number")
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)) errors.push("Password must contain at least 1 symbol")
  return { valid: errors.length === 0, errors }
}

// ─── Admin JWT ────────────────────────────────────────────────────────────

const ADMIN_JWT_TTL = 8 * 60 * 60 * 1000 // 8 hours
const ADMIN_REFRESH_TTL = 7 * 24 * 60 * 60 * 1000 // 7 days

export interface AdminJwtPayload {
  adminUserId: string
  role: string
  scope: any
  isAdmin: true
  exp: number
  iat: number
}

export function signAdminJwt(payload: { adminUserId: string; role: string; scope?: any }): string {
  const full: any = {
    ...payload,
    isAdmin: true,
    exp: Date.now() + ADMIN_JWT_TTL,
    iat: Date.now(),
  }
  return signToken(full, ADMIN_JWT_TTL)
}

export function verifyAdminJwt(token: string): AdminJwtPayload | null {
  const payload = verifyToken(token)
  if (!payload) return null
  if ((payload as any).isAdmin !== true) return null
  return payload as any as AdminJwtPayload
}

export function signAdminRefreshToken(adminUserId: string): string {
  return signToken({ adminUserId, isAdmin: true, type: "refresh" } as any, ADMIN_REFRESH_TTL)
}

export function verifyAdminRefreshToken(token: string): { adminUserId: string } | null {
  const payload = verifyToken(token)
  if (!payload) return null
  if ((payload as any).isAdmin !== true) return null
  if ((payload as any).type !== "refresh") return null
  return { adminUserId: (payload as any).adminUserId }
}

// ─── 2FA (TOTP) ───────────────────────────────────────────────────────────
// Simple TOTP implementation (RFC 6238) using Node.js crypto — no external dep.

import crypto from "crypto"

function base32Encode(buffer: Buffer): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let result = ""
  let bits = 0
  let value = 0
  for (const byte of buffer) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      result += alphabet[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    result += alphabet[(value << (5 - bits)) & 31]
  }
  return result
}

function base32Decode(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  const cleaned = secret.replace(/=/g, "").toUpperCase()
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of cleaned) {
    const idx = alphabet.indexOf(char)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function generateTwoFactorSecret(): { secret: string; qrCodeUrl: string } {
  const buffer = crypto.randomBytes(20)
  const secret = base32Encode(buffer)
  const accountName = "admin@mindstack.ai"
  const issuer = "MindStack AI Admin"
  const qrCodeUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
  return { secret, qrCodeUrl }
}

export function verifyTwoFactorToken(secret: string, token: string): boolean {
  try {
    const decoded = base32Decode(secret)
    const timeStep = 30
    const window = 1 // allow 1 step before/after for clock skew
    const currentTime = Math.floor(Date.now() / 1000)
    for (let offset = -window; offset <= window; offset++) {
      const counter = Math.floor(currentTime / timeStep) + offset
      const buffer = Buffer.alloc(8)
      buffer.writeBigInt64BE(BigInt(counter), 0)
      const hmac = crypto.createHmac("sha1", decoded).update(buffer).digest()
      const offsetByte = hmac[hmac.length - 1] & 0xf
      const generated =
        ((hmac[offsetByte] & 0x7f) << 24) |
        ((hmac[offsetByte + 1] & 0xff) << 16) |
        ((hmac[offsetByte + 2] & 0xff) << 8) |
        (hmac[offsetByte + 3] & 0xff)
      const token6 = (generated % 1000000).toString().padStart(6, "0")
      if (token6 === token.toString().padStart(6, "0")) return true
    }
    return false
  } catch {
    return false
  }
}

// ─── IP allowlist ─────────────────────────────────────────────────────────

export function checkIpAllowlist(adminUserScope: any, ip: string): boolean {
  if (!adminUserScope) return true
  const allowlist = adminUserScope.ipAllowlist
  if (!allowlist || !Array.isArray(allowlist) || allowlist.length === 0) return true
  return allowlist.includes(ip)
}

// ─── Session timeout ──────────────────────────────────────────────────────

export function getSessionTimeout(): { activeMs: number; idleMs: number } {
  return { activeMs: ADMIN_JWT_TTL, idleMs: 30 * 60 * 1000 } // 8h active, 30min idle
}

// ─── Session revocation ────────────────────────────────────────────────────

export async function revokeAllAdminSessions(adminUserId: string): Promise<void> {
  await db.adminUser.update({
    where: { id: adminUserId },
    data: { tokensInvalidAt: new Date() },
  })
}
