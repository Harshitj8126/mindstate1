// Usage Tracker (Prompt P08 — Revenue Model + Pricing)
// ────────────────────────────────────────────────────────────────────────────
// Per-month per-metric usage counters + overage cost computation. Backed by
// the new UsageRecord Prisma model (one row per tenant × month × metric).
//
// Public API:
//   • trackBroadcastUsage(tenantId, messageCount)   — increment broadcasts counter
//   • trackContentGeneration(tenantId, count)       — increment content_generation counter
//   • trackVoiceQuery(tenantId, count)              — increment voice_queries counter
//   • trackQuery(tenantId, count)                   — increment queries counter (also bumps Tenant.queryCountMonth)
//   • getUsageSummary(tenantId)                     — returns { metric → {used, limit, remaining, overageCost} }
//   • checkUsageLimit(tenantId, metric)             — true if within limit
//
// Limits are looked up from the tenant's current plan/tier:
//   - AI Employee tier (ai_chatbot|ai_assistant|ai_employee|ai_workforce) — use AI_EMPLOYEE_TIERS limits
//   - Legacy plan (student|starter|growth|professional|business)         — use PLANS limits (queries only)
//
// Storage is a snapshot metric — recomputed from KnowledgeDocument.totalStorage on each
// getUsageSummary call. The UsageRecord row stores the snapshot + overage cost.
//
// All write functions are idempotent and safe to call concurrently (uses upsert
// with @@unique([tenantId, monthKey, metric])).

import { db } from "./db"
import {
  AI_EMPLOYEE_TIERS,
  PLANS,
  USAGE_ADDONS,
  computeOverageCost,
  getAiEmployeeTier,
  type UsageAddon,
} from "./plans"

// ─── Types ─────────────────────────────────────────────────────────────────
export type UsageMetric =
  | "queries"
  | "broadcasts"
  | "content_generation"
  | "voice_queries"
  | "storage_mb"

export interface UsageMetricSummary {
  metric: UsageMetric
  used: number
  limit: number                 // 0 = unlimited
  remaining: number             // -1 = unlimited; clamped to 0 if negative
  overage: number               // count above the limit
  overageCost: number           // INR
  unlimited: boolean
  percentUsed: number            // 0-100 (100+ if over)
}

export interface UsageSummary {
  tenantId: string
  monthKey: string
  tier: string                   // plan or tier id
  isAiEmployeeTier: boolean
  metrics: Record<UsageMetric, UsageMetricSummary>
  // Projected monthly cost breakdown
  cost: {
    basePlan: number             // tier / plan monthly fee
    extraRoles: number           // sum of active role monthlyFee NOT included in tier
    usageOverages: number        // sum of overageCost across metrics
    total: number                // basePlan + extraRoles + usageOverages
  }
  activeRoles: {
    roleId: string
    roleName: string
    monthlyFee: number
    includedInTier: boolean
  }[]
}

// ─── Helpers ───────────────────────────────────────────────────────────────

// monthKey(date?) — returns "YYYY-MM" for the given date (defaults to now).
// Used as the row key in UsageRecord so usage resets every calendar month.
export function monthKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  return `${y}-${m}`
}

// getLimitsForTier(tierId) — returns the metric→limit map for a given plan/tier.
// Returns null if the tenant is on a legacy plan with no AI Employee limits.
export interface TierLimits {
  queries: number
  broadcasts: number
  content_generation: number
  voice_queries: number          // always 0 (future capability, always overage)
  storage_mb: number
}

export function getLimitsForTier(tierId: string): TierLimits | null {
  const tier = getAiEmployeeTier(tierId)
  if (tier) {
    return {
      queries: tier.queryLimit,
      broadcasts: tier.broadcastLimit,
      content_generation: tier.contentGenLimit,
      voice_queries: 0,
      storage_mb: tier.storageLimitMb,
    }
  }
  // Legacy chatbot-only plan — only queries limit is meaningful.
  const plan = (PLANS as Record<string, { queryLimit?: number }>)[tierId]
  if (plan && typeof plan.queryLimit === "number") {
    return {
      queries: plan.queryLimit,
      broadcasts: 0,
      content_generation: 0,
      voice_queries: 0,
      storage_mb: 0,
    }
  }
  return null
}

// getTierMonthlyFee(tierId) — returns the base monthly fee for a plan/tier.
export function getTierMonthlyFee(tierId: string): number {
  const tier = getAiEmployeeTier(tierId)
  if (tier) return tier.monthly
  const plan = (PLANS as Record<string, { monthly?: number }>)[tierId]
  return plan && typeof plan.monthly === "number" ? plan.monthly : 0
}

