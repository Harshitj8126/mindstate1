// src/lib/grievance-service.ts
//
// ASSET marketplace grievance service — Phase 4.
//
// Implements the consumer grievance lifecycle mandated by the Consumer
// Protection (E-Commerce) Rules 2020:
//   - Acknowledgement SLA:  48 hours from filing
//   - Resolution SLA:       30 days from filing
//   - Auto-escalate:        24h unacknowledged OR 25d unresolved
//   - SLA-breach flags:     slaBreachAcknowledged at 48h,
//                          slaBreachResolved at 30d
//
// Lifecycle:  open → acknowledged → in_progress → resolved | rejected
//                  └→ escalated (auto at 24h unack or 25d unresolved)
//
// Filed by consumers via the storefront / mobile app (consumerId may be null
// for anonymous complaints — consumerName + consumerPhone + consumerEmail
// identify the filer). The merchant (tenant admin) acknowledges + resolves
// via the merchant API. The platform admin can view all grievances across
// all tenants via the admin API. AI triage (ai-grievance-triage-service)
// runs automatically on filing and stores its result in aiTriageResult.
//
// All timestamps are server UTC. The cron jobs (autoEscalateGrievances +
// updateSlaBreachFlags) should be scheduled every 15-30 minutes.

import { db } from "@/lib/db"

// ─── SLA constants (Consumer Protection (E-Commerce) Rules 2020) ───────────
export const ACK_SLA_HOURS = 48
export const RESOLUTION_SLA_DAYS = 30
// Auto-escalation thresholds (slightly tighter than breach so escalation
// fires before the breach flag flips — gives the merchant a final chance).
export const AUTO_ESCALATE_UNACK_HOURS = 24
export const AUTO_ESCALATE_UNRESOLVED_DAYS = 25

const MS_PER_HOUR = 60 * 60 * 1000
const MS_PER_DAY = 24 * MS_PER_HOUR

// ─── Types ─────────────────────────────────────────────────────────────────

export type GrievanceCategory =
  | "product_quality"
  | "delivery_delay"
  | "wrong_item"
  | "refund_delay"
  | "payment_issue"
  | "staff_behavior"
  | "false_advertising"
  | "other"

export type GrievanceStatus =
  | "open"
  | "acknowledged"
  | "in_progress"
  | "resolved"
  | "rejected"
  | "escalated"

export interface FileGrievanceParams {
  tenantId: string
  consumerId?: string
  consumerName: string
  consumerPhone: string
  consumerEmail?: string
  orderId?: string
  category: string
  description: string
  attachmentUrls?: string[]
}

export interface GrievanceFilters {
  status?: GrievanceStatus
  category?: string
  slaBreach?: "acknowledged" | "resolved" | "any"
  orderId?: string
  consumerId?: string
  createdAfter?: Date
  createdBefore?: Date
}

export interface GrievancePagination {
  take?: number
  skip?: number
}

export interface SlaStatus {
  acknowledgedWithinSla: boolean
  resolvedWithinSla: boolean
  timeToAcknowledgeHours: number | null
  timeToResolveDays: number | null
  ackBreachInHours: number // hours until ack breach (negative if breached)
  resolveBreachInDays: number // days until resolve breach (negative if breached)
}

export interface SlaDashboard {
  counts: {
    open: number
    acknowledged: number
    inProgress: number
    resolved: number
    rejected: number
    escalated: number
    slaBreaches: number
    total: number
  }
  avgAckHours: number | null
  avgResolveDays: number | null
}

export interface PlatformSlaRow extends SlaDashboard {
  tenantId: string
  tenantName: string
  slaCompliancePct: number // 100 * (resolved within SLA) / (resolved total)
}

// ─── fileGrievance ─────────────────────────────────────────────────────────
// Creates a new Grievance record. Public-facing — consumerId is optional
// (the consumer may not be a logged-in app user). Validates the tenant
// exists. The AI triage is NOT triggered here — call triageGrievance()
// separately (so a slow AI call can't block the filing response).
export async function fileGrievance(params: FileGrievanceParams) {
  // Validate the tenant exists — fail fast with a clear error.
  const tenant = await db.tenant.findUnique({
    where: { id: params.tenantId },
    select: { id: true },
  })
  if (!tenant) throw new Error(`Tenant ${params.tenantId} not found`)

  return db.grievance.create({
    data: {
      tenantId: params.tenantId,
      consumerId: params.consumerId ?? null,
      consumerName: params.consumerName,
      consumerPhone: params.consumerPhone,
      consumerEmail: params.consumerEmail ?? null,
      orderId: params.orderId ?? null,
      category: params.category,
      description: params.description,
      attachmentUrls: params.attachmentUrls
        ? JSON.stringify(params.attachmentUrls)
        : null,
      status: "open",
    },
  })
}

