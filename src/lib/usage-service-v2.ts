// ════════════════════════════════════════════════════════════════════════════
// PHASE 9 — USAGE SERVICE v2 — Live counts, effective limits, AI-usage metering
// ════════════════════════════════════════════════════════════════════════════
//
// This extends (does NOT replace) src/lib/usage-tracker.ts. The original
// usage-tracker handles the Phase 8 counters (queries, broadcasts,
// content_generation, voice_queries, storage_mb) via the UsageRecord table.
// Phase 9 adds:
//
//   1. Live-count metrics — team_seats and connected_channels are NOT counters
//      (you can't "add a seat" — you either have an active User or you don't).
//      These are computed live via COUNT(*) on User / ConnectedChannel rows.
//
//   2. AI usage metering — a new metric `ai_usage` (LLM calls) tracked via the
//      same UsageRecord pattern. Each LLM call site increments this. The
//      plan's `aiUsageLimit` (new in Phase 9) is the gate.
//
//   3. Effective limits — the actual limit a tenant sees is:
//        plan_limit + sum(active UsageAllowanceOverride for that metric)
//      where "active" = expiresAt IS NULL OR expiresAt > now.
//      This is what the admin console displays and what the gate enforces.
//
//   4. Add-on purchases — records a one-shot top-up purchase
//      (AddOnPurchase) and grants the corresponding UsageAllowanceOverride.
//      The owner can buy "5 more seats" or "10000 more AI calls" without
//      upgrading the entire plan.
//
//   5. Usage warnings — the admin overview returns a `warnings` array with
//      metrics that are ≥80% of the effective limit, so the UI can show a
//      clear warning before the limit is hit. When the limit is reached, the
//      gate (checkAiUsageLimit / checkTeamSeatsLimit) returns a clear,
//      structured error that the API surfaces as a 402 with `error_code:
//      "usage_limit_reached"` — never a silent failure.
//
// All counts use real rows from Phases 1–8 — no separately maintained summary
// can drift out of sync with reality. (Phase 9 acceptance #9.)

import { db } from "./db"
import {
  getAiEmployeeTier,
  PLANS,
  type PlanTier,
  type AiEmployeeTierId,
  type AiEmployeeTier,
} from "./plans"
import { getPlanConfig } from "./api-helpers"

// ─── Phase 9 metric union ─────────────────────────────────────────────────
// Extends the Phase 8 UsageMetric (queries|broadcasts|content_generation|
// voice_queries|storage_mb) with new Phase 9 metrics.
//
//   team_seats         — live count of active Users (isActive=true) on the
//                         tenant, EXCLUDING the owner if the plan counts the
//                         owner as a seat (most plans don't — owner is free).
//   connected_channels — live count of ConnectedChannel rows in
//                         status="connected" (or "connecting").
//   ai_usage           — counter of LLM calls per month (new in Phase 9).
//                         Stored in UsageRecord.metric="ai_usage".
//
// The original Phase 8 metrics continue to be tracked in usage-tracker.ts.
export type Phase9Metric =
  | "team_seats"
  | "connected_channels"
  | "ai_usage"
  | "broadcasts" // also in Phase 8 — re-used for effective-limit + add-on

export interface MetricUsageSummary {
  metric: Phase9Metric
  used: number
  limit: number          // 0 = unlimited
  remaining: number      // -1 = unlimited; clamped to 0 if negative
  unlimited: boolean
  percentUsed: number    // 0–100 (≥100 if over)
  isOverLimit: boolean
  // How `used` was computed — so the admin UI can show "Counted from N rows"
  // and prove the number against the underlying records (Phase 9 #9).
  source: "live_count" | "usage_record" | "tenant_field"
  sourceDetail?: string
}

