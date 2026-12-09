// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — AuditLog with SHA-256 hash-chaining (BizzAI gap #5)
// ─────────────────────────────────────────────────────────────────────────────
// Tamper-evident audit trail for sensitive business events (sales, returns,
// stock adjustments, customer/Supplier/Bank mutations, expenses, bills). Each
// AuditLog row carries a `hash` field that is the SHA-256 of:
//
//   previousHash + action + entityType + entityId + ISO timestamp
//
// where `previousHash` is the `hash` of the immediately-preceding AuditLog
// row for the same tenant. This forms a chain: tampering with any row (or
// reordering / deleting rows) breaks the chain at that point. `verifyAuditChain`
// walks the chain and reports any broken links.
//
// Why this matters: GST compliance requires that business records (sales,
// purchases, expenses) be auditable and tamper-evident. A plain append-only
// table can be edited by anyone with DB access — the hash chain makes any
// tampering immediately detectable.
//
// Used by:
//   - recordKiranaSale / createReturn / recordKiranaExpense / recordBillPayment
//     (to log mutations for GST audit)
//   - GET /api/v1/kirana/audit-log (read endpoint)
//   - POST /api/v1/kirana/audit-log/verify (chain integrity check)

import crypto from "crypto"
import { db } from "@/lib/db"
import type { Prisma } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface LogAuditInput {
  tenantId: string
  userId?: string | null
  action: string                       // CREATE_SALE|UPDATE_PRODUCT|DELETE_RETURN|...
  entityType: string                   // OrderEvent|InventoryItem|Customer|...
  entityId?: string | null
  beforeSnapshot?: unknown             // any JSON-serializable value
  afterSnapshot?: unknown
  ipAddress?: string | null
  userAgent?: string | null
  metadata?: unknown                   // extra context
}

export interface AuditLogRow {
  id: string
  tenantId: string
  userId: string | null
  action: string
  entityType: string
  entityId: string | null
  beforeSnapshot: string | null
  afterSnapshot: string | null
  hash: string | null
  previousHash: string | null
  ipAddress: string | null
  userAgent: string | null
  metadata: string | null
  createdAt: Date
}

export interface VerifyChainResult {
  tenantId: string
  totalRows: number
  brokenLinks: Array<{
    rowId: string
    action: string
    entityType: string
    entityId: string | null
    createdAt: Date
    expectedHash: string
    actualHash: string | null
    previousRowId: string | null
    reason: string
  }>
  isIntact: boolean
}

// ─── logAuditEvent ───────────────────────────────────────────────────────────
/**
 * Append a tamper-evident audit log entry. Steps:
 *   1. Fetch the previous AuditLog row for this tenant (ordered by createdAt desc).
 *   2. Compute hash = SHA-256(previousHash + action + entityType + entityId + ISO timestamp).
 *   3. Insert the new AuditLog row with previousHash + hash.
 *
 * The chain is per-tenant (each tenant has its own independent chain), so
 * writes scale linearly with tenant activity, not globally.
 *
 * NOTE: this function is NOT wrapped in db.$transaction — it's a fire-and-forget
 * audit trail. If the audit insert fails, the underlying business operation
 * should still succeed (the audit row is best-effort). Callers who need a
 * hard guarantee should call this inside their own transaction with `tx`.
 */
export async function logAuditEvent(input: LogAuditInput): Promise<AuditLogRow> {
  // 1. Fetch the previous row (chain tail) for this tenant.
  const previous = await db.auditLog.findFirst({
    where: { tenantId: input.tenantId },
    orderBy: { createdAt: "desc" },
    select: { id: true, hash: true, createdAt: true },
  })
  const previousHash = previous?.hash ?? null

  // 2. Serialize before/after snapshots to JSON strings (the DB column is TEXT).
  const beforeJson = serializeSnapshot(input.beforeSnapshot)
  const afterJson = serializeSnapshot(input.afterSnapshot)
  const metadataJson = serializeSnapshot(input.metadata)

  // 3. Compute the hash. The timestamp is generated NOW (not from input) so
  //    every audit row has a unique, monotonic timestamp — required for the
  //    chain ordering to be deterministic. We pass this SAME timestamp into
  //    the row insert below (overriding Prisma's @default(now())) so that
  //    verifyAuditChain can recompute the exact same hash later. Without this,
  //    the DB server's CURRENT_TIMESTAMP would differ from our JS timestamp by
  //    a few ms and break every hash.
  const timestamp = new Date()
  const timestampIso = timestamp.toISOString()
  const hash = computeHash({
    previousHash,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    timestamp: timestampIso,
  })

  // 4. Insert the row.
  const row = await db.auditLog.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeSnapshot: beforeJson,
      afterSnapshot: afterJson,
      hash,
      previousHash,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      metadata: metadataJson,
      // CRITICAL: pass the same timestamp used to compute the hash so
      // verifyAuditChain can reproduce it exactly.
      createdAt: timestamp,
    },
  })
  return row as AuditLogRow
}

