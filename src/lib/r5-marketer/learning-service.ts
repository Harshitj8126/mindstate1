// src/lib/r5-marketer/learning-service.ts
//
// R5 Marketer — Phase 5: Learning Service.
//
// R5 learns from the owner's proposal decisions. Every time the owner approves
// or rejects an R5 proposal, trackProposalOutcome writes an AiActionLog row.
// The computeR5Preferences function (run daily before opportunity detection)
// analyzes the last 30 days of AiActionLog rows + updates R5MarketingPreferences:
//   1. Approval rate per opportunity type — approved / (approved + rejected).
//   2. Ignored opportunities — types with <10% approval rate over 5+ occurrences
//      → suppressed from future daily ticks (added to ignoredOpportunities).
//   3. Preferred types — types with >80% approval rate (stored in
//      approvedCampaignTypes JSON with their rates).
//
// Phase 5 Do Not #1: "Do NOT suppress opportunity types with <5 occurrences.
// Need enough data to make a suppression decision."

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ProposalOutcome = "approved" | "rejected"

export interface R5Preferences {
  approvedCampaignTypes: Record<string, number> // opportunityType → approval rate (0..1)
  preferredBroadcastTime: string | null          // "09:00" | "18:00" | ...
  preferredOfferType: string | null              // "percentage" | "flat" | "bogo" | "free_shipping"
  preferredTone: string | null                   // "formal" | "casual" | "festive"
  ignoredOpportunities: string[]                 // ["slow_stock", "seasonal_trend", ...]
  occurrences: Record<string, number>            // opportunityType → total occurrences (for the >=5 check)
}

// ─── Constants (Phase 5 Do Not #1) ───────────────────────────────────────────

const LEARNING_WINDOW_DAYS = 30
const MIN_OCCURRENCES_FOR_SUPPRESSION = 5
const SUPPRESSION_APPROVAL_THRESHOLD = 0.10    // <10% approval → suppress
const PREFERRED_APPROVAL_THRESHOLD = 0.80      // >80% approval → preferred

// ─── 3.1 trackProposalOutcome ─────────────────────────────────────────────────
//
// Records whether a proposal was approved or rejected. Called from
// approval-workflow.ts after the proposal's status has been updated.
// Writes to AiActionLog with the R7-style reasoningTrace JSON shape:
//   { itemType: proposalType, actionId: opportunityType, outcome, proposalId, timestamp }

export async function trackProposalOutcome(
  tenantId: string,
  proposalId: string,
  outcome: ProposalOutcome,
): Promise<void> {
  try {
    // Load the proposal to extract proposalType + opportunityType
    const proposal = await db.aiActionProposal.findUnique({
      where: { id: proposalId },
      select: { proposalType: true, actionData: true, title: true },
    }).catch(() => null)

    if (!proposal) {
      console.warn(`[r5-learning] trackProposalOutcome: proposal ${proposalId} not found`)
      return
    }

    // Extract the opportunityType from the proposal's actionData JSON
    let opportunityType = "unknown"
    try {
      const data = JSON.parse(proposal.actionData || "{}")
      if (typeof data.opportunityType === "string") {
        opportunityType = data.opportunityType
      } else {
        // Fall back to inferring from the title
        const title = (proposal.title || "").toLowerCase()
        if (title.includes("winback") || title.includes("churn")) opportunityType = "churn_winback"
        else if (title.includes("slow")) opportunityType = "slow_stock"
        else if (title.includes("festival") || title.includes("diwali") || title.includes("holi")) opportunityType = "festival"
        else if (title.includes("cross")) opportunityType = "cross_sell"
        else if (title.includes("upsell")) opportunityType = "upsell"
        else if (title.includes("seasonal")) opportunityType = "seasonal_trend"
        else if (title.includes("sentiment")) opportunityType = "sentiment_decline"
        else if (title.includes("ab test") || title.includes("a/b test")) opportunityType = "ab_test"
      }
    } catch {}

    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R5",
        actionType: outcome === "approved" ? "proposal_approved" : "proposal_rejected",
        proposalId,
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          itemType: proposal.proposalType,         // "broadcast" | "campaign" | "asset-promotion"
          actionId: opportunityType,              // "festival" | "churn_winback" | ...
          outcome,
          proposalId,
          timestamp: new Date().toISOString(),
        }),
        result: `R5 proposal ${outcome} — ${proposal.proposalType} (${opportunityType})`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r5-learning] trackProposalOutcome failed:", err?.message || err)
  }
}

// ─── 3.2 computeR5Preferences ─────────────────────────────────────────────────
//
// Runs daily (called from the r5-daily-tick cron before opportunity detection).
// Analyzes the last 30 days of R5 AiActionLog rows + updates R5MarketingPreferences.
//
// Phase 5 Do Not #1: don't suppress with < 5 occurrences.

