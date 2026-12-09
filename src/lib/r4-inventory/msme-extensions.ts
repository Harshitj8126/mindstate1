// src/lib/r4-inventory/msme-extensions.ts
//
// R4 Inventory Manager — Phase 3: MSME Extensions.
//
// BOM-driven reorder (work-order-triggered), variant-level inventory tracking,
// + work-order-triggered reorder subscription.

import { db } from "@/lib/db"
import type { StockFact } from "./vertical-dispatchers"

// ─── 4.1 BOM-Driven Reorder (work-order-triggered) ───────────────────────────

export async function generateBomReorder(
  tenantId: string,
  workOrderId: string,
): Promise<string[] | null> {
  try {
    // Load the MsmeWorkOrder (if it exists)
    const workOrder = await (db as any).msmeWorkOrder?.findUnique({
      where: { id: workOrderId },
      select: { id: true, productId: true, quantity: true, status: true },
    }).catch(() => null)

    if (!workOrder) {
      // If MsmeWorkOrder doesn't exist, try loading the MsmeProduct directly
      // (the workOrderId might be the productId itself for testing)
      return null
    }

    // Load the finished product (MsmeProduct)
    const finishedProduct = await db.msmeProduct.findUnique({
      where: { id: workOrder.productId },
      select: {
        id: true, name: true, attributes: true,
        inventoryItem: { select: { quantityInStock: true } },
      },
    }).catch(() => null)

    if (!finishedProduct) return null

    // Load the BOM (bill of materials) — stored as a JSON array on MsmeProduct.attributes
    // OR as a separate MsmeBom table (if it exists)
    let bom: Array<{ rawMaterialId: string; quantityPerUnit: number }> = []
    try {
      if (finishedProduct.attributes) {
        const attrs = JSON.parse(finishedProduct.attributes)
        if (Array.isArray(attrs.bom)) {
          bom = attrs.bom
        } else if (Array.isArray(attrs)) {
          // The entire attributes might be the BOM
          bom = attrs
        }
      }
    } catch {}

    // Also try the MsmeBom table (if it exists)
    if (bom.length === 0) {
      try {
        const bomRows = await (db as any).msmeBom?.findMany({
          where: { productId: finishedProduct.id },
          select: { rawMaterialId: true, quantityPerUnit: true },
        }).catch(() => [])
        if (bomRows && bomRows.length > 0) {
          bom = bomRows.map((r: any) => ({ rawMaterialId: r.rawMaterialId, quantityPerUnit: r.quantityPerUnit }))
        }
      } catch {}
    }

    if (bom.length === 0) return null // no BOM — skip (Do Not #5)

    const workOrderQty = workOrder.quantity || 1
    const proposalIds: string[] = []

    for (const bomItem of bom) {
      // Load the raw material (MsmeProduct → InventoryItem)
      const rawMaterial = await db.msmeProduct.findUnique({
        where: { id: bomItem.rawMaterialId },
        select: {
          id: true, name: true, reorderLevel: true,
          inventoryItem: { select: { id: true, quantityInStock: true, reservedStock: true, costPrice: true, supplierId: true } },
        },
      }).catch(() => null)

      if (!rawMaterial || !rawMaterial.inventoryItem) continue

      const requiredQty = workOrderQty * bomItem.quantityPerUnit
      const availableQty = (rawMaterial.inventoryItem.quantityInStock || 0) - (rawMaterial.inventoryItem.reservedStock || 0)

      if (availableQty >= requiredQty) continue // sufficient stock — skip

      const shortage = requiredQty - availableQty
      const safetyStock = Math.ceil(shortage * 0.2) // 20% safety stock
      const suggestedQty = shortage + safetyStock

      // Create a reorder proposal for the raw material
      const proposal = await db.aiActionProposal.create({
        data: {
          tenantId,
          roleId: "R4",
          proposalType: "reorder",
          title: `BOM Reorder: ${rawMaterial.name} — ${suggestedQty} units (for work order ${workOrder.id.slice(-8)})`,
          description: `Work order ${workOrder.id.slice(-8)} for ${finishedProduct.name} (qty: ${workOrderQty}) requires ${requiredQty} units of "${rawMaterial.name}". Available: ${availableQty}. Shortage: ${shortage}. Suggested reorder: ${suggestedQty} units (incl. 20% safety stock).`,
          actionData: JSON.stringify({
            source: "r4_inventory",
            opportunityType: "bom_reorder",
            productId: rawMaterial.id,
            productType: "msme_product",
            productName: rawMaterial.name,
            currentStock: availableQty,
            suggestedQty,
            workOrderId: workOrder.id,
            finishedProductId: finishedProduct.id,
            finishedProductName: finishedProduct.name,
            workOrderQty,
            requiredQty,
            unitCost: rawMaterial.inventoryItem.costPrice,
          }),
          status: "pending",
          autonomyTier: 2,
          priority: "medium",
        },
      })

      proposalIds.push(proposal.id)

      // Publish review.draft_ready
      try {
        const { publishReviewDraftReady } = await import("./event-publishing")
        await publishReviewDraftReady(tenantId, proposal.id, "reorder", `BOM Reorder: ${rawMaterial.name}`)
      } catch {}
    }

    return proposalIds.length > 0 ? proposalIds : null
  } catch (err: any) {
    console.error("[r4-msme] generateBomReorder failed:", err?.message || err)
    return null
  }
}

// ─── 4.2 Variant-Level Inventory Tracking ────────────────────────────────────

export async function getStockLevelsForVariant(
  tenantId: string,
  productId: string,
  variantId: string,
): Promise<StockFact | null> {
  try {
    // Load the MsmeProductVariant (if it exists)
    const variant = await (db as any).msmeProductVariant?.findUnique({
      where: { id: variantId },
      select: {
        id: true, name: true,
        inventoryItem: { select: { id: true, quantityInStock: true, reservedStock: true, reorderLevel: true, lowStockThreshold: true, costPrice: true, unitPrice: true, supplierId: true, category: true } },
      },
    }).catch(() => null)

    if (!variant || !variant.inventoryItem) return null

    const inv = variant.inventoryItem
    const netStock = (inv.quantityInStock || 0) - (inv.reservedStock || 0)

    // Load supplier name
    let supplierName: string | null = null
    if (inv.supplierId) {
      const supplier = await db.supplier.findUnique({
        where: { id: inv.supplierId },
        select: { businessName: true },
      }).catch(() => null)
      supplierName = supplier?.businessName || null
    }

    return {
      productId: variant.id, // variant ID — distinct from the parent product
      productType: "msme_product",
      productName: variant.name || "Variant",
      quantity: netStock,
      reorderLevel: inv.reorderLevel || 10,
      lowStockThreshold: inv.lowStockThreshold || 5,
      expiryDate: null,
      lastSoldAt: null,
      batchNumber: null,
      unitCost: inv.costPrice,
      unitPrice: inv.unitPrice || 0,
      supplierId: inv.supplierId,
      supplierName,
      branchId: null,
      category: inv.category,
      isLow: netStock <= (inv.lowStockThreshold || 5),
      isCritical: netStock <= (inv.lowStockThreshold || 5) * 0.5,
      daysToOut: null,
    }
  } catch (err: any) {
    console.error("[r4-msme] getStockLevelsForVariant failed:", err?.message || err)
    return null
  }
}