// ─── listGrievances (merchant view) ────────────────────────────────────────
// Returns grievances for a single tenant with filters + pagination.
// Includes the total count for paginated UIs.
export async function listGrievances(
  tenantId: string,
  filters: GrievanceFilters = {},
  pagination: GrievancePagination = {},
) {
  const where: any = buildWhere(filters)
  where.tenantId = tenantId
  const take = pagination.take ?? 50
  const skip = pagination.skip ?? 0
  const [items, total] = await Promise.all([
    db.grievance.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    db.grievance.count({ where }),
  ])
  return { items, total }
}

// ─── listAllGrievances (admin view across all tenants) ─────────────────────
// Returns grievances across all tenants with filters + pagination. Includes
// tenant name for display in the admin dashboard.
export async function listAllGrievances(
  filters: GrievanceFilters = {},
  pagination: GrievancePagination = {},
) {
  const where: any = buildWhere(filters)
  const take = pagination.take ?? 50
  const skip = pagination.skip ?? 0
  const [items, total] = await Promise.all([
    db.grievance.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: { tenant: { select: { id: true, name: true } } },
    }),
    db.grievance.count({ where }),
  ])
  return { items, total }
}

function buildWhere(filters: GrievanceFilters): any {
  const where: any = {}
  if (filters.status) where.status = filters.status
  if (filters.category) where.category = filters.category
  if (filters.orderId) where.orderId = filters.orderId
  if (filters.consumerId) where.consumerId = filters.consumerId
  if (filters.slaBreach === "acknowledged") where.slaBreachAcknowledged = true
  if (filters.slaBreach === "resolved") where.slaBreachResolved = true
  if (filters.slaBreach === "any") {
    where.OR = [
      { slaBreachAcknowledged: true },
      { slaBreachResolved: true },
    ]
  }
  if (filters.createdAfter || filters.createdBefore) {
    where.createdAt = {}
    if (filters.createdAfter) where.createdAt.gte = filters.createdAfter
    if (filters.createdBefore) where.createdAt.lte = filters.createdBefore
  }
  return where
}

// ─── getGrievance ───────────────────────────────────────────────────────────
// Single grievance detail. Tenant-scoped — caller must pass the tenantId to
// prevent cross-tenant reads (the public filing endpoint sets consumerId,
// the merchant endpoint sets tenantId, the admin endpoint passes "" or
// undefined to bypass the tenant check).
export async function getGrievance(tenantId: string, grievanceId: string) {
  const where: any = { id: grievanceId }
  if (tenantId) where.tenantId = tenantId
  return db.grievance.findUnique({ where })
}

// ─── acknowledgeGrievance ───────────────────────────────────────────────────
// status: open → acknowledged. Sets acknowledgedAt + acknowledgedBy.
// Idempotent — if already acknowledged, returns the existing row.
export async function acknowledgeGrievance(
  tenantId: string,
  grievanceId: string,
  actorUserId: string,
) {
  const existing = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!existing) throw new Error("Grievance not found")
  if (existing.tenantId !== tenantId) throw new Error("Grievance does not belong to tenant")
  if (existing.status === "acknowledged" || existing.acknowledgedAt) return existing
  if (existing.status !== "open") {
    throw new Error(`Cannot acknowledge grievance in status ${existing.status}`)
  }
  return db.grievance.update({
    where: { id: grievanceId },
    data: {
      status: "acknowledged",
      acknowledgedAt: new Date(),
      acknowledgedBy: actorUserId,
    },
  })
}

// ─── resolveGrievance ───────────────────────────────────────────────────────
// status: acknowledged | in_progress | escalated → resolved. Sets
// resolvedAt + resolutionNotes. Idempotent — already-resolved is a no-op.
export async function resolveGrievance(
  tenantId: string,
  grievanceId: string,
  resolutionNotes: string,
  actorUserId: string,
) {
  const existing = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!existing) throw new Error("Grievance not found")
  if (existing.tenantId !== tenantId) throw new Error("Grievance does not belong to tenant")
  if (existing.status === "resolved") return existing
  const allowed: string[] = ["acknowledged", "in_progress", "escalated"]
  if (!allowed.includes(existing.status)) {
    throw new Error(`Cannot resolve grievance in status ${existing.status}`)
  }
  return db.grievance.update({
    where: { id: grievanceId },
    data: {
      status: "resolved",
      resolvedAt: new Date(),
      resolutionNotes,
      acknowledgedBy: existing.acknowledgedBy ?? actorUserId,
    },
  })
}

