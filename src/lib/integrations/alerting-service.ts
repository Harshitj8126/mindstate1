// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Alerting Service (Phase 4 Observability)
// ════════════════════════════════════════════════════════════════════════════
//
// Surface two classes of operational issues before they become a problem:
//
//   1. Consecutive sync failures — if a connection has 3+ failed sync jobs in
//      a row (counting only the most recent run per attempt chain), we open a
//      `consecutive_failures` alert so the owner knows the integration is
//      broken. The alert is deduplicated: only one pending alert per
//      connection is allowed at a time.
//
//   2. Stale connections — if `lastSyncedAt` is older than 3× the configured
//      sync frequency (or older than 24 hours when no frequency is set), we
//      open a `stale_connection` "nudge" alert reminding the owner to sync.
//
// The sync engine calls `checkAndAlertConsecutiveFailures` after every job
// failure, and `resolveAlert` after every job success. A scheduler tick calls
// `checkAndNudgeStaleConnections` once per tenant per hour.
//
// Every alert produces one analyticsEvent row so the analytics dashboard can
// chart alert volume per tenant over time.

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Config ───────────────────────────────────────────────────────────────
const CONSECUTIVE_FAILURE_THRESHOLD = 3
// Window of recent jobs to inspect for the consecutive-failure check.
// We look at the last N sync jobs (regardless of status) and count the
// leading prefix of "failed" rows from the most recent backwards.
const RECENT_JOBS_WINDOW = 5
// Default stale threshold when a connection has no configured sync frequency.
const DEFAULT_STALE_MS = 24 * 60 * 60 * 1000 // 24 hours
// Multiplier applied to the configured sync frequency to derive the stale
// threshold. 3× is the spec ("3x the configured sync frequency").
const STALE_FREQUENCY_MULTIPLIER = 3

// ─── Types ────────────────────────────────────────────────────────────────
export type AlertType = "consecutive_failures" | "stale_connection"
export type AlertStatus = "pending" | "acknowledged" | "resolved"

export interface AlertDetail {
  id: string
  connectionId: string
  tenantId: string
  alertType: AlertType
  failureCount: number
  message: string
  status: AlertStatus
  acknowledgedBy: string | null
  acknowledgedAt: string | null
  resolvedAt: string | null
  createdAt: string
}

function rowToDetail(row: any): AlertDetail {
  return {
    id: row.id,
    connectionId: row.connectionId,
    tenantId: row.tenantId,
    alertType: row.alertType as AlertType,
    failureCount: row.failureCount,
    message: row.message,
    status: row.status as AlertStatus,
    acknowledgedBy: row.acknowledgedBy ?? null,
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }
}

// ─── 1. Consecutive failure detection ────────────────────────────────────
// Called by the sync engine's `handleSyncFailure` after a job is moved to
// "failed" status. Looks at the last RECENT_JOBS_WINDOW jobs for the
// connection; if 3+ of the most recent are "failed", opens an alert.
//
// Deduplication: if there's already a pending OR acknowledged alert for this
// connection with alertType="consecutive_failures", we don't create a new
// one — we just update the failureCount + message. The point is to surface
// the problem, not to spam rows.
export async function checkAndAlertConsecutiveFailures(
  connectionId: string,
  tenantId: string,
): Promise<AlertDetail | null> {
  // Pull the most recent N jobs (regardless of status).
  const recentJobs = await db.integrationSyncJob.findMany({
    where: { connectionId },
    orderBy: { createdAt: "desc" },
    take: RECENT_JOBS_WINDOW,
    select: { status: true, errorDetail: true },
  })

  if (recentJobs.length === 0) return null

  // Count the leading prefix of "failed" jobs from the top.
  let consecutiveFailures = 0
  let lastError: string | null = null
  for (const job of recentJobs) {
    if (job.status === "failed") {
      consecutiveFailures++
      if (!lastError && job.errorDetail) lastError = job.errorDetail
    } else {
      break // any non-failed job breaks the streak
    }
  }

  if (consecutiveFailures < CONSECUTIVE_FAILURE_THRESHOLD) {
    return null
  }

  // Look for an existing open (pending OR acknowledged) alert of this type
  // for this connection. If one exists, update its failureCount + message.
  const existing = await db.integrationSyncAlert.findFirst({
    where: {
      connectionId,
      alertType: "consecutive_failures",
      status: { in: ["pending", "acknowledged"] },
    },
    orderBy: { createdAt: "desc" },
  })

  const message =
    `Connection has ${consecutiveFailures} consecutive sync failure${consecutiveFailures === 1 ? "" : "s"}.` +
    (lastError ? ` Most recent error: ${lastError}` : "")

  if (existing) {
    const updated = await db.integrationSyncAlert.update({
      where: { id: existing.id },
      data: { failureCount: consecutiveFailures, message },
    })
    await logEvent({
      tenantId,
      eventType: "integration_alert_consecutive_failures",
      properties: {
        connectionId,
        alertId: updated.id,
        failureCount: consecutiveFailures,
        deduplicated: true,
      },
    })
    return rowToDetail(updated)
  }

  // Create a new pending alert.
  const alert = await db.integrationSyncAlert.create({
    data: {
      connectionId,
      tenantId,
      alertType: "consecutive_failures",
      failureCount: consecutiveFailures,
      message,
      status: "pending",
    },
  })

  await logEvent({
    tenantId,
    eventType: "integration_alert_consecutive_failures",
    properties: {
      connectionId,
      alertId: alert.id,
      failureCount: consecutiveFailures,
      deduplicated: false,
    },
  })

  return rowToDetail(alert)
}

