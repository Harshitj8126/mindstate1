// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Programmatic Security Checklist (Phase 4 Observability)
// ════════════════════════════════════════════════════════════════════════════
//
// A runtime security checklist that verifies the Integrations Hub's five
// core guarantees hold in production. Each check returns a { name, passed,
// detail } row; `runSecurityChecklist` aggregates them into a single report
// the admin dashboard surfaces + the CI/security-cron can run nightly.
//
// The five checks (matching the spec):
//
//   1. verifyEncryptionAtRest   — every IntegrationCredential row for the
//                                 tenant has an `encryptedPayload` that is
//                                 a valid AES-256-GCM envelope (valid JSON
//                                 with { iv, ciphertext, tag, keyId }), never
//                                 plaintext.
//   2. verifyTenantIsolation    — a cross-tenant query (getConnection with a
//                                 different tenantId) returns null. Per the
//                                 spec: "Fetching /connections/:id for a
//                                 connection belonging to a different tenant
//                                 returns 404" — never 403.
//   3. verifyWebhookRoutes      — the inbound webhook route file exists AND
//                                 exports both GET (handshake) + POST
//                                 (receiver) handlers.
//   4. verifyRateLimit          — the sync engine has the token-bucket rate
//                                 limiter + exponential backoff configured
//                                 (verified by reading the module's exports
//                                 + file content).
//   5. verifyAuditCompleteness  — for a given connection lifecycle (create →
//                                 sync → disconnect), the IntegrationAuditLog
//                                 contains the expected action set with no
//                                 gaps.

import { db } from "../db"
import { existsSync, readFileSync } from "fs"
import { join } from "path"
import { getConnection } from "./connection-service"
import { AuditActions } from "./audit-log"
import { testVault, type EncryptedPayload } from "./credential-vault"
import * as syncEngine from "./sync-engine"

// ─── Types ────────────────────────────────────────────────────────────────
export interface SecurityCheck {
  name: string
  passed: boolean
  detail: string
}

export interface SecurityChecklistResult {
  checks: SecurityCheck[]
  allPassed: boolean
}

// ─── Helpers ──────────────────────────────────────────────────────────────
function projectFile(rel: string): string {
  return join(process.cwd(), rel)
}

// ─── 1. Encryption at rest ───────────────────────────────────────────────
// Walks every IntegrationCredential row for the tenant (via the join through
// IntegrationConnection.tenantId) and verifies each `encryptedPayload` is:
//   • valid JSON (not plaintext that fails JSON.parse)
//   • has the four envelope fields { iv, ciphertext, tag, keyId }
// The AES-256-GCM envelope shape is defined in credential-vault.ts; a
// plaintext credential would either fail JSON.parse or lack the iv/tag/keyId
// fields.
export async function verifyEncryptionAtRest(tenantId: string): Promise<SecurityCheck> {
  // First verify the vault itself is operational (self-test). If the vault
  // can't round-trip a test string, encryption is broken regardless of any
  // individual row.
  const vaultTest = testVault()
  if (!vaultTest.ok) {
    return {
      name: "encryption_at_rest",
      passed: false,
      detail: `Credential vault self-test FAILED: ${vaultTest.message}. Cannot verify stored credentials.`,
    }
  }

  const credentials = await db.integrationCredential.findMany({
    where: { connection: { tenantId } },
    select: { id: true, encryptedPayload: true, encryptionKeyId: true, connectionId: true },
  })

  if (credentials.length === 0) {
    return {
      name: "encryption_at_rest",
      passed: true,
      detail: "No credentials stored for this tenant — vault self-test passed. Nothing to verify.",
    }
  }

  const failures: string[] = []
  for (const cred of credentials) {
    if (!cred.encryptedPayload || cred.encryptedPayload.trim().length === 0) {
      failures.push(`credential ${cred.id}: empty encryptedPayload (plaintext or unset)`)
      continue
    }
    let parsed: EncryptedPayload
    try {
      parsed = JSON.parse(cred.encryptedPayload)
    } catch {
      failures.push(`credential ${cred.id}: encryptedPayload is not valid JSON (likely plaintext)`)
      continue
    }
    if (
      typeof parsed.iv !== "string" ||
      typeof parsed.ciphertext !== "string" ||
      typeof parsed.tag !== "string" ||
      typeof parsed.keyId !== "string"
    ) {
      failures.push(`credential ${cred.id}: encryptedPayload missing envelope fields { iv, ciphertext, tag, keyId }`)
      continue
    }
    if (!parsed.iv || !parsed.ciphertext || !parsed.tag) {
      failures.push(`credential ${cred.id}: envelope has empty iv/ciphertext/tag (corrupt)`)
    }
  }

  if (failures.length > 0) {
    return {
      name: "encryption_at_rest",
      passed: false,
      detail: `${failures.length} of ${credentials.length} credential(s) failed envelope verification: ${failures.slice(0, 3).join("; ")}${failures.length > 3 ? ` (and ${failures.length - 3} more)` : ""}`,
    }
  }

  return {
    name: "encryption_at_rest",
    passed: true,
    detail: `All ${credentials.length} credential(s) have valid AES-256-GCM envelopes (keyId=${credentials[0].encryptionKeyId}). Vault self-test passed.`,
  }
}