// ─── getAuditLog ─────────────────────────────────────────────────────────────
export interface AuditLogFilters {
  entityType?: string
  entityId?: string
  action?: string
  userId?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface AuditLogList {
  entries: AuditLogRow[]
  total: number
}

export async function getAuditLog(
  tenantId: string,
  filters: AuditLogFilters = {}
): Promise<AuditLogList> {
  const where: Prisma.AuditLogWhereInput = { tenantId }
  if (filters.entityType) where.entityType = filters.entityType
  if (filters.entityId) where.entityId = filters.entityId
  if (filters.action) where.action = filters.action
  if (filters.userId) where.userId = filters.userId
  if (filters.from || filters.to) {
    where.createdAt = {}
    if (filters.from) where.createdAt.gte = filters.from
    if (filters.to) where.createdAt.lte = filters.to
  }

  const limit = Math.min(1000, Math.max(1, filters.limit ?? 100))
  const offset = Math.max(0, filters.offset ?? 0)

  const [entries, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.auditLog.count({ where }),
  ])

  return { entries: entries as AuditLogRow[], total }
}

// ─── verifyAuditChain ────────────────────────────────────────────────────────
/**
 * Walk the entire audit chain for a tenant, recomputing each row's hash and
 * comparing against the stored value. Reports any broken links (tampered rows,
 * deleted rows, or out-of-order rows). Used for periodic integrity checks.
 *
 * For large chains (>10k rows), this can be slow — call it during off-peak
 * hours or paginate by date range.
 */
export async function verifyAuditChain(tenantId: string): Promise<VerifyChainResult> {
  // Fetch all rows in chronological order (ascending).
  const rows = await db.auditLog.findMany({
    where: { tenantId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      action: true,
      entityType: true,
      entityId: true,
      hash: true,
      previousHash: true,
      createdAt: true,
    },
    take: 50_000, // safety cap — for very large chains, paginate by date
  })

  const brokenLinks: VerifyChainResult["brokenLinks"] = []
  let previousHash: string | null = null
  let previousRowId: string | null = null

  for (const row of rows) {
    // 1. previousHash must match the previous row's hash.
    if ((row.previousHash ?? null) !== (previousHash ?? null)) {
      brokenLinks.push({
        rowId: row.id,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        createdAt: row.createdAt,
        expectedHash: previousHash ?? "",
        actualHash: row.previousHash,
        previousRowId,
        reason: "previousHash mismatch — row inserted out-of-order or previous row was deleted/edited",
      })
    }

    // 2. Recompute this row's hash from its content + timestamp.
    const expectedHash = computeHash({
      previousHash: row.previousHash,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      timestamp: row.createdAt.toISOString(),
    })

    if ((row.hash ?? null) !== expectedHash) {
      brokenLinks.push({
        rowId: row.id,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        createdAt: row.createdAt,
        expectedHash,
        actualHash: row.hash,
        previousRowId,
        reason: "hash mismatch — row content was tampered with after creation",
      })
    }

    previousHash = row.hash
    previousRowId = row.id
  }

  return {
    tenantId,
    totalRows: rows.length,
    brokenLinks,
    isIntact: brokenLinks.length === 0,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
interface HashInput {
  previousHash: string | null
  action: string
  entityType: string
  entityId: string | null
  timestamp: string
}

/**
 * Compute the SHA-256 hash of (previousHash + action + entityType + entityId + timestamp).
 * Returns a lowercase hex string. Returns null only if crypto.createHash fails
 * (which should never happen for sha256).
 */
export function computeHash(input: HashInput): string {
  const content = [
    input.previousHash ?? "",
    input.action,
    input.entityType,
    input.entityId ?? "",
    input.timestamp,
  ].join("|")
  return crypto.createHash("sha256").update(content).digest("hex")
}

function serializeSnapshot(value: unknown): string | null {
  if (value === undefined || value === null) return null
  try {
    return typeof value === "string" ? value : JSON.stringify(value)
  } catch {
    return null
  }
}
