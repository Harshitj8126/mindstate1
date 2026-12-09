// Segmentation Engine — Prompt P07 (Customer Intelligence Layer).
//
// Builds on the Segment + SegmentMembership tables (already in the Prisma
// schema) and the per-customer `autoSegmentCustomer` function in
// customer-intelligence.ts.
//
// Public API:
//   - createDefaultSegments(tenantId): creates the 7 default auto-segments
//       with their auto-criteria. Idempotent (upsert by tenantId + name).
//   - recomputeSegments(tenantId): for each auto-segment, query the matching
//       customers and reconcile the SegmentMembership table (add new, mark
//       old as removed). Does NOT touch manual segments (isAuto=false).
//   - getSegmentStats(tenantId): per-segment count + total LTV + avg churn.
//   - triggerSegmentActions(tenantId): sweep for customers in at-risk /
//       churned / newly-VIP segments who haven't received a win-back /
//       follow-up / VIP-upgrade proposal in the last 7 days, and create
//       AiActionProposals for them. Idempotent per customer per 7d.
//
// Design notes:
//   - The 7 default segments each carry a `criteria` JSON describing the
//     auto-rule. The criteria shape is a superset of what /api/v1/segments
//     POST already understands (segments/minLTV/maxDaysSinceVisit/etc),
//     plus a `__segmentKey` field naming which "primary segment" the rule
//     maps to (so we can write Customer.segment consistently).
//   - recomputeSegments does NOT change Customer.segment (that's
//     autoSegmentCustomer's job, run by the daily recommendation job and
//     by recalculateAllCustomers). It only reconciles SegmentMembership
//     rows so the dashboard's "segment member list" is accurate.
//   - triggerSegmentActions is a safety-net for the segment-change triggers
//     already embedded in autoSegmentCustomer. It catches customers whose
//     LTV / daysSinceVisit drifted into at-risk/churned without a fresh
//     autoSegmentCustomer call (e.g. a customer who simply stopped visiting
//     and never placed another order to trigger recompute).

import { db } from "./db"

// ─── Default segment definitions ─────────────────────────────────────────────
// Each entry maps to one Segment row. The `criteria` JSON is stored on the
// Segment row so /api/v1/segments can resolve members for manual segments
// using the same code path; for auto-segments we read criteria here and
// translate to Prisma where-clauses in resolveAutoMembers().
export interface DefaultSegmentDef {
  name: string
  description: string
  color: string
  // __segmentKey is the Customer.segment value this auto-segment maps to.
  // Used by recomputeSegments to fetch customers whose Customer.segment
  // matches (the source of truth for primary segment). For "high_value"
  // (which overlaps with VIP), we use criteria-based filtering instead.
  segmentKey: string
  // Criteria JSON for documentation + UI display + re-resolution.
  criteria: Record<string, any>
}