export interface AdminUsageOverview {
  tenantId: string
  monthKey: string
  planTier: string
  planName: string
  isAiEmployeeTier: boolean
  metrics: Record<Phase9Metric, MetricUsageSummary>
  // Active overrides (AddOnPurchase / manual grants) — each entry explains
  // "where does the extra capacity come from" so the owner can audit.
  activeOverrides: {
    id: string
    metric: Phase9Metric
    additionalLimit: number
    reason: string | null
    expiresAt: string | null
    createdAt: string
  }[]
  // Recent add-on purchases (last 20) — for the billing audit trail.
  recentPurchases: {
    id: string
    metric: Phase9Metric
    quantity: number
    amountInr: number
    status: string
    appliesToMonthKey: string
    createdAt: string
  }[]
  // Warnings — metrics ≥ 80% of limit. The UI shows a clear amber banner.
  warnings: {
    metric: Phase9Metric
    percentUsed: number
    message: string
  }[]
  // Hard-limit reached — metrics at or over 100%. The UI shows a clear red
  // banner with the upgrade / buy-add-on CTA.
  hardLimits: {
    metric: Phase9Metric
    used: number
    limit: number
    message: string
  }[]
}

// ─── Plan limits ────────────────────────────────────────────────────────────
// Returns the Phase 9 plan limits for a given tier. Falls back to legacy
// PlanConfig defaults when the tenant is on a non-AI-Employee tier.
//
// Phase 9 added two new limit fields to AiEmployeeTier + PlanConfig:
//   teamSeatsLimit  — how many active Users (incl. owner) the tenant can have
//   aiUsageLimit    — how many LLM calls / month the tenant can make
//
// connected_channels reuses the existing channelLimit (AiEmployeeTier) /
// maxPosConnections (PlanConfig, but we re-map to channelLimit semantics).
export interface Phase9PlanLimits {
  teamSeatsLimit: number       // 0 = unlimited
  aiUsageLimit: number         // 0 = unlimited
  connectedChannelsLimit: number // 0 = unlimited
  broadcastLimit: number       // 0 = unlimited (re-uses Phase 8 limit)
}

export function getPhase9PlanLimits(planTier: string): Phase9PlanLimits {
  const aiTier = getAiEmployeeTier(planTier)
  if (aiTier) {
    return {
      teamSeatsLimit: aiTierTeamSeatsLimit(aiTier.id),
      aiUsageLimit: aiTier.aiUsageLimit,
      connectedChannelsLimit: aiTier.channelLimit,
      broadcastLimit: aiTier.broadcastLimit,
    }
  }
  // Legacy plan — use PlanConfig defaults.
  const planConfig = PLANS[planTier as PlanTier]
  if (planConfig) {
    return {
      teamSeatsLimit: legacyTeamSeatsLimit(planTier as PlanTier),
      // For chatbot-only plans, AI usage ≈ query limit (each query IS an LLM call).
      aiUsageLimit: planConfig.queryLimit,
      connectedChannelsLimit: planConfig.whatsapp ? 2 : 1, // whatsapp + website
      broadcastLimit: 0, // legacy plans don't include broadcasts
    }
  }
  // Unknown tier — defensive defaults.
  return {
    teamSeatsLimit: 1,
    aiUsageLimit: 500,
    connectedChannelsLimit: 1,
    broadcastLimit: 0,
  }
}

// AI Employee tier → team seats limit. Owner is always free, so this is the
// TOTAL seats (incl. owner). Numbers chosen so each tier feels distinct:
//   ai_chatbot    — 1 (just the owner)
//   ai_assistant  — 3 (owner + 2 teammates)
//   ai_employee   — 5 (owner + 4 teammates)
//   ai_workforce  — 20 (small org)
function aiTierTeamSeatsLimit(tierId: AiEmployeeTierId): number {
  switch (tierId) {
    case "ai_chatbot": return 1
    case "ai_assistant": return 3
    case "ai_employee": return 5
    case "ai_workforce": return 20
  }
}

function legacyTeamSeatsLimit(tier: PlanTier): number {
  switch (tier) {
    case "student": return 1
    case "starter": return 2
    case "growth": return 3
    case "professional": return 5
    case "business": return 10
  }
}

// ─── Live counts (no separately-maintained summary) ─────────────────────────
// Phase 9 #9: every number must be independently verifiable. So we count
// the actual rows — never a cached counter that can drift.

