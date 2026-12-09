import { createHash, randomBytes, timingSafeEqual } from "crypto"

// ─── Password hashing (salted SHA-256 — sufficient for demo, no bcrypt dep) ──
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex")
  const hash = createHash("sha256").update(salt + ":" + password).digest("hex")
  return `${salt}:${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":")
  if (!salt || !hash) return false
  const test = createHash("sha256").update(salt + ":" + password).digest("hex")
  const a = Buffer.from(hash, "hex")
  const b = Buffer.from(test, "hex")
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

// ─── Token generation ─────────────────────────────────────────────────────────
export function generateToken(): string {
  return randomBytes(32).toString("hex")
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex")
}

// ─── Session/JWT helpers ──────────────────────────────────────────────────────
// Lightweight signed token: base64(payload).signature
const SECRET = process.env.JWT_SECRET || "mindstack-dev-secret-change-in-production-32chars"

export interface TokenPayload {
  userId: string
  tenantId: string
  email: string
  role: string
  exp: number // epoch ms
  // Phase 9: issued-at timestamp. Used by getAuthContext to enforce instant
  // session revocation — if the user has `tokensInvalidAt` set, any token
  // whose `iat` is earlier than that timestamp is treated as invalid. Tokens
  // issued before Phase 9 have no `iat` and are treated as iat=0 (so any
  // non-null tokensInvalidAt invalidates them, which is the safe default).
  iat?: number // epoch ms
}

export function signToken(payload: Omit<TokenPayload, "exp" | "iat">, ttlMs = 7 * 24 * 60 * 60 * 1000): string {
  const full: TokenPayload = { ...payload, exp: Date.now() + ttlMs, iat: Date.now() }
  const body = Buffer.from(JSON.stringify(full)).toString("base64url")
  const sig = createHash("sha256").update(body + ":" + SECRET).digest("hex")
  return `${body}.${sig}`
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const [body, sig] = token.split(".")
    if (!body || !sig) return null
    const expected = createHash("sha256").update(body + ":" + SECRET).digest("hex")
    if (sig !== expected) return null
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as TokenPayload
    if (payload.exp < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

// ─── Request auth helper ──────────────────────────────────────────────────────
export function getAuthFromRequest(req: Request): TokenPayload | null {
  const auth = req.headers.get("authorization")
  if (auth?.startsWith("Bearer ")) {
    return verifyToken(auth.slice(7))
  }
  // also accept cookie
  const cookie = req.headers.get("cookie") || ""
  const match = cookie.match(/ms_token=([^;]+)/)
  if (match) return verifyToken(match[1])
  return null
}