export const DEFAULT_SEGMENTS: DefaultSegmentDef[] = [
  {
    name: "VIP Customers",
    description: "LTV ≥ ₹50,000 OR visitCount ≥ 20. Top-tier customers who deserve priority treatment.",
    color: "#9333EA", // purple-600
    segmentKey: "vip",
    criteria: { __segmentKey: "vip", minLTV: 50000, minVisits: 20, _match: "or" },
  },
  {
    name: "Regular Customers",
    description: "visitCount ≥ 5 OR totalOrders ≥ 3. The steady base of repeat customers.",
    color: "#16A34A", // green-600
    segmentKey: "regular",
    criteria: { __segmentKey: "regular", minVisits: 5, minOrders: 3, _match: "or" },
  },
  {
    name: "New Customers",
    description: "totalOrders = 0. First-time or window-shopping customers who haven't purchased yet.",
    color: "#0EA5E9", // sky-500
    segmentKey: "new",
    criteria: { __segmentKey: "new", maxOrders: 0 },
  },
  {
    name: "At-Risk Customers",
    description: "churnRiskScore ≥ 50 OR daysSinceVisit > 45. Need a win-back campaign soon.",
    color: "#F59E0B", // amber-500
    segmentKey: "at_risk",
    criteria: { __segmentKey: "at_risk", minChurnRisk: 50, minDaysSinceVisit: 45, _match: "or" },
  },
  {
    name: "Churned Customers",
    description: "churnRiskScore ≥ 70 OR daysSinceVisit > 90. Likely lost; consider re-engagement.",
    color: "#DC2626", // red-600
    segmentKey: "churned",
    criteria: { __segmentKey: "churned", minChurnRisk: 70, minDaysSinceVisit: 90, _match: "or" },
  },
  {
    name: "Chronic Patients",
    description: "Medical: customers with active prescriptions containing chronic conditions (e.g. diabetes, hypertension).",
    color: "#0891B2", // cyan-600
    segmentKey: "chronic",
    criteria: { __segmentKey: "chronic", requiresIndustry: "medical_store", hasActivePrescription: true },
  },
  {
    name: "High-Value Customers",
    description: "LTV ≥ ₹25,000 but not VIP. Strong mid-tier — nurture toward VIP.",
    color: "#CA8A04", // yellow-600
    segmentKey: "high_value",
    criteria: { __segmentKey: "high_value", minLTV: 25000, maxLTV: 49999.99, excludeSegment: "vip" },
  },
]

// ─── createDefaultSegments ───────────────────────────────────────────────────
// Idempotent: upserts the 7 default Segment rows by (tenantId, name).
// Skips any that already exist (preserves manual edits to color/description
// unless force=true is passed). Always marks them isAuto=true so
// recomputeSegments will pick them up.
export async function createDefaultSegments(
  tenantId: string,
  opts?: { force?: boolean }
): Promise<{ created: number; updated: number; segments: any[] }> {
  let created = 0
  let updated = 0
  const segments: any[] = []

  for (const def of DEFAULT_SEGMENTS) {
    const existing = await db.segment.findFirst({
      where: { tenantId, name: def.name },
      select: { id: true, isAuto: true },
    })

    if (existing) {
      // Update criteria + isAuto + segmentKey on existing (preserves color
      // + description unless force=true).
      const row = await db.segment.update({
        where: { id: existing.id },
        data: {
          isAuto: true,
          criteria: JSON.stringify(def.criteria),
          ...(opts?.force
            ? { description: def.description, color: def.color }
            : {}),
        },
      })
      updated++
      segments.push(row)
    } else {
      const row = await db.segment.create({
        data: {
          tenantId,
          name: def.name,
          description: def.description,
          criteria: JSON.stringify(def.criteria),
          color: def.color,
          isAuto: true,
        },
      })
      created++
      segments.push(row)
    }
  }

  return { created, updated, segments }
}

// ─── recomputeSegments ───────────────────────────────────────────────────────
// For each AUTO segment, query customers matching its criteria and reconcile
// the SegmentMembership table:
//   - Add memberships for customers who match but don't have an active one.
//   - Mark memberships as removedAt = now for customers who no longer match.
//
// Manual segments (isAuto=false) are NOT touched.
//
// Returns per-segment counts (added / removed / total / ltv).
export interface RecomputeSegmentResult {
  segmentId: string
  name: string
  segmentKey: string
  added: number
  removed: number
  totalMembers: number
}

