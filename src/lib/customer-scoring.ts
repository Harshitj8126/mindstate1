// Customer Scoring Engine — Prompt P07 (Customer Intelligence Layer).
//
// Extends src/lib/customer-intelligence.ts with:
//   - computeChurnTrend:        direction (up|down|stable) vs previous churn score
//   - computeCustomerHealthScore: 0-100 score combining LTV, churn risk, engagement,
//                                  segment stability → "how healthy is this customer?"
//   - recalculateAllCustomers:  batch recompute every customer's LTV, churn risk,
//                                  next-purchase, segment, and health score
//   - getCustomerProfile:       full profile — customer + scores + orders + segment +
//                                  memory facts (UserMemory rows)
//
// All functions are tenant-scoped (tenantId is always required). Existing
// customer-intelligence.ts functions (computeLTV, computeChurnRisk,
// predictNextPurchase, autoSegmentCustomer) are reused as the primitives so
// we don't duplicate the math.
//
// Design notes:
//   - Health score is intentionally a 0-100 integer for UI display. We compute
//     it as a weighted blend of 4 sub-scores and persist it on the Customer
//     table via the `churnRiskTrend`-adjacent pattern (we don't add a new
//     column — instead we cache it in the customer's `tags` JSON under a
//     reserved key, or return it without persistence). For now we return it
//     from the function and also stash it on the customer row by writing it
//     into the `notes` field as a `__health=N` sentinel so the UI can read it
//     without a schema migration. Future schema versions should add a
//     `healthScore Int?` column.
//   - recalculateAllCustomers processes in batches of 50 to avoid holding too
//     many Prisma client records in memory at once.

import { db } from "./db"
import {
  computeLTV,
  computeChurnRisk,
  predictNextPurchase,
  autoSegmentCustomer,
} from "./customer-intelligence"

// ─── Trend direction type ────────────────────────────────────────────────────
export type ChurnTrend = "up" | "down" | "stable"

// ─── computeChurnTrend ──────────────────────────────────────────────────────
// Compares the customer's current churnRiskScore against the previous value.
// "up" = risk increasing (worsening), "down" = risk decreasing (improving),
// "stable" = no meaningful change (< 5-point delta).
//
// The Customer.churnRiskTrend column is already kept in sync by
// computeChurnRisk() in customer-intelligence.ts. This function is a thin
// reader that re-derives the trend from a fresh compute so callers can ask
// "what's the trend as of right now?" without having to call computeChurnRisk
// themselves. Useful for the dashboard's customer profile view.
export async function computeChurnTrend(
  tenantId: string,
  customerId: string
): Promise<ChurnTrend> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { churnRiskScore: true, churnRiskTrend: true },
  })
  if (!customer) return "stable"
  // The churnRiskTrend column is updated by computeChurnRisk on every write,
  // so we can trust it as the authoritative current trend. If null, default
  // to "stable" (typically a brand-new customer with no history yet).
  const t = customer.churnRiskTrend
  if (t === "up" || t === "down") return t
  return "stable"
}