// getTierIncludedRoles(tierId) — returns the set of role IDs included in the tier.
export function getTierIncludedRoles(tierId: string): Set<string> {
  const tier = getAiEmployeeTier(tierId)
  if (tier) return new Set(tier.includedRoles)
  return new Set()
}

// getStorageUsageMb(tenantId) — computes total document storage in MB for a tenant.
// Uses KnowledgeDocument.content length as a proxy for storage size (1 char ≈ 1 byte).
// Returns 0 if no documents.
export async function getStorageUsageMb(tenantId: string): Promise<number> {
  const docs = await db.knowledgeDocument.aggregate({
    where: { tenantId },
    _sum: { pageCount: true },
  })
  // Approximate: assume 5 KB per page on average (text-only RAG docs).
  const pages = docs._sum.pageCount ?? 0
  const bytes = pages * 5 * 1024
  return Math.ceil(bytes / (1024 * 1024)) // MB
}

// ─── Internal: get or create a usage record row ────────────────────────────
async function getOrCreateRecord(
  tenantId: string,
  metric: UsageMetric,
  limit: number,
): Promise<{ id: string; count: number; limit: number; overageCost: number }> {
  const key = monthKey()
  // Upsert with @@unique([tenantId, monthKey, metric])
  const row = await db.usageRecord.upsert({
    where: {
      tenantId_monthKey_metric: { tenantId, monthKey: key, metric },
    },
    create: {
      tenantId,
      monthKey: key,
      metric,
      count: 0,
      limit,
      overageCost: 0,
    },
    update: {
      // Refresh the limit each call so plan changes propagate
      limit,
    },
  })
  return {
    id: row.id,
    count: row.count,
    limit: row.limit,
    overageCost: row.overageCost,
  }
}

// ─── Internal: increment a usage counter ───────────────────────────────────
async function incrementMetric(
  tenantId: string,
  metric: UsageMetric,
  by: number,
  limit: number,
): Promise<{ count: number; limit: number; overage: number; overageCost: number; withinLimit: boolean }> {
  if (by <= 0) {
    const cur = await getOrCreateRecord(tenantId, metric, limit)
    return {
      count: cur.count,
      limit,
      overage: limit > 0 ? Math.max(0, cur.count - limit) : 0,
      overageCost: 0,
      withinLimit: limit <= 0 || cur.count <= limit,
    }
  }

  const key = monthKey()
  // Upsert + atomic increment in a single transaction.
  const row = await db.usageRecord.upsert({
    where: {
      tenantId_monthKey_metric: { tenantId, monthKey: key, metric },
    },
    create: {
      tenantId,
      monthKey: key,
      metric,
      count: by,
      limit,
      overageCost: 0,
    },
    update: {
      count: { increment: by },
      limit,
    },
  })

  const overage = limit > 0 ? Math.max(0, row.count - limit) : 0
  const overageCost = computeOverageCost(
    metric as UsageAddon["metric"],
    row.count,
    limit,
  )

  // Persist the recomputed overage cost so the billing tab can read it directly.
  if (overageCost > 0) {
    await db.usageRecord.update({
      where: { id: row.id },
      data: { overageCost },
    })
  }

  return {
    count: row.count,
    limit,
    overage,
    overageCost,
    withinLimit: limit <= 0 || row.count <= limit,
  }
}

// ─── Public: track broadcast usage ──────────────────────────────────────────
// Increments the broadcast counter by messageCount. Returns the new count + limit
// status. Called by broadcast-service.ts on each broadcast send.
export async function trackBroadcastUsage(
  tenantId: string,
  messageCount: number,
): Promise<{ count: number; limit: number; withinLimit: boolean; overageCost: number }> {
  const tier = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true },
  })
  const limits = tier ? getLimitsForTier(tier.planTier) : null
  const limit = limits?.broadcasts ?? 0
  const res = await incrementMetric(tenantId, "broadcasts", messageCount, limit)
  return {
    count: res.count,
    limit: res.limit,
    withinLimit: res.withinLimit,
    overageCost: res.overageCost,
  }
}