export async function recomputeSegments(
  tenantId: string
): Promise<{ segments: RecomputeSegmentResult[]; totalAdded: number; totalRemoved: number; durationMs: number }> {
  const start = Date.now()
  const autoSegments = await db.segment.findMany({
    where: { tenantId, isAuto: true },
  })

  let totalAdded = 0
  let totalRemoved = 0
  const results: RecomputeSegmentResult[] = []

  // Pre-fetch chronic customer phone→id map (for the chronic segment, which
  // is keyed off MedPrescription rather than Customer.segment).
  let chronicCustomerIds: Set<string> | null = null
  const chronicSeg = autoSegments.find((s) => {
    let crit: any = {}
    try { crit = JSON.parse(s.criteria) } catch {}
    return crit.__segmentKey === "chronic"
  })
  if (chronicSeg) {
    chronicCustomerIds = await resolveChronicCustomerIds(tenantId)
  }

  for (const seg of autoSegments) {
    let crit: any = {}
    try { crit = JSON.parse(seg.criteria) } catch {}
    const segmentKey: string = crit.__segmentKey || seg.name.toLowerCase()

    // Resolve the set of customer IDs who currently match this segment.
    const matchingIds = await resolveAutoMemberIds(tenantId, segmentKey, crit, chronicCustomerIds)

    // Fetch currently-active memberships for this segment.
    const activeMemberships = await db.segmentMembership.findMany({
      where: { segmentId: seg.id, removedAt: null },
      select: { id: true, customerId: true },
    })
    const activeByCustomerId = new Map(
      activeMemberships
        .filter((m) => m.customerId)
        .map((m) => [m.customerId as string, m.id])
    )

    // Add new memberships
    const toAdd: string[] = []
    for (const cid of matchingIds) {
      if (!activeByCustomerId.has(cid)) toAdd.push(cid)
    }

    // Remove memberships for customers no longer matching
    const toRemove: string[] = []
    for (const [cid, mid] of activeByCustomerId.entries()) {
      if (!matchingIds.has(cid)) toRemove.push(mid)
    }

    // Apply changes in bulk
    if (toAdd.length > 0) {
      // Fetch phones for the new members so SegmentMembership.customerPhone
      // is populated (used by the broadcast audience picker).
      const customers = await db.customer.findMany({
        where: { id: { in: toAdd }, tenantId },
        select: { id: true, phone: true },
      })
      const phoneById = new Map(customers.map((c) => [c.id, c.phone]))
      await db.segmentMembership.createMany({
        data: toAdd.map((cid) => ({
          segmentId: seg.id,
          tenantId,
          customerId: cid,
          customerPhone: phoneById.get(cid) || null,
        })),
      })
    }
    if (toRemove.length > 0) {
      await db.segmentMembership.updateMany({
        where: { id: { in: toRemove } },
        data: { removedAt: new Date() },
      })
    }

    // Update Segment.memberCount to reflect current active count.
    const totalMembers = activeByCustomerId.size + toAdd.length - toRemove.length
    await db.segment.update({
      where: { id: seg.id },
      data: { memberCount: Math.max(0, totalMembers) },
    })

    totalAdded += toAdd.length
    totalRemoved += toRemove.length
    results.push({
      segmentId: seg.id,
      name: seg.name,
      segmentKey,
      added: toAdd.length,
      removed: toRemove.length,
      totalMembers: Math.max(0, totalMembers),
    })
  }

  return {
    segments: results,
    totalAdded,
    totalRemoved,
    durationMs: Date.now() - start,
  }
}

// ─── resolveAutoMemberIds ───────────────────────────────────────────────────
// Returns the set of customer IDs who match an auto-segment's criteria.
// For most segments we simply read Customer.segment (the source of truth
// maintained by autoSegmentCustomer). For "high_value" we use criteria-based
// LTV filtering (because it overlaps with VIP — Customer.segment is "vip"
// or "regular", never "high_value"). For "chronic" we use the
// MedPrescription-derived set passed in.
async function resolveAutoMemberIds(
  tenantId: string,
  segmentKey: string,
  crit: any,
  chronicCustomerIds: Set<string> | null
): Promise<Set<string>> {
  // Chronic segment — uses the pre-computed set from MedPrescription.
  if (segmentKey === "chronic") {
    return chronicCustomerIds ?? new Set()
  }

  // High-value segment — LTV ≥ ₹25,000 AND not VIP.
  if (segmentKey === "high_value") {
    const rows = await db.customer.findMany({
      where: {
        tenantId,
        lifetimeValue: { gte: 25000 },
        segment: { not: "vip" },
      },
      select: { id: true },
    })
    return new Set(rows.map((r) => r.id))
  }

  // All other segments — read Customer.segment directly (autoSegmentCustomer
  // is the source of truth). This avoids duplicating the segmentation logic
  // here and stays in sync with computeChurnRisk/autoSegmentCustomer drift.
  const rows = await db.customer.findMany({
    where: { tenantId, segment: segmentKey },
    select: { id: true },
  })
  return new Set(rows.map((r) => r.id))
}