// ─── rejectGrievance ────────────────────────────────────────────────────────
// status: open → rejected. The merchant reviews the grievance + determines
// it's invalid (e.g. duplicate, fraud, outside scope). Sets resolutionNotes
// with the rejection reason.
export async function rejectGrievance(
  tenantId: string,
  grievanceId: string,
  reason: string,
  _actorUserId: string,
) {
  const existing = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!existing) throw new Error("Grievance not found")
  if (existing.tenantId !== tenantId) throw new Error("Grievance does not belong to tenant")
  if (existing.status === "rejected") return existing
  if (existing.status !== "open") {
    throw new Error(`Cannot reject grievance in status ${existing.status}`)
  }
  return db.grievance.update({
    where: { id: grievanceId },
    data: {
      status: "rejected",
      resolutionNotes: reason,
      resolvedAt: new Date(),
    },
  })
}

// ─── escalateGrievance ──────────────────────────────────────────────────────
// status: any → escalated. Sets escalatedAt + escalationReason. Called by
// autoEscalateGrievances cron, or manually by the merchant/admin.
export async function escalateGrievance(grievanceId: string, reason: string) {
  const existing = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!existing) throw new Error("Grievance not found")
  if (existing.status === "escalated") return existing
  return db.grievance.update({
    where: { id: grievanceId },
    data: {
      status: "escalated",
      escalatedAt: new Date(),
      escalationReason: reason,
    },
  })
}

// ─── computeSlaStatus ────────────────────────────────────────────────────────
// Pure computation — does NOT write to the DB. Returns the SLA status for a
// single grievance. Used by the dashboard + the cron updateSlaBreachFlags.
export async function computeSlaStatus(grievanceId: string): Promise<SlaStatus | null> {
  const g = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!g) return null
  const now = Date.now()
  const createdMs = g.createdAt.getTime()
  const ackMs = g.acknowledgedAt ? g.acknowledgedAt.getTime() : null
  const resolvedMs = g.resolvedAt ? g.resolvedAt.getTime() : null

  const timeToAckHours =
    ackMs !== null ? (ackMs - createdMs) / MS_PER_HOUR : null
  const timeToResolveDays =
    resolvedMs !== null ? (resolvedMs - createdMs) / MS_PER_DAY : null

  const acknowledgedWithinSla =
    timeToAckHours !== null ? timeToAckHours <= ACK_SLA_HOURS : false
  const resolvedWithinSla =
    timeToResolveDays !== null ? timeToResolveDays <= RESOLUTION_SLA_DAYS : false

  // "Time until breach" — for un-acked/un-resolved grievances, how long until
  // the SLA flips to breached. Negative = already breached.
  const ackDeadlineMs = createdMs + ACK_SLA_HOURS * MS_PER_HOUR
  const resolveDeadlineMs = createdMs + RESOLUTION_SLA_DAYS * MS_PER_DAY
  const ackBreachInHours = (ackDeadlineMs - now) / MS_PER_HOUR
  const resolveBreachInDays = (resolveDeadlineMs - now) / MS_PER_DAY

  return {
    acknowledgedWithinSla,
    resolvedWithinSla,
    timeToAcknowledgeHours: timeToAckHours,
    timeToResolveDays: timeToResolveDays,
    ackBreachInHours,
    resolveBreachInDays,
  }
}

// ─── getSlaDashboard (merchant view, single tenant) ───────────────────────
// Returns the counts by status + avg ack time + avg resolve time. Used by
// the merchant "Grievances" dashboard.
export async function getSlaDashboard(tenantId: string): Promise<SlaDashboard> {
  const where = { tenantId }
  const [
    open,
    acknowledged,
    inProgress,
    resolved,
    rejected,
    escalated,
    ackBreach,
    resolveBreach,
    total,
  ] = await Promise.all([
    db.grievance.count({ where: { ...where, status: "open" } }),
    db.grievance.count({ where: { ...where, status: "acknowledged" } }),
    db.grievance.count({ where: { ...where, status: "in_progress" } }),
    db.grievance.count({ where: { ...where, status: "resolved" } }),
    db.grievance.count({ where: { ...where, status: "rejected" } }),
    db.grievance.count({ where: { ...where, status: "escalated" } }),
    db.grievance.count({ where: { ...where, slaBreachAcknowledged: true } }),
    db.grievance.count({ where: { ...where, slaBreachResolved: true } }),
    db.grievance.count({ where }),
  ])
  // Avg ack + resolve times across grievances that have those timestamps.
  const ackd = await db.grievance.findMany({
    where: { ...where, acknowledgedAt: { not: null } },
    select: { createdAt: true, acknowledgedAt: true },
  })
  const rsvd = await db.grievance.findMany({
    where: { ...where, resolvedAt: { not: null } },
    select: { createdAt: true, resolvedAt: true },
  })
  const avgAckHours =
    ackd.length === 0
      ? null
      : ackd.reduce(
          (sum, g) => sum + (g.acknowledgedAt!.getTime() - g.createdAt.getTime()) / MS_PER_HOUR,
          0,
        ) / ackd.length
  const avgResolveDays =
    rsvd.length === 0
      ? null
      : rsvd.reduce(
          (sum, g) => sum + (g.resolvedAt!.getTime() - g.createdAt.getTime()) / MS_PER_DAY,
          0,
        ) / rsvd.length
  return {
    counts: {
      open,
      acknowledged,
      inProgress,
      resolved,
      rejected,
      escalated,
      slaBreaches: ackBreach + resolveBreach,
      total,
    },
    avgAckHours,
    avgResolveDays,
  }
}

