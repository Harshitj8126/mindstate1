// src/lib/r4-inventory/proposal-generator.ts
//
// R4 Inventory Manager — Phase 1A: Proposal Generator.
//
// Converts R4Opportunity objects into AiActionProposal rows (with roleId="R4")
// + publishes review.draft_ready events (R7 includes in the next briefing).
//
// Mirrors R5's proposal-generator.ts pattern:
//   - Dedup: checks existing AiActionProposal rows with the same productId +
//     opportunityType within 24 hours (across ALL statuses — closed-loop fix
//     from R5).
//   - Uses the LLM (Gemini Flash via simpleChat) to generate a human-readable
//     title + description in the owner's preferred language (12 Indian
//     languages + Hinglish).
//   - Sets autonomyTier=2 (approval_gated) — all R4 actions cost money + require
//     owner approval.
//   - Publishes review.draft_ready event after each proposal creation (R7
//     includes "New inventory proposal ready" in the next briefing).

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import type { R4Opportunity } from "./opportunity-detector"

// ─── generateProposal ─────────────────────────────────────────────────────

export async function generateProposal(
  tenantId: string,
  opportunity: R4Opportunity,
): Promise<string | null> {
  // Dedup: same productId + same opportunityType within 24 hours (across ALL statuses)
  // Closed-loop fix from R5: previously this only checked status="pending" — so if a
  // proposal was already executed or rejected, a new one could be created within 24h
  // of the OLD one (leading to repeated proposals for the same product after each
  // approval cycle). Now we check ANY status within the 24h window.
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R4",
      proposalType: opportunity.actionType,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const existingData = JSON.parse(existing.actionData || "{}")
      if (existingData.opportunityType === opportunity.type &&
          existingData.productId === opportunity.actionData.productId) {
        return null // Duplicate — skip
      }
    } catch {}
  }

  // Load the tenant for the LLM context (businessName) + the owner's preferred language
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, businessType: true },
  }).catch(() => null)
  const businessName = tenant?.name || "your business"

  // Load the owner's preferred language (mirrors R5's broadcast-generator pattern)
  let language = "en"
  let languageSuffix = ""
  try {
    const { getBriefingLanguage, getR7LanguageSuffix } = await import("../r7-assistant/multilingual")
    language = await getBriefingLanguage(tenantId)
    languageSuffix = getR7LanguageSuffix(language)
  } catch {}

  // Use the LLM to generate a human-readable title + description in the owner's preferred language
  let title = opportunity.title
  let description = opportunity.description
  try {
    const systemPrompt = `You are an inventory manager at an Indian small business (${businessName}). Write a clear, actionable proposal title + description for the business owner. ${languageSuffix}

Rules:
- Title: ≤80 characters, start with an action verb (Reorder, Urgent, Clearance, Quarantine)
- Description: ≤300 characters, include the product name + the suggested action + the business rationale
- Use ₹ for amounts
- Be direct + concise — the owner is busy
- Don't use technical jargon`

    const userPrompt = `Opportunity type: ${opportunity.type}
Product: ${opportunity.actionData.productName}
Current stock: ${opportunity.actionData.currentStock}
Suggested quantity: ${opportunity.actionData.suggestedQty || "N/A"}
Supplier: ${opportunity.actionData.supplierName || "N/A"}
${opportunity.actionData.daysToExpiry !== undefined ? `Days to expiry: ${opportunity.actionData.daysToExpiry}\n` : ""}${opportunity.actionData.daysToOut !== undefined && opportunity.actionData.daysToOut !== null ? `Days to stock-out: ${Math.ceil(opportunity.actionData.daysToOut)}\n` : ""}Estimated value: ₹${Math.round(opportunity.estimatedRevenue)}
Estimated cost: ₹${Math.round(opportunity.estimatedCost)}

Write a proposal title + description. Format: TITLE|DESCRIPTION`

    const response = await simpleChat(systemPrompt, userPrompt)
    const parts = response.split("|")
    if (parts.length >= 2) {
      title = parts[0].trim().slice(0, 80)
      description = parts[1].trim().slice(0, 300)
    } else {
      // LLM didn't follow the format — use the default title + the LLM response as description
      description = response.trim().slice(0, 300)
    }
  } catch (err: any) {
    console.warn("[r4-proposal-gen] LLM title/description generation failed, using default:", err?.message || err)
    // Fallback: use the default title + description (already set above)
  }

  // Create the proposal
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R4",
      proposalType: opportunity.actionType,
      title,
      description,
      actionData: JSON.stringify({
        source: "r4_inventory",
        opportunityType: opportunity.type,
        // Preserve ALL opportunity-specific actionData fields (productId, suggestedQty,
        // supplierId, supplierName, expiryDate, daysToExpiry, daysToOut, lastSoldAt,
        // recallReason, branchId, unitCost, unitPrice, category)
        ...opportunity.actionData,
      }),
      status: "pending",
      autonomyTier: 2, // approval_gated — all R4 actions cost money
      priority: opportunity.severity === "high" ? "high" : opportunity.severity === "medium" ? "medium" : "low",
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
  opportunities: R4Opportunity[],
): Promise<{ created: number; skipped: number }> {
  let created = 0
  let skipped = 0

  for (const opp of opportunities) {
    const proposalId = await generateProposal(tenantId, opp)
    if (proposalId) {
      created++
      // Publish review.draft_ready event (R7 includes in the next briefing)
      try {
        const { publishReviewDraftReady } = await import("./event-publishing")
        await publishReviewDraftReady(tenantId, proposalId, opp.actionType, opp.title)
      } catch {}
    } else {
      skipped++
    }
  }

  return { created, skipped }
}