// ─── resolveChronicCustomerIds ───────────────────────────────────────────────
// For medical_store tenants: returns customer IDs whose phone appears on an
// active MedPrescription with chronic-condition indicators (in medications,
// diagnosis, or scheduleDrugs JSON). "Active" = status != 'rejected'.
// Outside medical_store tenants this returns an empty set.
async function resolveChronicCustomerIds(tenantId: string): Promise<Set<string>> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant || tenant.businessType !== "medical_store") return new Set()

  const prescriptions = await db.medPrescription.findMany({
    where: {
      tenantId,
      status: { not: "rejected" },
      // Only consider prescriptions with chronic indicators in medications
      // or diagnosis. We do an in-app filter below because SQLite can't do
      // native JSON ops.
    },
    select: { patientPhone: true, medications: true, diagnosis: true, scheduleDrugs: true },
  })

  const chronicPhones = new Set<string>()
  const chronicKeywords = [
    "diabetes", "diabetic", "hypertension", "bp ", "blood pressure",
    "thyroid", "cholesterol", "asthma", "arthritis", "cardiac", "heart",
    "insulin", "metformin", "amlodipine", "atorvastatin", "glimepiride",
    "telmisartan", "losartan", "rosuvastatin",
  ]
  for (const p of prescriptions) {
    if (!p.patientPhone) continue
    const blob = `${p.medications || ""} ${p.diagnosis || ""} ${p.scheduleDrugs || ""}`.toLowerCase()
    if (chronicKeywords.some((kw) => blob.includes(kw))) {
      chronicPhones.add(p.patientPhone)
    }
  }
  if (chronicPhones.size === 0) return new Set()

  const customers = await db.customer.findMany({
    where: { tenantId, phone: { in: Array.from(chronicPhones) } },
    select: { id: true },
  })
  return new Set(customers.map((c) => c.id))
}

// ─── getSegmentStats ─────────────────────────────────────────────────────────
// Per-segment aggregate: count + total LTV + avg churn risk. Uses the
// Customer.segment field (source of truth) for the 6 standard segments, and
// Segment.membership for any custom segments. Returns both views so the
// dashboard can render a unified table.
export interface SegmentStat {
  segmentKey: string
  name: string
  color: string
  isAuto: boolean
  memberCount: number
  totalLTV: number
  avgChurnRisk: number
  avgLTV: number
}