export async function countTeamSeats(tenantId: string): Promise<number> {
  // Active Users on the tenant (incl. owner). Owner is a seat too — that's
  // the contract so a single-owner business on ai_chatbot (limit 1) can't
  // invite anyone until they upgrade or buy a seat add-on.
  return db.user.count({ where: { tenantId, isActive: true } })
}

export async function countConnectedChannels(tenantId: string): Promise<number> {
  // Connected channels in "connected" or "connecting" status. We exclude
  // "not_connected" because that's just a placeholder / failed attempt.
  return db.connectedChannel.count({
    where: { tenantId, status: { in: ["connected", "connecting"] } },
  })
}

// ─── Effective limits (plan + active overrides) ──────────────────────────────
// Returns the effective limit for a metric = plan_limit + sum(active overrides).
// "Active" = expiresAt IS NULL OR expiresAt > now.

export async function getEffectiveLimit(
  tenantId: string,
  metric: Phase9Metric
): Promise<number> {
  const planTier = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true },
  })
  if (!planTier) return 0
  const planLimits = getPhase9PlanLimits(planTier.planTier)
  // Map the snake_case Phase9Metric to the camelCase Phase9PlanLimits key.
  let planLimit: number
  switch (metric) {
    case "team_seats": planLimit = planLimits.teamSeatsLimit; break
    case "ai_usage": planLimit = planLimits.aiUsageLimit; break
    case "connected_channels": planLimit = planLimits.connectedChannelsLimit; break
    case "broadcasts": planLimit = planLimits.broadcastLimit; break
  }
  const now = new Date()
  const overrides = await db.usageAllowanceOverride.findMany({
    where: {
      tenantId,
      metric,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { additionalLimit: true },
  })
  const extra = overrides.reduce((sum, o) => sum + o.additionalLimit, 0)
  // 0 means "unlimited" — preserve that semantic (don't add to unlimited).
  if (planLimit === 0) return 0
  return planLimit + extra
}

// ─── Track AI usage (new Phase 9 counter) ────────────────────────────────────
// Increments the `ai_usage` UsageRecord row atomically. Called from every
// LLM call site (chatbot query, AI agent, internal assistant, content gen).
//
// Returns the post-increment count + whether the limit was reached. The
// caller is responsible for checking `withinLimit` BEFORE making the LLM
// call (via checkAiUsageLimit) — this function just records what happened.

export async function trackAiUsage(
  tenantId: string,
  count = 1,
  options?: { roleId?: string },
): Promise<{ count: number; limit: number; withinLimit: boolean; overage: number }> {
  const limit = await getEffectiveLimit(tenantId, "ai_usage")
  const monthKey = currentMonthKey()
  // Upsert + atomic increment.
  const row = await db.usageRecord.upsert({
    where: {
      tenantId_monthKey_metric: { tenantId, monthKey, metric: "ai_usage" },
    },
    create: {
      tenantId,
      monthKey,
      metric: "ai_usage",
      count,
      limit,
      overageCost: 0,
    },
    update: {
      count: { increment: count },
      limit, // refresh in case the plan changed mid-month
    },
  })
  const overage = limit > 0 ? Math.max(0, row.count - limit) : 0
  return {
    count: row.count,
    limit,
    withinLimit: limit <= 0 || row.count <= limit,
    overage,
  }
}

// ─── Pre-flight AI usage limit check ─────────────────────────────────────────
// Returns ok=true if the tenant can make an LLM call, or ok=false with a
// clear, structured error explaining why not. Called by every LLM call site
// BEFORE invoking the LLM. Never a silent failure — the API route surfaces
// the structured error to the client as 402 with `error_code: "usage_limit_reached"`.

export interface UsageLimitCheck {
  ok: boolean
  metric: Phase9Metric
  used: number
  limit: number
  remaining: number
  unlimited: boolean
  errorCode?: "usage_limit_reached"
  message?: string
}

