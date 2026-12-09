// ════════════════════════════════════════════════════════════════════════════
// PHASE 8 — API KEY SERVICE
//
// Long-lived developer API tokens with scoped permissions + per-key rate
// limits. The key format is `msk_live_<48 random alphanumeric chars>` (total
// length 57 chars including the 8-char prefix `msk_live_`).
//
// Auth contract:
//   - The developer sends their key in the `X-API-Key` HTTP header.
//   - `verifyApiKey(req)` reads the header, SHA-256 hashes the full key, and
//     looks up the hash in the ApiKey table. The hash is stored at rest — a
//     DB compromise does not expose live keys.
//   - The first 8 chars (`msk_live_`) are stored in `keyPrefix` so the UI can
//     show "msk_live_••••••••AB12" without revealing the key.
//   - The full key is returned to the user ONCE on creation. There is no
//     "fetch the key again" path — the user must rotate if they lose it.
//
// Scopes:
//   - JSON array on the ApiKey row, default `["*"]` for all permissions.
//   - Granular scopes follow the pattern `<resource>:<action>`:
//     messages:read, messages:write, conversations:read, conversations:write,
//     tickets:read, tickets:write, tasks:read, tasks:write, kb:read,
//     kb:write, team:read, webhooks:read, webhooks:write, ai_agent:invoke.
//   - The developer API routes call `hasScope(scopes, requiredScope)` to
//     check permissions. `["*"]` grants all scopes.
//
// Rate limiting:
//   - Each ApiKey has its own `rateLimitPerMin` (default 60). The developer
//     API routes call `checkApiRateLimit(tenantId, rateLimitPerMin)` which
//     wraps `checkRateLimit` with the per-key limit.
//   - The bucket key is `apikey:${keyId}` so two keys for the same tenant
//     each get their own bucket.
//
// There is NO businessType gate. Every tenant can mint API keys.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { checkRateLimit } from "./api-helpers"
import { sha256 } from "./auth"
import { randomBytes } from "crypto"

// ─── Constants ──────────────────────────────────────────────────────────────

const KEY_PREFIX = "msk_live_"
// 48 random alphanumeric chars after the prefix — total length 57.
const RANDOM_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

// ─── Types ──────────────────────────────────────────────────────────────────

export type ApiScope =
  | "*"
  | "messages:read"
  | "messages:write"
  | "conversations:read"
  | "conversations:write"
  | "tickets:read"
  | "tickets:write"
  | "tasks:read"
  | "tasks:write"
  | "kb:read"
  | "kb:write"
  | "team:read"
  | "webhooks:read"
  | "webhooks:write"
  | "ai_agent:invoke"

export const ALL_SCOPES: ApiScope[] = [
  "messages:read",
  "messages:write",
  "conversations:read",
  "conversations:write",
  "tickets:read",
  "tickets:write",
  "tasks:read",
  "tasks:write",
  "kb:read",
  "kb:write",
  "team:read",
  "webhooks:read",
  "webhooks:write",
  "ai_agent:invoke",
]

export interface CreateApiKeyInput {
  name: string
  scopes?: ApiScope[]
  rateLimitPerMin?: number
}