export async function getSegmentStats(tenantId: string): Promise<{
  segments: SegmentStat[]
  totals: {
    totalCustomers: number
    totalLTV: number
    avgLTV: number
    avgChurnRisk: number
    atRiskCount: number
    churnedCount: number
    vipCount: number
    churnRate: number // (atRisk + churned) / total
  }
}> {
  // Pull all Segment rows (auto + manual) for the tenant.
  const segmentRows = await db.segment.findMany({
    where: { tenantId },
    select: { id: true, name: true, color: true, isAuto: true, criteria: true, memberCount: true },
  })

  // Customer.segment aggregates (used for the 6 standard segments).
  const bySegmentAgg = await db.customer.groupBy({
    by: ["segment"],
    where: { tenantId },
    _count: true,
    _sum: { lifetimeValue: true },
    _avg: { churnRiskScore: true, lifetimeValue: true },
  })
  const aggMap = new Map<
    string,
    { count: number; sumLTV: number; avgChurn: number; avgLTV: number }
  >()
  for (const a of bySegmentAgg) {
    aggMap.set(a.segment, {
      count: a._count,
      sumLTV: a._sum.lifetimeValue || 0,
      avgChurn: a._avg.churnRiskScore || 0,
      avgLTV: a._avg.lifetimeValue || 0,
    })
  }

  const totalCustomers = await db.customer.count({ where: { tenantId } })
  const totalLTVAgg = await db.customer.aggregate({
    where: { tenantId },
    _sum: { lifetimeValue: true },
    _avg: { lifetimeValue: true, churnRiskScore: true },
  })
  const atRiskCount = aggMap.get("at_risk")?.count ?? 0
  const churnedCount = aggMap.get("churned")?.count ?? 0
  const vipCount = aggMap.get("vip")?.count ?? 0
  const churnRate = totalCustomers > 0
    ? ((atRiskCount + churnedCount) / totalCustomers) * 100
    : 0

  // Build the per-segment stats list. For the 6 standard segments we use
  // Customer.segment aggregates. For "high_value" (which is a sub-segment of
  // non-VIP customers with LTV ≥ ₹25k), we count via the SegmentMembership
  // rows that recomputeSegments would have written.
  const stats: SegmentStat[] = []
  for (const seg of segmentRows) {
    let crit: any = {}
    try { crit = JSON.parse(seg.criteria) } catch {}
    const segmentKey: string = crit.__segmentKey || seg.name.toLowerCase()

    if (segmentKey === "high_value") {
      // Use SegmentMembership for high_value (not Customer.segment).
      const memberships = await db.segmentMembership.count({
        where: { segmentId: seg.id, removedAt: null },
      })
      const memberRows = await db.segmentMembership.findMany({
        where: { segmentId: seg.id, removedAt: null, customerId: { not: null } },
        select: { customerId: true },
        take: 2000,
      })
      const customerIds = memberRows.map((m) => m.customerId).filter((x): x is string => !!x)
      let sumLTV = 0
      let avgChurn = 0
      let count = 0
      if (customerIds.length > 0) {
        const agg = await db.customer.aggregate({
          where: { id: { in: customerIds }, tenantId },
          _sum: { lifetimeValue: true },
          _avg: { churnRiskScore: true, lifetimeValue: true },
          _count: true,
        })
        sumLTV = agg._sum.lifetimeValue || 0
        avgChurn = agg._avg.churnRiskScore || 0
        count = agg._count
      }
      stats.push({
        segmentKey,
        name: seg.name,
        color: seg.color,
        isAuto: seg.isAuto,
        memberCount: count || memberships,
        totalLTV: sumLTV,
        avgChurnRisk: avgChurn,
        avgLTV: count > 0 ? sumLTV / count : 0,
      })
    } else if (segmentKey === "chronic") {
      // Chronic: same approach — SegmentMembership rows (chronicCustomerIds).
      const memberRows = await db.segmentMembership.findMany({
        where: { segmentId: seg.id, removedAt: null, customerId: { not: null } },
        select: { customerId: true },
        take: 2000,
      })
      const customerIds = memberRows.map((m) => m.customerId).filter((x): x is string => !!x)
      let sumLTV = 0
      let avgChurn = 0
      let count = 0
      if (customerIds.length > 0) {
        const agg = await db.customer.aggregate({
          where: { id: { in: customerIds }, tenantId },
          _sum: { lifetimeValue: true },
          _avg: { churnRiskScore: true, lifetimeValue: true },
          _count: true,
        })
        sumLTV = agg._sum.lifetimeValue || 0
        avgChurn = agg._avg.churnRiskScore || 0
        count = agg._count
      }
      stats.push({
        segmentKey,
        name: seg.name,
        color: seg.color,
        isAuto: seg.isAuto,
        memberCount: count,
        totalLTV: sumLTV,
        avgChurnRisk: avgChurn,
        avgLTV: count > 0 ? sumLTV / count : 0,
      })
    } else {
      // Standard segments — use Customer.segment aggregates.
      const agg = aggMap.get(segmentKey)
      stats.push({
        segmentKey,
        name: seg.name,
        color: seg.color,
        isAuto: seg.isAuto,
        memberCount: agg?.count ?? 0,
        totalLTV: agg?.sumLTV ?? 0,
        avgChurnRisk: agg?.avgChurn ?? 0,
        avgLTV: agg?.avgLTV ?? 0,
      })
    }
  }

  return {
    segments: stats,
    totals: {
      totalCustomers,
      totalLTV: totalLTVAgg._sum.lifetimeValue || 0,
      avgLTV: totalLTVAgg._avg.lifetimeValue || 0,
      avgChurnRisk: totalLTVAgg._avg.churnRiskScore || 0,
      atRiskCount,
      churnedCount,
      vipCount,
      churnRate,
    },
  }
}