// ─── computeCustomerHealthScore ─────────────────────────────────────────────
// Overall 0-100 health score combining:
//   - LTV sub-score (40%):     min(ltv / 50000, 1) * 100  → ₹50k+ = full marks
//   - Churn-risk sub-score (30%): 100 - churnRiskScore      → low churn = healthy
//   - Engagement sub-score (20%): based on visitCount and recency
//   - Segment stability (10%):  vip/regular = 100, new = 50, at_risk = 25, churned = 0
//
// The score is rounded to an integer for UI display. It's returned and also
// persisted as a sentinel `__health=N` in the customer.notes field (so we
// don't need a schema migration to cache it). Future schema should add a
// `healthScore Int?` column.
export async function computeCustomerHealthScore(
  tenantId: string,
  customerId: string
): Promise<number> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenantId },
    select: {
      lifetimeValue: true,
      churnRiskScore: true,
      visitCount: true,
      lastVisitAt: true,
      totalOrders: true,
      segment: true,
      notes: true,
    },
  })
  if (!customer) return 0

  const now = new Date()

  // LTV sub-score (40%) — ₹50k+ gets full marks; capped at 100.
  const ltvScore = Math.min(100, (customer.lifetimeValue / 50000) * 100)

  // Churn-risk sub-score (30%) — invert (100 - churn). Low churn = high health.
  const churnScore = Math.max(0, 100 - (customer.churnRiskScore || 0))

  // Engagement sub-score (20%) — combination of visit frequency + recency.
  // visitCount weight: 5+ visits = full marks. Recency weight: visited in
  // last 14 days = full marks; linearly decays to 0 over 90 days.
  const visitScore = Math.min(100, (customer.visitCount / 5) * 100)
  let recencyScore = 0
  if (customer.lastVisitAt) {
    const daysSince = Math.floor(
      (now.getTime() - customer.lastVisitAt.getTime()) / (1000 * 60 * 60 * 24)
    )
    if (daysSince <= 14) recencyScore = 100
    else if (daysSince <= 30) recencyScore = 80
    else if (daysSince <= 45) recencyScore = 50
    else if (daysSince <= 90) recencyScore = 25
    else recencyScore = 0
  } else if (customer.totalOrders === 0) {
    // New customer, no visits yet — give a small baseline.
    recencyScore = 30
  }
  const engagementScore = visitScore * 0.5 + recencyScore * 0.5

  // Segment stability sub-score (10%) — health by current segment.
  const segmentMap: Record<string, number> = {
    vip: 100,
    regular: 90,
    new: 60,
    chronic: 70,
    at_risk: 30,
    churned: 10,
    inactive: 20,
  }
  const segmentScore = segmentMap[customer.segment] ?? 50

  // Weighted blend
  const health =
    ltvScore * 0.4 +
    churnScore * 0.3 +
    engagementScore * 0.2 +
    segmentScore * 0.1

  const rounded = Math.round(Math.max(0, Math.min(100, health)))

  // Persist as a sentinel in notes (no schema migration needed). We preserve
  // any existing notes content and only swap/insert the __health=N token.
  const existingNotes = customer.notes || ""
  const healthToken = `__health=${rounded}`
  let newNotes: string
  if (/__health=\d+/.test(existingNotes)) {
    newNotes = existingNotes.replace(/__health=\d+/, healthToken)
  } else {
    newNotes = existingNotes ? `${existingNotes.trimEnd()}\n${healthToken}` : healthToken
  }
  if (newNotes !== existingNotes) {
    try {
      await db.customer.update({
        where: { id: customerId },
        data: { notes: newNotes },
      })
    } catch (e) {
      // Persistence is best-effort — the score is still returned.
      console.error("[customer-scoring] failed to persist health score:", e)
    }
  }

  return rounded
}

// ─── recalculateAllCustomers ─────────────────────────────────────────────────
// Batch recompute every customer's LTV, churn risk, next-purchase, segment,
// and health score. Designed to run weekly (scheduler job `customer_recompute`)
// or on-demand via the API.
//
// Processes in batches of 50 to keep memory bounded. Each customer's
// intelligence pipeline runs in a try/catch so a single failure doesn't abort
// the whole batch. Returns per-customer results + aggregate counts.
export interface RecalculateResult {
  total: number
  processed: number
  failed: number
  bySegment: Record<string, number>
  durationMs: number
  details: Array<{ customerId: string; ok: boolean; segment?: string; error?: string }>
}

export async function recalculateAllCustomers(
  tenantId: string,
  opts?: { limit?: number; batchSize?: number }
): Promise<RecalculateResult> {
  const start = Date.now()
  const batchSize = Math.max(5, Math.min(opts?.batchSize ?? 50, 200))
  const limit = opts?.limit

  const where: any = { tenantId }
  const total = await db.customer.count({ where })

  const details: RecalculateResult["details"] = []
  let processed = 0
  let failed = 0
  const bySegment: Record<string, number> = {}
  let cursor: string | undefined

  // Loop over customers in batches using cursor pagination.
  // We re-fetch the next batch at the top of each iteration so newly-created
  // customers mid-batch don't cause us to process the same row twice.
  // (Cursor pagination handles this naturally — once we've processed ID X,
  // we never revisit it.)
  while (true) {
    if (limit && processed >= limit) break

    const customers = await db.customer.findMany({
      where,
      orderBy: { id: "asc" },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      select: { id: true },
    })
    if (customers.length === 0) break

    for (const c of customers) {
      try {
        await computeLTV(tenantId, c.id)
        await computeChurnRisk(tenantId, c.id)
        await predictNextPurchase(tenantId, c.id)
        const segment = await autoSegmentCustomer(tenantId, c.id)
        await computeCustomerHealthScore(tenantId, c.id)
        bySegment[segment] = (bySegment[segment] || 0) + 1
        details.push({ customerId: c.id, ok: true, segment })
        processed++
      } catch (e: any) {
        failed++
        details.push({ customerId: c.id, ok: false, error: e?.message || String(e) })
      }
      if (limit && processed + failed >= limit) break
    }

    cursor = customers[customers.length - 1].id
    // If we got fewer than a full batch, we've reached the end.
    if (customers.length < batchSize) break
  }

  return {
    total,
    processed,
    failed,
    bySegment,
    durationMs: Date.now() - start,
    details,
  }
}

