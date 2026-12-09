// src/lib/r4-inventory/grn-creator.ts
//
// R4 Inventory Manager — Phase 1B: Goods Received Note Creator.
//
// Per-vertical dispatch for creating GRNs + adjusting stock. Reuses
// kirana-purchase-orders.ts:createGoodsReceivedNote for retail/electronics/msme/services
// (which also adjusts InventoryItem.quantityInStock + logs StockMovement atomically).
// Creates RestGoodsReceiptNote + adjusts RestInventory for restaurant. Creates
// MedGoodsReceivedNote + MedGoodsReceivedNoteItem + MedBatch rows + adjusts
// MedDrug.stockQuantity for medical_store. Returns { grnId: null, stockAdjusted: false }
// for salon (the owner adjusts stock manually via SalonStockMovement).

import { db } from "@/lib/db"
import { createGoodsReceivedNote } from "../kirana-purchase-orders"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface GRNItemInput {
  itemId: string
  name: string
  orderedQty: number
  receivedQty: number
  acceptedQty?: number  // for medical_store (may reject damaged)
  rejectedQty?: number
  unitCost?: number
  batchNumber?: string
  expiryDate?: Date
  manufacturingDate?: Date
  mrp?: number  // for medical_store
  ptr?: number  // for medical_store (Price to Retailer)
}

export interface GRNCreationResult {
  grnId: string | null
  stockAdjusted: boolean
  grnNumber?: string
}

// ─── createGoodsReceivedNoteMulti ────────────────────────────────────────────

export async function createGoodsReceivedNoteMulti(
  tenantId: string,
  businessType: string,
  poId: string | null,
  receivedItems: GRNItemInput[],
  options: {
    supplierId?: string | null
    branchId?: string
    notes?: string
    createdBy?: string
    invoiceNumber?: string  // for medical_store
  } = {},
): Promise<GRNCreationResult> {
  try {
    switch (businessType) {
      case "retail":
      case "services":
      case "electronics":
      case "msme":
        return await createGeneralGRN(tenantId, poId, receivedItems, options)
      case "restaurant":
        return await createRestaurantGRN(tenantId, poId, receivedItems, options)
      case "medical_store":
        return await createMedicalGRN(tenantId, poId, receivedItems, options)
      case "salon":
        return { grnId: null, stockAdjusted: false }
      default:
        return { grnId: null, stockAdjusted: false }
    }
  } catch (err: any) {
    console.error(`[r4-grn-creator] createGoodsReceivedNoteMulti failed:`, err?.message || err)
    return { grnId: null, stockAdjusted: false }
  }
}

// ─── General GRN (retail/electronics/msme/services — reuses kirana-purchase-orders.ts) ──

async function createGeneralGRN(
  tenantId: string,
  poId: string | null,
  receivedItems: GRNItemInput[],
  options: { supplierId?: string | null; notes?: string; createdBy?: string },
): Promise<GRNCreationResult> {
  const result = await createGoodsReceivedNote(tenantId, {
    purchaseOrderId: poId || undefined,
    supplierId: options.supplierId || undefined,
    items: receivedItems.map((item) => ({
      itemId: item.itemId,
      name: item.name,
      orderedQty: item.orderedQty,
      receivedQty: item.receivedQty,
      batchNo: item.batchNumber,
      expiryDate: item.expiryDate,
    })),
    notes: options.notes || "Auto-created by R4 Inventory Manager",
    createdBy: options.createdBy || "R4",
    autoCreatePurchase: true, // create a PurchaseRecord for accounting
  })

  return {
    grnId: result.grn?.id || null,
    stockAdjusted: true, // createGoodsReceivedNote adjusts stock atomically
    grnNumber: result.grn?.grnNumber || undefined,
  }
}

// ─── Restaurant GRN (RestGoodsReceiptNote + adjusts RestInventory) ──────────

async function createRestaurantGRN(
  tenantId: string,
  poId: string | null,
  receivedItems: GRNItemInput[],
  options: { supplierId?: string | null; branchId?: string; notes?: string; createdBy?: string },
): Promise<GRNCreationResult> {
  if (!poId) {
    return { grnId: null, stockAdjusted: false }
  }

  // Generate grnNumber
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "rest-grn" } },
    create: { tenantId, name: "rest-grn", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  }).catch(() => ({ seq: 1 }))
  const grnNumber = `REST-GRN-${String(counter.seq).padStart(5, "0")}`

  // Compute totals + check for discrepancy
  let totalReceivedAmount = 0
  let hasDiscrepancy = false
  const receivedItemsJson = receivedItems.map((item) => {
    const discrepancy = item.orderedQty - item.receivedQty
    if (discrepancy !== 0) hasDiscrepancy = true
    totalReceivedAmount += item.receivedQty * (item.unitCost || 0)
    return {
      inventoryId: item.itemId,
      orderedQty: item.orderedQty,
      receivedQty: item.receivedQty,
      discrepancy,
      notes: discrepancy !== 0 ? `Short by ${Math.abs(discrepancy)}` : undefined,
    }
  })

  // Create the GRN + adjust stock atomically
  const grn = await db.$transaction(async (tx) => {
    const restGRN = await (tx as any).restGoodsReceiptNote?.create({
      data: {
        tenantId,
        purchaseOrderId: poId,
        branchId: options.branchId || null,
        receivedItems: JSON.stringify(receivedItemsJson),
        totalReceivedAmount,
        receivedBy: options.createdBy || "R4",
        notes: options.notes || "Auto-created by R4 Inventory Manager",
        hasDiscrepancy,
      },
    })
    if (!restGRN) return null

    // Adjust RestInventory.currentStock for each received item
    for (const item of receivedItems) {
      if (item.receivedQty <= 0) continue
      const inv = await (tx as any).restInventory?.findUnique({
        where: { id: item.itemId },
        select: { id: true, currentStock: true },
      })
      if (!inv) continue
      await (tx as any).restInventory?.update({
        where: { id: inv.id },
        data: { currentStock: (inv.currentStock || 0) + item.receivedQty },
      })
    }

    // Update the PO status
    const po = await (tx as any).restPurchaseOrder?.findUnique({
      where: { id: poId },
      select: { id: true, status: true },
    })
    if (po) {
      const allReceived = receivedItems.every((item) => item.receivedQty >= item.orderedQty)
      const newStatus = allReceived ? "received" : "partially_received"
      await (tx as any).restPurchaseOrder?.update({
        where: { id: poId },
        data: { status: newStatus },
      })
    }

    return restGRN
  }).catch(() => null)

  if (!grn) {
    return { grnId: null, stockAdjusted: false }
  }
  return {
    grnId: grn.id,
    stockAdjusted: true,
    grnNumber,
  }
}

