// src/lib/r4-inventory/expiry-clearance-handler.ts
//
// R4 Inventory Manager — Phase 4: Expiry Clearance Handler (R4 → R5 Delegation).
//
// When R4 detects expiring stock, it delegates to R5 to create a clearance
// broadcast with urgency wording + steeper discount than slow-moving.

import { db } from "@/lib/db"
import type { R4Opportunity } from "./opportunity-detector"

// ─── 2.1 handleExpiryClearanceOpportunity ────────────────────────────────────

export async function handleExpiryClearanceOpportunity(
  tenantId: string,
  opportunity: R4Opportunity,
): Promise<string | null> {
  try {
    // 1. Compute the discount: 10% for 30-15d, 20% for 15-7d, 40% for ≤7d
    const daysToExpiry = opportunity.actionData.daysToExpiry || 30
    let discount = 10
    if (daysToExpiry <= 7) discount = 40
    else if (daysToExpiry <= 15) discount = 20

    // 2. Create the proposal
    const currentStock = opportunity.actionData.currentStock || 0
    const unitCost = opportunity.actionData.unitCost || 0
    const estimatedValue = currentStock * unitCost * (1 - discount / 100)

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "expiry_clearance",
        title: `Expiry Clearance: ${opportunity.actionData.productName} — ${discount}% off (expires in ${daysToExpiry}d)`,
        description: `"${opportunity.actionData.productName}" expires in ${daysToExpiry} days. ${currentStock} units in stock (₹${(currentStock * unitCost).toFixed(0)} at risk). Propose a ${discount}% clearance discount broadcast. Estimated recoverable value: ₹${estimatedValue.toFixed(0)}.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "expiry_clearance",
          productId: opportunity.actionData.productId,
          productName: opportunity.actionData.productName,
          productType: opportunity.actionData.productType,
          currentStock,
          discount,
          daysToExpiry,
          expiryDate: opportunity.actionData.expiryDate || null,
          estimatedValue,
          unitCost,
          unitPrice: opportunity.actionData.unitPrice || 0,
          batchNumber: opportunity.actionData.batchNumber || null,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: daysToExpiry <= 7 ? "high" : "medium",
      },
    })

    // 3. Publish review.draft_ready
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "expiry_clearance", `Expiry Clearance: ${opportunity.actionData.productName} (${discount}% off, ${daysToExpiry}d left)`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-expiry] handleExpiryClearanceOpportunity failed:", err?.message || err)
    return null
  }
}

// ─── 2.2 executeApprovedExpiryClearanceProposal ──────────────────────────────

export async function executeApprovedExpiryClearanceProposal(
  tenantId: string,
  proposalId: string,
): Promise<{ broadcastProposalId?: string; error?: string }> {
  try {
    // 1. Load the R4 proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R4", proposalType: "expiry_clearance" },
    })
    if (!proposal) return { error: "Proposal not found" }

    const actionData = JSON.parse(proposal.actionData || "{}")

    // 2. Load the tenant
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    })
    if (!tenant) return { error: "Tenant not found" }

    let language = "en"
    try {
      const { getBriefingLanguage } = await import("../r7-assistant/multilingual")
      language = await getBriefingLanguage(tenantId)
    } catch {}

    // 3. Construct an R5Opportunity with urgency wording
    const offer = `⚠️ Limited time: ${actionData.discount}% off ${actionData.productName} — expires in ${actionData.daysToExpiry} days. Reply YES to claim!`
    const r5Opportunity = {
      type: "slow_stock" as const,
      severity: "high" as const,
      title: `Expiry Clearance: ${actionData.productName}`,
      description: `Urgent clearance for expiring product "${actionData.productName}".`,
      actionType: "broadcast" as const,
      actionData: {
        productId: actionData.productId,
        productName: actionData.productName,
        offer,
        audienceType: "all",
      },
      estimatedReach: actionData.currentStock || 0,
      estimatedRevenue: actionData.estimatedValue || 0,
      estimatedCost: 0,
    }

    // 4. Call R5's generateBroadcastContent
    let broadcastContent = offer
    try {
      const { generateBroadcastContent } = await import("../r5-marketer/broadcast-generator")
      const result = await generateBroadcastContent(tenantId, r5Opportunity as any, tenant.name, language)
      broadcastContent = result.content
    } catch (err: any) {
      console.warn("[r4-expiry] R5 generateBroadcastContent failed, using fallback:", err?.message || err)
    }

    // 5. Create an R5 broadcast proposal
    const r5Proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R5",
        proposalType: "broadcast",
        title: `Expiry Clearance Broadcast: ${actionData.productName} (${actionData.discount}% off, ${actionData.daysToExpiry}d left)`,
        description: `Auto-generated by R4 (delegated from expiry_clearance proposal ${proposalId}). Urgency: expires in ${actionData.daysToExpiry} days. Content: "${broadcastContent.slice(0, 100)}...".`,
        actionData: JSON.stringify({
          source: "r5_marketer",
          opportunityType: "slow_stock",
          content: broadcastContent,
          productId: actionData.productId,
          productName: actionData.productName,
          audienceType: "all",
        }),
        status: "pending", // Do Not #1
        autonomyTier: 2,
        priority: actionData.daysToExpiry <= 7 ? "high" : "medium",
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
      await publishReviewDraftReady(tenantId, r5Proposal.id, "broadcast", `Expiry Clearance Broadcast: ${actionData.productName} (${actionData.discount}% off)`)
    } catch {}

    return { broadcastProposalId: r5Proposal.id }
  } catch (err: any) {
    console.error("[r4-expiry] executeApprovedExpiryClearanceProposal failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}