// ─── getPlatformSlaDashboard (admin view, per-tenant breakdown) ───────────
// Returns one SlaDashboard row per tenant that has at least one grievance,
// plus a per-tenant SLA compliance % (resolved within SLA / resolved total).
// Used by the platform admin's "Grievance compliance" dashboard.
export async function getPlatformSlaDashboard(): Promise<PlatformSlaRow[]> {
  // Fetch all grievances with their tenant. SQLite is fast enough at our
  // scale; for very large fleets we'd switch to a GROUP BY query.
  const all = await db.grievance.findMany({
    select: {
      id: true,
      tenantId: true,
      status: true,
      slaBreachAcknowledged: true,
      slaBreachResolved: true,
      acknowledgedAt: true,
      resolvedAt: true,
      createdAt: true,
    },
  })
  // Group by tenantId in-memory.
  const byTenant = new Map<string, typeof all>()
  for (const g of all) {
    const arr = byTenant.get(g.tenantId) ?? []
    arr.push(g)
    byTenant.set(g.tenantId, arr)
  }
  // Fetch tenant names in one query.
  const tenantIds = Array.from(byTenant.keys())
  const tenants = await db.tenant.findMany({
    where: { id: { in: tenantIds } },
    select: { id: true, name: true },
  })
  const tenantNameById = new Map(tenants.map((t) => [t.id, t.name]))

  const rows: PlatformSlaRow[] = []
  for (const [tenantId, gs] of byTenant.entries()) {
    const counts = {
      open: 0,
      acknowledged: 0,
      inProgress: 0,
      resolved: 0,
      rejected: 0,
      escalated: 0,
      slaBreaches: 0,
      total: gs.length,
    }
    let ackSum = 0
    let ackCount = 0
    let rsvSum = 0
    let rsvCount = 0
    let resolvedWithinSla = 0
    for (const g of gs) {
      switch (g.status) {
        case "open": counts.open++; break
        case "acknowledged": counts.acknowledged++; break
        case "in_progress": counts.inProgress++; break
        case "resolved": counts.resolved++; break
        case "rejected": counts.rejected++; break
        case "escalated": counts.escalated++; break
      }
      if (g.slaBreachAcknowledged || g.slaBreachResolved) counts.slaBreaches++
      if (g.acknowledgedAt) {
        ackSum += (g.acknowledgedAt.getTime() - g.createdAt.getTime()) / MS_PER_HOUR
        ackCount++
      }
      if (g.resolvedAt) {
        const days = (g.resolvedAt.getTime() - g.createdAt.getTime()) / MS_PER_DAY
        rsvSum += days
        rsvCount++
        if (days <= RESOLUTION_SLA_DAYS) resolvedWithinSla++
      }
    }
    rows.push({
      tenantId,
      tenantName: tenantNameById.get(tenantId) ?? "Unknown",
      counts,
      avgAckHours: ackCount === 0 ? null : ackSum / ackCount,
      avgResolveDays: rsvCount === 0 ? null : rsvSum / rsvCount,
      slaCompliancePct: rsvCount === 0 ? 100 : (resolvedWithinSla / rsvCount) * 100,
    })
  }
  // Sort by total grievances desc (busiest tenants first).
  rows.sort((a, b) => b.counts.total - a.counts.total)
  return rows
}

