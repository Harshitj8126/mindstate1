// src/lib/r4-inventory/overstock-handler.ts
//
// R4 Inventory Manager — Phase 4: Overstock Clearance Handler.
//
// When R4 detects overstock, it either delegates to R5 (clearance broadcast)
// or creates a return-to-supplier proposal (if the supplier accepts returns).

import { db } from "@/lib/db"
import type { R4Opportunity } from "./opportunity-detector"

// ─── 4.1 handleOverstockOpportunity ─────────────────────────────────────────

export async function handleOverstockOpportunity(
  tenantId: string,
  opportunity: R4Opportunity,
): Promise<string | null> {
  try {
    // 1. Compute the discount
    const lastSoldAt = opportunity.actionData.lastSoldAt
    const daysSince = lastSoldAt
      ? Math.floor((Date.now() - new Date(lastSoldAt).getTime()) / (24 * 60 * 60 * 1000))
      : 999
    let discount = 30
    if (daysSince > 180) discount = 70
    else if (daysSince > 90) discount = 50

    // Do Not #3: maximum discount is 70%
    discount = Math.min(discount, 70)

    // 2. Determine the action: clearance broadcast (default) or return-to-supplier
    // For Phase 4, default to clearance broadcast (no supplier return policy check —
    // Phase 5 or later can add the Supplier returnPolicy check)
    const actionType = "overstock_clearance"

    // 3. Create the proposal
    const currentStock = opportunity.actionData.currentStock || 0
    const unitCost = opportunity.actionData.unitCost || 0
    const estimatedValue = currentStock * unitCost * (1 - discount / 100)

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: actionType,
        title: `Overstock Clearance: ${opportunity.actionData.productName} — ${discount}% off`,
        description: `"${opportunity.actionData.productName}" has ${currentStock} units in stock (overstock — last sold ${daysSince > 365 ? "never" : `${daysSince} days ago`}). Stuck capital: ₹${(currentStock * unitCost).toFixed(0)}. Propose a ${discount}% clearance discount broadcast. Estimated recoverable value: ₹${estimatedValue.toFixed(0)}.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "overstock",
          productId: opportunity.actionData.productId,
          productName: opportunity.actionData.productName,
          productType: opportunity.actionData.productType,
          currentStock,
          discount,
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

    // 4. Publish review.draft_ready
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "overstock_clearance", `Overstock Clearance: ${opportunity.actionData.productName} (${discount}% off)`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-overstock] handleOverstockOpportunity failed:", err?.message || err)
    return null
  }
}

// ─── 4.2 executeApprovedOverstockClearanceProposal ───────────────────────────
//
// Same R5 delegation pattern as slow-stock handler.

export async function executeApprovedOverstockClearanceProposal(
  tenantId: string,
  proposalId: string,
): Promise<{ broadcastProposalId?: string; error?: string }> {
  try {
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R4", proposalType: "overstock_clearance" },
    })
    if (!proposal) return { error: "Proposal not found" }

    const actionData = JSON.parse(proposal.actionData || "{}")

    // Load the tenant
    const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } })
    if (!tenant) return { error: "Tenant not found" }

    let language = "en"
    try {
      const { getBriefingLanguage } = await import("../r7-assistant/multilingual")
      language = await getBriefingLanguage(tenantId)
    } catch {}

    // Construct R5Opportunity
    const r5Opportunity = {
      type: "slow_stock" as const,
      severity: "low" as const,
      title: `Overstock Clearance: ${actionData.productName}`,
      description: `Clearance broadcast for overstocked product "${actionData.productName}".`,
      actionType: "broadcast" as const,
      actionData: {
        productId: actionData.productId,
        productName: actionData.productName,
        offer: `${actionData.discount}% off ${actionData.productName}`,
        audienceType: "all",
      },
      estimatedReach: actionData.currentStock || 0,
      estimatedRevenue: actionData.estimatedValue || 0,
      estimatedCost: 0,
    }

    // Call R5's generateBroadcastContent
    let broadcastContent = `🏷️ ${actionData.discount}% off ${actionData.productName}! Limited stock — first come first serve! 🛒`
    try {
      const { generateBroadcastContent } = await import("../r5-marketer/broadcast-generator")
      const result = await generateBroadcastContent(tenantId, r5Opportunity as any, tenant.name, language)
      broadcastContent = result.content
    } catch (err: any) {
      console.warn("[r4-overstock] R5 generateBroadcastContent failed:", err?.message || err)
    }

    // Create R5 broadcast proposal
    const r5Proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R5",
        proposalType: "broadcast",
        title: `Overstock Clearance Broadcast: ${actionData.productName} (${actionData.discount}% off)`,
        description: `Auto-generated by R4 (delegated from overstock_clearance proposal ${proposalId}). Content: "${broadcastContent.slice(0, 100)}...".`,
        actionData: JSON.stringify({
          source: "r5_marketer",
          opportunityType: "slow_stock",
          content: broadcastContent,
          productId: actionData.productId,
          productName: actionData.productName,
          audienceType: "all",
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "low",
      },
    })

    // Update the R4 proposal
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

    // Publish review.draft_ready for the R5 proposal
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, r5Proposal.id, "broadcast", `Overstock Clearance Broadcast: ${actionData.productName} (${actionData.discount}% off)`)
    } catch {}

    return { broadcastProposalId: r5Proposal.id }
  } catch (err: any) {
    console.error("[r4-overstock] executeApprovedOverstockClearanceProposal failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}