export async function checkAiUsageLimit(
  tenantId: string,
  additional = 1
): Promise<UsageLimitCheck> {
  const limit = await getEffectiveLimit(tenantId, "ai_usage")
  if (limit <= 0) {
    return { ok: true, metric: "ai_usage", used: 0, limit: 0, remaining: -1, unlimited: true }
  }
  const used = await getAiUsageUsed(tenantId)
  const remaining = Math.max(0, limit - used)
  if (used + additional > limit) {
    return {
      ok: false,
      metric: "ai_usage",
      used,
      limit,
      remaining: 0,
      unlimited: false,
      errorCode: "usage_limit_reached",
      message: `AI usage limit reached. You've used ${used} of ${limit} AI calls this month. Buy more AI usage add-on or upgrade your plan to continue.`,
    }
  }
  return {
    ok: true,
    metric: "ai_usage",
    used,
    limit,
    remaining,
    unlimited: false,
  }
}

export async function checkTeamSeatsLimit(
  tenantId: string,
  additional = 1
): Promise<UsageLimitCheck> {
  const limit = await getEffectiveLimit(tenantId, "team_seats")
  if (limit <= 0) {
    return { ok: true, metric: "team_seats", used: 0, limit: 0, remaining: -1, unlimited: true }
  }
  const used = await countTeamSeats(tenantId)
  const remaining = Math.max(0, limit - used)
  if (used + additional > limit) {
    return {
      ok: false,
      metric: "team_seats",
      used,
      limit,
      remaining: 0,
      unlimited: false,
      errorCode: "usage_limit_reached",
      message: `Team seat limit reached. Your plan allows ${limit} active teammate(s) and you have ${used}. Buy more seats or upgrade your plan to invite more teammates.`,
    }
  }
  return {
    ok: true,
    metric: "team_seats",
    used,
    limit,
    remaining,
    unlimited: false,
  }
}

export async function checkConnectedChannelsLimit(
  tenantId: string,
  additional = 1
): Promise<UsageLimitCheck> {
  const limit = await getEffectiveLimit(tenantId, "connected_channels")
  if (limit <= 0) {
    return { ok: true, metric: "connected_channels", used: 0, limit: 0, remaining: -1, unlimited: true }
  }
  const used = await countConnectedChannels(tenantId)
  const remaining = Math.max(0, limit - used)
  if (used + additional > limit) {
    return {
      ok: false,
      metric: "connected_channels",
      used,
      limit,
      remaining: 0,
      unlimited: false,
      errorCode: "usage_limit_reached",
      message: `Connected channel limit reached. Your plan allows ${limit} channel(s) and you have ${used} connected. Buy more channels or upgrade your plan to connect another.`,
    }
  }
  return {
    ok: true,
    metric: "connected_channels",
    used,
    limit,
    remaining,
    unlimited: false,
  }
}

export async function checkBroadcastLimit(
  tenantId: string,
  additional = 1
): Promise<UsageLimitCheck> {
  const limit = await getEffectiveLimit(tenantId, "broadcasts")
  if (limit <= 0) {
    return { ok: true, metric: "broadcasts", used: 0, limit: 0, remaining: -1, unlimited: true }
  }
  const used = await getBroadcastsUsed(tenantId)
  const remaining = Math.max(0, limit - used)
  if (used + additional > limit) {
    return {
      ok: false,
      metric: "broadcasts",
      used,
      limit,
      remaining: 0,
      unlimited: false,
      errorCode: "usage_limit_reached",
      message: `Broadcast limit reached. You've sent ${used} of ${limit} broadcast messages this month. Buy more broadcast add-on or upgrade your plan to continue.`,
    }
  }
  return {
    ok: true,
    metric: "broadcasts",
    used,
    limit,
    remaining,
    unlimited: false,
  }
}

// ─── Read current-month used count for each metric ──────────────────────────
// ai_usage + broadcasts are read from UsageRecord (counter rows).
// team_seats + connected_channels are live counts.