export async function computeR5Preferences(tenantId: string): Promise<R5Preferences> {
  const thirtyDaysAgo = new Date(Date.now() - LEARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  // Load all R5 proposal_approved / proposal_rejected rows from the last 30 days
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId,
      roleId: "R5",
      actionType: { in: ["proposal_approved", "proposal_rejected"] },
      createdAt: { gte: thirtyDaysAgo },
    },
    select: { actionType: true, reasoningTrace: true },
  }).catch(() => [])

  // Tally approvals + rejections per opportunity type (actionId in the trace)
  const approvals: Record<string, number> = {}
  const rejections: Record<string, number> = {}
  const occurrences: Record<string, number> = {}

  for (const log of logs) {
    let actionId: string | undefined
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      actionId = trace.actionId
    } catch {}
    if (!actionId) continue

    if (log.actionType === "proposal_approved") {
      approvals[actionId] = (approvals[actionId] || 0) + 1
    } else if (log.actionType === "proposal_rejected") {
      rejections[actionId] = (rejections[actionId] || 0) + 1
    }
    occurrences[actionId] = (occurrences[actionId] || 0) + 1
  }

  // Compute approval rate per opportunity type
  const approvedCampaignTypes: Record<string, number> = {}
  const ignoredOpportunities: string[] = []

  const allTypes = new Set([...Object.keys(approvals), ...Object.keys(rejections)])
  for (const type of allTypes) {
    const a = approvals[type] || 0
    const r = rejections[type] || 0
    const total = a + r
    if (total === 0) continue
    const rate = a / total
    approvedCampaignTypes[type] = rate

    // Phase 5 Do Not #1: only suppress with >= 5 occurrences
    if (total >= MIN_OCCURRENCES_FOR_SUPPRESSION && rate < SUPPRESSION_APPROVAL_THRESHOLD) {
      ignoredOpportunities.push(type)
    }
  }

  // Preserve existing preferred offer type / tone / time + the previous
  // ignoredOpportunities list (so we don't un-suppress types the owner manually
  // added to the list — they remain suppressed until 30-day cooldown).
  const existing = await db.r5MarketingPreferences.findUnique({ where: { tenantId } }).catch(() => null)
  const previouslyIgnored: string[] = safeParse(existing?.ignoredOpportunities, [])
  // Merge: union of newly-computed ignored + previously-ignored (deduped)
  const mergedIgnored = Array.from(new Set([...ignoredOpportunities, ...previouslyIgnored]))

  const preferredBroadcastTime = existing?.preferredBroadcastTime ?? null
  const preferredOfferType = existing?.preferredOfferType ?? null
  const preferredTone = existing?.preferredTone ?? null

  // Upsert R5MarketingPreferences
  await db.r5MarketingPreferences.upsert({
    where: { tenantId },
    create: {
      tenantId,
      approvedCampaignTypes: JSON.stringify(approvedCampaignTypes),
      preferredBroadcastTime,
      preferredOfferType,
      preferredTone,
      ignoredOpportunities: JSON.stringify(mergedIgnored),
    },
    update: {
      approvedCampaignTypes: JSON.stringify(approvedCampaignTypes),
      preferredBroadcastTime,
      preferredOfferType,
      preferredTone,
      ignoredOpportunities: JSON.stringify(mergedIgnored),
    },
  }).catch((err: any) => {
    console.error("[r5-learning] upsert R5MarketingPreferences failed:", err?.message || err)
  })

  return {
    approvedCampaignTypes,
    preferredBroadcastTime,
    preferredOfferType,
    preferredTone,
    ignoredOpportunities: mergedIgnored,
    occurrences,
  }
}

// ─── 3.3 shouldSuppressOpportunity ───────────────────────────────────────────
//
// Called by the daily tick cron before generating a proposal for an opportunity.
// Returns true if:
//   (a) the opportunity type is in the ignoredOpportunities list (manual or
//       auto-suppressed), OR
//   (b) the approval rate for this type is <10% AND it has >=5 occurrences
//       (Phase 5 Do Not #1 — minimum 5 occurrences to suppress).

export async function shouldSuppressOpportunity(
  tenantId: string,
  opportunityType: string,
): Promise<boolean> {
  const prefs = await getR5Preferences(tenantId)

  // (a) In the ignored list
  if (prefs.ignoredOpportunities.includes(opportunityType)) return true

  // (b) Approval rate < 10% AND >= 5 occurrences (Phase 5 Do Not #1)
  const rate = prefs.approvedCampaignTypes[opportunityType]
  if (rate !== undefined && rate < SUPPRESSION_APPROVAL_THRESHOLD) {
    const occurrences = prefs.occurrences[opportunityType] || 0
    if (occurrences >= MIN_OCCURRENCES_FOR_SUPPRESSION) {
      return true
    }
  }

  return false
}

// ─── getR5Preferences (helper for the dashboard + other modules) ──────────────

export async function getR5Preferences(tenantId: string): Promise<R5Preferences> {
  const row = await db.r5MarketingPreferences.findUnique({ where: { tenantId } }).catch(() => null)

  if (!row) {
    return {
      approvedCampaignTypes: {},
      preferredBroadcastTime: null,
      preferredOfferType: null,
      preferredTone: null,
      ignoredOpportunities: [],
      occurrences: {},
    }
  }

  // Re-derive occurrences from AiActionLog (so the suppression check is fresh)
  const thirtyDaysAgo = new Date(Date.now() - LEARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId,
      roleId: "R5",
      actionType: { in: ["proposal_approved", "proposal_rejected"] },
      createdAt: { gte: thirtyDaysAgo },
    },
    select: { reasoningTrace: true },
  }).catch(() => [])

  const occurrences: Record<string, number> = {}
  for (const log of logs) {
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      const actionId = trace.actionId
      if (actionId) occurrences[actionId] = (occurrences[actionId] || 0) + 1
    } catch {}
  }

  return {
    approvedCampaignTypes: safeParse(row.approvedCampaignTypes, {}),
    preferredBroadcastTime: row.preferredBroadcastTime,
    preferredOfferType: row.preferredOfferType,
    preferredTone: row.preferredTone,
    ignoredOpportunities: safeParse(row.ignoredOpportunities, []),
    occurrences,
  }
}

// ─── Helper: safe JSON.parse ──────────────────────────────────────────────────

function safeParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}
