// src/lib/r5-marketer/campaign-proposal-generator.ts
//
// R5 Marketer — Phase 2: Campaign Proposal Generator.
//
// Converts campaign-type opportunities into AiActionProposal rows with the
// full campaign sequence. Uses existing campaign-templates.ts for pre-built
// templates + the LLM for custom campaigns.

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import { CAMPAIGN_TEMPLATES, getTemplateById, type CampaignStepTemplate, type CampaignTemplate } from "../campaign-templates"
import type { R5Opportunity } from "./opportunity-detector"

// ─── 1.1 generateCampaignProposal ────────────────────────────────────────────

export async function generateCampaignProposal(
  tenantId: string,
  opportunity: R5Opportunity,
  businessName: string,
  businessType: string,
): Promise<string | null> {
  // Check for duplicates
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R5",
      proposalType: "campaign",
      status: "pending",
      createdAt: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) }, // 48h dedup window for campaigns
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.opportunityType === opportunity.type) return null
    } catch {}
  }

  // Generate the campaign steps
  let steps: CampaignStepTemplate[] = []
  let campaignName = opportunity.title
  let templateId: string | undefined

  switch (opportunity.type) {
    case "festival":
      // Use a festival drip template (7-day sequence)
      templateId = "festival_drip"
      steps = generateFestivalDripSteps(opportunity, businessName)
      campaignName = `${opportunity.actionData?.festivalName || "Festival"} Campaign`
      break

    case "churn_winback":
      // Use the winback 30/60/90 template
      templateId = "winback_30_60_90"
      steps = generateWinbackSteps(opportunity, businessName)
      // Closed-loop PII fix: preserve the opportunity title (which uses a
      // PII-safe customer label like "customer abc12345") instead of
      // overriding it to a generic "Winback Campaign". This way the owner
      // can identify WHICH customer the winback is for in the dashboard,
      // while still being PII-safe (no customer name in the title).
      campaignName = opportunity.title
      break

    case "cross_sell":
      // Use a cross-sell nudge template
      templateId = "cross_sell_nudge"
      steps = generateCrossSellSteps(opportunity, businessName)
      campaignName = `Cross-Sell: ${opportunity.actionData?.productA || "Product A"} → ${opportunity.actionData?.productB || "Product B"}`
      break

    case "upsell":
      // Use an upsell template
      templateId = "upsell_sequence"
      steps = generateUpsellSteps(opportunity, businessName)
      campaignName = `VIP Upsell Campaign`
      break

    default:
      // Use the LLM to generate a custom campaign
      steps = await generateCustomCampaignSteps(opportunity, businessName, businessType)
      campaignName = opportunity.title
  }

  // Create the proposal
  // Closed-loop fix: preserve ALL opportunity-specific actionData fields
  // (customerId, churnRiskScore, festivalName, productA/B, etc.) so the
  // executor can personalize the campaign message + the learning service can
  // extract the opportunityType for trackProposalOutcome.
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R5",
      proposalType: "campaign",
      title: campaignName,
      description: opportunity.description,
      actionData: JSON.stringify({
        source: "r5_marketer",
        opportunityType: opportunity.type,
        campaignName,
        templateId,
        steps,
        audienceType: opportunity.actionData?.audienceType || "all",
        audienceFilter: opportunity.actionData?.audienceFilter || {},
        estimatedReach: opportunity.estimatedReach,
        // Preserve opportunity-specific fields (churn_winback: customerId +
        // churnRiskScore for personalization + dedup; festival: festivalName +
        // daysUntil; cross_sell: productA + productB; etc.)
        ...(opportunity.actionData?.customerId ? { customerId: opportunity.actionData.customerId } : {}),
        ...(opportunity.actionData?.churnRiskScore ? { churnRiskScore: opportunity.actionData.churnRiskScore } : {}),
        ...(opportunity.actionData?.festivalName ? { festivalName: opportunity.actionData.festivalName } : {}),
        ...(opportunity.actionData?.daysUntil ? { daysUntil: opportunity.actionData.daysUntil } : {}),
        ...(opportunity.actionData?.productA ? { productA: opportunity.actionData.productA } : {}),
        ...(opportunity.actionData?.productB ? { productB: opportunity.actionData.productB } : {}),
        ...(opportunity.actionData?.offer ? { offer: opportunity.actionData.offer } : {}),
        ...(opportunity.actionData?.season ? { season: opportunity.actionData.season } : {}),
        ...(opportunity.actionData?.items ? { items: opportunity.actionData.items } : {}),
      }),
      status: "pending",
      autonomyTier: 2, // approval_gated
      priority: opportunity.severity === "high" ? "high" : "medium",
      estimatedReach: opportunity.estimatedReach,
      estimatedValuePaise: Math.round(opportunity.estimatedRevenue * 100),
      estimatedCostPaise: Math.round(opportunity.estimatedCost * 100),
    },
  })

  // P1-9 fix: publish events for campaign proposals
  try {
    const { publishReviewDraftReady, publishCampaignProposed } = await import("./event-publishing")
    await publishReviewDraftReady(tenantId, proposal.id, "campaign", campaignName)
    await publishCampaignProposed(tenantId, proposal.id, opportunity.type, opportunity.estimatedReach, opportunity.estimatedRevenue)
  } catch {}

  return proposal.id
}

