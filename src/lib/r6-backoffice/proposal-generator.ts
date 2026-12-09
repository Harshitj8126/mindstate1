// src/lib/r6-backoffice/proposal-generator.ts
//
// R6 Back-Office Assistant — Phase 1A: Proposal Generator.
// 24h dedup across ALL statuses + LLM title/description + publishes review.draft_ready.

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import type { R6Opportunity } from "./opportunity-detector"

export async function generateProposal(tenantId: string, opportunity: R6Opportunity): Promise<string | null> {
  // 1. Dedup: 24h across ALL statuses (R5 closed-loop fix)
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId, roleId: "R6", proposalType: opportunity.actionType,
      createdAt: { gte: new Date(Date.now() - 86400000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const existingData = JSON.parse(existing.actionData || "{}")
      if (existingData.type === opportunity.type) {
        if (opportunity.type === "gst_due_soon" || opportunity.type === "tds_due_soon") {
          if (existingData.complianceType === opportunity.actionData.complianceType) return null
        } else {
          return null
        }
      }
    } catch {}
  }

  // 2. Generate LLM title + description
  let title = opportunity.title
  let description = opportunity.description
  try {
    let language = "en"
    try {
      const { getBriefingLanguage } = await import("../r7-assistant/multilingual")
      language = await getBriefingLanguage(tenantId)
    } catch {}

    const systemPrompt =
      `You are the Back-Office Assistant at an Indian small business. Write a clear, actionable proposal title + description in ${language}. ` +
      `Title: <=80 chars, start with an action verb (Generate, Send, File, Review, Investigate, Propose). ` +
      `Description: 2-3 sentences explaining what + why + estimated value. Use Rs. for amounts (Indian number formatting). ` +
      `Format: TITLE|DESCRIPTION`
    const userPrompt = `Opportunity type: ${opportunity.type}\nSeverity: ${opportunity.severity}\nDefault title: ${opportunity.title}\nDefault description: ${opportunity.description}\nEstimated cost: Rs.${(opportunity.estimatedCostPaise / 100).toFixed(2)}\nEstimated value: Rs.${(opportunity.estimatedValuePaise / 100).toFixed(2)}\n\nWrite a proposal title + description. Format: TITLE|DESCRIPTION`

    const response = await simpleChat(systemPrompt, userPrompt)
    const parts = response.split("|")
    if (parts.length >= 2) {
      title = parts[0].trim().slice(0, 80)
      description = parts[1].trim().slice(0, 300)
    } else {
      description = response.trim().slice(0, 300)
    }
  } catch (err: any) {
    console.warn("[r6-proposal-gen] LLM title/description failed, using default:", err?.message || err)
  }

  // 3. Create the proposal
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R6",
      proposalType: opportunity.actionType,
      title,
      description,
      actionData: JSON.stringify({
        source: "r6_backoffice",
        type: opportunity.type,
        ...opportunity.actionData,
      }),
      status: "pending",
      autonomyTier: opportunity.autonomyTier,
      behaviorMode: "predictive",
      priority: opportunity.severity === "critical" || opportunity.severity === "high" ? "high" : "medium",
      estimatedCostPaise: opportunity.estimatedCostPaise,
      estimatedValuePaise: opportunity.estimatedValuePaise,
    },
  })

  return proposal.id
}

export async function generateAllProposals(
  tenantId: string,
  opportunities: R6Opportunity[],
): Promise<{ created: number; skipped: number }> {
  let created = 0
  let skipped = 0

  for (const opp of opportunities) {
    const proposalId = await generateProposal(tenantId, opp)
    if (proposalId) {
      created++
      try {
        const { publishReviewDraftReady } = await import("./event-publishing")
        await publishReviewDraftReady(tenantId, proposalId, opp.actionType, opp.title)
      } catch {}
      try {
        await db.aiActionLog.create({
          data: {
            tenantId, roleId: "R6", proposalId,
            actionType: "r6_proposal_generated",
            behaviorMode: "predictive",
            authorityTier: opportunity_autonomy_tier_label(opp.autonomyTier),
            reasoningTrace: JSON.stringify({
              itemType: opp.actionType, actionId: opp.type,
              severity: opp.severity, autonomyTier: opp.autonomyTier,
              timestamp: new Date().toISOString(),
            }),
            result: `R6 proposal generated: ${opp.title.slice(0, 60)}`,
            duration: 0,
          },
        })
      } catch {}
    } else {
      skipped++
    }
  }
  return { created, skipped }
}

function opportunity_autonomy_tier_label(tier: number): string {
  if (tier === 0) return "autonomous"
  if (tier === 1) return "notify_only"
  return "approval_gated"
}
