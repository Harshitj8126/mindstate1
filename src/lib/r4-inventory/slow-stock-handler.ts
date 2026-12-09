// src/lib/r4-inventory/slow-stock-handler.ts
//
// R4 Inventory Manager — Phase 4: Slow-Stock Handler (R4 → R5 Delegation).
//
// When R4 detects slow-moving stock, the optimal action is a clearance broadcast
// to the customer base — and R5 is the AI Employee that generates broadcasts.
// R4 creates a slow_stock_discount AiActionProposal; on owner approval, R4
// calls R5's generateBroadcastContent + creates a broadcast AiActionProposal
// on R5's behalf. R5's normal approval flow then takes over.

import { db } from "@/lib/db"
import type { R4Opportunity } from "./opportunity-detector"

// ─── 1.1 handleSlowStockOpportunity ──────────────────────────────────────────

export async function handleSlowStockOpportunity(
  tenantId: string,
  opportunity: R4Opportunity,
): Promise<string | null> {
  try {
    // Do Not #2: Skip restaurant (slow-moving = wastage, not clearance broadcast)
    if (opportunity.actionData.productType === "rest_inventory") return null

    // 1. Compute the discount
    const lastSoldAt = opportunity.actionData.lastSoldAt
    const daysSince = lastSoldAt
      ? Math.floor((Date.now() - new Date(lastSoldAt).getTime()) / (24 * 60 * 60 * 1000))
      : 999
    let discount = 15
    if (daysSince > 180) discount = 40
    else if (daysSince > 90) discount = 25

    // 2. Determine the target audience
    let targetAudience = "Regular"
    if (opportunity.actionData.productType === "salon_product") {
      targetAudience = "previous_buyers" // customers who previously bought this product
    } else {
      targetAudience = "Regular+High-LTV" // R5's auto-segmentation segments
    }

    // 3. Create the proposal
    const currentStock = opportunity.actionData.currentStock || 0
    const unitCost = opportunity.actionData.unitCost || 0
    const estimatedValue = currentStock * unitCost * (1 - discount / 100)

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "slow_stock_discount",
        title: `Slow-Moving Clearance: ${opportunity.actionData.productName} — ${discount}% off`,
        description: `"${opportunity.actionData.productName}" hasn't sold in ${daysSince > 365 ? "ever" : `${daysSince} days`}. ${currentStock} units in stock. Propose a ${discount}% clearance discount broadcast to the "${targetAudience}" audience. Estimated recoverable value: ₹${estimatedValue.toFixed(0)}.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "slow_moving",
          productId: opportunity.actionData.productId,
          productName: opportunity.actionData.productName,
          productType: opportunity.actionData.productType,
          currentStock,
          discount,
          targetAudience,
          estimatedValue,
          unitCost,
          unitPrice: opportunity.actionData.unitPrice || 0,
          lastSoldAt: lastSoldAt || null,
          daysSinceLastSale: daysSince,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "low",
      },
    })

    // 4. Publish review.draft_ready (R7 includes in the briefing)
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "slow_stock_discount", `Slow-Moving Clearance: ${opportunity.actionData.productName} (${discount}% off)`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-slow-stock] handleSlowStockOpportunity failed:", err?.message || err)
    return null
  }
}

// ─── 1.2 executeApprovedSlowStockDiscountProposal ────────────────────────────

export async function executeApprovedSlowStockDiscountProposal(
  tenantId: string,
  proposalId: string,
): Promise<{ broadcastProposalId?: string; error?: string }> {
  try {
    // 1. Load the R4 proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R4", proposalType: "slow_stock_discount" },
    })
    if (!proposal) return { error: "Proposal not found" }

    const actionData = JSON.parse(proposal.actionData || "{}")

    // 2. Load the tenant for businessName + language
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, businessType: true },
    })
    if (!tenant) return { error: "Tenant not found" }

    let language = "en"
    try {
      const { getBriefingLanguage } = await import("../r7-assistant/multilingual")
      language = await getBriefingLanguage(tenantId)
    } catch {}

    // 3. Construct an R5Opportunity
    const r5Opportunity = {
      type: "slow_stock" as const,
      severity: "low" as const,
      title: `Slow-Stock Clearance: ${actionData.productName}`,
      description: `Clearance broadcast for slow-moving product "${actionData.productName}".`,
      actionType: "broadcast" as const,
      actionData: {
        productId: actionData.productId,
        productName: actionData.productName,
        offer: `${actionData.discount}% off ${actionData.productName}`,
        audienceType: "segment",
        audienceFilter: { segment: actionData.targetAudience === "previous_buyers" ? "Regular" : actionData.targetAudience },
      },
      estimatedReach: actionData.currentStock || 0,
      estimatedRevenue: actionData.estimatedValue || 0,
      estimatedCost: 0,
    }

    // 4. Call R5's generateBroadcastContent
    let broadcastContent = `🎉 ${actionData.discount}% off ${actionData.productName}! Reply YES to claim. Limited stock! 🛒`
    try {
      const { generateBroadcastContent } = await import("../r5-marketer/broadcast-generator")
      const result = await generateBroadcastContent(tenantId, r5Opportunity as any, tenant.name, language)
      broadcastContent = result.content
    } catch (err: any) {
      console.warn("[r4-slow-stock] R5 generateBroadcastContent failed, using fallback:", err?.message || err)
    }

    // 5. Create an R5 broadcast proposal on R5's behalf
    const r5Proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R5",
        proposalType: "broadcast",
        title: `Slow-Stock Clearance Broadcast: ${actionData.productName} (${actionData.discount}% off)`,
        description: `Auto-generated by R4 Inventory Manager (delegated from slow_stock_discount proposal ${proposalId}). Broadcast content: "${broadcastContent.slice(0, 100)}...". Target audience: ${actionData.targetAudience}.`,
        actionData: JSON.stringify({
          source: "r5_marketer",
          opportunityType: "slow_stock",
          content: broadcastContent,
          productId: actionData.productId,
          productName: actionData.productName,
          audienceType: "segment",
          audienceFilter: { segment: actionData.targetAudience === "previous_buyers" ? "Regular" : actionData.targetAudience },
        }),
        status: "pending", // Do Not #1: owner must approve the R5 broadcast separately
        autonomyTier: 2,
        priority: "medium",
      },
    })

    // 6. Update the R4 proposal
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          delegatedToR5: true,
          r5ProposalId: r5Proposal.id,
          broadcastContent: broadcastContent.slice(0, 200),
        }),
      },
    })

    // 7. Publish review.draft_ready for the R5 proposal
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, r5Proposal.id, "broadcast", `Slow-Stock Clearance Broadcast: ${actionData.productName} (${actionData.discount}% off)`)
    } catch {}

    return { broadcastProposalId: r5Proposal.id }
  } catch (err: any) {
    console.error("[r4-slow-stock] executeApprovedSlowStockDiscountProposal failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}