// ─── triggerSegmentActions ──────────────────────────────────────────────────
// Sweep for customers in at-risk / churned / newly-VIP segments who haven't
// received a win-back / follow-up / VIP-upgrade AiActionProposal in the last
// 7 days, and create proposals for them.
//
// This is a SAFETY-NET for the segment-change triggers already embedded in
// autoSegmentCustomer (which fires on actual segment changes). It catches:
//   - Customers who drifted into at-risk/churned without an orderEvent to
//     trigger autoSegmentCustomer.
//   - Customers whose segment was manually overridden to "vip" or "at_risk"
//     (no automatic trigger fires in that path).
//
// Idempotency: dedupes by checking for any existing AiActionProposal with
// the same (customerId, triggerKind) in the last 7 days. The triggerKind is
// encoded in actionData.trigger = "segment_sweep_<kind>".
export interface TriggerActionResult {
  winBackProposals: number
  churnFollowups: number
  vipUpgrades: number
  totalCreated: number
  skipped: number
  durationMs: number
}

const TRIGGER_DEDUP_WINDOW_DAYS = 7

export async function triggerSegmentActions(
  tenantId: string
): Promise<TriggerActionResult> {
  const start = Date.now()
  const cutoff = new Date(Date.now() - TRIGGER_DEDUP_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  // Fetch the 3 target segments' customers (segment field on Customer).
  const [atRiskCustomers, churnedCustomers, vipCustomers] = await Promise.all([
    db.customer.findMany({
      where: { tenantId, segment: "at_risk" },
      select: { id: true, name: true, phone: true, lifetimeValue: true, churnRiskScore: true, lastVisitAt: true },
      take: 500,
    }),
    db.customer.findMany({
      where: { tenantId, segment: "churned" },
      select: { id: true, name: true, phone: true, lifetimeValue: true, churnRiskScore: true, lastVisitAt: true },
      take: 500,
    }),
    db.customer.findMany({
      where: { tenantId, segment: "vip" },
      select: { id: true, name: true, phone: true, lifetimeValue: true, visitCount: true, lastSegmentChangeAt: true },
      take: 500,
    }),
  ])

  // Fetch existing proposals within dedup window to avoid duplicates.
  // We filter by trigger markers in actionData JSON.
  const existingRecent = await db.aiActionProposal.findMany({
    where: {
      tenantId,
      createdAt: { gte: cutoff },
      OR: [
        { actionData: { contains: "segment_sweep_win_back" } },
        { actionData: { contains: "segment_sweep_churn_followup" } },
        { actionData: { contains: "segment_sweep_vip_upgrade" } },
      ],
    },
    select: { actionData: true },
  })
  const dedupKeys = new Set<string>()
  for (const p of existingRecent) {
    try {
      const data = JSON.parse(p.actionData)
      if (data.customerId && data.trigger) {
        dedupKeys.add(`${data.customerId}:${data.trigger}`)
      }
    } catch {}
  }

  let winBackProposals = 0
  let churnFollowups = 0
  let vipUpgrades = 0
  let skipped = 0
  const toCreate: any[] = []

  // Win-back for at-risk customers
  for (const c of atRiskCustomers) {
    const trigger = "segment_sweep_win_back"
    const key = `${c.id}:${trigger}`
    if (dedupKeys.has(key)) {
      skipped++
      continue
    }
    const displayName = c.name || c.phone || "customer"
    toCreate.push({
      tenantId,
      proposalType: "broadcast",
      title: `Win-back campaign for ${displayName}`,
      description: `Customer ${displayName} is in the "at_risk" segment (churn risk ${Math.round(c.churnRiskScore)}, last visit ${c.lastVisitAt ? Math.floor((Date.now() - c.lastVisitAt.getTime()) / (1000 * 60 * 60 * 24)) : "?"} days ago). Suggest a personalised win-back broadcast with a small discount or check-in message.`,
      actionData: JSON.stringify({
        customerId: c.id,
        customerName: displayName,
        customerPhone: c.phone,
        trigger,
        segment: "at_risk",
        churnRiskScore: c.churnRiskScore,
        lifetimeValue: c.lifetimeValue,
        suggestedAudienceType: "individuals",
        suggestedAudienceFilter: { phones: c.phone ? [c.phone] : [] },
      }),
      status: "pending",
      autonomyTier: 2,
      priority: "high",
    })
    dedupKeys.add(key)
    winBackProposals++
  }

  // Churn follow-up for churned customers
  for (const c of churnedCustomers) {
    const trigger = "segment_sweep_churn_followup"
    const key = `${c.id}:${trigger}`
    if (dedupKeys.has(key)) {
      skipped++
      continue
    }
    const displayName = c.name || c.phone || "customer"
    toCreate.push({
      tenantId,
      proposalType: "followup",
      title: `Churned customer follow-up: ${displayName}`,
      description: `Customer ${displayName} is in the "churned" segment (churn risk ${Math.round(c.churnRiskScore)}). Suggested actions: a re-engagement broadcast with a "we miss you" offer; flag the owner for a personal call if LTV was high (current LTV: ₹${Math.round(c.lifetimeValue)}).`,
      actionData: JSON.stringify({
        customerId: c.id,
        customerName: displayName,
        customerPhone: c.phone,
        trigger,
        segment: "churned",
        churnRiskScore: c.churnRiskScore,
        lifetimeValue: c.lifetimeValue,
      }),
      status: "pending",
      autonomyTier: 2,
      priority: "high",
    })
    dedupKeys.add(key)
    churnFollowups++
  }

  // VIP upgrade notification for customers who became VIP in last 7 days
  // (lastSegmentChangeAt within dedup window) — only the truly new VIPs.
  for (const c of vipCustomers) {
    // Only fire for customers whose lastSegmentChangeAt is within the dedup
    // window AND is non-null (i.e. they just became VIP).
    if (!c.lastSegmentChangeAt) {
      skipped++
      continue
    }
    if (c.lastSegmentChangeAt.getTime() < cutoff.getTime()) {
      // Long-time VIP — skip (already notified, or didn't change recently).
      skipped++
      continue
    }
    const trigger = "segment_sweep_vip_upgrade"
    const key = `${c.id}:${trigger}`
    if (dedupKeys.has(key)) {
      skipped++
      continue
    }
    const displayName = c.name || c.phone || "customer"
    toCreate.push({
      tenantId,
      proposalType: "insight",
      title: `New VIP customer: ${displayName}`,
      description: `Customer ${displayName} became a VIP (LTV ₹${Math.round(c.lifetimeValue)}, ${c.visitCount} visits). Suggested: send a thank-you + loyalty perk message; tag in CRM as VIP; offer early access to upcoming promos.`,
      actionData: JSON.stringify({
        customerId: c.id,
        customerName: displayName,
        customerPhone: c.phone,
        trigger,
        segment: "vip",
        lifetimeValue: c.lifetimeValue,
        visitCount: c.visitCount,
        lastSegmentChangeAt: c.lastSegmentChangeAt,
      }),
      status: "pending",
      autonomyTier: 1,
      priority: "medium",
    })
    dedupKeys.add(key)
    vipUpgrades++
  }

  // Bulk-insert all proposals in one go.
  if (toCreate.length > 0) {
    await db.aiActionProposal.createMany({ data: toCreate })
  }

  return {
    winBackProposals,
    churnFollowups,
    vipUpgrades,
    totalCreated: toCreate.length,
    skipped,
    durationMs: Date.now() - start,
  }
}
