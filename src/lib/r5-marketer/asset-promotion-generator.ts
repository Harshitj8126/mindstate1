// src/lib/r5-marketer/asset-promotion-generator.ts
//
// R5 Marketer — Phase 4: ASSET Promotion Proposal Generator.
//
// Creates AiActionProposal rows with proposalType="asset-promotion" for
// paid promotions on the ASSET consumer marketplace. Uses the LLM to
// generate the promotion title + body, estimates the cost via
// asset-promotion-pricing.ts, and checks the wallet balance via
// asset-promotion-wallet.ts.

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import { calculatePromoCost, formatPaiseAsInr } from "../asset-promotion-pricing"
import { getWalletBalance } from "../asset-promotion-wallet"
import { getAudienceSizes } from "../asset-promotion-service"
import type { R5Opportunity } from "./opportunity-detector"

// ─── 1.1 generateAssetPromotionProposal ──────────────────────────────────────

export async function generateAssetPromotionProposal(
  tenantId: string,
  opportunity: R5Opportunity,
): Promise<string | null> {
  try {
    // Dedup: check if a similar promotion proposal exists (same objective + within 7 days)
    const existing = await db.aiActionProposal.findFirst({
      where: {
        tenantId,
        roleId: "R5",
        proposalType: "asset-promotion",
        status: "pending",
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true, actionData: true },
    }).catch(() => null)

    if (existing) {
      try {
        const data = JSON.parse(existing.actionData || "{}")
        if (data.opportunityType === opportunity.type) return null
      } catch {}
    }

    // 1. Determine the promotion objective based on opportunity type
    const objective = determineObjective(opportunity.type)

    // 2. Determine the audience type
    const audienceType = "followers" // default — followers of the storefront

    // 3. Get the audience size
    let audienceSize = 100 // default
    try {
      const sizes = await getAudienceSizes(tenantId)
      if (sizes && typeof sizes.followers === "number") {
        audienceSize = sizes.followers
      }
    } catch {}

    // 4. Generate the promotion title + body using the LLM
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    })
    const businessName = tenant?.name || "your business"

    let title = `${opportunity.title}`
    let body = opportunity.description.slice(0, 150)

    try {
      const systemPrompt = `You are a marketing copywriter for an Indian business marketplace app (ASSET). Write a compelling promotion. Title: ≤50 chars. Body: ≤150 chars. Use ₹ for amounts. Include 1 emoji. Be exciting + action-oriented.`
      const userPrompt = `Business: ${businessName}\nOpportunity: ${opportunity.title}\nOffer: ${opportunity.actionData?.offer || "special offer"}\nType: ${opportunity.type}\nWrite a promotion title + body. Format: TITLE|BODY`
      const response = await simpleChat(systemPrompt, userPrompt)
      const parts = response.split("|")
      if (parts.length >= 2) {
        title = parts[0].trim().slice(0, 50)
        body = parts[1].trim().slice(0, 150)
      } else {
        title = response.slice(0, 50)
        body = opportunity.description.slice(0, 150)
      }
    } catch (err: any) {
      console.warn("[r5-asset-gen] LLM content generation failed, using fallback:", err?.message || err)
    }

    // 5. Estimate the cost
    let costPaise = 0
    try {
      const costResult = calculatePromoCost(audienceSize)
      costPaise = costResult.totalPaise
    } catch {}

    // 6. Check the wallet balance
    let walletBalancePaise = 0
    try {
      walletBalancePaise = await getWalletBalance(tenantId)
    } catch {}

    // Phase 4 Do Not #1: do NOT create if wallet balance is insufficient
    if (walletBalancePaise < costPaise) {
      console.warn(`[r5-asset-gen] Insufficient wallet balance: ${formatPaiseAsInr(walletBalancePaise)} < ${formatPaiseAsInr(costPaise)} — skipping`)
      return null
    }

    // 7. Create the proposal
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R5",
        proposalType: "asset-promotion",
        title: `ASSET Promotion: ${title}`,
        description: `${opportunity.description}\n\nObjective: ${objective}\nAudience: ${audienceType} (${audienceSize} recipients)\nCost: ${formatPaiseAsInr(costPaise)}\nWallet balance: ${formatPaiseAsInr(walletBalancePaise)}`,
        actionData: JSON.stringify({
          source: "r5_marketer",
          opportunityType: opportunity.type,
          objective,
          audienceType,
          audienceSize,
          title,
          body,
          ctaType: "visit_storefront",
          ctaUrl: "", // will be filled by the executor
          costPaise,
          walletBalancePaise,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: opportunity.severity === "high" ? "high" : "medium",
        estimatedReach: audienceSize,
        estimatedCostPaise: costPaise,
      },
    })

    // Publish events
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "asset-promotion", `ASSET Promotion: ${title}`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r5-asset-gen] generateAssetPromotionProposal failed:", err?.message || err)
    return null
  }
}

// ─── Helper: determine promotion objective ──────────────────────────────────

function determineObjective(opportunityType: string): string {
  switch (opportunityType) {
    case "festival": return "footfall"
    case "slow_stock": return "listing_spotlight"
    case "cross_sell": return "listing_spotlight"
    case "upsell": return "footfall"
    case "seasonal_trend": return "footfall"
    case "churn_winback": return "footfall"
    case "ab_test": return "footfall"
    default: return "footfall"
  }
}
