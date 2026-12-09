// src/lib/r4-inventory/grn-executor.ts
//
// R4 Inventory Manager — Phase 1B: GRN Executor.
//
// Called from approval-workflow.ts:routeExecution when the owner approves an
// R4 GRN proposal (actionData.source === "r4_inventory" + proposalType === "grn").
// Creates a GoodsReceivedNote (per-vertical dispatch), adjusts stock on the
// per-vertical inventory model, logs a StockMovement (for retail), updates the
// PO status, updates the R4InventoryPerformance row (receivedQty, stockAfter,
// actualLeadTimeDays), + publishes review.draft_ready with proposalType="grn"
// (R7 includes "Stock received" in the next briefing).
//
// Phase 1B: the owner has reviewed the GRN proposal + set the actual received
// qty per item (via the dashboard's GRN form — Phase 6 adds this UI). Phase 1B's
// executeApprovedGrnProposal uses the actionData.receivedItems if the owner pre-
// filled them, otherwise assumes receivedQty = orderedQty for all items.

import { db } from "@/lib/db"
import { createGoodsReceivedNoteMulti, type GRNItemInput } from "./grn-creator"

// ─── executeApprovedGrnProposal ───────────────────────────────────────────────

export async function executeApprovedGrnProposal(
  tenantId: string,
  proposalId: string,
): Promise<{ grnId?: string | null; stockAdjusted?: boolean; error?: string }> {
  try {
    // 1. Load the proposal + parse actionData (poId, supplierId, expectedItems, receivedItems)
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R4" },
    })
    if (!proposal) return { error: "Proposal not found" }
    if (proposal.status !== "approved" && proposal.status !== "pending") {
      return { error: `Proposal already ${proposal.status}` }
    }

    const actionData = JSON.parse(proposal.actionData || "{}")
    const poId = actionData.poId
    const supplierId = actionData.supplierId || null
    const poType = actionData.poType || "general"
    const businessType = actionData.businessType || (await db.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true } }))?.businessType || "retail"

    // 2. Load the PO (per-vertical dispatch) to get the ordered items
    const orderedItems = await loadPOItems(tenantId, poId, poType)
    if (orderedItems.length === 0) {
      return { error: "PO not found or has no items" }
    }

    // 3. Determine the received items:
    //    - If the owner pre-filled actionData.receivedItems, use those
    //    - Otherwise assume receivedQty = orderedQty for all items
    let receivedItems: GRNItemInput[]
    if (actionData.receivedItems && Array.isArray(actionData.receivedItems) && actionData.receivedItems.length > 0) {
      receivedItems = actionData.receivedItems.map((r: any) => ({
        itemId: r.itemId || r.productId,
        name: r.name || r.productName,
        orderedQty: r.orderedQty || orderedItems.find((o) => o.itemId === (r.itemId || r.productId))?.quantity || 0,
        receivedQty: r.receivedQty || r.qty || 0,
        acceptedQty: r.acceptedQty,
        rejectedQty: r.rejectedQty,
        unitCost: r.unitCost || orderedItems.find((o) => o.itemId === (r.itemId || r.productId))?.unitPrice,
        batchNumber: r.batchNumber,
        expiryDate: r.expiryDate ? new Date(r.expiryDate) : undefined,
        manufacturingDate: r.manufacturingDate ? new Date(r.manufacturingDate) : undefined,
        mrp: r.mrp,
        ptr: r.ptr,
      }))
    } else {
      // Assume full delivery (receivedQty = orderedQty)
      receivedItems = orderedItems.map((o) => ({
        itemId: o.itemId,
        name: o.name,
        orderedQty: o.quantity,
        receivedQty: o.quantity,
        unitCost: o.unitPrice,
      }))
    }

    // 4. Call createGoodsReceivedNoteMulti (per-vertical dispatch)
    const grnResult = await createGoodsReceivedNoteMulti(tenantId, businessType, poId, receivedItems, {
      supplierId,
      branchId: actionData.branchId,
      notes: `Auto-created by R4 Inventory Manager (GRN proposal ${proposalId})`,
      createdBy: "R4",
    })

    if (!grnResult.grnId) {
      // GRN creation failed (e.g., salon has no GRN model — manual)
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: {
          status: "executed",
          executedAt: new Date(),
          executionResultJson: JSON.stringify({ manual: true, note: "Manual GRN — owner adjusts stock via SalonStockMovement" }),
        },
      })
      return { grnId: null, stockAdjusted: false }
    }

    // 5. Update the proposal: status="executed" + executionResultJson
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          grnId: grnResult.grnId,
          grnNumber: grnResult.grnNumber,
          stockAdjusted: grnResult.stockAdjusted,
          receivedItems: receivedItems.map((r) => ({ itemId: r.itemId, name: r.name, receivedQty: r.receivedQty })),
        }),
      },
    })

    // 6. Update the R4InventoryPerformance row (linked by proposalId or purchaseOrderId)
    const totalReceived = receivedItems.reduce((sum, r) => sum + (r.acceptedQty ?? r.receivedQty), 0)
    const totalOrdered = orderedItems.reduce((sum, o) => sum + o.quantity, 0)
    const discrepancy = totalOrdered - totalReceived

    // Find the R4InventoryPerformance row linked to the original reorder proposal
    // (the original reorder proposal created the PO; the GRN proposal links back
    // via the poId — so we find the perf row by purchaseOrderId)
    const perfRows = await db.r4InventoryPerformance.findMany({
      where: { tenantId, purchaseOrderId: poId },
    }).catch(() => [])

    const now = new Date()
    for (const perf of perfRows) {
      const orderedAt = perf.orderedAt || now
      const actualLeadTimeDays = Math.floor((now.getTime() - orderedAt.getTime()) / (24 * 60 * 60 * 1000))
      const stockAfter = (perf.stockBefore || 0) + totalReceived

      // Phase 5: Compute ROI fields (stockoutAvoidedValue, expiryPreventedValue, overstockClearedValue)
      let stockoutAvoidedValue: number | null = null
      let expiryPreventedValue: number | null = null
      let overstockClearedValue: number | null = null

      // Load the linked AiActionProposal to get the opportunityType
      if (perf.proposalId) {
        const proposal = await db.aiActionProposal.findUnique({
          where: { id: perf.proposalId },
          select: { actionData: true },
        }).catch(() => null)
        if (proposal) {
          try {
            const actionData = JSON.parse(proposal.actionData || "{}")
            const opportunityType = actionData.opportunityType || "unknown"
            const unitPrice = actionData.unitPrice || 0
            const unitCost = actionData.unitCost || perf.unitCostPaise ? (perf.unitCostPaise / 100) : 0

            if (["stock_out_imminent", "low_stock", "demand_spike_reorder", "fast_mover_spike", "festival_prebuy"].includes(opportunityType)) {
              // stockoutAvoidedValue = predicted_demand × unitPrice × 0.7 (70% stockout probability)
              const predictedDemand = actionData.baselineVelocity ? (actionData.baselineVelocity * (actionData.leadTimeDays || 7)) : totalReceived
              stockoutAvoidedValue = predictedDemand * unitPrice * 0.7
            } else if (opportunityType === "expiry_clearance") {
              // expiryPreventedValue = clearedQty × unitCost
              expiryPreventedValue = totalReceived * unitCost
            } else if (["overstock_clearance", "return_to_supplier"].includes(opportunityType)) {
              // overstockClearedValue = clearedQty × unitCost
              overstockClearedValue = totalReceived * unitCost
            }
          } catch {}
        }
      }

      await db.r4InventoryPerformance.update({
        where: { id: perf.id },
        data: {
          receivedQty: totalReceived,
          discrepancyQty: discrepancy,
          stockAfter,
          receivedAt: now,
          actualLeadTimeDays,
          stockoutAvoidedValue,
          expiryPreventedValue,
          overstockClearedValue,
        },
      }).catch(() => {})
    }

    // 7. Update R4InventoryPreferences.lastGrnAt
    await db.r4InventoryPreferences.upsert({
      where: { tenantId },
      create: { tenantId, lastGrnAt: now },
      update: { lastGrnAt: now },
    }).catch(() => {})

    // 8. Publish event: review.draft_ready with proposalType="grn"
    try {
      const { publishStockReceived } = await import("./event-publishing")
      const productName = receivedItems[0]?.name || "items"
      await publishStockReceived(tenantId, grnResult.grnId, productName, totalReceived)
    } catch {}

    return { grnId: grnResult.grnId, stockAdjusted: grnResult.stockAdjusted }
  } catch (err: any) {
    console.error("[r4-grn-exec] executeApprovedGrnProposal failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}

// ─── loadPOItems (per-vertical) ──────────────────────────────────────────────

async function loadPOItems(
  tenantId: string,
  poId: string | null,
  poType: string,
): Promise<Array<{ itemId: string; name: string; quantity: number; unitPrice: number }>> {
  if (!poId) return []
  try {
    switch (poType) {
      case "general": {
        const po = await (db as any).purchaseOrder?.findFirst({
          where: { id: poId, tenantId },
          select: { items: true },
        })
        if (!po) return []
        const items = JSON.parse(po.items || "[]")
        return items.map((it: any) => ({
          itemId: it.itemId || it.id || "",
          name: it.name || "",
          quantity: Number(it.quantity || 0),
          unitPrice: Number(it.unitPrice || 0),
        }))
      }
      case "rest": {
        const po = await (db as any).restPurchaseOrder?.findFirst({
          where: { id: poId, tenantId },
          select: { items: true },
        })
        if (!po) return []
        const items = JSON.parse(po.items || "[]")
        return items.map((it: any) => ({
          itemId: it.inventoryId || it.itemId || "",
          name: it.name || "",
          quantity: Number(it.quantity || 0),
          unitPrice: Number(it.unitCost || it.unitPrice || 0),
        }))
      }
      case "med": {
        const items = await (db as any).medPurchaseOrderItem?.findMany({
          where: { poId },
          select: { drugId: true, drugName: true, quantity: true, unitPrice: true },
        })
        return (items as any[] || []).map((it) => ({
          itemId: it.drugId || "",
          name: it.drugName || "",
          quantity: Number(it.quantity || 0),
          unitPrice: Number(it.unitPrice || 0),
        }))
      }
      default:
        return []
    }
  } catch (err: any) {
    console.warn("[r4-grn-exec] loadPOItems failed:", err?.message || err)
    return []
  }
}

// ─── generateGrnProposal ────────────────────────────────────────────────────
//
// Creates a GRN AiActionProposal (proposalType="grn") with the PO context
// pre-filled. Called by the every-15-min stock-check cron (Phase 4) when a PO
// is due to arrive. The owner reviews the proposal + records the actual received
// qty, then approves — executeApprovedGrnProposal creates the GRN.

export async function generateGrnProposal(
  tenantId: string,
  poId: string,
): Promise<string | null> {
  try {
    // Load the PO (per-vertical — try general first, then rest, then med)
    let po: any = null
    let poType = "general"
    let supplierId: string | null = null
    let supplierName: string | null = null
    let expectedDeliveryDate: Date | null = null

    po = await (db as any).purchaseOrder?.findFirst({
      where: { id: poId, tenantId },
      select: { id: true, supplierId: true, supplierName: true, expectedDate: true, items: true, status: true },
    }).catch(() => null)
    if (po) {
      poType = "general"
      supplierId = po.supplierId
      supplierName = po.supplierName
      expectedDeliveryDate = po.expectedDate
    } else {
      po = await (db as any).restPurchaseOrder?.findFirst({
        where: { id: poId, tenantId },
        select: { id: true, vendorId: true, expectedDeliveryAt: true, items: true, status: true },
      }).catch(() => null)
      if (po) {
        poType = "rest"
        supplierId = po.vendorId
        expectedDeliveryDate = po.expectedDeliveryAt
      } else {
        po = await (db as any).medPurchaseOrder?.findFirst({
          where: { id: poId, tenantId },
          select: { id: true, supplierId: true, expectedDeliveryDate: true, status: true },
        }).catch(() => null)
        if (po) {
          poType = "med"
          supplierId = po.supplierId
          expectedDeliveryDate = po.expectedDeliveryDate
        }
      }
    }

    if (!po) return null

    // Load the tenant's businessType
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    const businessType = tenant?.businessType || "retail"

    // Build the expected items list
    let expectedItems: Array<{ itemId: string; name: string; orderedQty: number; unitCost: number }> = []
    if (poType === "general" || poType === "rest") {
      const items = JSON.parse(po.items || "[]")
      expectedItems = items.map((it: any) => ({
        itemId: it.itemId || it.inventoryId || it.id || "",
        name: it.name || "",
        orderedQty: Number(it.quantity || 0),
        unitCost: Number(it.unitPrice || it.unitCost || 0),
      }))
    } else if (poType === "med") {
      const items = await (db as any).medPurchaseOrderItem?.findMany({
        where: { poId },
        select: { drugId: true, drugName: true, quantity: true, unitPrice: true },
      }).catch(() => [])
      expectedItems = (items as any[] || []).map((it) => ({
        itemId: it.drugId || "",
        name: it.drugName || "",
        orderedQty: Number(it.quantity || 0),
        unitCost: Number(it.unitPrice || 0),
      }))
    }

    if (expectedItems.length === 0) return null

    // Create the GRN proposal
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "grn",
        title: `Record Delivery: PO ${poId.slice(-8)} — ${expectedItems.length} item(s)`,
        description: `Record the delivery for PO ${poId}. Expected items: ${expectedItems.map((i) => `${i.name} (${i.orderedQty})`).join(", ")}.${expectedDeliveryDate ? ` Expected delivery: ${expectedDeliveryDate.toDateString()}.` : ""} Review the received qty + approve to adjust stock.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "grn",
          poId,
          poType,
          supplierId,
          supplierName,
          businessType,
          branchId: po.branchId || null,
          expectedItems,
          expectedDeliveryDate: expectedDeliveryDate?.toISOString() || null,
          receivedItems: [], // owner fills these via the dashboard GRN form (Phase 6)
        }),
        status: "pending",
        autonomyTier: 2, // approval_gated — owner must verify the delivery
        priority: "medium",
      },
    })

    // Publish review.draft_ready
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "grn", `Record Delivery: PO ${poId.slice(-8)} — ${expectedItems.length} item(s)`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-grn-exec] generateGrnProposal failed:", err?.message || err)
    return null
  }
}
