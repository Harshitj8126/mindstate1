// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Purchase returns + Quality inspections (BizzAI gap #4)
// ─────────────────────────────────────────────────────────────────────────────
// Tracks returns to suppliers (the reverse of purchasing). When stock arrives
// damaged / expired / wrong-item, the kirana owner creates a PurchaseReturn
// listing each affected item with its quantity, rate, condition, reason, and
// disposition (restock / quarantine / scrap / vendor_return / repair).
//
// Workflow:
//   draft  ──(items value > ₹5000)──> pending_approval ──(approve)──> approved
//                                                              └─(reject)─> rejected
//   draft  ──(items value ≤ ₹5000)────────────────────────────────> approved
//
// On approval with disposition="restock": inventory is INCREMENTED (the item
// goes back into the warehouse for resale) + a StockMovement is logged. With
// disposition="quarantine" / "scrap": NO inventory change (the item leaves
// the system entirely, accounted for via the journal entry as a write-off).
//
// QualityInspection is an optional QC record linked to a PurchaseReturn (or a
// raw product). Captures inspector name, status (passed/failed/partial), and
// a defects JSON array.

import { db } from "@/lib/db"
import { logStockMovement } from "./kirana-stock-ledger"
import type { Prisma } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────
export type PurchaseReturnDisposition =
  | "restock"
  | "quarantine"
  | "scrap"
  | "vendor_return"
  | "repair"

export type PurchaseReturnStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "processing"
  | "completed"
  | "cancelled"

export interface PurchaseReturnItemInput {
  productName: string
  itemId?: string
  quantity: number
  rate: number
  /** Item condition: damaged / expired / wrong_item / quality_issue / other. */
  condition: string
  /** Why the item is being returned. */
  reason?: string
}

export interface PurchaseReturnItemStored {
  productName: string
  itemId?: string
  quantity: number
  rate: number
  lineTotal: number
  condition: string
  reason?: string
}

export interface CreatePurchaseReturnInput {
  supplierId?: string
  purchaseId?: string
  billId?: string
  items: PurchaseReturnItemInput[]
  disposition: PurchaseReturnDisposition
  notes?: string
  createdBy?: string
  /** Default GST rate applied to compute taxAmount on each line (default 0). */
  defaultTaxRate?: number
}