// ─── Medical GRN (MedGoodsReceivedNote + MedGoodsReceivedNoteItem + MedBatch + adjusts MedDrug) ──

async function createMedicalGRN(
  tenantId: string,
  poId: string | null,
  receivedItems: GRNItemInput[],
  options: { supplierId?: string | null; notes?: string; createdBy?: string; invoiceNumber?: string },
): Promise<GRNCreationResult> {
  if (!options.supplierId) {
    return { grnId: null, stockAdjusted: false }
  }

  // Generate grnNumber
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "med-grn" } },
    create: { tenantId, name: "med-grn", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  }).catch(() => ({ seq: 1 }))
  const grnNumber = `MED-GRN-${String(counter.seq).padStart(5, "0")}`

  // Compute totals
  let totalAmount = 0
  for (const item of receivedItems) {
    const accepted = item.acceptedQty ?? item.receivedQty
    totalAmount += accepted * (item.ptr || item.unitCost || 0)
  }

  // Create the GRN + line items + MedBatch rows + adjust MedDrug.stockQuantity atomically
  const grn = await db.$transaction(async (tx) => {
    const medGRN = await (tx as any).medGoodsReceivedNote?.create({
      data: {
        tenantId,
        poId: poId,
        supplierId: options.supplierId,
        grnNumber,
        totalAmount,
        status: "received",
        invoiceNumber: options.invoiceNumber || null,
        notes: options.notes || "Auto-created by R4 Inventory Manager",
      },
    })
    if (!medGRN) return null

    // Create line items + MedBatch rows + adjust MedDrug.stockQuantity
    for (const item of receivedItems) {
      const accepted = item.acceptedQty ?? item.receivedQty
      const rejected = item.rejectedQty ?? (item.receivedQty - accepted)
      const lineTotal = accepted * (item.ptr || item.unitCost || 0)

      // Create the line item
      await (tx as any).medGoodsReceivedNoteItem?.create({
        data: {
          grnId: medGRN.id,
          drugId: item.itemId,
          drugName: item.name,
          batchNumber: item.batchNumber || `BATCH-${Date.now()}`,
          manufacturingDate: item.manufacturingDate || null,
          expiryDate: item.expiryDate || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // default 1 year
          mrp: item.mrp || 0,
          ptr: item.ptr || item.unitCost || 0,
          quantityReceived: item.receivedQty,
          quantityAccepted: accepted,
          quantityRejected: rejected,
          lineTotal,
        },
      })

      // Create a MedBatch row for each accepted item (with batch + expiry)
      if (accepted > 0 && item.batchNumber) {
        await (tx as any).medBatch?.create({
          data: {
            tenantId,
            drugId: item.itemId,
            batchNumber: item.batchNumber,
            manufacturingDate: item.manufacturingDate || null,
            expiryDate: item.expiryDate || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
            mrp: item.mrp || 0,
            ptr: item.ptr || item.unitCost || 0,
            quantityReceived: accepted,
            currentStock: accepted,
            supplierId: options.supplierId,
            purchaseOrderId: poId,
            grnId: medGRN.id,
            status: "active",
          },
        })
      }

      // Adjust MedDrug.stockQuantity
      if (accepted > 0) {
        const drug = await tx.medDrug.findUnique({
          where: { id: item.itemId },
          select: { id: true, stockQuantity: true },
        })
        if (drug) {
          await tx.medDrug.update({
            where: { id: drug.id },
            data: { stockQuantity: drug.stockQuantity + accepted },
          })
        }
      }
    }

    // Update the PO status
    if (poId) {
      const po = await (tx as any).medPurchaseOrder?.findUnique({
        where: { id: poId },
        select: { id: true, status: true },
      })
      if (po) {
        const allReceived = receivedItems.every((item) => (item.acceptedQty ?? item.receivedQty) >= item.orderedQty)
        const newStatus = allReceived ? "received" : "partially_received"
        await (tx as any).medPurchaseOrder?.update({
          where: { id: poId },
          data: { status: newStatus },
        })
      }
    }

    return medGRN
  }).catch(() => null)

  if (!grn) {
    return { grnId: null, stockAdjusted: false }
  }
  return {
    grnId: grn.id,
    stockAdjusted: true,
    grnNumber,
  }
}
