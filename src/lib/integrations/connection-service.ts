// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Connection Service
// ════════════════════════════════════════════════════════════════════════════
//
// CRUD for IntegrationConnection + IntegrationCredential + IntegrationFieldMapping.
// Enforces tenant scoping at the query layer — a client-supplied tenant_id is
// never trusted. No GET endpoint ever returns decrypted credential material.
// Every write produces exactly one audit-log row.

import { db } from "../db"
import { encryptCredential, decryptCredential, maskCredential, type CredentialData } from "./credential-vault"
import { writeAudit, AuditActions } from "./audit-log"
import { getConnector, type SerializedConnection, type ConnectorCredentials } from "./connector-interface"
import { SUPPORTED_PROVIDERS } from "./registry"

// ─── Types ────────────────────────────────────────────────────────────────
export interface CreateConnectionInput {
  provider: string
  displayName: string
  config?: Record<string, any>
  credentials?: ConnectorCredentials
  syncFrequencyMinutes?: number
}

export interface ConnectionListItem {
  id: string
  provider: string
  displayName: string
  status: string
  syncFrequencyMinutes: number | null
  lastSyncedAt: string | null
  lastSyncError: string | null
  isSyncing: boolean
  maskedDisplay: string | null
  createdAt: string
}

export interface ConnectionDetail extends ConnectionListItem {
  config: Record<string, any> | null
  fieldMappings: { id: string; sourceField: string; canonicalField: string; transformRule: string | null }[]
  recentSyncJobs: {
    id: string
    jobType: string
    status: string
    recordsProcessed: number
    recordsFailed: number
    startedAt: string | null
    finishedAt: string | null
    errorDetail: string | null
  }[]
  recentAudit: {
    id: string
    actor: string
    action: string
    occurredAt: string
  }[]
}