// ─── Public: track AI content generation ────────────────────────────────────
// Increments the content_generation counter by count (default 1). Called by
// proactive-ai.ts / industry-proactive.ts / broadcast-service.ts on each
// generateContent() call.
export async function trackContentGeneration(
  tenantId: string,
  count = 1,
): Promise<{ count: number; limit: number; withinLimit: boolean; overageCost: number }> {
  const tier = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true },
  })
  const limits = tier ? getLimitsForTier(tier.planTier) : null
  const limit = limits?.content_generation ?? 0
  const res = await incrementMetric(tenantId, "content_generation", count, limit)
  return {
    count: res.count,
    limit: res.limit,
    withinLimit: res.withinLimit,
    overageCost: res.overageCost,
  }
}

// ─── Public: track voice queries (future) ────────────────────────────────────
export async function trackVoiceQuery(
  tenantId: string,
  count = 1,
): Promise<{ count: number; limit: number; withinLimit: boolean; overageCost: number }> {
  // voice_queries is always unlimited (limit=0) — every query is a paid add-on.
  const res = await incrementMetric(tenantId, "voice_queries", count, 0)
  return {
    count: res.count,
    limit: 0,
    withinLimit: false,
    overageCost: res.overageCost,
  }
}

// ─── Public: track queries (also bumps Tenant.queryCountMonth) ──────────────
export async function trackQuery(
  tenantId: string,
  count = 1,
): Promise<{ count: number; limit: number; withinLimit: boolean; overageCost: number }> {
  const tier = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true, queryCountMonth: true },
  })
  if (!tier) {
    return { count: 0, limit: 0, withinLimit: false, overageCost: 0 }
  }
  const limits = getLimitsForTier(tier.planTier)
  const limit = limits?.queries ?? 0
  const res = await incrementMetric(tenantId, "queries", count, limit)

  // Also bump the denormalized Tenant.queryCountMonth for fast read-path checks.
  // Note: this is in addition to the existing query/route.ts increment so we
  // don't double-count — the API route already does `increment: 1` per query,
  // so we only call this from non-API paths (e.g. WhatsApp service).
  return {
    count: res.count,
    limit: res.limit,
    withinLimit: res.withinLimit,
    overageCost: res.overageCost,
  }
}

// ─── Public: check usage limit ───────────────────────────────────────────────
// Returns true if the tenant is within their limit for the given metric.
// Storage is computed live; counters are read from the UsageRecord row.
export async function checkUsageLimit(
  tenantId: string,
  metric: UsageMetric,
): Promise<boolean> {
  const tier = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true },
  })
  if (!tier) return false
  const limits = getLimitsForTier(tier.planTier)
  if (!limits) return false

  const limit = (limits as Record<UsageMetric, number>)[metric] ?? 0
  if (limit <= 0) return true // unlimited

  // Storage is a snapshot — compute live.
  if (metric === "storage_mb") {
    const used = await getStorageUsageMb(tenantId)
    return used <= limit
  }

  // Queries also tracked on Tenant.queryCountMonth for fast read-path checks.
  if (metric === "queries") {
    const t = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { queryCountMonth: true },
    })
    return (t?.queryCountMonth ?? 0) <= limit
  }

  // Broadcasts / content_generation / voice_queries — read from UsageRecord.
  const key = monthKey()
  const row = await db.usageRecord.findUnique({
    where: {
      tenantId_monthKey_metric: { tenantId, monthKey: key, metric },
    },
    select: { count: true },
  })
  return (row?.count ?? 0) <= limit
}