// ─── 2. Stale-connection nudges ───────────────────────────────────────────
// Called by a periodic scheduler (once per tenant per hour). Walks every
// connection in the tenant; for each, computes the stale threshold as:
//   • if syncFrequencyMinutes is set: 3 × syncFrequencyMinutes
//   • else: 24 hours (DEFAULT_STALE_MS)
// If `lastSyncedAt` is older than that threshold (or null), opens a
// `stale_connection` alert — again deduplicated per connection so we don't
// pile up rows on each tick.
export async function checkAndNudgeStaleConnections(
  tenantId: string,
): Promise<AlertDetail[]> {
  const connections = await db.integrationConnection.findMany({
    where: { tenantId, status: { not: "not_connected" } },
    select: {
      id: true,
      displayName: true,
      provider: true,
      syncFrequencyMinutes: true,
      lastSyncedAt: true,
    },
  })

  const now = Date.now()
  const nudged: AlertDetail[] = []

  for (const conn of connections) {
    const staleMs = conn.syncFrequencyMinutes
      ? conn.syncFrequencyMinutes * 60_000 * STALE_FREQUENCY_MULTIPLIER
      : DEFAULT_STALE_MS

    const lastMs = conn.lastSyncedAt ? conn.lastSyncedAt.getTime() : 0
    const ageMs = now - lastMs

    if (ageMs < staleMs) continue // fresh enough — skip

    // Dedup: skip if there's already an open stale_connection alert.
    const existing = await db.integrationSyncAlert.findFirst({
      where: {
        connectionId: conn.id,
        alertType: "stale_connection",
        status: { in: ["pending", "acknowledged"] },
      },
    })
    if (existing) continue

    const ageHours = lastMs > 0 ? Math.round(ageMs / (60 * 60 * 1000)) : null
    const message = lastMs === 0
      ? `Connection "${conn.displayName}" (${conn.provider}) has never been synced.`
      : `Connection "${conn.displayName}" (${conn.provider}) last synced ${ageHours}h ago — exceeds stale threshold of ${Math.round(staleMs / (60 * 60 * 1000))}h.`

    const alert = await db.integrationSyncAlert.create({
      data: {
        connectionId: conn.id,
        tenantId,
        alertType: "stale_connection",
        failureCount: 0,
        message,
        status: "pending",
      },
    })

    await logEvent({
      tenantId,
      eventType: "integration_alert_stale_connection",
      properties: {
        connectionId: conn.id,
        alertId: alert.id,
        ageHours,
        thresholdHours: Math.round(staleMs / (60 * 60 * 1000)),
      },
    })

    nudged.push(rowToDetail(alert))
  }

  return nudged
}

// ─── 3. List alerts (tenant-scoped) ──────────────────────────────────────
export async function listAlerts(
  tenantId: string,
  status?: AlertStatus,
): Promise<AlertDetail[]> {
  const rows = await db.integrationSyncAlert.findMany({
    where: status ? { tenantId, status } : { tenantId },
    orderBy: { createdAt: "desc" },
    take: 200,
  })
  return rows.map(rowToDetail)
}

// ─── 4. Acknowledge an alert (owner says "I've seen it") ──────────────────
export async function acknowledgeAlert(
  tenantId: string,
  alertId: string,
  userId: string,
): Promise<{ ok: boolean; error?: string }> {
  const alert = await db.integrationSyncAlert.findFirst({
    where: { id: alertId, tenantId },
  })
  if (!alert) return { ok: false, error: "Alert not found" }
  if (alert.status === "resolved") {
    return { ok: false, error: "Alert is already resolved" }
  }
  await db.integrationSyncAlert.update({
    where: { id: alertId },
    data: {
      status: "acknowledged",
      acknowledgedBy: userId,
      acknowledgedAt: new Date(),
    },
  })
  return { ok: true }
}

// ─── 5. Resolve an alert ─────────────────────────────────────────────────
// Called automatically by the sync engine when a sync succeeds (clearing
// any open consecutive_failures alert for the connection), OR manually by
// an admin action. Resolving an already-resolved alert is a no-op.
export async function resolveAlert(
  tenantId: string,
  alertId: string,
): Promise<{ ok: boolean; error?: string }> {
  const alert = await db.integrationSyncAlert.findFirst({
    where: { id: alertId, tenantId },
  })
  if (!alert) return { ok: false, error: "Alert not found" }
  if (alert.status === "resolved") return { ok: true } // idempotent

  await db.integrationSyncAlert.update({
    where: { id: alertId },
    data: { status: "resolved", resolvedAt: new Date() },
  })
  return { ok: true }
}

// ─── Convenience: resolve all open alerts for a connection ────────────────
// The sync engine calls this after a successful sync — every open
// `consecutive_failures` alert for the connection is closed because the
// streak is broken. Stale_connection alerts are also closed: a successful
// sync means the data is fresh again.
export async function resolveAlertsForConnection(
  tenantId: string,
  connectionId: string,
): Promise<{ resolved: number }> {
  const result = await db.integrationSyncAlert.updateMany({
    where: {
      tenantId,
      connectionId,
      status: { in: ["pending", "acknowledged"] },
    },
    data: { status: "resolved", resolvedAt: new Date() },
  })
  return { resolved: result.count }
}
