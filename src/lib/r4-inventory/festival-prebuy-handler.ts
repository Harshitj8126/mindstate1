// src/lib/r4-inventory/festival-prebuy-handler.ts
//
// R4 Inventory Manager — Phase 4: Festival Prebuy Handler.
//
// When R4 detects a festival prebuy opportunity, it groups all festival-demand
// products by supplier into a single PO per supplier (not one PO per product).
// On owner approval, R4 creates the bulk PO with all items in one go.

import { db } from "@/lib/db"
import { createPurchaseOrderMulti } from "./po-creator"
import type { R4Opportunity } from "./opportunity-detector"
import type { R4InventoryContext } from "./inventory-context-builder"

// ─── 3.1 handleFestivalPrebuyOpportunity ─────────────────────────────────────

export async function handleFestivalPrebuyOpportunity(
  tenantId: string,
  opportunities: R4Opportunity[],
  ctx: R4InventoryContext,
): Promise<string[]> {
  const proposalIds: string[] = []

  try {
    // Group opportunities by supplier
    const bySupplier = new Map<string, R4Opportunity[]>()
    for (const opp of opportunities) {
      if (opp.type !== "festival_prebuy") continue
      const supplierKey = opp.actionData.supplierId || "manual"
      if (!bySupplier.has(supplierKey)) bySupplier.set(supplierKey, [])
      bySupplier.get(supplierKey)!.push(opp)
    }

    // For each supplier group, create a single festival_prebuy proposal
    for (const [supplierKey, opps] of bySupplier) {
      const supplierId = supplierKey === "manual" ? null : supplierKey
      const supplierName = opps[0].actionData.supplierName || "Unknown supplier"
      const festivalName = opps[0].actionData.festivalName || ctx.upcomingFestival?.name || "Festival"

      // Dedup: check for existing festival_prebuy proposal for this festival + supplier within 7 days
      const existing = await db.aiActionProposal.findFirst({
        where: {
          tenantId, roleId: "R4", proposalType: "festival_prebuy",
          createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        },
        select: { id: true, actionData: true },
      }).catch(() => null)

      if (existing) {
        try {
          const data = JSON.parse(existing.actionData || "{}")
          if (data.festivalName === festivalName && data.supplierId === supplierId) continue // Duplicate
        } catch {}
      }

      // Build the items array
      const items = opps.map((opp) => ({
        productId: opp.actionData.productId,
        productName: opp.actionData.productName,
        suggestedQty: opp.actionData.suggestedQty || 0,
        unitCost: opp.actionData.unitCost || 0,
        lineTotal: (opp.actionData.suggestedQty || 0) * (opp.actionData.unitCost || 0),
      }))
      const totalCost = items.reduce((s, i) => s + i.lineTotal, 0)

      const proposal = await db.aiActionProposal.create({
        data: {
          tenantId,
          roleId: "R4",
          proposalType: "festival_prebuy",
          title: `Festival Prebuy (${festivalName}): ${opps.length} items from ${supplierName} — ₹${totalCost.toFixed(0)}`,
          description: `Festival "${festivalName}" in ${ctx.upcomingFestival?.daysUntil || 14} days. Bulk prebuy PO for ${opps.length} items from ${supplierName}. Total: ₹${totalCost.toFixed(0)}. Items: ${items.map((i) => `${i.productName} (${i.suggestedQty})`).join(", ")}.`,
          actionData: JSON.stringify({
            source: "r4_inventory",
            opportunityType: "festival_prebuy",
            festivalName,
            daysUntil: ctx.upcomingFestival?.daysUntil || 14,
            multiplier: ctx.upcomingFestival?.multiplier || 3,
            supplierId,
            supplierName,
            items,
            totalCost,
          }),
          status: "pending",
          autonomyTier: 2,
          priority: "medium",
          estimatedCostPaise: Math.round(totalCost * 100),
        },
      })

      proposalIds.push(proposal.id)

      // Publish review.draft_ready
      try {
        const { publishReviewDraftReady } = await import("./event-publishing")
        await publishReviewDraftReady(tenantId, proposal.id, "festival_prebuy", `Festival Prebuy (${festivalName}): ${opps.length} items from ${supplierName}, ₹${totalCost.toFixed(0)}`)
      } catch {}
    }

    return proposalIds
  } catch (err: any) {
    console.error("[r4-festival] handleFestivalPrebuyOpportunity failed:", err?.message || err)
    return proposalIds
  }
}

// ─── 3.2 executeApprovedFestivalPrebuyProposal ──────────────────────────────

export async function executeApprovedFestivalPrebuyProposal(
  tenantId: string,
  proposalId: string,
): Promise<{ poId?: string | null; error?: string }> {
  try {
    // 1. Load the proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R4", proposalType: "festival_prebuy" },
    })
    if (!proposal) return { error: "Proposal not found" }

    const actionData = JSON.parse(proposal.actionData || "{}")
    const supplierId = actionData.supplierId
    const festivalName = actionData.festivalName || "Festival"
    const items: Array<{ productId: string; productName: string; suggestedQty: number; unitCost: number }> = actionData.items || []

    // 2. Load the tenant's businessType
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return { error: "Tenant not found" }

    // 3. Create the PO with all items
    const poItems = items.map((item) => ({
      itemId: item.productId,
      name: item.productName,
      quantity: item.suggestedQty,
      unitPrice: item.unitCost,
    }))

    const poResult = await createPurchaseOrderMulti(tenantId, tenant.businessType, poItems, supplierId, {
      notes: `Festival prebuy for ${festivalName}`,
      createdBy: "R4",
      opportunityType: "festival_prebuy",
    })

    // 4. Update the proposal
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          poId: poResult.poId,
          poType: poResult.poType,
          festivalName,
        }),
      },
    })

    // 5. Create R4InventoryPerformance rows for each product
    if (poResult.poId) {
      for (const item of items) {
        await db.r4InventoryPerformance.create({
          data: {
            tenantId,
            proposalId,
            purchaseOrderId: poResult.poId,
            poType: poResult.poType,
            productId: item.productId,
            productType: "inventory_item", // default — Phase 5 will read from actionData
            productName: item.productName,
            orderedQty: item.suggestedQty,
            orderedAt: new Date(),
            unitCostPaise: Math.round((item.unitCost || 0) * 100),
            totalCostPaise: Math.round(item.suggestedQty * (item.unitCost || 0) * 100),
          },
        }).catch(() => {})
      }
    }

    // 6. Publish events
    try {
      const { publishPodDrafted, publishReviewDraftReady } = await import("./event-publishing")
      if (poResult.poId) {
        await publishPodDrafted(tenantId, poResult.poId, supplierId, actionData.totalCost || 0, items.map((i) => ({ productId: i.productId, quantity: i.suggestedQty })))
      }
      await publishReviewDraftReady(tenantId, proposalId, "po_created", `Festival Prebuy PO created: ${festivalName} — ₹${(actionData.totalCost || 0).toFixed(0)} from ${actionData.supplierName || "supplier"}`)
    } catch {}

    return { poId: poResult.poId }
  } catch (err: any) {
    console.error("[r4-festival] executeApprovedFestivalPrebuyProposal failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}
