// src/lib/r5-marketer/ab-testing.ts
//
// R5 Marketer — Phase 4: A/B Testing Framework.
//
// Generates 2 variants of a broadcast for A/B testing, splits the audience
// 50/50 using deterministic hash-based assignment (reuses R1's ab-testing.ts),
// executes both broadcasts, and compares the performance to identify the winner.
//
// Phase 4 Do Not #2: Do NOT run A/B tests with <100 recipients.
// Phase 4 Do Not #3: Do NOT run more than 1 A/B test per day per tenant.

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import { getVariant } from "../r1-receptionist/ab-testing"
import { createBroadcast, executeBroadcast } from "../broadcast-service"
import type { R5Opportunity } from "./opportunity-detector"

// ─── 3.1 generateABTestVariants ──────────────────────────────────────────────

export async function generateABTestVariants(
  tenantId: string,
  opportunity: R5Opportunity,
  businessName: string,
): Promise<{ variantA: string; variantB: string; testDimension: string }> {
  // Determine the test dimension based on opportunity type
  const testDimension = determineTestDimension(opportunity.type)

  // Closed-loop learning fix: load the owner's R5MarketingPreferences (set by
  // applyABTestInsights from prior A/B test winners) so the "control" variant A
  // uses the previously-winning offer type / tone / time. Variant B tests the
  // opposite. This closes the A/B test learning loop — the analyzer's insights
  // now actually affect future variant generation.
  let preferredOfferType: string | null = null
  let preferredTone: string | null = null
  let preferredBroadcastTime: string | null = null
  try {
    const { getR5Preferences } = await import("./learning-service")
    const prefs = await getR5Preferences(tenantId)
    preferredOfferType = prefs.preferredOfferType
    preferredTone = prefs.preferredTone
    preferredBroadcastTime = prefs.preferredBroadcastTime
  } catch {}

  // Generate variant A (the "control" — uses the owner's previously-winning preferences)
  let variantA = ""
  let variantB = ""

  try {
    const systemPrompt = `You are a marketing copywriter for an Indian business. Write a WhatsApp broadcast message. Keep it under 500 chars. Use ₹ for amounts. Include a clear CTA + 1-2 emojis.`
    const promptA = buildVariantPrompt(opportunity, businessName, "A", { preferredOfferType, preferredTone, preferredBroadcastTime })
    variantA = await simpleChat(systemPrompt, promptA)
    variantA = variantA.trim().slice(0, 500)

    const promptB = buildVariantPrompt(opportunity, businessName, "B", { preferredOfferType, preferredTone, preferredBroadcastTime })
    variantB = await simpleChat(systemPrompt, promptB)
    variantB = variantB.trim().slice(0, 500)
  } catch (err: any) {
    console.error("[r5-ab-test] LLM variant generation failed:", err?.message || err)
    // Fallback: use the opportunity offer as variant A + a variation as variant B
    const offer = opportunity.actionData?.offer || "special offer"
    variantA = `🎉 Special offer at ${businessName}! ${offer}. Reply YES to claim! 🙏`
    variantB = `🪔 Exclusive deal at ${businessName}! ${offer}. Visit us today! 🎁`
  }

  return { variantA, variantB, testDimension }
}

// ─── 3.2 executeABTestBroadcast ──────────────────────────────────────────────