export async function getAiUsageUsed(tenantId: string): Promise<number> {
  const row = await db.usageRecord.findUnique({
    where: {
      tenantId_monthKey_metric: { tenantId, monthKey: currentMonthKey(), metric: "ai_usage" },
    },
    select: { count: true },
  })
  return row?.count ?? 0
}

export async function getBroadcastsUsed(tenantId: string): Promise<number> {
  const row = await db.usageRecord.findUnique({
    where: {
      tenantId_monthKey_metric: { tenantId, monthKey: currentMonthKey(), metric: "broadcasts" },
    },
    select: { count: true },
  })
  return row?.count ?? 0
}

// ─── Full admin usage overview (one call) ───────────────────────────────────
// Returns all four metrics + active overrides + recent purchases + warnings
// + hard limits. This is what the admin console's "Plans & Usage" sub-tab
// displays. Each metric's `used` field comes with a `source` so the UI can
// show "Counted from N rows" and prove the number against the data.

export async function getAdminUsageOverview(tenantId: string): Promise<AdminUsageOverview> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { planTier: true },
  })
  if (!tenant) throw new Error("Tenant not found")
  const planTier = tenant.planTier
  const planConfig = getPlanConfig(planTier)
  const aiTier = getAiEmployeeTier(planTier)
  const isAiEmployeeTier = aiTier !== undefined

  // Read all four metrics in parallel.
  const [teamSeatsUsed, connectedChannelsUsed, aiUsageUsed, broadcastsUsed] = await Promise.all([
    countTeamSeats(tenantId),
    countConnectedChannels(tenantId),
    getAiUsageUsed(tenantId),
    getBroadcastsUsed(tenantId),
  ])

  const [teamSeatsLimit, connectedChannelsLimit, aiUsageLimit, broadcastLimit] = await Promise.all([
    getEffectiveLimit(tenantId, "team_seats"),
    getEffectiveLimit(tenantId, "connected_channels"),
    getEffectiveLimit(tenantId, "ai_usage"),
    getEffectiveLimit(tenantId, "broadcasts"),
  ])

  const buildMetric = (
    metric: Phase9Metric,
    used: number,
    limit: number,
    source: "live_count" | "usage_record" | "tenant_field",
    sourceDetail: string,
  ): MetricUsageSummary => {
    const unlimited = limit <= 0
    const remaining = unlimited ? -1 : Math.max(0, limit - used)
    const percentUsed = unlimited ? 0 : Math.min(999, Math.round((used / limit) * 100))
    return {
      metric,
      used,
      limit,
      remaining,
      unlimited,
      percentUsed,
      isOverLimit: !unlimited && used >= limit,
      source,
      sourceDetail,
    }
  }

  const metrics: Record<Phase9Metric, MetricUsageSummary> = {
    team_seats: buildMetric("team_seats", teamSeatsUsed, teamSeatsLimit, "live_count", `COUNT of User rows WHERE tenantId='${tenantId.slice(0, 8)}…' AND isActive=true`),
    connected_channels: buildMetric("connected_channels", connectedChannelsUsed, connectedChannelsLimit, "live_count", `COUNT of ConnectedChannel rows WHERE status IN ('connected','connecting')`),
    ai_usage: buildMetric("ai_usage", aiUsageUsed, aiUsageLimit, "usage_record", `UsageRecord WHERE metric='ai_usage' AND monthKey='${currentMonthKey()}'`),
    broadcasts: buildMetric("broadcasts", broadcastsUsed, broadcastLimit, "usage_record", `UsageRecord WHERE metric='broadcasts' AND monthKey='${currentMonthKey()}'`),
  }

  // Active overrides.
  const now = new Date()
  const overrides = await db.usageAllowanceOverride.findMany({
    where: {
      tenantId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { createdAt: "desc" },
  })
  const activeOverrides = overrides.map((o) => ({
    id: o.id,
    metric: o.metric as Phase9Metric,
    additionalLimit: o.additionalLimit,
    reason: o.reason,
    expiresAt: o.expiresAt ? o.expiresAt.toISOString() : null,
    createdAt: o.createdAt.toISOString(),
  }))

  // Recent purchases (last 20).
  const purchases = await db.addOnPurchase.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 20,
  })
  const recentPurchases = purchases.map((p) => ({
    id: p.id,
    metric: p.metric as Phase9Metric,
    quantity: p.quantity,
    amountInr: p.amountInr,
    status: p.status,
    appliesToMonthKey: p.appliesToMonthKey,
    createdAt: p.createdAt.toISOString(),
  }))

  // Warnings (≥80%) + hard limits (≥100%).
  const warnings: AdminUsageOverview["warnings"] = []
  const hardLimits: AdminUsageOverview["hardLimits"] = []
  for (const [m, summary] of Object.entries(metrics) as [Phase9Metric, MetricUsageSummary][]) {
    if (summary.unlimited) continue
    if (summary.percentUsed >= 100) {
      hardLimits.push({
        metric: m,
        used: summary.used,
        limit: summary.limit,
        message: summary.isOverLimit
          ? `${m.replace("_", " ")} limit reached — you've used ${summary.used} of ${summary.limit}. Buy more or upgrade.`
          : `${m.replace("_", " ")} at ${summary.percentUsed}% — action required soon.`,
      })
    } else if (summary.percentUsed >= 80) {
      warnings.push({
        metric: m,
        percentUsed: summary.percentUsed,
        message: `${m.replace("_", " ")} at ${summary.percentUsed}% of your plan limit (${summary.used} / ${summary.limit}).`,
      })
    }
  }

  return {
    tenantId,
    monthKey: currentMonthKey(),
    planTier,
    planName: planConfig.name,
    isAiEmployeeTier,
    metrics,
    activeOverrides,
    recentPurchases,
    warnings,
    hardLimits,
  }
}