// ─── 2. Tenant isolation ─────────────────────────────────────────────────
// Picks any connection belonging to the tenant, then queries it through
// `getConnection` with a *different* (synthetic) tenantId. Per the spec:
// "Fetching /connections/:id for a connection belonging to a different
// tenant returns 404, verified by an automated cross-tenant test — never
// 403, which would confirm the record exists." So `getConnection` MUST
// return null here. If it returns anything else, tenant isolation is broken.
export async function verifyTenantIsolation(tenantId: string): Promise<SecurityCheck> {
  // Pick any connection belonging to the tenant.
  const ownConnection = await db.integrationConnection.findFirst({
    where: { tenantId },
    select: { id: true, displayName: true },
  })
  if (!ownConnection) {
    return {
      name: "tenant_isolation",
      passed: true,
      detail: "No connections exist for this tenant — cross-tenant test skipped (vacuously true).",
    }
  }

  // Synthetic cross-tenant id — the important thing is it's not the real
  // tenantId. We use a "not_<realTenantId>" prefix to guarantee inequality.
  const fakeTenantId = `cross-tenant-probe-${tenantId}`

  // The crucial check: getConnection with the wrong tenantId must return null.
  // If it returns the row, the connection-service has a tenant-scope bug.
  const cross = await getConnection(fakeTenantId, ownConnection.id)

  // And as a sanity baseline, getConnection with the right tenantId must
  // return the row.
  const own = await getConnection(tenantId, ownConnection.id)

  if (cross !== null) {
    return {
      name: "tenant_isolation",
      passed: false,
      detail: `CROSS-TENANT LEAK: getConnection("${fakeTenantId}", "${ownConnection.id}") returned a row belonging to tenant "${tenantId}". Tenant scoping is broken.`,
    }
  }
  if (own === null) {
    return {
      name: "tenant_isolation",
      passed: false,
      detail: `Sanity check failed: getConnection("${tenantId}", "${ownConnection.id}") returned null — the connection does exist in the DB but the service can't see it. Possible schema drift.`,
    }
  }
  return {
    name: "tenant_isolation",
    passed: true,
    detail: `Cross-tenant probe: getConnection with a synthetic tenantId returned null for connection "${ownConnection.displayName}" (id=${ownConnection.id}). Same-tenant lookup succeeded. Tenant isolation holds.`,
  }
}

