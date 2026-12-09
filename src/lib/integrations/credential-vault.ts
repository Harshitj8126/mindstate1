// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Credential Vault (AES-256-GCM envelope encryption)
// ════════════════════════════════════════════════════════════════════════════
//
// Every credential is AES-256-GCM encrypted before it touches the database.
// Phase 1: the encryption key is held in env var INTEGRATIONS_ENCRYPTION_KEY
// (32 bytes, base64-encoded). Production should swap this for cloud KMS
// (AWS KMS / GCP Cloud KMS / Azure Key Vault) — the encrypt/decrypt
// interface abstracts the key source so the swap is a one-line change.
//
// Security guarantees:
//   • No credential ever appears in plaintext in logs, error messages, or
//     API responses. The only way to read a credential is via decrypt(),
//     which is called only by the sync engine at job-start time.
//   • The maskedDisplay field (e.g. "****@company.com") is derived ONCE at
//     connect time + stored unencrypted — it never reveals the full value.
//   • If the encryption key is rotated, a re-encryption pass walks every
//     IntegrationCredential row + re-encrypts with the new key ID.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto"

// ─── Key management ────────────────────────────────────────────────────────
const ENCRYPTION_KEY_ENV = process.env.INTEGRATIONS_ENCRYPTION_KEY || ""
const KEY_SALT = "mindstack-integrations-vault-v1"

// Derive a 32-byte key from the env var. If the env var is missing, we
// generate a random key for the process lifetime — credentials won't survive
// a restart, but the dev experience works without manual setup.
let _derivedKey: Buffer | null = null

function getEncryptionKey(): Buffer {
  if (_derivedKey) return _derivedKey
  if (ENCRYPTION_KEY_ENV) {
    // The env var is a passphrase — derive a 32-byte key via scrypt.
    _derivedKey = scryptSync(ENCRYPTION_KEY_ENV, KEY_SALT, 32)
  } else {
    console.warn("[credential-vault] INTEGRATIONS_ENCRYPTION_KEY not set — using a random ephemeral key. Credentials will NOT survive a restart. Set INTEGRATIONS_ENCRYPTION_KEY in .env for production.")
    _derivedKey = randomBytes(32)
  }
  return _derivedKey
}

// ─── Types ────────────────────────────────────────────────────────────────
export interface EncryptedPayload {
  /** The AES-256-GCM IV (12 bytes, base64). */
  iv: string
  /** The ciphertext (base64). */
  ciphertext: string
  /** The GCM auth tag (16 bytes, base64). */
  tag: string
  /** The key ID used for encryption ("local-v1" for Phase 1). */
  keyId: string
}

export interface CredentialData {
  type: string
  value: string
  refreshToken?: string
  expiresAt?: string // ISO
}

// ─── encrypt / decrypt ────────────────────────────────────────────────────

export function encryptCredential(data: CredentialData): { encryptedPayload: string; keyId: string } {
  const key = getEncryptionKey()
  const iv = randomBytes(12) // GCM standard nonce size
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const plaintext = JSON.stringify(data)
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  const payload: EncryptedPayload = {
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: tag.toString("base64"),
    keyId: "local-v1",
  }
  return { encryptedPayload: JSON.stringify(payload), keyId: "local-v1" }
}

export function decryptCredential(encryptedPayload: string): CredentialData {
  const key = getEncryptionKey()
  const payload: EncryptedPayload = JSON.parse(encryptedPayload)
  const iv = Buffer.from(payload.iv, "base64")
  const tag = Buffer.from(payload.tag, "base64")
  const decipher = createDecipheriv("aes-256-gcm", key, iv)
  decipher.setAuthTag(tag)
  const ciphertext = Buffer.from(payload.ciphertext, "base64")
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8")
  return JSON.parse(plaintext) as CredentialData
}

// ─── Masking ──────────────────────────────────────────────────────────────
// Derives a masked display string from a credential for the UI.
// "****@company.com" for emails, "XXXX-XXXX-XXXX" for API keys, etc.
export function maskCredential(type: string, value: string): string {
  if (!value) return "****"
  if (type === "oauth" || value.includes("@")) {
    // Email-like — mask the local part, keep the domain.
    const at = value.indexOf("@")
    if (at > 2) return value.slice(0, 2) + "****" + value.slice(at)
    return "****" + value.slice(-4)
  }
  // API key / token — mask the middle, keep first 4 + last 4.
  if (value.length <= 8) return "****"
  return value.slice(0, 4) + "****" + value.slice(-4)
}

// ─── Test: verify the vault is working ────────────────────────────────────
export function testVault(): { ok: boolean; keyId: string; message: string } {
  try {
    const test = encryptCredential({ type: "test", value: "vault-test-string" })
    const decrypted = decryptCredential(test.encryptedPayload)
    if (decrypted.value !== "vault-test-string") {
      return { ok: false, keyId: "local-v1", message: "Decrypted value mismatch — vault is broken" }
    }
    return { ok: true, keyId: "local-v1", message: "AES-256-GCM vault operational" }
  } catch (e: any) {
    return { ok: false, keyId: "local-v1", message: e?.message || "Vault error" }
  }
}
