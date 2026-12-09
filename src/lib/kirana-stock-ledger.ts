// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Stock Ledger (Part 6: Super POS + BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// Audit-trail module for every inventory movement in the kirana store. Every
// time stock changes (POS sale, return, purchase, manual adjustment, damage,
// wastage, initial opening balance) we write a StockMovement row with the
// previous + new stock snapshot. This gives the owner a complete ledger they
// can reconcile against InventoryItem.quantityInStock at any time.

import { db } from "@/lib/db"
import type { Prisma } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────
export type StockMovementType =
  | "POS_SALE"
  | "RETURN"
  | "PURCHASE"
  | "ADJUSTMENT"
  | "DAMAGE"
  | "WASTAGE"
  | "INITIAL"
  | "TRANSFER"

export interface LogStockMovementInput {
  tenantId: string
  productId: string
  productName: string
  type: StockMovementType
  quantityChange: number                 // negative = stock out, positive = stock in
  previousStock?: number                 // optional — fetched if omitted
  newStock?: number                      // optional — computed if omitted
  reason?: string
  referenceType?: string                 // OrderEvent|ReturnRecord|PurchaseRecord|BillScan|Manual
  referenceId?: string
  createdBy?: string
  // If true, don't refetch the product (caller already knows the stock). Used
  // inside transactions where stale reads are a feature, not a bug.
  skipProductFetch?: boolean
}

export interface StockMovementLog {
  id: string
  previousStock: number
  newStock: number
}

/**
 * Log a stock movement with previous/new stock snapshots.
 *
 * When called inside a db.$transaction, pass `skipProductFetch: true` and
 * supply `previousStock` + `newStock` explicitly (the caller has already
 * captured these in the transaction's consistent view). Otherwise we do a
 * fresh read of the product to capture the current stock.
 *
 * NOTE: this function does NOT mutate InventoryItem.quantityInStock — that's
 * the caller's responsibility (e.g. recordKiranaSale decrements atomically,
 * then calls logStockMovement to record what happened).
 */
export async function logStockMovement(input: LogStockMovementInput): Promise<StockMovementLog> {
  let previousStock = input.previousStock
  let newStock = input.newStock

  if (previousStock === undefined || newStock === undefined) {
    if (input.skipProductFetch) {
      throw new Error("logStockMovement: skipProductFetch=true but previous/new stock not provided")
    }
    const product = await db.inventoryItem.findUnique({
      where: { id: input.productId },
      select: { quantityInStock: true },
    })
    previousStock = product?.quantityInStock ?? 0
    newStock = previousStock + input.quantityChange
  }

  const movement = await db.stockMovement.create({
    data: {
      tenantId: input.tenantId,
      productId: input.productId,
      productName: input.productName,
      type: input.type,
      quantityChange: input.quantityChange,
      previousStock,
      newStock,
      reason: input.reason,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      createdBy: input.createdBy,
    },
    select: { id: true, previousStock: true, newStock: true },
  })

  return movement
}

// ─── getStockMovements ───────────────────────────────────────────────────────
export interface StockMovementFilters {
  productId?: string
  type?: StockMovementType
  referenceType?: string
  referenceId?: string
  createdBy?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface StockMovementList {
  movements: Array<{
    id: string
    productId: string
    productName: string
    type: string
    quantityChange: number
    previousStock: number
    newStock: number
    reason: string | null
    referenceType: string | null
    referenceId: string | null
    createdBy: string | null
    createdAt: Date
  }>
  total: number
}

export async function getStockMovements(
  tenantId: string,
  filters: StockMovementFilters = {}
): Promise<StockMovementList> {
  const where: Prisma.StockMovementWhereInput = { tenantId }
  if (filters.productId) where.productId = filters.productId
  if (filters.type) where.type = filters.type
  if (filters.referenceType) where.referenceType = filters.referenceType
  if (filters.referenceId) where.referenceId = filters.referenceId
  if (filters.createdBy) where.createdBy = filters.createdBy
  if (filters.from || filters.to) {
    where.createdAt = {}
    if (filters.from) where.createdAt.gte = filters.from
    if (filters.to) where.createdAt.lte = filters.to
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [movements, total] = await Promise.all([
    db.stockMovement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.stockMovement.count({ where }),
  ])

  return { movements, total }
}

// ─── reconcileInventory ──────────────────────────────────────────────────────
export interface ReconciliationResult {
  productId: string
  productName: string
  ledgerQuantity: number                 // sum of all StockMovement.quantityChange
  systemQuantity: number                 // InventoryItem.quantityInStock
  discrepancy: number                    // system - ledger
  isReconciled: boolean
}

export async function reconcileInventory(
  tenantId: string,
  productId?: string
): Promise<ReconciliationResult[]> {
  const where: Prisma.InventoryItemWhereInput = { tenantId, isActive: true }
  if (productId) where.id = productId

  const products = await db.inventoryItem.findMany({
    where,
    select: { id: true, name: true, quantityInStock: true },
  })

  if (products.length === 0) return []

  const productIds = products.map((p) => p.id)
  const movements = await db.stockMovement.groupBy({
    by: ["productId"],
    where: { tenantId, productId: { in: productIds } },
    _sum: { quantityChange: true },
  })

  const ledgerByProduct = new Map<string, number>()
  for (const m of movements) {
    ledgerByProduct.set(m.productId, m._sum.quantityChange ?? 0)
  }

  return products.map((p) => {
    const ledgerQuantity = ledgerByProduct.get(p.id) ?? 0
    const systemQuantity = p.quantityInStock
    const discrepancy = Math.round((systemQuantity - ledgerQuantity) * 100) / 100
    return {
      productId: p.id,
      productName: p.name,
      ledgerQuantity,
      systemQuantity,
      discrepancy,
      isReconciled: Math.abs(discrepancy) < 0.001,
    }
  })
}