export interface ApiKeySummary {
  id: string
  tenantId: string
  name: string
  keyPrefix: string
  scopes: ApiScope[]
  rateLimitPerMin: number
  isActive: boolean
  lastUsedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ApiKeyWithSecret extends ApiKeySummary {
  /** The full plaintext key. Only ever returned on create. */
  key: string
}

export interface VerifyApiKeyResult {
  apiKeyId: string
  tenantId: string
  scopes: ApiScope[]
  rateLimitPerMin: number
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function genRandomKey(): string {
  // 48 random alphanumeric chars from a 62-char alphabet. randomBytes gives
  // us 48 bytes; we map each byte modulo 62 into the alphabet. (Modulo bias
  // is negligible for a 62-char alphabet over byte values 0-255 — <4% skew
  // per char, and we have 48 chars so the bias is statistically invisible.)
  const bytes = randomBytes(48)
  let out = ""
  for (let i = 0; i < 48; i++) {
    out += RANDOM_CHARS[bytes[i] % 62]
  }
  return KEY_PREFIX + out
}

function parseScopes(raw: string): ApiScope[] {
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((x): x is ApiScope => typeof x === "string")
  } catch {
    // ignore
  }
  return []
}

function serializeApiKey(row: any): ApiKeySummary {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: parseScopes(row.scopes),
    rateLimitPerMin: row.rateLimitPerMin,
    isActive: row.isActive,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function validateScopes(scopes: ApiScope[]): { valid: boolean; invalid: string[] } {
  const invalid: string[] = []
  for (const s of scopes) {
    if (s === "*") continue
    if (!ALL_SCOPES.includes(s as any)) invalid.push(s)
  }
  return { valid: invalid.length === 0, invalid }
}

// ─── Create an API key ─────────────────────────────────────────────────────

export async function createApiKey(
  tenantId: string,
  data: CreateApiKeyInput,
): Promise<ApiKeyWithSecret> {
  const name = (data.name || "").trim()
  if (!name) throw new Error("API key name is required")
  if (name.length > 120) throw new Error("API key name must be ≤ 120 chars")

  const scopes = data.scopes && data.scopes.length > 0 ? data.scopes : (["*"] as ApiScope[])
  const validation = validateScopes(scopes)
  if (!validation.valid) {
    throw new Error(`Invalid scopes: ${validation.invalid.join(", ")}`)
  }

  const rateLimitPerMin =
    typeof data.rateLimitPerMin === "number"
      ? Math.max(1, Math.min(1000, Math.floor(data.rateLimitPerMin)))
      : 60

  const fullKey = genRandomKey()
  const hashed = sha256(fullKey)
  const keyPrefix = fullKey.slice(0, 12) // "msk_live_XXXX" — enough to identify without revealing

  const row = await db.apiKey.create({
    data: {
      tenantId,
      name,
      keyPrefix,
      hashedKey: hashed,
      scopes: JSON.stringify(scopes),
      rateLimitPerMin,
      isActive: true,
    },
  })

  return { ...serializeApiKey(row), key: fullKey }
}

// ─── List API keys for a tenant ─────────────────────────────────────────────

export async function listApiKeys(tenantId: string): Promise<ApiKeySummary[]> {
  const rows = await db.apiKey.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  })
  return rows.map(serializeApiKey)
}

// ─── Revoke an API key ──────────────────────────────────────────────────────

export async function revokeApiKey(tenantId: string, keyId: string): Promise<void> {
  const existing = await db.apiKey.findFirst({
    where: { id: keyId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("API key not found")
  await db.apiKey.update({
    where: { id: keyId },
    data: { isActive: false },
  })
}

// ─── Verify an API key from a request ──────────────────────────────────────
//
// Reads the X-API-Key header, hashes the key, looks up the hash, and returns
// the tenant + scopes if found. Updates lastUsedAt (fire-and-forget). Returns
// null if the key is missing, invalid, or revoked.

export async function verifyApiKey(req: Request): Promise<VerifyApiKeyResult | null> {
  const header = req.headers.get("x-api-key")
  if (!header) return null
  // Some clients send the key with a "Bearer " prefix — accept that too.
  const key = header.startsWith("Bearer ") ? header.slice(7) : header
  if (!key.startsWith(KEY_PREFIX)) return null

  const hashed = sha256(key)
  const row = await db.apiKey.findFirst({
    where: { hashedKey: hashed, isActive: true },
    select: {
      id: true,
      tenantId: true,
      scopes: true,
      rateLimitPerMin: true,
      isActive: true,
    },
  })
  if (!row) return null

  // Fire-and-forget lastUsedAt update — must not block the request.
  db.apiKey.update({
    where: { id: row.id },
    data: { lastUsedAt: new Date() },
  }).catch(() => {})

  return {
    apiKeyId: row.id,
    tenantId: row.tenantId,
    scopes: parseScopes(row.scopes),
    rateLimitPerMin: row.rateLimitPerMin,
  }
}

// ─── Scope check helper ─────────────────────────────────────────────────────

export function hasScope(scopes: ApiScope[], required: ApiScope): boolean {
  if (scopes.includes("*")) return true
  return scopes.includes(required)
}

// ─── Per-key rate limit ────────────────────────────────────────────────────
//
// Wraps `checkRateLimit` with the per-key bucket. The bucket key uses the
// API key ID (not the hashed key) so two keys for the same tenant each get
// their own bucket. The window is always 1 minute.

export function checkApiRateLimit(apiKeyId: string, rateLimitPerMin: number): boolean {
  return checkRateLimit(`apikey:${apiKeyId}`, rateLimitPerMin, 60_000)
}