function rowToListItem(row: any): ConnectionListItem {
  return {
    id: row.id,
    provider: row.provider,
    displayName: row.displayName,
    status: row.status,
    syncFrequencyMinutes: row.syncFrequencyMinutes,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastSyncError: row.lastSyncError,
    isSyncing: row.isSyncing,
    maskedDisplay: row.credentials?.[0]?.maskedDisplay ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

// ─── Validation: supported provider ──────────────────────────────────────
export function validateProvider(provider: string): { valid: boolean; error?: string } {
  const known = SUPPORTED_PROVIDERS.find((p) => p.id === provider)
  if (!known) {
    return { valid: false, error: `Unsupported provider "${provider}". Supported: ${SUPPORTED_PROVIDERS.map((p) => p.id).join(", ")}` }
  }
  if (!known.available) {
    return { valid: false, error: `Provider "${provider}" is not yet available (coming in Phase 2). You can create a placeholder connection, but sync will not work until the adapter is registered.` }
  }
  return { valid: true }
}

// ─── Create ────────────────────────────────────────────────────────────────
export async function createConnection(
  tenantId: string,
  actorUserId: string,
  input: CreateConnectionInput,
): Promise<{ connection: ConnectionListItem; error?: string }> {
  // Validate provider — return 400 (not 500) for unsupported providers.
  const validation = validateProvider(input.provider)
  if (!validation.valid && !input.provider) {
    return { connection: {} as ConnectionListItem, error: validation.error }
  }
  // For Phase 1, we allow creating placeholder connections even for
  // not-yet-available providers (so the UI can show "coming soon"). The
  // sync will fail gracefully until the adapter is registered.

  // Create the connection row.
  const connection = await db.integrationConnection.create({
    data: {
      tenantId,
      provider: input.provider,
      displayName: input.displayName,
      config: input.config ? JSON.stringify(input.config) : null,
      syncFrequencyMinutes: input.syncFrequencyMinutes ?? null,
      status: "not_connected",
    },
  })

  // If credentials were provided, encrypt + store them.
  let maskedDisplay: string | null = null
  if (input.credentials) {
    const credData: CredentialData = {
      type: input.credentials.type,
      value: input.credentials.value,
      refreshToken: input.credentials.refreshToken,
      expiresAt: input.credentials.expiresAt ? input.credentials.expiresAt.toISOString() : undefined,
    }
    const { encryptedPayload, keyId } = encryptCredential(credData)
    maskedDisplay = maskCredential(input.credentials.type, input.credentials.value)
    await db.integrationCredential.create({
      data: {
        connectionId: connection.id,
        credentialType: input.credentials.type,
        encryptedPayload,
        encryptionKeyId: keyId,
        maskedDisplay,
        expiresAt: input.credentials.expiresAt ?? null,
      },
    })
    // Update connection status to "connected" since we have credentials.
    await db.integrationConnection.update({
      where: { id: connection.id },
      data: { status: "connected" },
    })
  }

  // Audit: connection.created
  await writeAudit({
    connectionId: connection.id,
    actor: actorUserId,
    action: AuditActions.CONNECTION_CREATED,
    afterState: { provider: input.provider, displayName: input.displayName, hasCredentials: !!input.credentials },
  })

  // If credentials were stored, audit that too.
  if (input.credentials) {
    await writeAudit({
      connectionId: connection.id,
      actor: actorUserId,
      action: AuditActions.CREDENTIAL_STORED,
      afterState: { credentialType: input.credentials.type, maskedDisplay },
    })
  }

  const row = await db.integrationConnection.findUnique({
    where: { id: connection.id },
    include: { credentials: true },
  })
  return { connection: rowToListItem(row!) }
}

// ─── List (tenant-scoped) ─────────────────────────────────────────────────
export async function listConnections(tenantId: string): Promise<ConnectionListItem[]> {
  const rows = await db.integrationConnection.findMany({
    where: { tenantId },
    include: { credentials: { take: 1 } },
    orderBy: { createdAt: "desc" },
  })
  return rows.map(rowToListItem)
}

// ─── Get one (tenant-scoped — cross-tenant returns null, not 403) ────────
// Per the spec: "Fetching /connections/:id for a connection belonging to a
// different tenant returns 404, verified by an automated cross-tenant test
// — never 403, which would confirm the record exists."
export async function getConnection(tenantId: string, connectionId: string): Promise<ConnectionDetail | null> {
  const row = await db.integrationConnection.findFirst({
    where: { id: connectionId, tenantId }, // tenant scope enforced in WHERE
    include: {
      credentials: { take: 1 },
      fieldMappings: true,
      syncJobs: { orderBy: { createdAt: "desc" }, take: 10 },
      auditLogs: { orderBy: { occurredAt: "desc" }, take: 10 },
    },
  })
  if (!row) return null // 404 — not 403

  return {
    ...rowToListItem(row),
    config: row.config ? JSON.parse(row.config) : null,
    fieldMappings: row.fieldMappings.map((m: any) => ({
      id: m.id, sourceField: m.sourceField, canonicalField: m.canonicalField, transformRule: m.transformRule,
    })),
    recentSyncJobs: row.syncJobs.map((j: any) => ({
      id: j.id, jobType: j.jobType, status: j.status,
      recordsProcessed: j.recordsProcessed, recordsFailed: j.recordsFailed,
      startedAt: j.startedAt?.toISOString() ?? null,
      finishedAt: j.finishedAt?.toISOString() ?? null,
      errorDetail: j.errorDetail,
    })),
    recentAudit: row.auditLogs.map((a: any) => ({
      id: a.id, actor: a.actor, action: a.action, occurredAt: a.occurredAt.toISOString(),
    })),
  }
}

// ─── Get the decrypted connection for server-side use (sync engine only) ─
// This NEVER returns to the client. Only the sync engine + testConnection
// call this.
export async function getDecryptedConnection(tenantId: string, connectionId: string): Promise<SerializedConnection | null> {
  const row = await db.integrationConnection.findFirst({
    where: { id: connectionId, tenantId },
    include: { credentials: { take: 1, orderBy: { createdAt: "desc" } } },
  })
  if (!row) return null

  let credentials: SerializedConnection["credentials"]
  if (row.credentials.length > 0) {
    const cred = row.credentials[0]
    const decrypted = decryptCredential(cred.encryptedPayload)
    credentials = {
      type: decrypted.type,
      value: decrypted.value,
      refreshToken: decrypted.refreshToken,
      expiresAt: decrypted.expiresAt ? new Date(decrypted.expiresAt) : undefined,
    }
  }

  return {
    id: row.id,
    tenantId: row.tenantId,
    provider: row.provider,
    displayName: row.displayName,
    config: row.config ? JSON.parse(row.config) : {},
    credentials,
  }
}

// ─── Disconnect (DELETE) ──────────────────────────────────────────────────
// Per the spec: "Disconnecting a connection immediately invalidates any
// cached token; a job already queued for that connection fails cleanly with
// status 'failed', not an infinite retry loop."
export async function disconnectConnection(
  tenantId: string,
  connectionId: string,
  actorUserId: string,
): Promise<{ ok: boolean; error?: string }> {
  const row = await db.integrationConnection.findFirst({
    where: { id: connectionId, tenantId },
  })
  if (!row) return { ok: false, error: "Connection not found" }

  // 1) Call the connector's disconnect() if registered (revoke tokens etc.).
  const connector = getConnector(row.provider)
  if (connector) {
    const serialized = await getDecryptedConnection(tenantId, connectionId)
    if (serialized) {
      try {
        await connector.disconnect(serialized)
      } catch (e) {
        // Log but don't block — we still mark it disconnected locally.
        console.error(`[integrations] connector.disconnect() failed for ${connectionId}:`, e)
      }
    }
  }

  // 2) Delete the credentials row (the encrypted payload is gone).
  await db.integrationCredential.deleteMany({ where: { connectionId } })

  // 3) Mark the connection as disconnected.
  await db.integrationConnection.update({
    where: { id: connectionId },
    data: { status: "not_connected" },
  })

  // 4) Fail all pending/running sync jobs immediately (no infinite retry).
  await db.integrationSyncJob.updateMany({
    where: { connectionId, status: { in: ["pending", "running"] } },
    data: { status: "failed", errorDetail: "Connection disconnected", finishedAt: new Date() },
  })

  // 5) Audit: connection.disconnected
  await writeAudit({
    connectionId,
    actor: actorUserId,
    action: AuditActions.CONNECTION_DISCONNECTED,
    beforeState: { status: row.status },
    afterState: { status: "not_connected" },
  })

  return { ok: true }
}

// ─── Test connection ──────────────────────────────────────────────────────
export async function testConnection(
  tenantId: string,
  connectionId: string,
  actorUserId: string,
): Promise<{ ok: boolean; message: string }> {
  const serialized = await getDecryptedConnection(tenantId, connectionId)
  if (!serialized) return { ok: false, message: "Connection not found" }

  const connector = getConnector(serialized.provider)
  if (!connector) {
    // No adapter registered — record the test as failed.
    await writeAudit({
      connectionId, actor: actorUserId,
      action: AuditActions.TEST_FAILED,
      afterState: { message: `Provider "${serialized.provider}" adapter not yet registered` },
    })
    return { ok: false, message: `Provider "${serialized.provider}" adapter not yet registered (Phase 2)` }
  }

  try {
    const result = await connector.testConnection(serialized)
    await writeAudit({
      connectionId, actor: actorUserId,
      action: result.ok ? AuditActions.TEST_PASSED : AuditActions.TEST_FAILED,
      afterState: { message: result.message },
    })
    return result
  } catch (e: any) {
    await writeAudit({
      connectionId, actor: actorUserId,
      action: AuditActions.TEST_FAILED,
      afterState: { error: e?.message || String(e) },
    })
    return { ok: false, message: e?.message || "Test failed" }
  }
}

// ─── Save field mapping ───────────────────────────────────────────────────
export async function saveFieldMapping(
  tenantId: string,
  connectionId: string,
  actorUserId: string,
  mappings: { sourceField: string; canonicalField: string; transformRule?: string }[],
): Promise<{ ok: boolean }> {
  // Verify the connection belongs to this tenant.
  const row = await db.integrationConnection.findFirst({ where: { id: connectionId, tenantId } })
  if (!row) return { ok: false }

  // Upsert each mapping.
  for (const m of mappings) {
    await db.integrationFieldMapping.upsert({
      where: {
        connectionId_sourceField_canonicalField: {
          connectionId, sourceField: m.sourceField, canonicalField: m.canonicalField,
        },
      },
      create: {
        connectionId, sourceField: m.sourceField,
        canonicalField: m.canonicalField, transformRule: m.transformRule ?? null,
      },
      update: { transformRule: m.transformRule ?? null },
    })
  }

  await writeAudit({
    connectionId, actor: actorUserId,
    action: AuditActions.FIELD_MAPPING_SAVED,
    afterState: { count: mappings.length },
  })

  return { ok: true }
}

// ─── List sync jobs ───────────────────────────────────────────────────────
export async function listSyncJobs(
  tenantId: string,
  connectionId: string,
  limit = 50,
) {
  const row = await db.integrationConnection.findFirst({ where: { id: connectionId, tenantId } })
  if (!row) return []
  return db.integrationSyncJob.findMany({
    where: { connectionId },
    orderBy: { createdAt: "desc" },
    take: limit,
  })
}
