// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Sync Engine
// ════════════════════════════════════════════════════════════════════════════
//
// Queue-backed worker that syncs data from connectors. Phase 1 reuses the
// existing ScheduledJob + runJob() scheduler pattern (no BullMQ). The sync
// engine:
//   • Accepts jobs (creates an IntegrationSyncJob row with status="pending")
//   • Enforces per-provider rate limits (in-memory token bucket per provider)
//   • Retries failures with exponential backoff (base 5s, cap 1h, abandon 24h)
//   • Writes one integration_sync_jobs row per attempt
//   • Idempotency via idempotency_key (blocks double-processing)
//
// The scheduler calls sweepDueSyncJobs() on each tick — it picks up pending
// jobs whose nextRetryAt has passed, runs them, and updates the row.

import { db } from "../db"
import { writeAudit, AuditActions } from "./audit-log"
import { getConnector, type SerializedConnection, type CanonicalRecord } from "./connector-interface"
import { getDecryptedConnection } from "./connection-service"

// ─── Config ────────────────────────────────────────────────────────────────
const BASE_BACKOFF_MS = 5_000 // 5 seconds
const MAX_BACKOFF_MS = 60 * 60 * 1000 // 1 hour
const ABANDON_AFTER_MS = 24 * 60 * 60 * 1000 // 24 hours
const MAX_ATTEMPTS = 10

// ─── Per-provider rate limiter (in-memory token bucket) ──────────────────
// Each provider has a limit of N requests per window. The token bucket
// refills at a steady rate. If the bucket is empty, the job waits.
interface TokenBucket {
  tokens: number
  lastRefill: number
  capacity: number
  refillRatePerMs: number // tokens per millisecond
}

const buckets = new Map<string, TokenBucket>()

function getBucket(provider: string): TokenBucket {
  if (!buckets.has(provider)) {
    // Default: 10 requests per second per provider (conservative).
    // Phase 2+ can override per-provider in the connector definition.
    buckets.set(provider, {
      tokens: 10,
      lastRefill: Date.now(),
      capacity: 10,
      refillRatePerMs: 10 / 1000,
    })
  }
  return buckets.get(provider)!
}

function acquireToken(provider: string): boolean {
  const bucket = getBucket(provider)
  const now = Date.now()
  const elapsed = now - bucket.lastRefill
  bucket.tokens = Math.min(bucket.capacity, bucket.tokens + elapsed * bucket.refillRatePerMs)
  bucket.lastRefill = now
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1
    return true
  }
  return false
}

// ─── Enqueue a sync job ────────────────────────────────────────────────────
export async function enqueueSyncJob(
  tenantId: string,
  connectionId: string,
  jobType: string = "fetch_delta",
  since: Date | null = null,
  idempotencyKey?: string,
): Promise<{ jobId: string; status: string }> {
  // Generate idempotency key: "<connectionId>:<jobType>:<since>"
  const key = idempotencyKey || `${connectionId}:${jobType}:${since?.toISOString() || "full"}`

  // Check if a job with this idempotency key already exists + is not failed.
  const existing = await db.integrationSyncJob.findUnique({
    where: { idempotencyKey: key },
  })
  if (existing && existing.status !== "failed" && existing.status !== "abandoned") {
    // Idempotent: return the existing job.
    return { jobId: existing.id, status: existing.status }
  }

  const job = await db.integrationSyncJob.create({
    data: {
      connectionId,
      jobType,
      status: "pending",
      idempotencyKey: key,
      nextRetryAt: new Date(), // ready to run immediately
    },
  })

  await writeAudit({
    connectionId,
    actor: "system",
    action: AuditActions.SYNC_STARTED,
    afterState: { jobId: job.id, jobType, since: since?.toISOString() || null },
  })

  return { jobId: job.id, status: "pending" }
}

// ─── Sweep due sync jobs (called by the scheduler) ────────────────────────
// Picks up pending jobs whose nextRetryAt has passed + the rate limiter
// allows. Runs each, updates the row, handles retries.
export async function sweepDueSyncJobs(limit = 10): Promise<{
  processed: number
  completed: number
  failed: number
  retried: number
  abandoned: number
}> {
  const now = new Date()
  const result = { processed: 0, completed: 0, failed: 0, retried: 0, abandoned: 0 }

  // Find due jobs: status=pending, nextRetryAt <= now.
  const dueJobs = await db.integrationSyncJob.findMany({
    where: {
      status: "pending",
      nextRetryAt: { lte: now },
    },
    include: { connection: true },
    take: limit,
    orderBy: { createdAt: "asc" },
  })

  for (const job of dueJobs) {
    // Check if the connection is still connected (disconnect fails pending jobs).
    if (job.connection.status === "not_connected") {
      await db.integrationSyncJob.update({
        where: { id: job.id },
        data: { status: "failed", errorDetail: "Connection disconnected", finishedAt: now },
      })
      result.failed++
      continue
    }

    // Rate limit check — if we can't acquire a token, skip this job for now.
    if (!acquireToken(job.connection.provider)) {
      continue // leave it pending — next sweep will retry
    }

    result.processed++
    await runSyncJob(job)
  }

  return result
}