// ─── Purchase add-on capacity ───────────────────────────────────────────────
// Records an AddOnPurchase + creates a UsageAllowanceOverride for the
// additional limit. The purchase record is the receipt; the override is the
// actual limit increment.
//
// Pricing (the founder's monetisation decision is flagged but the metering +
// enforcement is built regardless — Phase 9 spec requirement #6).
//   team_seats: ₹499 / seat / month  (single-seat add-on — flat monthly fee)
//   ai_usage: ₹199 / 1000 calls        (one-shot top-up for the current month)
//   broadcasts: ₹99 / 100 messages     (one-shot top-up for the current month)
//   connected_channels: ₹299 / channel / month
//
// These are passed through unchanged to the AddOnPurchase row. The route can
// override them if the founder decides on different prices.
export interface AddOnPrice {
  unitPriceInr: number
  unitLabel: string // "seat / month" | "1000 calls" | "100 messages" | "channel / month"
}

export const ADDON_PRICES: Record<Phase9Metric, AddOnPrice> = {
  team_seats: { unitPriceInr: 499, unitLabel: "seat / month" },
  ai_usage: { unitPriceInr: 199, unitLabel: "1000 calls" },
  broadcasts: { unitPriceInr: 99, unitLabel: "100 messages" },
  connected_channels: { unitPriceInr: 299, unitLabel: "channel / month" },
}

export interface PurchaseAddOnInput {
  tenantId: string
  metric: Phase9Metric
  quantity: number // number of units (seats, 1000 calls, 100 messages, channels)
  // Optional override of the unit price (for promo codes / founder adjustments).
  unitPriceInr?: number
  notes?: string
}

export interface PurchaseAddOnResult {
  purchase: {
    id: string
    metric: Phase9Metric
    quantity: number
    amountInr: number
    status: string
    appliesToMonthKey: string
  }
  override: {
    id: string
    additionalLimit: number
  }
  newEffectiveLimit: number
}

