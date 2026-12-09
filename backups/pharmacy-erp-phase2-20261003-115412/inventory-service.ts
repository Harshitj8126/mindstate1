// inventory-service.ts — batch-wise stock management with FEFO (First Expiry First Out).
//
// P3 Pharmacy ERP Phase 1: the core inventory layer that everything else builds on.
// Handles: batch queries (FEFO order), FEFO picking, stock deduction/addition,
// expiry alerts (90/60/30/0 day thresholds), reorder checks, inventory valuation.

import { db } from "../db"

// ─── FEFO batch management ──────────────────────────────────────────────────

/**
 * Get all batches for a drug, sorted by expiryDate ascending (FEFO order).
 * Only returns batches with currentStock > 0 and status != "returned".
 */
export async function getBatchesForDrug(tenantId: string, drugId: string) {
  return db.medBatch.findMany({
    where: {
      tenantId,
      drugId,
      currentStock: { gt: 0 },
      status: { not: "returned" },
    },
    orderBy: { expiryDate: "asc" },
    select: {
      id: true,
      batchNumber: true,
      expiryDate: true,
      manufacturingDate: true,
      mrp: true,
      ptr: true,
      currentStock: true,
      status: true,
      supplierId: true,
    },
  })
}

export interface FEFOPickResult {
  batchId: string
  batchNumber: string
  expiryDate: Date
  pickQuantity: number
  remaining: number
}

/**
 * Suggest which batches to pick from for a given quantity, using FEFO
 * (earliest-expiry first). If one batch doesn't have enough stock, it
 * splits the pick across multiple batches.
 *
 * @returns array of { batchId, batchNumber, expiryDate, pickQuantity, remaining }
 * @throws if total available stock across all batches < requested quantity
 */
export async function suggestFEFOPick(
  tenantId: string,
  drugId: string,
  quantity: number,
): Promise<FEFOPickResult[]> {
  const batches = await getBatchesForDrug(tenantId, drugId)
  const totalStock = batches.reduce((sum, b) => sum + b.currentStock, 0)
  if (totalStock < quantity) {
    throw new Error(`Insufficient stock: requested ${quantity}, available ${totalStock} across ${batches.length} batches`)
  }

  const picks: FEFOPickResult[] = []
  let remaining = quantity
  for (const batch of batches) {
    if (remaining <= 0) break
    const pick = Math.min(batch.currentStock, remaining)
    picks.push({
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      pickQuantity: pick,
      remaining: batch.currentStock - pick,
    })
    remaining -= pick
  }
  return picks
}

/**
 * Deduct stock from a batch (after a sale). Atomically updates:
 *   - currentStock: decrement
 *   - quantitySold: increment
 * Also updates the drug's aggregate stockQuantity.
 */
export async function deductBatchStock(batchId: string, quantity: number): Promise<void> {
  const batch = await db.medBatch.findUnique({
    where: { id: batchId },
    select: { drugId: true, tenantId: true, currentStock: true },
  })
  if (!batch) throw new Error(`Batch ${batchId} not found`)
  if (batch.currentStock < quantity) {
    throw new Error(`Batch ${batchId} has only ${batch.currentStock} in stock, cannot deduct ${quantity}`)
  }

  await db.$transaction([
    db.medBatch.update({
      where: { id: batchId },
      data: {
        currentStock: { decrement: quantity },
        quantitySold: { increment: quantity },
      },
    }),
    db.medDrug.update({
      where: { id: batch.drugId },
      data: { stockQuantity: { decrement: quantity } },
    }),
  ])

  // Check if batch should be marked as expired
  await updateBatchStatus(batchId)
}

/**
 * Add stock to a batch (after a GRN receipt). Atomically updates:
 *   - currentStock: increment
 *   - quantityReceived: increment
 * Also updates the drug's aggregate stockQuantity.
 */
export async function addBatchStock(batchId: string, quantity: number): Promise<void> {
  const batch = await db.medBatch.findUnique({
    where: { id: batchId },
    select: { drugId: true },
  })
  if (!batch) throw new Error(`Batch ${batchId} not found`)

  await db.$transaction([
    db.medBatch.update({
      where: { id: batchId },
      data: {
        currentStock: { increment: quantity },
        quantityReceived: { increment: quantity },
      },
    }),
    db.medDrug.update({
      where: { id: batch.drugId },
      data: { stockQuantity: { increment: quantity } },
    }),
  ])

  await updateBatchStatus(batchId)
}

/**
 * Update a batch's status based on its expiry date + remaining stock.
 * - currentStock = 0 → "returned" (if previously returned) or stays "expired"
 * - expiryDate < now → "expired"
 * - expiryDate within 90 days → "near_expiry"
 * - else → "active"
 */
export async function updateBatchStatus(batchId: string): Promise<void> {
  const batch = await db.medBatch.findUnique({
    where: { id: batchId },
    select: { expiryDate: true, currentStock: true, status: true },
  })
  if (!batch) return

  let status = batch.status
  const now = new Date()
  const daysToExpiry = Math.floor((batch.expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))

  if (batch.currentStock === 0 && batch.status === "returned") {
    status = "returned"
  } else if (daysToExpiry < 0) {
    status = "expired"
  } else if (daysToExpiry <= 90) {
    status = "near_expiry"
  } else {
    status = "active"
  }

  if (status !== batch.status) {
    await db.medBatch.update({
      where: { id: batchId },
      data: { status },
    })
  }
}

// ─── Expiry alerts ──────────────────────────────────────────────────────────