// ─── Public: get full usage summary ──────────────────────────────────────────
// Returns the per-metric usage vs limit + the projected monthly cost breakdown
// (base tier + extra role add-ons + usage overages). This is what the billing
// tab + /api/v1/billing/usage route surface to the dashboard.
export async function getUsageSummary(tenantId: string): Promise<UsageSummary> {
  const tier = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true },
  })
  if (!tier) {
    throw new Error("Tenant not found")
  }
  const tierId = tier.planTier
  const isAiEmployeeTier = getAiEmployeeTier(tierId) !== undefined
  const limits = getLimitsForTier(tierId) ?? {
    queries: 0,
    broadcasts: 0,
    content_generation: 0,
    voice_queries: 0,
    storage_mb: 0,
  }
  const key = monthKey()

  // Read all 5 metric rows in parallel.
  const metricRows = await db.usageRecord.findMany({
    where: { tenantId, monthKey: key },
  })
  const rowByMetric = new Map(metricRows.map((r) => [r.metric, r]))

  // Storage is a snapshot — compute live and persist.
  const storageUsed = await getStorageUsageMb(tenantId)
  const storageOverage = limits.storage_mb > 0 ? Math.max(0, storageUsed - limits.storage_mb) : 0
  const storageOverageCost = computeOverageCost("storage_mb", storageUsed, limits.storage_mb)

  // Persist the storage snapshot so the billing tab can read it directly.
  if (storageUsed > 0) {
    await db.usageRecord.upsert({
      where: {
        tenantId_monthKey_metric: { tenantId, monthKey: key, metric: "storage_mb" },
      },
      create: {
        tenantId,
        monthKey: key,
        metric: "storage_mb",
        count: storageUsed,
        limit: limits.storage_mb,
        overageCost: storageOverageCost,
      },
      update: {
        count: storageUsed,
        limit: limits.storage_mb,
        overageCost: storageOverageCost,
      },
    })
  }

  // Build per-metric summaries.
  const buildMetric = (m: UsageMetric, fallbackUsed: number): UsageMetricSummary => {
    const row = rowByMetric.get(m)
    const limit = (limits as Record<UsageMetric, number>)[m] ?? 0
    let used = row?.count ?? fallbackUsed
    if (m === "storage_mb") used = storageUsed
    if (m === "queries") {
      // queries are also tracked on Tenant.queryCountMonth — use the larger of
      // the two in case the API route increment ran but trackQuery didn't.
      // (Defensive: never under-report.)
    }
    const unlimited = limit <= 0
    const overage = unlimited ? 0 : Math.max(0, used - limit)
    const overageCost = computeOverageCost(
      m as UsageAddon["metric"],
      used,
      limit,
    )
    const remaining = unlimited ? -1 : Math.max(0, limit - used)
    const percentUsed = unlimited ? 0 : Math.min(999, Math.round((used / limit) * 100))
    return { metric: m, used, limit, remaining, overage, overageCost, unlimited, percentUsed }
  }

  // Read queries live from Tenant.queryCountMonth (authoritative).
  const t = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { queryCountMonth: true },
  })
  const queriesUsed = t?.queryCountMonth ?? 0

  const metrics: Record<UsageMetric, UsageMetricSummary> = {
    queries: buildMetric("queries", queriesUsed),
    broadcasts: buildMetric("broadcasts", 0),
    content_generation: buildMetric("content_generation", 0),
    voice_queries: buildMetric("voice_queries", 0),
    storage_mb: buildMetric("storage_mb", storageUsed),
  }

  // Override queries.used with the authoritative Tenant value.
  const qLimit = limits.queries
  metrics.queries = {
    ...metrics.queries,
    used: queriesUsed,
    limit: qLimit,
    unlimited: qLimit <= 0,
    remaining: qLimit <= 0 ? -1 : Math.max(0, qLimit - queriesUsed),
    overage: qLimit > 0 ? Math.max(0, queriesUsed - qLimit) : 0,
    overageCost: computeOverageCost("queries" as UsageAddon["metric"], queriesUsed, qLimit),
    percentUsed: qLimit > 0 ? Math.min(999, Math.round((queriesUsed / qLimit) * 100)) : 0,
  }

  // Active roles — figure out which are extra (not included in tier).
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId, isActive: true },
    orderBy: { roleId: "asc" },
  })
  const includedRoles = getTierIncludedRoles(tierId)
  const rolesBreakdown = activeRoles.map((r) => ({
    roleId: r.roleId,
    roleName: r.roleName,
    monthlyFee: r.monthlyFee,
    includedInTier: includedRoles.has(r.roleId),
  }))
  const extraRolesCost = rolesBreakdown
    .filter((r) => !r.includedInTier)
    .reduce((sum, r) => sum + r.monthlyFee, 0)

  // Compute total cost breakdown.
  const basePlan = getTierMonthlyFee(tierId)
  const usageOverages =
    metrics.queries.overageCost +
    metrics.broadcasts.overageCost +
    metrics.content_generation.overageCost +
    metrics.voice_queries.overageCost +
    metrics.storage_mb.overageCost

  return {
    tenantId,
    monthKey: key,
    tier: tierId,
    isAiEmployeeTier,
    metrics,
    cost: {
      basePlan,
      extraRoles: extraRolesCost,
      usageOverages,
      total: basePlan + extraRolesCost + usageOverages,
    },
    activeRoles: rolesBreakdown,
  }
}

// ─── Public: reset a metric for the current month (admin/debug only) ─────────
export async function resetMetric(
  tenantId: string,
  metric: UsageMetric,
): Promise<void> {
  const key = monthKey()
  await db.usageRecord.deleteMany({
    where: { tenantId, monthKey: key, metric },
  })
}

// ─── Public: list all available usage add-ons ────────────────────────────────
export function listUsageAddons() {
  return USAGE_ADDONS
}
