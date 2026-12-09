// ─────────────────────────────────────────────────────────────────────────────
// real-estate-audit-log.ts — RE CRM entity-level audit log
// ─────────────────────────────────────────────────────────────────────────────
// Lightweight audit trail for RE CRM mutations (CrmLead, CrmBooking,
// CrmCommissionAccrual, CrmProject, CrmBroker, CrmReraQuarterlyUpdate, ...).
//
// Each row records the actor (userId | "system" | "ai_agent" | "api"),
// the action verb (create|update|delete|status_change|approve|pay|generate|send),
// the entity type+id, and the before/after JSON snapshots. Snapshots are
// serialised defensively (handles undefined + circular refs by stripping
// them) so a single bad actor object never breaks the audit chain.
//
// Unlike kirana-audit-log.ts which hash-chains rows for tamper-evidence, this
// module is intentionally simple: the RE CRM is multi-user and the audit
// trail is consulted by humans reviewing mutations, not by automated
// integrity checks. If tamper-evidence is needed in future, a hash field
// can be added to the CrmAuditLog schema without changing call sites.
//
// Used by:
//   - GET  /api/v1/crm/audit-log
//   - real-estate-rera.ts (submitQuarterlyUpdate)
//   - real-estate-crm.ts (any future mutation that wants auditing)
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import type { CrmAuditLog, Prisma } from "@prisma/client"

// ─── logCrmAudit ────────────────────────────────────────────────────────────
/**
 * Append an audit log entry. Best-effort — never throws; if the DB insert
 * fails (e.g. row-too-big, transient error), the underlying business
 * operation should still succeed. Returns the created row on success, or
 * null on failure.
 *
 * @param tenantId   — required tenant scope
 * @param action     — verb: create|update|delete|status_change|approve|pay|generate|send|submit|verify|resolve|complete
 * @param entityType — e.g. "CrmLead" | "CrmBooking" | "CrmCommissionAccrual"
 * @param entityId   — the row's id
 * @param before     — JSON-serialisable snapshot of the row BEFORE the mutation
 * @param after      — JSON-serialisable snapshot of the row AFTER the mutation
 * @param actorId    — userId (or null for system-initiated actions)
 * @param actorType  — user|system|ai_agent|api (default: "user")
 */
export async function logCrmAudit(
  tenantId: string,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
  actorId?: string,
  actorType: string = "user",
): Promise<CrmAuditLog | null> {
  try {
    const row = await db.crmAuditLog.create({
      data: {
        tenantId,
        actorId: actorId ?? null,
        actorType,
        action,
        entityType,
        entityId,
        before: safeJson(before),
        after: safeJson(after),
      },
    })
    return row
  } catch (err) {
    // Audit-log writes must NEVER break the business operation.
    // Log + swallow.
    console.error("[crm-audit] failed to write audit log:", err)
    return null
  }
}

// ─── getCrmAuditLog ─────────────────────────────────────────────────────────
export interface AuditLogFilters {
  entityType?: string
  entityId?: string
  action?: string
  actorId?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface AuditLogList {
  entries: CrmAuditLog[]
  total: number
}

/**
 * Paginated query for CrmAuditLog rows. Supports filtering by entity type,
 * entity id, action, actor, and a date range. Default limit=50, max 500.
 */
export async function getCrmAuditLog(
  tenantId: string,
  filters: AuditLogFilters = {},
): Promise<AuditLogList> {
  const where: Prisma.CrmAuditLogWhereInput = { tenantId }
  if (filters.entityType) where.entityType = filters.entityType
  if (filters.entityId) where.entityId = filters.entityId
  if (filters.action) where.action = filters.action
  if (filters.actorId) where.actorId = filters.actorId
  if (filters.from || filters.to) {
    where.createdAt = {}
    if (filters.from) where.createdAt.gte = filters.from
    if (filters.to) where.createdAt.lte = filters.to
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [entries, total] = await Promise.all([
    db.crmAuditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.crmAuditLog.count({ where }),
  ])

  return { entries, total }
}

// ─── Helpers ────────────────────────────────────────────────────────────────
/**
 * Defensive JSON serializer:
 *   1. Returns null for undefined/null (DB column is nullable)
 *   2. Replaces undefined values with null during stringify (so the JSON
 *      is valid — undefined isn't a valid JSON value)
 *   3. Falls back to a circular-reference-safe replacer if the first
 *      attempt throws (e.g. if the object has a back-reference to itself)
 *   4. If even that fails, returns "[Unserializable]" so the audit row
 *      is still written (we never break the business operation).
 */
function safeJson(value: unknown): string | null {
  if (value === undefined || value === null) return null
  try {
    return JSON.stringify(value, (_k, v) => (v === undefined ? null : v))
  } catch {
    try {
      const seen = new WeakSet()
      return JSON.stringify(value, (_k, v) => {
        if (typeof v === "object" && v !== null) {
          if (seen.has(v)) return "[Circular]"
          seen.add(v)
        }
        return v === undefined ? null : v
      })
    } catch {
      return "[Unserializable]"
    }
  }
}