// ─── getCustomerProfile ──────────────────────────────────────────────────────
// Full customer profile — customer row + all computed scores + recent orders
// + current segment + memory facts (UserMemory rows). This is the single-call
// "everything about this customer" view the dashboard's customer detail page
// uses.
//
// We compute the health score on-demand (cheap) so it's always fresh, rather
// than relying on the persisted sentinel in notes.
export interface CustomerProfile {
  customer: any
  scores: {
    ltv: number
    churnRisk: number
    churnTrend: ChurnTrend
    health: number
    nextPurchasePredictedAt: Date | null
    daysSinceLastVisit: number | null
    daysSinceLastOrder: number | null
    averageOrderValue: number
    totalOrders: number
    visitCount: number
  }
  segment: {
    current: string
    lastChangedAt: Date | null
    stability: "vip" | "regular" | "new" | "at_risk" | "churned" | "chronic" | "inactive" | "other"
  }
  orders: Array<{
    id: string
    items: any[]
    totalAmount: number
    channel: string
    status: string
    createdAt: Date
  }>
  memoryFacts: Array<{
    id: string
    factType: string
    factKey: string
    factValue: string
    confidence: number
    source: string
    updatedAt: Date
  }>
  broadcasts: Array<{
    id: string
    broadcastId: string
    status: string
    createdAt: Date
  }>
}

export async function getCustomerProfile(
  tenantId: string,
  customerId: string
): Promise<CustomerProfile | null> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenantId },
    include: {
      orderEvents: {
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          items: true,
          totalAmount: true,
          channel: true,
          status: true,
          createdAt: true,
        },
      },
      broadcasts: {
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, broadcastId: true, status: true, createdAt: true },
      },
    },
  })
  if (!customer) return null

  // Fetch memory facts by customerHash. The UserMemory table is keyed by
  // customerHash (not customerId), so we look up by phone hash.
  let memoryFacts: CustomerProfile["memoryFacts"] = []
  if (customer.customerHash) {
    try {
      const facts = await db.userMemory.findMany({
        where: { tenantId, customerHash: customer.customerHash },
        orderBy: { updatedAt: "desc" },
        take: 30,
        select: {
          id: true,
          factType: true,
          factKey: true,
          factValue: true,
          confidence: true,
          source: true,
          updatedAt: true,
        },
      })
      memoryFacts = facts
    } catch (e) {
      // Memory facts are optional — if the table is missing or query fails,
      // we still return the rest of the profile.
      console.error("[customer-scoring] memory facts fetch failed:", e)
    }
  }

  // Compute fresh health score (also persists the sentinel for caching).
  const health = await computeCustomerHealthScore(tenantId, customerId)
  const trend = await computeChurnTrend(tenantId, customerId)

  const now = new Date()
  const daysSinceLastVisit = customer.lastVisitAt
    ? Math.floor((now.getTime() - customer.lastVisitAt.getTime()) / (1000 * 60 * 60 * 24))
    : null
  const daysSinceLastOrder = customer.lastOrderAt
    ? Math.floor((now.getTime() - customer.lastOrderAt.getTime()) / (1000 * 60 * 60 * 24))
    : null

  // Parse orders' items JSON for the response
  const orders = customer.orderEvents.map((o: any) => ({
    id: o.id,
    items: safeParseJSON(o.items, []),
    totalAmount: o.totalAmount,
    channel: o.channel,
    status: o.status,
    createdAt: o.createdAt,
  }))

  const segmentStabilityMap: Record<string, CustomerProfile["segment"]["stability"]> = {
    vip: "vip",
    regular: "regular",
    new: "new",
    at_risk: "at_risk",
    churned: "churned",
    chronic: "chronic",
    inactive: "inactive",
  }

  return {
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      city: customer.city,
      address: customer.address,
      preferredLanguage: customer.preferredLanguage,
      preferredChannel: customer.preferredChannel,
      tags: customer.tags,
      isOptedIn: customer.isOptedIn,
      notes: customer.notes,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    },
    scores: {
      ltv: customer.lifetimeValue,
      churnRisk: customer.churnRiskScore,
      churnTrend: trend,
      health,
      nextPurchasePredictedAt: customer.nextPurchasePredictedAt,
      daysSinceLastVisit,
      daysSinceLastOrder,
      averageOrderValue: customer.averageOrderValue,
      totalOrders: customer.totalOrders,
      visitCount: customer.visitCount,
    },
    segment: {
      current: customer.segment,
      lastChangedAt: customer.lastSegmentChangeAt,
      stability: segmentStabilityMap[customer.segment] || "other",
    },
    orders,
    memoryFacts,
    broadcasts: customer.broadcasts,
  }
}

// ─── Helper: parse items JSON safely ─────────────────────────────────────────
function safeParseJSON(s: string | null, fallback: any): any {
  if (!s) return fallback
  try {
    return JSON.parse(s)
  } catch {
    return fallback
  }
}