export async function purchaseAddOn(input: PurchaseAddOnInput): Promise<PurchaseAddOnResult> {
  if (input.quantity <= 0) throw new Error("Quantity must be positive")
  if (!["team_seats", "ai_usage", "broadcasts", "connected_channels"].includes(input.metric)) {
    throw new Error("Invalid add-on metric")
  }
  const price = ADDON_PRICES[input.metric]
  const unitPrice = input.unitPriceInr ?? price.unitPriceInr
  // For ai_usage the unit is "1000 calls" — so additional limit = quantity * 1000.
  // For broadcasts the unit is "100 messages" — so additional limit = quantity * 100.
  // For team_seats + connected_channels the unit is 1 — additional limit = quantity.
  let additionalLimit: number
  switch (input.metric) {
    case "ai_usage": additionalLimit = input.quantity * 1000; break
    case "broadcasts": additionalLimit = input.quantity * 100; break
    case "team_seats": additionalLimit = input.quantity; break
    case "connected_channels": additionalLimit = input.quantity; break
  }
  const amountInr = unitPrice * input.quantity
  const monthKey = currentMonthKey()

  // Phase 11: the purchase + override are now created in a single transaction
  // with status="paid" ONLY for the instant (dev-mode / no-payment-gateway)
  // path. The Razorpay path (src/lib/add-on-billing-service.ts) creates the
  // AddOnPurchase with status="pending" first, then flips it to "paid" +
  // creates the override after the Razorpay webhook confirms the payment.
  // This function is the instant path — used by the Phase 9 test suite +
  // the dev-mode "Buy Add-on" button (which skips Razorpay in DEV MODE).
  const [purchase, override] = await db.$transaction([
    db.addOnPurchase.create({
      data: {
        tenantId: input.tenantId,
        metric: input.metric,
        quantity: input.quantity,
        amountInr,
        status: "paid",
        appliesToMonthKey: monthKey,
        notes: input.notes,
        paidAt: new Date(),
      },
    }),
    db.usageAllowanceOverride.create({
      data: {
        tenantId: input.tenantId,
        metric: input.metric,
        additionalLimit,
        reason: "purchased",
        // For ai_usage + broadcasts, the override expires at end of the
        // current month (since it's a one-shot top-up for that billing month).
        // For team_seats + connected_channels, the override is permanent
        // (the seat / channel stays until the owner downgrades).
        expiresAt: input.metric === "ai_usage" || input.metric === "broadcasts"
          ? endOfMonth()
          : null,
      },
    }),
  ])

  const newEffectiveLimit = await getEffectiveLimit(input.tenantId, input.metric)

  return {
    purchase: {
      id: purchase.id,
      metric: purchase.metric as Phase9Metric,
      quantity: purchase.quantity,
      amountInr: purchase.amountInr,
      status: purchase.status,
      appliesToMonthKey: purchase.appliesToMonthKey,
    },
    override: {
      id: override.id,
      additionalLimit: override.additionalLimit,
    },
    newEffectiveLimit,
  }
}

// ─── Grant an allowance manually (operator action, no purchase) ────────────
// Used by MindStack's internal team to grant a customer extra capacity as a
// courtesy / promo / SLA fix. Creates a UsageAllowanceOverride with reason
// "granted". No AddOnPurchase row (since no payment).
export async function grantAllowance(
  tenantId: string,
  metric: Phase9Metric,
  additionalLimit: number,
  reason?: string,
  expiresAt?: Date | null,
): Promise<{ override: { id: string; additionalLimit: number; expiresAt: string | null }; newEffectiveLimit: number }> {
  if (additionalLimit <= 0) throw new Error("additionalLimit must be positive")
  const override = await db.usageAllowanceOverride.create({
    data: {
      tenantId,
      metric,
      additionalLimit,
      reason: reason || "granted",
      expiresAt: expiresAt ?? null,
    },
  })
  const newEffectiveLimit = await getEffectiveLimit(tenantId, metric)
  return {
    override: {
      id: override.id,
      additionalLimit: override.additionalLimit,
      expiresAt: override.expiresAt ? override.expiresAt.toISOString() : null,
    },
    newEffectiveLimit,
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function currentMonthKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  return `${y}-${m}`
}

function endOfMonth(date: Date = new Date()): Date {
  // Last instant of the current month: first of next month - 1ms.
  const d = new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0)
  return new Date(d.getTime() - 1)
}