export interface ExpiryAlerts {
  expired: Array<{ batchId: string; drugName: string; batchNumber: string; expiryDate: Date; currentStock: number; stockValue: number }>
  critical: Array<{ batchId: string; drugName: string; batchNumber: string; expiryDate: Date; currentStock: number; stockValue: number }>
  warning: Array<{ batchId: string; drugName: string; batchNumber: string; expiryDate: Date; currentStock: number; stockValue: number }>
  notice: Array<{ batchId: string; drugName: string; batchNumber: string; expiryDate: Date; currentStock: number; stockValue: number }>
}

/**
 * Get expiry alerts for all batches of a tenant, grouped by threshold:
 *   - expired: past expiry date (0 days remaining)
 *   - critical: 1-30 days remaining
 *   - warning: 31-60 days remaining
 *   - notice: 61-90 days remaining
 */
export async function getExpiryAlerts(tenantId: string): Promise<ExpiryAlerts> {
  const batches = await db.medBatch.findMany({
    where: {
      tenantId,
      currentStock: { gt: 0 },
      status: { not: "returned" },
    },
    include: {
      drug: { select: { name: true } },
    },
    orderBy: { expiryDate: "asc" },
  })

  const now = new Date()
  const result: ExpiryAlerts = { expired: [], critical: [], warning: [], notice: [] }

  for (const batch of batches) {
    const daysToExpiry = Math.floor((batch.expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    const stockValue = batch.currentStock * batch.ptr

    const entry = {
      batchId: batch.id,
      drugName: batch.drug.name,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      currentStock: batch.currentStock,
      stockValue,
    }

    if (daysToExpiry < 0) result.expired.push(entry)
    else if (daysToExpiry <= 30) result.critical.push(entry)
    else if (daysToExpiry <= 60) result.warning.push(entry)
    else if (daysToExpiry <= 90) result.notice.push(entry)
  }

  return result
}

// ─── Reorder checks ─────────────────────────────────────────────────────────

export interface ReorderCheck {
  drugId: string
  drugName: string
  category: string
  schedule: string
  currentStock: number
  reorderPoint: number
  shortfall: number  // reorderPoint - currentStock
  suggestedOrderQty: number  // maxStockLevel - currentStock (or reorderPoint × 2 if no max)
}

/**
 * Check all drugs for reorder levels. Returns drugs where current stock
 * (sum of active batch stock) ≤ reorderPoint.
 */
export async function checkReorderLevels(tenantId: string): Promise<ReorderCheck[]> {
  const drugs = await db.medDrug.findMany({
    where: { tenantId, isAvailable: true },
    select: {
      id: true,
      name: true,
      category: true,
      schedule: true,
      stockQuantity: true,
      reorderPoint: true,
      reorderLevel: true,
      maxStockLevel: true,
    },
  })

  const result: ReorderCheck[] = []
  for (const drug of drugs) {
    const reorderPoint = drug.reorderPoint ?? drug.reorderLevel ?? 10
    if (drug.stockQuantity <= reorderPoint) {
      const maxStock = drug.maxStockLevel ?? (reorderPoint * 2)
      result.push({
        drugId: drug.id,
        drugName: drug.name,
        category: drug.category,
        schedule: drug.schedule,
        currentStock: drug.stockQuantity,
        reorderPoint,
        shortfall: reorderPoint - drug.stockQuantity,
        suggestedOrderQty: Math.max(0, maxStock - drug.stockQuantity),
      })
    }
  }

  return result
}

// ─── Inventory valuation ───────────────────────────────────────────────────

export interface InventoryValuation {
  totalValue: number  // sum of (currentStock × ptr) across all batches
  bySchedule: Record<string, { value: number; batchCount: number; drugCount: number }>
  byCategory: Record<string, { value: number; batchCount: number }>
  batchCount: number
  drugCount: number
}

/**
 * Get the total inventory valuation for a tenant, grouped by schedule type
 * and category.
 */
export async function getInventoryValuation(tenantId: string): Promise<InventoryValuation> {
  const batches = await db.medBatch.findMany({
    where: { tenantId, currentStock: { gt: 0 } },
    include: {
      drug: { select: { name: true, schedule: true, category: true } },
    },
  })

  let totalValue = 0
  const bySchedule: Record<string, { value: number; batchCount: number; drugCount: number }> = {}
  const byCategory: Record<string, { value: number; batchCount: number }> = {}
  const drugIds = new Set<string>()

  for (const batch of batches) {
    const value = batch.currentStock * batch.ptr
    totalValue += value
    drugIds.add(batch.drugId)

    const schedule = batch.drug.schedule
    if (!bySchedule[schedule]) bySchedule[schedule] = { value: 0, batchCount: 0, drugCount: 0 }
    bySchedule[schedule].value += value
    bySchedule[schedule].batchCount += 1

    const category = batch.drug.category
    if (!byCategory[category]) byCategory[category] = { value: 0, batchCount: 0 }
    byCategory[category].value += value
    byCategory[category].batchCount += 1
  }

  // Count unique drugs per schedule
  const scheduleDrugMap = new Map<string, Set<string>>()
  for (const batch of batches) {
    const schedule = batch.drug.schedule
    if (!scheduleDrugMap.has(schedule)) scheduleDrugMap.set(schedule, new Set())
    scheduleDrugMap.get(schedule)!.add(batch.drugId)
  }
  for (const [schedule, drugs] of scheduleDrugMap) {
    if (bySchedule[schedule]) bySchedule[schedule].drugCount = drugs.size
  }

  return {
    totalValue,
    bySchedule,
    byCategory,
    batchCount: batches.length,
    drugCount: drugIds.size,
  }
}