// ─── assignGrievanceOfficer ─────────────────────────────────────────────────
// Sets grievanceOfficerId on a grievance. The officer must belong to the
// same tenant. Used by the merchant "assign" action in the grievance detail
// view.
export async function assignGrievanceOfficer(
  tenantId: string,
  grievanceId: string,
  officerId: string,
) {
  const officer = await db.grievanceOfficer.findUnique({ where: { tenantId } })
  if (!officer || officer.id !== officerId) {
    // One officer per tenant — so the officerId must match the tenant's
    // officer row. (If we add multi-officer support later, this check
    // becomes: officer.tenantId === tenantId.)
    throw new Error("Grievance officer does not belong to tenant")
  }
  return db.grievance.update({
    where: { id: grievanceId },
    data: { grievanceOfficerId: officerId },
  })
}

// ─── autoEscalateGrievances (cron) ──────────────────────────────────────────
// Runs every 15-30 minutes. Two rules:
//   1. Any grievance in status "open" with createdAt < now - 24h → escalate
//      with reason "Auto-escalated: 24h unacknowledged".
//   2. Any grievance in status "acknowledged" or "in_progress" with createdAt
//      < now - 25d → escalate with reason "Auto-escalated: 25d unresolved".
//
// Returns the count of escalated grievances for the cron log.
export async function autoEscalateGrievances(): Promise<{
  unackEscalated: number
  unresolvedEscalated: number
}> {
  const unackCutoff = new Date(Date.now() - AUTO_ESCALATE_UNACK_HOURS * MS_PER_HOUR)
  const unresolvedCutoff = new Date(Date.now() - AUTO_ESCALATE_UNRESOLVED_DAYS * MS_PER_DAY)

  // Rule 1: open + older than 24h
  const unack = await db.grievance.findMany({
    where: {
      status: "open",
      createdAt: { lt: unackCutoff },
    },
    select: { id: true },
  })
  // Rule 2: acknowledged/in_progress + older than 25d
  const unresolved = await db.grievance.findMany({
    where: {
      status: { in: ["acknowledged", "in_progress"] },
      createdAt: { lt: unresolvedCutoff },
    },
    select: { id: true },
  })

  let unackEscalated = 0
  for (const g of unack) {
    try {
      await db.grievance.update({
        where: { id: g.id },
        data: {
          status: "escalated",
          escalatedAt: new Date(),
          escalationReason: `Auto-escalated: ${AUTO_ESCALATE_UNACK_HOURS}h unacknowledged`,
        },
      })
      unackEscalated++
    } catch (e) {
      console.error(`[grievance-service] autoEscalate unack failed for ${g.id}:`, e)
    }
  }
  let unresolvedEscalated = 0
  for (const g of unresolved) {
    try {
      await db.grievance.update({
        where: { id: g.id },
        data: {
          status: "escalated",
          escalatedAt: new Date(),
          escalationReason: `Auto-escalated: ${AUTO_ESCALATE_UNRESOLVED_DAYS}d unresolved`,
        },
      })
      unresolvedEscalated++
    } catch (e) {
      console.error(`[grievance-service] autoEscalate unresolved failed for ${g.id}:`, e)
    }
  }
  return { unackEscalated, unresolvedEscalated }
}

// ─── updateSlaBreachFlags (cron) ─────────────────────────────────────────────
// Runs every 15-30 minutes. Flips SLA-breach boolean flags so the dashboard
// can filter "show me all grievances with breached SLA" without computing
// timestamps per row.
//   1. Any grievance with acknowledgedAt=null + createdAt < now - 48h →
//      slaBreachAcknowledged = true.
//   2. Any grievance with resolvedAt=null + createdAt < now - 30d →
//      slaBreachResolved = true.
//
// Once a flag is true, it stays true (never un-sets — even if the merchant
// acknowledges after the breach, the breach still happened for audit).
export async function updateSlaBreachFlags(): Promise<{
  ackBreaches: number
  resolveBreaches: number
}> {
  const ackCutoff = new Date(Date.now() - ACK_SLA_HOURS * MS_PER_HOUR)
  const resolveCutoff = new Date(Date.now() - RESOLUTION_SLA_DAYS * MS_PER_DAY)

  const ackResult = await db.grievance.updateMany({
    where: {
      slaBreachAcknowledged: false,
      acknowledgedAt: null,
      createdAt: { lt: ackCutoff },
    },
    data: { slaBreachAcknowledged: true },
  })
  const resolveResult = await db.grievance.updateMany({
    where: {
      slaBreachResolved: false,
      resolvedAt: null,
      createdAt: { lt: resolveCutoff },
    },
    data: { slaBreachResolved: true },
  })
  return {
    ackBreaches: ackResult.count,
    resolveBreaches: resolveResult.count,
  }
}