// ─── 3. Webhook routes ────────────────────────────────────────────────────
// Verifies the inbound webhook route file exists AND exports both a GET
// (handshake) and POST (receiver) handler. The GET handshake is how the
// source system verifies the webhook URL during setup; the POST receiver
// is how inbound events arrive. Both must exist + be exported by name.
export function verifyWebhookRoutes(): SecurityCheck {
  const routePath = projectFile("src/app/api/v1/integrations/webhook/route.ts")
  if (!existsSync(routePath)) {
    return {
      name: "webhook_routes",
      passed: false,
      detail: `Webhook route file not found at ${routePath}. Inbound webhook receiver is missing.`,
    }
  }

  const content = readFileSync(routePath, "utf8")
  const hasGet = /export\s+(async\s+)?function\s+GET\b/.test(content)
  const hasPost = /export\s+(async\s+)?function\s+POST\b/.test(content)

  const missing: string[] = []
  if (!hasGet) missing.push("GET (handshake)")
  if (!hasPost) missing.push("POST (receiver)")

  if (missing.length > 0) {
    return {
      name: "webhook_routes",
      passed: false,
      detail: `Webhook route exists but is missing: ${missing.join(", ")}. Both the GET handshake + POST receiver must be exported.`,
    }
  }

  return {
    name: "webhook_routes",
    passed: true,
    detail: `Webhook route file present at src/app/api/v1/integrations/webhook/route.ts with both GET (handshake) + POST (receiver) handlers exported.`,
  }
}

