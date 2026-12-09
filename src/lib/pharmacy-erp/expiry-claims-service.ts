// expiry-claims-service.ts — expiry/near-expiry claims for return to manufacturer.
//
// P3 Pharmacy ERP Phase 1.

import { db } from "../db"
import { getExpiryAlerts } from "./inventory-service"
import { createPurchaseReturn } from "./supplier-service"

export interface ExpiryClaimBatch {
  batchId: string
  drugName: string
  batchNumber: string
  expiryDate: Date
  currentStock: number
  ptr: number
  claimValue: number  // currentStock × ptr
  status: string
}

/**
 * Get all batches that are expired or near-expiry (eligible for return
 * to manufacturer). Groups by expired + critical (1-30 days).
 */
export async function getExpiryClaims(tenantId: string): Promise<{ expired: ExpiryClaimBatch[]; nearExpiry: ExpiryClaimBatch[] }> {
  const alerts = await getExpiryAlerts(tenantId)
  
  const expired: ExpiryClaimBatch[] = alerts.expired.map((e) => ({
    batchId: e.batchId,
    drugName: e.drugName,
    batchNumber: e.batchNumber,
    expiryDate: e.expiryDate,
    currentStock: e.currentStock,
    ptr: e.stockValue / e.currentStock, // reverse-calculate ptr
    claimValue: e.stockValue,
    status: "expired",
  }))

  const nearExpiry: ExpiryClaimBatch[] = alerts.critical.map((e) => ({
    batchId: e.batchId,
    drugName: e.drugName,
    batchNumber: e.batchNumber,
    expiryDate: e.expiryDate,
    currentStock: e.currentStock,
    ptr: e.stockValue / e.currentStock,
    claimValue: e.stockValue,
    status: "near_expiry",
  }))

  return { expired, nearExpiry }
}

/**
 * Create an expiry claim — a purchase return to the supplier for expired
 * or near-expiry stock.
 */
export async function createExpiryClaim(
  tenantId: string,
  data: { batchIds: string[]; supplierId: string },
) {
  const batches = await db.medBatch.findMany({
    where: { id: { in: data.batchIds }, tenantId },
    include: { drug: { select: { name: true } } },
  })

  if (batches.length === 0) {
    throw new Error("No batches found for the given IDs")
  }

  const items = batches.map((batch) => ({
    batchId: batch.id,
    drugName: batch.drug.name,
    batchNumber: batch.batchNumber,
    expiryDate: batch.expiryDate,
    quantity: batch.currentStock,
    unitPrice: batch.ptr,
  }))

  return createPurchaseReturn(tenantId, {
    supplierId: data.supplierId,
    reason: "expiry",
    items,
    notes: `Expiry claim for ${batches.length} batch(es)`,
  })
}

/**
 * Process an expiry claim — marks the return as "approved" + ensures
 * batch stock is deducted (the createPurchaseReturn already does this,
 * so this just updates the status).
 */
export async function processExpiryClaim(returnId: string) {
  return db.medPurchaseReturn.update({
    where: { id: returnId },
    data: { status: "approved" },
  })
}