export interface PurchaseReturnRow {
  id: string
  tenantId: string
  returnCode: string | null
  supplierId: string | null
  supplierName: string | null
  purchaseId: string | null
  billId: string | null
  returnDate: Date
  items: PurchaseReturnItemStored[]
  subtotal: number
  taxAmount: number
  totalAmount: number
  disposition: string
  status: string
  approvedBy: string | null
  approvedAt: Date | null
  rejectedBy: string | null
  rejectedAt: Date | null
  rejectionReason: string | null
  notes: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface GetPurchaseReturnsFilters {
  supplierId?: string
  status?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface ApprovePurchaseReturnResult {
  return_: PurchaseReturnRow
  restockedItems: Array<{ itemId: string; productName: string; quantityAdded: number; newStock: number }>
  stockMovements: Array<{ itemId: string; movementId: string }>
}

export interface QualityInspectionInput {
  purchaseReturnId?: string
  productId?: string
  productName?: string
  inspector?: string
  status: "pending" | "passed" | "failed" | "partial"
  defects?: Array<{ type: string; severity: "low" | "medium" | "high"; count: number; notes?: string }>
  notes?: string
  createdBy?: string
}

export interface QualityInspectionRow {
  id: string
  tenantId: string
  purchaseReturnId: string | null
  productId: string | null
  productName: string | null
  inspectionDate: Date
  inspector: string | null
  status: string
  defects: Array<{ type: string; severity: string; count: number; notes?: string }>
  notes: string | null
  createdBy: string | null
  createdAt: Date
}

// Threshold above which a return requires explicit approval (₹5000).
const APPROVAL_THRESHOLD = 5000

// ─── createPurchaseReturn ────────────────────────────────────────────────────
/**
 * Create a purchase return. Steps:
 *   1. Validate items + compute subtotal/tax/total per line.
 *   2. Generate returnCode `PRET-00001` via Counter (tenant-scoped, name="purchase-return").
 *   3. Create PurchaseReturn with status="draft" (or "pending_approval" if
 *      totalAmount > ₹5000).
 *   4. Return the record.
 *
 * NOTE: this function does NOT mutate inventory — that only happens on
 * `approvePurchaseReturn` with disposition="restock". This keeps the audit
 * trail clean: a draft return is just a record of intent, not a stock
 * mutation.
 */
export async function createPurchaseReturn(
  tenantId: string,
  input: CreatePurchaseReturnInput
): Promise<PurchaseReturnRow> {
  if (!input.items || input.items.length === 0) {
    throw new Error("Purchase return must have at least 1 item")
  }
  if (!input.disposition) {
    throw new Error("Disposition is required")
  }

  // 1. Validate items + compute totals.
  const taxRate = input.defaultTaxRate ?? 0
  const storedItems: PurchaseReturnItemStored[] = []
  let subtotal = 0
  let taxAmount = 0

  for (const item of input.items) {
    if (item.quantity <= 0) {
      throw new Error(`Item "${item.productName}" has non-positive quantity`)
    }
    if (item.rate < 0) {
      throw new Error(`Item "${item.productName}" has negative rate`)
    }
    const lineSubtotal = round2(item.quantity * item.rate)
    const lineTax = round2((lineSubtotal * taxRate) / 100)
    const lineTotal = round2(lineSubtotal + lineTax)
    subtotal = round2(subtotal + lineSubtotal)
    taxAmount = round2(taxAmount + lineTax)
    storedItems.push({
      productName: item.productName,
      itemId: item.itemId,
      quantity: item.quantity,
      rate: item.rate,
      lineTotal,
      condition: item.condition,
      reason: item.reason,
    })
  }
  const totalAmount = round2(subtotal + taxAmount)

  // 2. Resolve supplier (optional).
  let supplierName: string | null = null
  let supplierId: string | null = null
  if (input.supplierId) {
    const supplier = await db.supplier.findFirst({
      where: { id: input.supplierId, tenantId },
      select: { id: true, businessName: true },
    })
    if (!supplier) {
      throw new Error(`Supplier ${input.supplierId} not found for tenant`)
    }
    supplierId = supplier.id
    supplierName = supplier.businessName
  }

  // 3. Generate returnCode.
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "purchase-return" } },
    create: { tenantId, name: "purchase-return", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const returnCode = `PRET-${String(counter.seq).padStart(5, "0")}`

  // 4. Determine initial status based on approval threshold.
  const initialStatus: PurchaseReturnStatus =
    totalAmount > APPROVAL_THRESHOLD ? "pending_approval" : "draft"

  // 5. Create the record.
  const created = await db.purchaseReturn.create({
    data: {
      tenantId,
      returnCode,
      supplierId,
      supplierName,
      purchaseId: input.purchaseId ?? null,
      billId: input.billId ?? null,
      items: JSON.stringify(storedItems),
      subtotal,
      taxAmount,
      totalAmount,
      disposition: input.disposition,
      status: initialStatus,
      notes: input.notes?.trim() || null,
      createdBy: input.createdBy ?? null,
    },
  })

  return {
    ...created,
    items: storedItems,
  } as PurchaseReturnRow
}

// ─── approvePurchaseReturn ───────────────────────────────────────────────────
/**
 * Approve a purchase return. Steps:
 *   1. Validate the return exists + belongs to tenant + is in a state that
 *      allows approval (draft or pending_approval).
 *   2. Set status="approved", approvedBy, approvedAt.
 *   3. If disposition="restock": for each item with an `itemId`, increment
 *      InventoryItem.quantityInStock + log a StockMovement (type=RETURN).
 *      Items without an itemId are skipped (no inventory linkage — just the
 *      accounting record).
 *   4. Return the updated row + the list of restocked items + the stock
 *      movement ids.
 */
export async function approvePurchaseReturn(
  tenantId: string,
  returnId: string,
  approvedBy: string
): Promise<ApprovePurchaseReturnResult> {
  const record = await db.purchaseReturn.findFirst({
    where: { id: returnId, tenantId },
  })
  if (!record) {
    throw new Error(`Purchase return ${returnId} not found for tenant`)
  }
  if (record.status === "approved") {
    throw new Error(`Purchase return ${record.returnCode ?? returnId} is already approved`)
  }
  if (record.status === "rejected") {
    throw new Error(`Cannot approve a rejected purchase return`)
  }
  if (record.status === "cancelled" || record.status === "completed") {
    throw new Error(`Cannot approve a ${record.status} purchase return`)
  }

  const items = safeParseItems(record.items) as PurchaseReturnItemStored[]
  const restockedItems: ApprovePurchaseReturnResult["restockedItems"] = []
  const stockMovements: ApprovePurchaseReturnResult["stockMovements"] = []

  // Update the record + restock (if applicable) in a transaction.
  const updated = await db.$transaction(async (tx) => {
    const updatedRecord = await tx.purchaseReturn.update({
      where: { id: returnId },
      data: {
        status: "approved",
        approvedBy,
        approvedAt: new Date(),
      },
    })

    // Only "restock" disposition mutates inventory. Other dispositions leave
    // inventory untouched (the items leave the system entirely).
    if (record.disposition === "restock") {
      for (const item of items) {
        if (!item.itemId) continue
        const product = await tx.inventoryItem.findFirst({
          where: { id: item.itemId, tenantId },
          select: { id: true, name: true, quantityInStock: true },
        })
        if (!product) continue
        const newStock = round2(product.quantityInStock + item.quantity)
        await tx.inventoryItem.update({
          where: { id: product.id },
          data: { quantityInStock: newStock },
        })
        restockedItems.push({
          itemId: product.id,
          productName: product.name,
          quantityAdded: item.quantity,
          newStock,
        })
      }
    }

    return updatedRecord
  })

  // Log StockMovements AFTER the transaction (best-effort, fire-and-forget —
  // same pattern as recordKiranaSale + logStockMovement).
  if (record.disposition === "restock") {
    for (const item of restockedItems) {
      try {
        const movement = await logStockMovement({
          tenantId,
          productId: item.itemId,
          productName: item.productName,
          type: "RETURN",
          quantityChange: item.quantityAdded,
          previousStock: round2(item.newStock - item.quantityAdded),
          newStock: item.newStock,
          reason: `Purchase return approved (${record.returnCode ?? returnId})`,
          referenceType: "PurchaseReturn",
          referenceId: returnId,
          createdBy: approvedBy,
          skipProductFetch: true,
        })
        stockMovements.push({ itemId: item.itemId, movementId: movement.id })
      } catch (err) {
        console.error("[kirana-purchase-returns] logStockMovement failed:", err)
      }
    }
  }

  return {
    return_: {
      ...updated,
      items,
    } as PurchaseReturnRow,
    restockedItems,
    stockMovements,
  }
}

// ─── rejectPurchaseReturn ────────────────────────────────────────────────────
export async function rejectPurchaseReturn(
  tenantId: string,
  returnId: string,
  rejectedBy: string,
  reason: string
): Promise<PurchaseReturnRow> {
  if (!reason || !reason.trim()) {
    throw new Error("Rejection reason is required")
  }
  const record = await db.purchaseReturn.findFirst({
    where: { id: returnId, tenantId },
  })
  if (!record) {
    throw new Error(`Purchase return ${returnId} not found for tenant`)
  }
  if (record.status === "approved") {
    throw new Error(`Cannot reject an already-approved purchase return`)
  }
  if (record.status === "rejected") {
    throw new Error(`Purchase return is already rejected`)
  }

  const updated = await db.purchaseReturn.update({
    where: { id: returnId },
    data: {
      status: "rejected",
      rejectedBy,
      rejectedAt: new Date(),
      rejectionReason: reason.trim(),
    },
  })

  return {
    ...updated,
    items: safeParseItems(updated.items) as PurchaseReturnItemStored[],
  } as PurchaseReturnRow
}

// ─── getPurchaseReturns ──────────────────────────────────────────────────────
export async function getPurchaseReturns(
  tenantId: string,
  filters: GetPurchaseReturnsFilters = {}
): Promise<{ entries: PurchaseReturnRow[]; total: number }> {
  const where: Prisma.PurchaseReturnWhereInput = { tenantId }
  if (filters.supplierId) where.supplierId = filters.supplierId
  if (filters.status) where.status = filters.status
  if (filters.from || filters.to) {
    where.returnDate = {}
    if (filters.from) where.returnDate.gte = filters.from
    if (filters.to) where.returnDate.lte = filters.to
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [rows, total] = await Promise.all([
    db.purchaseReturn.findMany({
      where,
      orderBy: { returnDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.purchaseReturn.count({ where }),
  ])

  const entries: PurchaseReturnRow[] = rows.map((r) => ({
    ...r,
    items: safeParseItems(r.items) as PurchaseReturnItemStored[],
  }))

  return { entries, total }
}

// ─── getPurchaseReturn ───────────────────────────────────────────────────────
export async function getPurchaseReturn(
  tenantId: string,
  returnId: string
): Promise<PurchaseReturnRow | null> {
  const row = await db.purchaseReturn.findFirst({
    where: { id: returnId, tenantId },
  })
  if (!row) return null
  return {
    ...row,
    items: safeParseItems(row.items) as PurchaseReturnItemStored[],
  } as PurchaseReturnRow
}

// ─── createQualityInspection ─────────────────────────────────────────────────
export async function createQualityInspection(
  tenantId: string,
  input: QualityInspectionInput
): Promise<QualityInspectionRow> {
  if (!input.status) {
    throw new Error("Inspection status is required")
  }
  // Validate the linked purchase return (if provided).
  if (input.purchaseReturnId) {
    const exists = await db.purchaseReturn.findFirst({
      where: { id: input.purchaseReturnId, tenantId },
      select: { id: true },
    })
    if (!exists) {
      throw new Error(`Purchase return ${input.purchaseReturnId} not found for tenant`)
    }
  }
  // Validate the linked product (if provided).
  if (input.productId) {
    const exists = await db.inventoryItem.findFirst({
      where: { id: input.productId, tenantId },
      select: { id: true, name: true },
    })
    if (!exists) {
      throw new Error(`Product ${input.productId} not found for tenant`)
    }
  }

  const created = await db.qualityInspection.create({
    data: {
      tenantId,
      purchaseReturnId: input.purchaseReturnId ?? null,
      productId: input.productId ?? null,
      productName: input.productName ?? null,
      inspector: input.inspector?.trim() || null,
      status: input.status,
      defects: JSON.stringify(input.defects ?? []),
      notes: input.notes?.trim() || null,
      createdBy: input.createdBy ?? null,
    },
  })

  return {
    ...created,
    defects: safeParseDefects(created.defects),
  } as QualityInspectionRow
}

// ─── getQualityInspections ───────────────────────────────────────────────────
export async function getQualityInspections(
  tenantId: string,
  filters: {
    purchaseReturnId?: string
    productId?: string
    status?: string
    limit?: number
    offset?: number
  } = {}
): Promise<{ entries: QualityInspectionRow[]; total: number }> {
  const where: Prisma.QualityInspectionWhereInput = { tenantId }
  if (filters.purchaseReturnId) where.purchaseReturnId = filters.purchaseReturnId
  if (filters.productId) where.productId = filters.productId
  if (filters.status) where.status = filters.status

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [rows, total] = await Promise.all([
    db.qualityInspection.findMany({
      where,
      orderBy: { inspectionDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.qualityInspection.count({ where }),
  ])

  const entries: QualityInspectionRow[] = rows.map((r) => ({
    ...r,
    defects: safeParseDefects(r.defects),
  }))

  return { entries, total }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function safeParseItems(raw: string): PurchaseReturnItemStored[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as PurchaseReturnItemStored[]
  } catch {
    return []
  }
}

function safeParseDefects(
  raw: string | null | undefined
): Array<{ type: string; severity: string; count: number; notes?: string }> {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
  } catch {
    return []
  }
}