export async function executeABTestBroadcast(
  tenantId: string,
  proposalId: string,
): Promise<{ broadcastAId?: string; broadcastBId?: string; error?: string }> {
  try {
    // Load the proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R5" },
    })
    if (!proposal) return { error: "Proposal not found" }
    if (proposal.status !== "approved" && proposal.status !== "pending") {
      return { error: `Proposal already ${proposal.status}` }
    }

    const actionData = JSON.parse(proposal.actionData || "{}")
    const variantA = actionData.variantA || actionData.content || ""
    const variantB = actionData.variantB || ""

    if (!variantA || !variantB) {
      return { error: "Missing A/B test variants in proposal actionData" }
    }

    // Phase 5: Persist the test dimension so the analyzer can read it directly
    // from R5CampaignPerformance (no JOIN through AiActionProposal.actionData needed)
    const testDimension = actionData.testDimension || determineTestDimension(opportunityTypeFromProposal(proposal))

    // Phase 4 Do Not #2: check recipient count
    // Load all opted-in customers
    const customers = await db.customer.findMany({
      where: { tenantId, isOptedIn: true, phone: { not: "" } },
      select: { id: true, phone: true, name: true },
      take: 500,
    }).catch(() => [])

    if (customers.length < 100) {
      // Not enough recipients — fall back to sending variant A only
      const broadcast = await createBroadcast(tenantId, {
        name: `${proposal.title} (A only — insufficient for A/B)`,
        message: variantA,
        channel: "whatsapp",
        audienceType: "all",
        aiGenerated: true,
      })
      await executeBroadcast(broadcast.id)
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: { status: "executed", executedAt: new Date(), executionResultJson: JSON.stringify({ broadcastId: broadcast.id, note: "A/B test skipped (<100 recipients)" }) },
      })
      return { broadcastAId: broadcast.id }
    }

    // Split the audience 50/50 using deterministic hash-based assignment
    const audienceA: Array<{ id: string; phone: string; name: string | null }> = []
    const audienceB: Array<{ id: string; phone: string; name: string | null }> = []
    for (const c of customers) {
      const variant = getVariant({ tenantId, experimentName: "broadcast_format_v1", customerIdentifier: c.id || c.phone })
      if (variant === "A") audienceA.push(c)
      else audienceB.push(c)
    }

    // Create broadcast A
    const broadcastA = await createBroadcast(tenantId, {
      name: `${proposal.title} (Variant A)`,
      message: variantA,
      channel: "whatsapp",
      audienceType: "individuals",
      audienceFilter: { phones: audienceA.map((c) => c.phone) },
      aiGenerated: true,
    })

    // Create broadcast B
    const broadcastB = await createBroadcast(tenantId, {
      name: `${proposal.title} (Variant B)`,
      message: variantB,
      channel: "whatsapp",
      audienceType: "individuals",
      audienceFilter: { phones: audienceB.map((c) => c.phone) },
      aiGenerated: true,
    })

    // Execute both broadcasts
    const resultA = await executeBroadcast(broadcastA.id)
    const resultB = await executeBroadcast(broadcastB.id)

    // Update the proposal
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          broadcastAId: broadcastA.id,
          broadcastBId: broadcastB.id,
          sentA: resultA.sent,
          sentB: resultB.sent,
          audienceA: audienceA.length,
          audienceB: audienceB.length,
        }),
      },
    })

    // Create R5CampaignPerformance rows for each variant
    // Phase 5: also persist abTestDimension so the analyzer can group results
    await db.r5CampaignPerformance.create({
      data: {
        tenantId,
        broadcastId: broadcastA.id,
        proposalId,
        sentCount: resultA.sent,
        failedCount: resultA.failed,
        abTestVariant: "A",
        abTestDimension: testDimension,
        costPaise: Math.round(resultA.sent * 0.42 * 100),
      },
    }).catch(() => {})

    await db.r5CampaignPerformance.create({
      data: {
        tenantId,
        broadcastId: broadcastB.id,
        proposalId,
        sentCount: resultB.sent,
        failedCount: resultB.failed,
        abTestVariant: "B",
        abTestDimension: testDimension,
        costPaise: Math.round(resultB.sent * 0.42 * 100),
      },
    }).catch(() => {})

    return { broadcastAId: broadcastA.id, broadcastBId: broadcastB.id }
  } catch (err: any) {
    console.error("[r5-ab-test] executeABTestBroadcast failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}

// ─── 3.3 getABTestResults ─────────────────────────────────────────────────────

export async function getABTestResults(
  tenantId: string,
  broadcastAId: string,
  broadcastBId: string,
): Promise<{
  variantA: { responseRate: number; conversionRate: number }
  variantB: { responseRate: number; conversionRate: number }
  winner: "A" | "B" | "tie"
}> {
  const [perfA, perfB] = await Promise.all([
    db.r5CampaignPerformance.findFirst({ where: { tenantId, broadcastId: broadcastAId } }).catch(() => null),
    db.r5CampaignPerformance.findFirst({ where: { tenantId, broadcastId: broadcastBId } }).catch(() => null),
  ])

  const responseRateA = perfA && perfA.deliveredCount > 0 ? perfA.replyCount / perfA.deliveredCount : 0
  const conversionRateA = perfA && perfA.deliveredCount > 0 ? perfA.conversionCount / perfA.deliveredCount : 0
  const responseRateB = perfB && perfB.deliveredCount > 0 ? perfB.replyCount / perfB.deliveredCount : 0
  const conversionRateB = perfB && perfB.deliveredCount > 0 ? perfB.conversionCount / perfB.deliveredCount : 0

  const diff = Math.abs(conversionRateA - conversionRateB)
  const winner: "A" | "B" | "tie" = diff < 0.02 ? "tie" : conversionRateA > conversionRateB ? "A" : "B"

  return {
    variantA: { responseRate: responseRateA, conversionRate: conversionRateA },
    variantB: { responseRate: responseRateB, conversionRate: conversionRateB },
    winner,
  }
}

// ─── 3.4 checkABTestEligibility ──────────────────────────────────────────────
//
// Phase 4 Do Not #2 + #3: Check if an A/B test can be run for this tenant.

export async function checkABTestEligibility(tenantId: string): Promise<{ eligible: boolean; reason?: string }> {
  // Do Not #2: <100 opted-in customers
  const customerCount = await db.customer.count({
    where: { tenantId, isOptedIn: true, phone: { not: "" } },
  }).catch(() => 0)

  if (customerCount < 100) {
    return { eligible: false, reason: "Need at least 100 opted-in customers for A/B testing" }
  }

  // Do Not #3: already ran an A/B test today
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const todayABTest = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R5",
      proposalType: "broadcast",
      status: { in: ["pending", "executed"] },
      createdAt: { gte: startOfDay },
      actionData: { contains: "variantB" },
    },
    select: { id: true },
  }).catch(() => null)

  if (todayABTest) {
    return { eligible: false, reason: "Already running an A/B test today" }
  }

  return { eligible: true }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function determineTestDimension(opportunityType: string): string {
  switch (opportunityType) {
    case "festival": return "subject_line"
    case "cross_sell": return "offer_type"
    case "upsell": return "cta"
    case "churn_winback": return "tone"
    default: return "offer_type"
  }
}