// ─── 4. Rate limit / backoff configuration ────────────────────────────────
// Verifies the sync engine's rate limiter + exponential backoff are
// configured. We check both:
//   • The module exports the expected public API (enqueueSyncJob,
//     sweepDueSyncJobs, triggerSync) — these are what callers rely on.
//   • The source file contains the token-bucket + exponential backoff
//     scaffolding (the in-memory token bucket + the BASE_BACKOFF_MS /
//     MAX_BACKOFF_MS / ABANDON_AFTER_MS constants + the acquireToken
//     function).
export function verifyRateLimit(): SecurityCheck {
  // 1) Verify the module exports the expected public surface.
  const expectedExports = ["enqueueSyncJob", "sweepDueSyncJobs", "triggerSync"]
  const missingExports = expectedExports.filter((name) => typeof (syncEngine as any)[name] !== "function")
  if (missingExports.length > 0) {
    return {
      name: "rate_limit_backoff",
      passed: false,
      detail: `sync-engine module is missing expected exports: ${missingExports.join(", ")}. The sync engine API surface is broken.`,
    }
  }

  // 2) Verify the source file has the token-bucket + exponential backoff
  // scaffolding. This is a defense-in-depth check — the exports above could
  // exist with stubbed internals, so we look for the actual implementation
  // signatures in the source.
  const srcPath = projectFile("src/lib/integrations/sync-engine.ts")
  if (!existsSync(srcPath)) {
    return {
      name: "rate_limit_backoff",
      passed: false,
      detail: `sync-engine.ts source file not found at ${srcPath}. Cannot verify rate-limit configuration.`,
    }
  }

  const src = readFileSync(srcPath, "utf8")
  const hasTokenBucket = /TokenBucket|acquireToken|buckets\.set|refillRatePerMs/.test(src)
  const hasBackoff = /BASE_BACKOFF_MS|MAX_BACKOFF_MS|ABANDON_AFTER_MS|MAX_ATTEMPTS/.test(src)
  const hasExponential = /Math\.pow\(2,\s*attemptCount/.test(src) || /Math\.pow\(2,\s*attempt/.test(src)

  const missing: string[] = []
  if (!hasTokenBucket) missing.push("token-bucket rate limiter (TokenBucket / acquireToken)")
  if (!hasBackoff) missing.push("exponential backoff constants (BASE_BACKOFF_MS / MAX_BACKOFF_MS / ABANDON_AFTER_MS)")
  if (!hasExponential) missing.push("exponential backoff formula (base * 2^attempt)")

  if (missing.length > 0) {
    return {
      name: "rate_limit_backoff",
      passed: false,
      detail: `sync-engine.ts is missing: ${missing.join("; ")}.`,
    }
  }

  return {
    name: "rate_limit_backoff",
    passed: true,
    detail: "sync-engine.ts has token-bucket rate limiter + exponential backoff (BASE/MAX/ABANDON constants + 2^attempt formula). Public API exports present.",
  }
}

// ─── 5. Audit-log completeness for a connection lifecycle ────────────────
// Walks the IntegrationAuditLog for the connection and verifies the
// expected action set for a (create → sync → disconnect) lifecycle is
// present. The check is adaptive: a freshly-created connection won't have
// sync events yet, but if any sync has been attempted, both "sync.started"
// AND ("sync.completed" OR "sync.failed") must be present. If the
// connection has been disconnected, "connection.disconnected" must be
// present.
export async function verifyAuditCompleteness(
  tenantId: string,
  connectionId: string,
): Promise<SecurityCheck> {
  // Verify the connection belongs to this tenant (defense in depth — the
  // audit log query below is already tenant-scoped via the connection).
  const connection = await db.integrationConnection.findFirst({
    where: { id: connectionId, tenantId },
    select: { id: true, status: true },
  })
  if (!connection) {
    return {
      name: "audit_completeness",
      passed: false,
      detail: `Connection ${connectionId} not found for tenant ${tenantId}.`,
    }
  }

  const logs = await db.integrationAuditLog.findMany({
    where: { connectionId },
    select: { action: true, occurredAt: true },
    orderBy: { occurredAt: "asc" },
  })
  const actions = new Set(logs.map((l) => l.action))

  const missing: string[] = []

  // The lifecycle must always start with connection.created.
  if (!actions.has(AuditActions.CONNECTION_CREATED)) {
    missing.push(AuditActions.CONNECTION_CREATED)
  }

  // If any sync job exists for this connection, the audit log must show at
  // least one sync.started AND a terminal sync event (sync.completed OR
  // sync.failed OR sync.abandoned).
  const syncJobCount = await db.integrationSyncJob.count({ where: { connectionId } })
  if (syncJobCount > 0) {
    if (!actions.has(AuditActions.SYNC_STARTED)) {
      missing.push(AuditActions.SYNC_STARTED)
    }
    const hasTerminal =
      actions.has(AuditActions.SYNC_COMPLETED) ||
      actions.has(AuditActions.SYNC_FAILED) ||
      actions.has(AuditActions.SYNC_ABANDONED)
    if (!hasTerminal) {
      missing.push(`${AuditActions.SYNC_COMPLETED} | ${AuditActions.SYNC_FAILED} | ${AuditActions.SYNC_ABANDONED}`)
    }
  }

  // If the connection is currently in "not_connected" status, it must have
  // been disconnected through the disconnect service, which writes
  // connection.disconnected.
  if (connection.status === "not_connected") {
    if (!actions.has(AuditActions.CONNECTION_DISCONNECTED)) {
      missing.push(AuditActions.CONNECTION_DISCONNECTED)
    }
  }

  if (missing.length > 0) {
    return {
      name: "audit_completeness",
      passed: false,
      detail: `Audit log for connection ${connectionId} is missing expected actions: ${missing.join(", ")}. Present actions: ${Array.from(actions).join(", ") || "(none)"}.`,
    }
  }

  return {
    name: "audit_completeness",
    passed: true,
    detail: `Audit log for connection ${connectionId} contains all expected actions for its lifecycle stage (${logs.length} entries, ${Array.from(actions).join(", ")}).`,
  }
}

// ─── Aggregate: run all 5 checks ──────────────────────────────────────────
// Runs every check + returns the combined report. The tenant-specific checks
// (encryption, isolation, audit-completeness) run in parallel; the static
// checks (webhook routes, rate limit) run synchronously.
export async function runSecurityChecklist(tenantId: string): Promise<SecurityChecklistResult> {
  // For audit-completeness, we need a connection id. Pick the most recently
  // created connection for the tenant (if any).
  const probe = await db.integrationConnection.findFirst({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  })

  const checks: SecurityCheck[] = []

  // Static checks (no tenantId needed) — run first.
  checks.push(verifyWebhookRoutes())
  checks.push(verifyRateLimit())

  // Tenant-scoped checks — run in parallel for speed.
  const [encryption, isolation, audit] = await Promise.all([
    verifyEncryptionAtRest(tenantId),
    verifyTenantIsolation(tenantId),
    probe
      ? verifyAuditCompleteness(tenantId, probe.id)
      : Promise.resolve<SecurityCheck>({
          name: "audit_completeness",
          passed: true,
          detail: "No connections exist for this tenant — audit-completeness test skipped (vacuously true).",
        }),
  ])
  checks.push(encryption, isolation, audit)

  const allPassed = checks.every((c) => c.passed)
  return { checks, allPassed }
}