// ─── Run a single sync job ────────────────────────────────────────────────
async function runSyncJob(job: any): Promise<void> {
  const now = new Date()

  // Mark as running.
  await db.integrationSyncJob.update({
    where: { id: job.id },
    data: { status: "running", startedAt: now, attemptCount: { increment: 1 } },
  })

  // Load the decrypted connection (server-side only).
  const serialized = await getDecryptedConnection(job.connection.tenantId, job.connectionId)
  if (!serialized) {
    await failJob(job, "Connection not found (deleted?)")
    return
  }

  const connector = getConnector(serialized.provider)
  if (!connector) {
    await failJob(job, `Provider "${serialized.provider}" adapter not yet registered`)
    return
  }

  // Check if the job is older than the abandon threshold.
  const jobAge = now.getTime() - job.createdAt.getTime()
  if (jobAge > ABANDON_AFTER_MS) {
    await db.integrationSyncJob.update({
      where: { id: job.id },
      data: { status: "abandoned", errorDetail: "Exceeded 24-hour retry window", finishedAt: now },
    })
    await writeAudit({
      connectionId: job.connectionId,
      actor: "system",
      action: AuditActions.SYNC_ABANDONED,
      afterState: { jobId: job.id, reason: "24h timeout" },
    })
    return
  }

  try {
    // Run the sync based on job type.
    let recordsProcessed = 0
    let recordsFailed = 0

    if (job.jobType === "fetch_delta" || job.jobType === "full_resync") {
      const since = job.jobType === "fetch_delta" ? job.connection.lastSyncedAt : null
      // Use async generator to yield records.
      const generator = connector.fetchDelta(serialized, since)
      for await (const record of generator) {
        try {
          // In Phase 1, we just count the records — the actual persistence
          // to canonical tables is Phase 3+. For now, the sync engine
          // proves the plumbing works end-to-end.
          recordsProcessed++
        } catch {
          recordsFailed++
        }
      }
    } else if (job.jobType === "push_record") {
      // Push is handled differently — the caller provides the record.
      // For Phase 1, this is a no-op (no records to push yet).
      recordsProcessed = 1
    } else if (job.jobType === "test_connection") {
      const testResult = await connector.testConnection(serialized)
      if (testResult.ok) {
        recordsProcessed = 1
      } else {
        throw new Error(testResult.message)
      }
    }

    // Mark as completed.
    const finishedAt = new Date()
    await db.integrationSyncJob.update({
      where: { id: job.id },
      data: {
        status: "completed",
        recordsProcessed,
        recordsFailed,
        finishedAt,
      },
    })

    // Update the connection's lastSyncedAt.
    await db.integrationConnection.update({
      where: { id: job.connectionId },
      data: { lastSyncedAt: finishedAt, lastSyncError: null, isSyncing: false },
    })

    await writeAudit({
      connectionId: job.connectionId,
      actor: "system",
      action: AuditActions.SYNC_COMPLETED,
      afterState: { jobId: job.id, recordsProcessed, recordsFailed },
    })
  } catch (e: any) {
    await handleSyncFailure(job, e)
  }
}

// ─── Handle sync failure with exponential backoff ──────────────────────────
async function handleSyncFailure(job: any, error: any): Promise<void> {
  const attemptCount = job.attemptCount + 1 // already incremented
  const errorMessage = error?.message || String(error)

  if (attemptCount >= MAX_ATTEMPTS) {
    // Abandon — too many retries.
    await failJob(job, `Failed after ${MAX_ATTEMPTS} attempts: ${errorMessage}`)
    return
  }

  // Exponential backoff: base * 2^(attempt-1), capped at MAX_BACKOFF_MS.
  const backoffMs = Math.min(BASE_BACKOFF_MS * Math.pow(2, attemptCount - 1), MAX_BACKOFF_MS)
  const nextRetryAt = new Date(Date.now() + backoffMs)

  await db.integrationSyncJob.update({
    where: { id: job.id },
    data: {
      status: "pending", // back to pending for the next sweep
      errorDetail: errorMessage,
      nextRetryAt,
      attemptCount, // already incremented
    },
  })

  // Update the connection with the error.
  await db.integrationConnection.update({
    where: { id: job.connectionId },
    data: { lastSyncError: errorMessage, isSyncing: false },
  })

  await writeAudit({
    connectionId: job.connectionId,
    actor: "system",
    action: AuditActions.SYNC_FAILED,
    afterState: { jobId: job.id, error: errorMessage, attempt: attemptCount, nextRetryAt: nextRetryAt.toISOString() },
  })
}

async function failJob(job: any, errorDetail: string): Promise<void> {
  await db.integrationSyncJob.update({
    where: { id: job.id },
    data: { status: "failed", errorDetail, finishedAt: new Date() },
  })
  await db.integrationConnection.update({
    where: { id: job.connectionId },
    data: { lastSyncError: errorDetail, isSyncing: false },
  })
  await writeAudit({
    connectionId: job.connectionId,
    actor: "system",
    action: AuditActions.SYNC_FAILED,
    afterState: { jobId: job.id, error: errorDetail },
  })
}

// ─── Trigger a manual sync ────────────────────────────────────────────────
export async function triggerSync(
  tenantId: string,
  connectionId: string,
  jobType: string = "fetch_delta",
): Promise<{ jobId: string; status: string; error?: string }> {
  const row = await db.integrationConnection.findFirst({ where: { id: connectionId, tenantId } })
  if (!row) return { jobId: "", status: "failed", error: "Connection not found" }
  if (row.status !== "connected") {
    return { jobId: "", status: "failed", error: `Connection status is "${row.status}" — must be "connected" to sync` }
  }
  if (row.isSyncing) {
    return { jobId: "", status: "failed", error: "A sync is already in progress" }
  }

  // Set isSyncing=true to prevent double-sync.
  await db.integrationConnection.update({
    where: { id: connectionId },
    data: { isSyncing: true },
  })

  const since = row.lastSyncedAt
  return enqueueSyncJob(tenantId, connectionId, jobType, since)
}