// ─── 1.2 Festival drip steps (7-day sequence) ────────────────────────────────

function generateFestivalDripSteps(opp: R5Opportunity, businessName: string): CampaignStepTemplate[] {
  const festivalName = opp.actionData?.festivalName || "Festival"
  const offer = opp.actionData?.offer || "special offer"
  return [
    {
      stepNumber: 1, delayHours: 0, messageTemplate: `🎉 ${festivalName} is coming! Stay tuned for a special offer from ${businessName}...`,
      channel: "whatsapp",
    },
    {
      stepNumber: 2, delayHours: 48, messageTemplate: `🪔 ${festivalName} Special at ${businessName}! ${offer}. Reply YES to order!`,
      channel: "whatsapp",
    },
    {
      stepNumber: 3, delayHours: 96, messageTemplate: `⏰ Only 2 days left for the ${festivalName} offer at ${businessName}! Don't miss out.`,
      channel: "whatsapp",
    },
    {
      stepNumber: 4, delayHours: 144, messageTemplate: `Last chance! 🪔 ${festivalName} offer ends today at ${businessName}. Reply YES to claim.`,
      channel: "whatsapp",
    },
  ]
}

// ─── 1.3 Winback steps (30/60/90-day sequence) ───────────────────────────────

function generateWinbackSteps(opp: R5Opportunity, businessName: string): CampaignStepTemplate[] {
  return [
    {
      stepNumber: 1, delayHours: 0, messageTemplate: `Hi, we miss you at ${businessName}! Here's a special offer just for you. Reply YES to claim. 🙏`,
      channel: "whatsapp",
    },
    {
      stepNumber: 2, delayHours: 24 * 30, messageTemplate: `Hi, it's been a while. We'd love to have you back at ${businessName}. Here's 15% off your next visit. Reply YES.`,
      channel: "whatsapp",
    },
    {
      stepNumber: 3, delayHours: 24 * 60, messageTemplate: `Last chance! We miss you at ${businessName}. Here's a flat ₹100 off — no minimum purchase. Reply YES to claim. 🎁`,
      channel: "whatsapp",
    },
  ]
}

// ─── 1.4 Cross-sell steps ────────────────────────────────────────────────────

function generateCrossSellSteps(opp: R5Opportunity, businessName: string): CampaignStepTemplate[] {
  const productA = opp.actionData?.productA || "your recent purchase"
  const productB = opp.actionData?.productB || "a new product"
  const offer = opp.actionData?.offer || "10% off"
  return [
    {
      stepNumber: 1, delayHours: 0, messageTemplate: `Hi, based on your purchase of ${productA}, you might like ${productB} at ${businessName}! ${offer}. Reply YES to order. 🎁`,
      channel: "whatsapp",
    },
    {
      stepNumber: 2, delayHours: 72, messageTemplate: `Still interested in ${productB}? The offer ends soon at ${businessName}. Reply YES to claim. ⏰`,
      channel: "whatsapp",
    },
  ]
}

// ─── 1.5 Upsell steps ───────────────────────────────────────────────────────

function generateUpsellSteps(opp: R5Opportunity, businessName: string): CampaignStepTemplate[] {
  const offer = opp.actionData?.offer || "exclusive offer"
  return [
    {
      stepNumber: 1, delayHours: 0, messageTemplate: `Hi valued customer, as a thank you for your loyalty, enjoy ${offer} at ${businessName}. Reply YES to claim! ✨`,
      channel: "whatsapp",
    },
    {
      stepNumber: 2, delayHours: 48, messageTemplate: `Your exclusive offer at ${businessName} expires in 2 days. Don't miss out! Reply YES to claim. ⏰`,
      channel: "whatsapp",
    },
  ]
}

// ─── 1.6 Custom campaign (LLM) ──────────────────────────────────────────────

async function generateCustomCampaignSteps(opp: R5Opportunity, businessName: string, businessType: string): Promise<CampaignStepTemplate[]> {
  try {
    const systemPrompt = `You are a marketing strategist. Design a 3-step WhatsApp campaign for ${businessName} (${businessType}). Return JSON only: [{"stepNumber":1,"delayHours":0,"messageTemplate":"...","channel":"whatsapp"},...]. Each message under 200 chars.`
    const userPrompt = `Campaign type: ${opp.type}\nDescription: ${opp.description}\nOffer: ${opp.actionData?.offer || "special offer"}`

    const response = await simpleChat(systemPrompt, userPrompt)
    const jsonMatch = response.match(/\[[\s\S]*\]/)
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0])
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((step: any, i: number) => ({
          stepNumber: step.stepNumber || i + 1,
          delayHours: step.delayHours || i * 48,
          messageTemplate: String(step.messageTemplate || "").slice(0, 200),
          channel: "whatsapp",
        }))
      }
    }
  } catch (err: any) {
    console.error("[r5-campaign-gen] LLM campaign generation failed:", err?.message || err)
  }
  // Fallback: simple 2-step campaign
  return [
    { stepNumber: 1, delayHours: 0, messageTemplate: `Special offer at ${businessName}: ${opp.actionData?.offer || "special offer"}. Reply YES to claim!`, channel: "whatsapp" },
    { stepNumber: 2, delayHours: 48, messageTemplate: `Reminder: your offer at ${businessName} expires soon. Reply YES to claim!`, channel: "whatsapp" },
  ]
}