// Phase 5: extract the opportunity type from a proposal's actionData JSON.
// Falls back to "festival" if no opportunityType field is found (the most
// common A/B test use case per Phase 4 prompt).
function opportunityTypeFromProposal(proposal: { actionData: string | null }): string {
  try {
    const data = JSON.parse(proposal.actionData || "{}")
    if (data.opportunityType) return data.opportunityType
    // Fall back to the title keyword scan
    const title = (data.title || "").toLowerCase()
    if (title.includes("winback") || title.includes("churn")) return "churn_winback"
    if (title.includes("slow")) return "slow_stock"
    if (title.includes("festival") || title.includes("diwali") || title.includes("holi")) return "festival"
    if (title.includes("cross")) return "cross_sell"
    if (title.includes("upsell")) return "upsell"
  } catch {}
  return "festival"
}

function buildVariantPrompt(
  opp: R5Opportunity,
  businessName: string,
  variant: "A" | "B",
  prefs?: { preferredOfferType: string | null; preferredTone: string | null; preferredBroadcastTime: string | null },
): string {
  const offer = opp.actionData?.offer || "special offer"

  // Closed-loop learning: if the owner has a preferred offer type from prior
  // A/B test winners, use it as the "control" (variant A). Variant B tests the
  // opposite. If no preference exists yet, default to: A = percentage, B = flat.
  let variantAOffer = "percentage discount (e.g. '20% off')"
  let variantBOffer = "flat discount (e.g. '₹100 off')"
  if (prefs?.preferredOfferType === "flat") {
    variantAOffer = "flat discount (e.g. '₹100 off')"
    variantBOffer = "percentage discount (e.g. '20% off')"
  } else if (prefs?.preferredOfferType === "percentage") {
    variantAOffer = "percentage discount (e.g. '20% off')"
    variantBOffer = "flat discount (e.g. '₹100 off')"
  }

  // Tone preference: if preferredTone is set, use it for variant A
  let toneHint = ""
  if (variant === "A") {
    if (prefs?.preferredTone === "casual") toneHint = " Use a casual, friendly tone."
    else if (prefs?.preferredTone === "formal") toneHint = " Use a formal, respectful tone."
  } else {
    if (prefs?.preferredTone === "casual") toneHint = " Use a formal, respectful tone (different from variant A)."
    else if (prefs?.preferredTone === "formal") toneHint = " Use a casual, friendly tone (different from variant A)."
    else toneHint = " Use a different tone from variant A."
  }

  const variantInstructions = variant === "A"
    ? `Use a ${variantAOffer}.`
    : `Use a ${variantBOffer}. Different from variant A.`

  return `Write a WhatsApp broadcast for ${businessName}.
Opportunity: ${opp.title}
Offer: ${offer}
${variantInstructions}${toneHint}
Keep it under 500 chars. Include a clear CTA + 1-2 emojis.`
}
