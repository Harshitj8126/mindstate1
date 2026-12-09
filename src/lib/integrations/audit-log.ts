// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Audit Log
// ════════════════════════════════════════════════════════════════════════════
//
// Every write to a connection, a credential, or a sync job produces exactly
// one row here. No exceptions, including fully automated syncs.
// The table is append-only — no UPDATE or DELETE.

import { db } from "../db"

export interface AuditEntry {
  connectionId: string
  actor: string // userId | "system" | "webhook:<source>"
  action: string // "connection.created" | "connection.disconnected" | "credential.stored" | "sync.started" | ...
  beforeState?: Record<string, any>
  afterState?: Record<string, any>
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await db.integrationAuditLog.create({
      data: {
        connectionId: entry.connectionId,
        actor: entry.actor,
        action: entry.action,
        beforeState: entry.beforeState ? JSON.stringify(entry.beforeState) : null,
        afterState: entry.afterState ? JSON.stringify(entry.afterState) : null,
      },
    })
  } catch (e) {
    // Audit log failure should NOT break the main operation — log + continue.
    console.error("[integrations-audit] failed to write audit log:", e)
  }
}

// ─── Convenience action constants ──────────────────────────────────────────
export const AuditActions = {
  CONNECTION_CREATED: "connection.created",
  CONNECTION_DISCONNECTED: "connection.disconnected",
  CONNECTION_UPDATED: "connection.updated",
  CREDENTIAL_STORED: "credential.stored",
  CREDENTIAL_ROTATED: "credential.rotated",
  FIELD_MAPPING_SAVED: "field_mapping.saved",
  SYNC_STARTED: "sync.started",
  SYNC_COMPLETED: "sync.completed",
  SYNC_FAILED: "sync.failed",
  SYNC_ABANDONED: "sync.abandoned",
  TEST_PASSED: "test.passed",
  TEST_FAILED: "test.failed",
} as const

export async function listAuditLog(connectionId: string, limit = 50) {
  return db.integrationAuditLog.findMany({
    where: { connectionId },
    orderBy: { occurredAt: "desc" },
    take: limit,
  })
}
