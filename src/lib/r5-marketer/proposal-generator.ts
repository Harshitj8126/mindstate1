// src/lib/r5-marketer/proposal-generator.ts
//
// R5 Marketer — Phase 1A: Proposal Generator.
//
// Converts R5Opportunity objects into AiActionProposal rows. Checks for
// duplicates before creating.

import { db } from "@/lib/db"
import type { R5Opportunity } from "./opportunity-detector"

// ─── generateProposal ─────────────────────────────────────────────────────

export async function generateProposal(
  tenantId: string,
  opportunity: R5Opportunity,
): Promise<string | null> {
  // Check for duplicates: same type + same opportunity type + within 24 hours.
  // Closed-loop fix: previously this only checked status="pending" proposals —
  // so if a proposal was already executed or rejected, a new one could be
  // created within 24h of the OLD one (leading to repeated proposals for the
  // same festival/opportunity after each approval cycle). Now we check ANY
  // status (pending/approved/executed/rejected) within the 24h window.
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R5",
      proposalType: opportunity.actionType,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    // Check if the actionData matches (same opportunity type)
    try {
      const existingData = JSON.parse(existing.actionData || "{}")
      if (existingData.opportunityType === opportunity.type) {
        return null // Duplicate — skip
      }
    } catch {}
  }

  // Create the proposal
  // Closed-loop fix: preserve ALL opportunity-specific actionData fields
  // (customerId, churnRiskScore, festivalName, productA/B, offer, items, etc.)
  // by spreading the entire actionData into the proposal. This is critical for
  // the learning service's trackProposalOutcome to extract the opportunityType,
  // for the executor to personalize the broadcast (festival name, product name),
  // and for the dedup check to match on the right fields.
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R5",
      proposalType: opportunity.actionType,
      title: opportunity.title,
      description: opportunity.description,
      actionData: JSON.stringify({
        source: "r5_marketer",
        opportunityType: opportunity.type,
        // Preserve all opportunity-specific fields (festivalName, productA/B,
        // offer, items, audienceType, audienceFilter, content, variantB, etc.)
        ...opportunity.actionData,
      }),
      status: "pending",
      autonomyTier: 2, // approval_gated
      priority: opportunity.severity === "high" ? "high" : "medium",
      estimatedReach: opportunity.estimatedReach,
      estimatedValuePaise: Math.round(opportunity.estimatedRevenue * 100),
      estimatedCostPaise: Math.round(opportunity.estimatedCost * 100),
    },
  })

  return proposal.id
}

// ─── generateAllProposals ────────────────────────────────────────────────────

export async function generateAllProposals(
  tenantId: string,
  opportunities: R5Opportunity[],
): Promise<{ created: number; skipped: number }> {
  let created = 0
  let skipped = 0

  for (const opp of opportunities) {
    const proposalId = await generateProposal(tenantId, opp)
    if (proposalId) {
      created++
      // Phase 3: Publish event to R7 (review.draft_ready) via the event publishing module
      try {
        const { publishReviewDraftReady, publishCampaignProposed } = await import("./event-publishing")
        await publishReviewDraftReady(tenantId, proposalId, opp.actionType, opp.title)
        // Also publish campaign.proposed for campaign-type proposals (→ R6 compliance check)
        if (opp.actionType === "campaign") {
          await publishCampaignProposed(tenantId, proposalId, opp.type, opp.estimatedReach, opp.estimatedRevenue)
        }
      } catch {}
    } else {
      skipped++
    }
  }

  return { created, skipped }
}
