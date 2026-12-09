// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Purchase orders + Goods received notes (BizzAI gap #8)
// ─────────────────────────────────────────────────────────────────────────────
// The PO → GRN → Purchase flow that closes the procurement loop:
//
//   1. createPurchaseOrder  → PO-00001  (draft)
//   2. sendPurchaseOrder    → status="sent" (emailed / WhatsApp'd to supplier)
//   3. createGoodsReceivedNote → GRN-00001 (received) — increments stock +
//      logs StockMovement for every receivedQty > 0 item. If a purchaseOrderId
//      is linked, updates the PO status to "partially_received" or "received".
//
// All three models are tenant-scoped, generate sequential codes via the
// Counter table (PO-/GRN- prefixes), and store items as JSON. The GRN
// optionally auto-creates a PurchaseRecord (the supplier invoice record) so
// the books stay in sync with what was physically received.

import { db } from "@/lib/db"
import { logStockMovement } from "./kirana-stock-ledger"
import type { Prisma } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface PurchaseOrderItemInput {
  itemId?: string
  name: string
  quantity: number
  unitPrice: number
  taxRate?: number
}

export interface PurchaseOrderItemStored {
  itemId?: string
  name: string
  quantity: number
  unitPrice: number
  taxRate: number
  lineSubtotal: number
  lineTax: number
  lineTotal: number
}

export interface CreatePurchaseOrderInput {
  supplierId?: string
  items: PurchaseOrderItemInput[]
  expectedDate?: Date
  notes?: string
  createdBy?: string
}

export interface PurchaseOrderRow {
  id: string
  tenantId: string
  supplierId: string | null
  supplierName: string | null
  poNumber: string | null
  orderDate: Date
  expectedDate: Date | null
  items: PurchaseOrderItemStored[]
  subtotal: number
  taxAmount: number
  totalAmount: number
  status: string
  notes: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface GetPurchaseOrdersFilters {
  supplierId?: string
  status?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface GrnItemInput {
  itemId?: string
  name: string
  orderedQty: number
  receivedQty: number
  batchNo?: string
  expiryDate?: Date
  condition?: string
}

export interface GrnItemStored {
  itemId?: string
  name: string
  orderedQty: number
  receivedQty: number
  batchNo?: string
  expiryDate?: string
  condition?: string
}

export interface CreateGoodsReceivedNoteInput {
  purchaseOrderId?: string
  supplierId?: string
  items: GrnItemInput[]
  notes?: string
  createdBy?: string
  /** Optional per-line cost (for the PurchaseRecord). Defaults to 0. */
  unitPrices?: Record<string, number>
  /** Whether to auto-create a PurchaseRecord from the GRN (default: true). */
  autoCreatePurchase?: boolean
}

export interface GoodsReceivedNoteRow {
  id: string
  tenantId: string
  purchaseOrderId: string | null
  supplierId: string | null
  supplierName: string | null
  grnNumber: string | null
  receivedDate: Date
  items: GrnItemStored[]
  subtotal: number
  taxAmount: number
  totalAmount: number
  status: string
  notes: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface GetGoodsReceivedNotesFilters {
  purchaseOrderId?: string
  supplierId?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface CreateGrnResult {
  grn: GoodsReceivedNoteRow
  stockMovements: Array<{ itemId: string; productName: string; movementId: string }>
  purchaseRecordId: string | null
  purchaseOrderStatusUpdate: { from: string; to: string } | null
}

// ─── createPurchaseOrder ─────────────────────────────────────────────────────
/**
 * Create a purchase order in "draft" status. Steps:
 *   1. Validate items + compute per-line subtotal/tax/total.
 *   2. Generate poNumber `PO-00001` via Counter (tenant-scoped,
 *      name="purchase-order").
 *   3. Resolve supplier name (if supplierId provided).
 *   4. Create PurchaseOrder with status="draft".
 *
 * NOTE: this function does NOT mutate inventory — that happens when the GRN
 * is created against this PO.
 */
export async function createPurchaseOrder(
  tenantId: string,
  input: CreatePurchaseOrderInput
): Promise<PurchaseOrderRow> {
  if (!input.items || input.items.length === 0) {
    throw new Error("Purchase order must have at least 1 item")
  }

  // 1. Validate + compute totals.
  const storedItems: PurchaseOrderItemStored[] = []
  let subtotal = 0
  let taxAmount = 0
  for (const item of input.items) {
    if (item.quantity <= 0) {
      throw new Error(`Item "${item.name}" has non-positive quantity`)
    }
    if (item.unitPrice < 0) {
      throw new Error(`Item "${item.name}" has negative unit price`)
    }
    const lineSubtotal = round2(item.quantity * item.unitPrice)
    const taxRate = item.taxRate ?? 0
    const lineTax = round2((lineSubtotal * taxRate) / 100)
    const lineTotal = round2(lineSubtotal + lineTax)
    subtotal = round2(subtotal + lineSubtotal)
    taxAmount = round2(taxAmount + lineTax)
    storedItems.push({
      itemId: item.itemId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      taxRate,
      lineSubtotal,
      lineTax,
      lineTotal,
    })
  }
  const totalAmount = round2(subtotal + taxAmount)

  // 2. Resolve supplier.
  let supplierId: string | null = null
  let supplierName: string | null = null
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

  // 3. Generate poNumber.
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "purchase-order" } },
    create: { tenantId, name: "purchase-order", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const poNumber = `PO-${String(counter.seq).padStart(5, "0")}`

  // 4. Create.
  const created = await db.purchaseOrder.create({
    data: {
      tenantId,
      supplierId,
      supplierName,
      poNumber,
      expectedDate: input.expectedDate ?? null,
      items: JSON.stringify(storedItems),
      subtotal,
      taxAmount,
      totalAmount,
      status: "draft",
      notes: input.notes?.trim() || null,
      createdBy: input.createdBy ?? null,
    },
  })

  return {
    ...created,
    items: storedItems,
  } as PurchaseOrderRow
}

// ─── sendPurchaseOrder ───────────────────────────────────────────────────────
export async function sendPurchaseOrder(
  tenantId: string,
  poId: string
): Promise<PurchaseOrderRow> {
  const record = await db.purchaseOrder.findFirst({
    where: { id: poId, tenantId },
  })
  if (!record) {
    throw new Error(`Purchase order ${poId} not found for tenant`)
  }
  if (record.status === "sent" || record.status === "received" || record.status === "partially_received") {
    throw new Error(`Purchase order is already ${record.status}`)
  }
  if (record.status === "cancelled") {
    throw new Error("Cannot send a cancelled purchase order")
  }

  const updated = await db.purchaseOrder.update({
    where: { id: poId },
    data: { status: "sent" },
  })

  return {
    ...updated,
    items: safeParsePoItems(updated.items),
  } as PurchaseOrderRow
}

// ─── getPurchaseOrders ───────────────────────────────────────────────────────
export async function getPurchaseOrders(
  tenantId: string,
  filters: GetPurchaseOrdersFilters = {}
): Promise<{ entries: PurchaseOrderRow[]; total: number }> {
  const where: Prisma.PurchaseOrderWhereInput = { tenantId }
  if (filters.supplierId) where.supplierId = filters.supplierId
  if (filters.status) where.status = filters.status
  if (filters.from || filters.to) {
    where.orderDate = {}
    if (filters.from) where.orderDate.gte = filters.from
    if (filters.to) where.orderDate.lte = filters.to
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [rows, total] = await Promise.all([
    db.purchaseOrder.findMany({
      where,
      orderBy: { orderDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.purchaseOrder.count({ where }),
  ])

  const entries: PurchaseOrderRow[] = rows.map((r) => ({
    ...r,
    items: safeParsePoItems(r.items),
  }))

  return { entries, total }
}

// ─── getPurchaseOrder ────────────────────────────────────────────────────────
export async function getPurchaseOrder(
  tenantId: string,
  poId: string
): Promise<PurchaseOrderRow | null> {
  const row = await db.purchaseOrder.findFirst({
    where: { id: poId, tenantId },
  })
  if (!row) return null
  return {
    ...row,
    items: safeParsePoItems(row.items),
  } as PurchaseOrderRow
}

// ─── createGoodsReceivedNote ─────────────────────────────────────────────────
/**
 * Create a GRN + restock inventory + optionally auto-create a PurchaseRecord
 * + update the linked PO's status. Steps:
 *   1. Validate items + compute totals from unitPrices (default 0).
 *   2. Generate grnNumber `GRN-00001` via Counter (tenant-scoped,
 *      name="goods-received-note").
 *   3. Resolve supplier (from input or from the linked PO).
 *   4. Inside a transaction:
 *        a. Create the GRN with status="received".
 *        b. For each item where receivedQty > 0 + has itemId: increment
 *           InventoryItem.quantityInStock. Capture previousStock + newStock
 *           in the tx's consistent view (skipProductFetch=true).
 *        c. If purchaseOrderId provided: load PO + compare receivedQty vs
 *           orderedQty. If all items received in full → status="received".
 *           If some short → status="partially_received".
 *   5. After the tx: log StockMovements (best-effort, fire-and-forget).
 *   6. Optionally create a PurchaseRecord (supplier invoice) from the GRN.
 *
 * @returns the GRN + the list of stock movements + the optional purchase
 *          record id + the PO status transition (if any).
 */
export async function createGoodsReceivedNote(
  tenantId: string,
  input: CreateGoodsReceivedNoteInput
): Promise<CreateGrnResult> {
  if (!input.items || input.items.length === 0) {
    throw new Error("GRN must have at least 1 item")
  }

  // 1. Validate items + build stored shape.
  const storedItems: GrnItemStored[] = input.items.map((item) => ({
    itemId: item.itemId,
    name: item.name,
    orderedQty: round2(item.orderedQty),
    receivedQty: round2(item.receivedQty),
    batchNo: item.batchNo,
    expiryDate: item.expiryDate ? item.expiryDate.toISOString() : undefined,
    condition: item.condition,
  }))

  // Compute totals from the unitPrices map (keyed by item index as a string).
  let subtotal = 0
  let taxAmount = 0
  const lineTotals: Array<{ itemId?: string; name: string; quantity: number; unitPrice: number; taxRate: number; lineSubtotal: number; lineTax: number; lineTotal: number }> = []
  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i]
    const unitPrice = input.unitPrices?.[String(i)] ?? 0
    const taxRate = 0 // GRN doesn't carry tax rates; PurchaseRecord can be edited later
    const lineSubtotal = round2(item.receivedQty * unitPrice)
    const lineTax = round2((lineSubtotal * taxRate) / 100)
    const lineTotal = round2(lineSubtotal + lineTax)
    subtotal = round2(subtotal + lineSubtotal)
    taxAmount = round2(taxAmount + lineTax)
    lineTotals.push({
      itemId: item.itemId,
      name: item.name,
      quantity: item.receivedQty,
      unitPrice,
      taxRate,
      lineSubtotal,
      lineTax,
      lineTotal,
    })
  }
  const totalAmount = round2(subtotal + taxAmount)

  // 2. Resolve supplier + linked PO.
  let supplierId: string | null = input.supplierId ?? null
  let supplierName: string | null = null
  let linkedPo: PurchaseOrderRow | null = null

  if (input.purchaseOrderId) {
    linkedPo = await getPurchaseOrder(tenantId, input.purchaseOrderId)
    if (!linkedPo) {
      throw new Error(`Purchase order ${input.purchaseOrderId} not found for tenant`)
    }
    // Inherit supplier from the PO if not explicitly provided.
    if (!supplierId && linkedPo.supplierId) {
      supplierId = linkedPo.supplierId
      supplierName = linkedPo.supplierName
    }
  }

  if (supplierId) {
    const supplier = await db.supplier.findFirst({
      where: { id: supplierId, tenantId },
      select: { id: true, businessName: true },
    })
    if (!supplier) {
      throw new Error(`Supplier ${supplierId} not found for tenant`)
    }
    supplierId = supplier.id
    supplierName = supplier.businessName
  }

  // 3. Generate grnNumber.
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "goods-received-note" } },
    create: { tenantId, name: "goods-received-note", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const grnNumber = `GRN-${String(counter.seq).padStart(5, "0")}`

  // 4. Transaction: create GRN + restock + update PO status.
  // Capture the inventory updates here so we can log StockMovements AFTER
  // the tx (consistent with the recordKiranaSale + logStockMovement pattern).
  const inventoryUpdates: Array<{
    itemId: string
    productName: string
    previousStock: number
    newStock: number
    quantityAdded: number
  }> = []

  let purchaseOrderStatusUpdate: { from: string; to: string } | null = null

  const created = await db.$transaction(async (tx) => {
    const grn = await tx.goodsReceivedNote.create({
      data: {
        tenantId,
        purchaseOrderId: input.purchaseOrderId ?? null,
        supplierId,
        supplierName,
        grnNumber,
        items: JSON.stringify(storedItems),
        subtotal,
        taxAmount,
        totalAmount,
        status: "received",
        notes: input.notes?.trim() || null,
        createdBy: input.createdBy ?? null,
      },
    })

    // Restock inventory for each received item with an itemId.
    for (const item of input.items) {
      if (item.receivedQty <= 0 || !item.itemId) continue
      const product = await tx.inventoryItem.findFirst({
        where: { id: item.itemId, tenantId },
        select: { id: true, name: true, quantityInStock: true },
      })
      if (!product) continue
      const previousStock = round2(product.quantityInStock)
      const newStock = round2(previousStock + item.receivedQty)
      await tx.inventoryItem.update({
        where: { id: product.id },
        data: { quantityInStock: newStock },
      })
      inventoryUpdates.push({
        itemId: product.id,
        productName: product.name,
        previousStock,
        newStock,
        quantityAdded: round2(item.receivedQty),
      })
    }

    // Update PO status if linked.
    if (linkedPo) {
      const poItems = linkedPo.items
      const allMatched = poItems.every((poItem) => {
        if (!poItem.itemId) return true // skip non-linked items
        const grnMatch = input.items.find((g) => g.itemId === poItem.itemId)
        if (!grnMatch) return false
        return grnMatch.receivedQty >= poItem.quantity
      })
      const anyReceived = input.items.some((g) => g.receivedQty > 0)
      const newStatus = allMatched && anyReceived ? "received" : "partially_received"
      const previousStatus = linkedPo.status
      if (previousStatus !== newStatus) {
        await tx.purchaseOrder.update({
          where: { id: linkedPo.id },
          data: { status: newStatus },
        })
        purchaseOrderStatusUpdate = { from: previousStatus, to: newStatus }
      }
    }

    return grn
  })

  // 5. Log StockMovements (best-effort).
  const stockMovements: CreateGrnResult["stockMovements"] = []
  for (const update of inventoryUpdates) {
    try {
      const movement = await logStockMovement({
        tenantId,
        productId: update.itemId,
        productName: update.productName,
        type: "PURCHASE",
        quantityChange: update.quantityAdded,
        previousStock: update.previousStock,
        newStock: update.newStock,
        reason: `GRN ${grnNumber}`,
        referenceType: "GoodsReceivedNote",
        referenceId: created.id,
        createdBy: input.createdBy,
        skipProductFetch: true,
      })
      stockMovements.push({
        itemId: update.itemId,
        productName: update.productName,
        movementId: movement.id,
      })
    } catch (err) {
      console.error("[kirana-purchase-orders] logStockMovement failed:", err)
    }
  }

  // 6. Optional: auto-create a PurchaseRecord (supplier invoice) from the GRN.
  let purchaseRecordId: string | null = null
  if (input.autoCreatePurchase !== false && totalAmount > 0) {
    try {
      const pr = await db.purchaseRecord.create({
        data: {
          tenantId,
          supplierId,
          supplierName,
          billScanId: null,
          purchaseCode: grnNumber,
          purchaseDate: new Date(),
          items: JSON.stringify(
            lineTotals.map((l) => ({
              name: l.name,
              itemId: l.itemId,
              qty: l.quantity,
              purchaseRate: l.unitPrice,
              taxRate: l.taxRate,
              lineTotal: l.lineTotal,
            }))
          ),
          subtotal,
          taxAmount,
          totalAmount,
          paidAmount: 0,
          paymentMode: "cash",
          paymentStatus: "unpaid",
          status: "finalized",
          notes: `Auto-created from GRN ${grnNumber}`,
          createdBy: input.createdBy ?? null,
        },
      })
      purchaseRecordId = pr.id
    } catch (err) {
      console.error("[kirana-purchase-orders] auto-create PurchaseRecord failed:", err)
    }
  }

  return {
    grn: {
      ...created,
      items: storedItems,
    } as GoodsReceivedNoteRow,
    stockMovements,
    purchaseRecordId,
    purchaseOrderStatusUpdate,
  }
}

// ─── getGoodsReceivedNotes ───────────────────────────────────────────────────
export async function getGoodsReceivedNotes(
  tenantId: string,
  filters: GetGoodsReceivedNotesFilters = {}
): Promise<{ entries: GoodsReceivedNoteRow[]; total: number }> {
  const where: Prisma.GoodsReceivedNoteWhereInput = { tenantId }
  if (filters.purchaseOrderId) where.purchaseOrderId = filters.purchaseOrderId
  if (filters.supplierId) where.supplierId = filters.supplierId
  if (filters.from || filters.to) {
    where.receivedDate = {}
    if (filters.from) where.receivedDate.gte = filters.from
    if (filters.to) where.receivedDate.lte = filters.to
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [rows, total] = await Promise.all([
    db.goodsReceivedNote.findMany({
      where,
      orderBy: { receivedDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.goodsReceivedNote.count({ where }),
  ])

  const entries: GoodsReceivedNoteRow[] = rows.map((r) => ({
    ...r,
    items: safeParseGrnItems(r.items),
  }))

  return { entries, total }
}

// ─── getGoodsReceivedNote ────────────────────────────────────────────────────
export async function getGoodsReceivedNote(
  tenantId: string,
  grnId: string
): Promise<GoodsReceivedNoteRow | null> {
  const row = await db.goodsReceivedNote.findFirst({
    where: { id: grnId, tenantId },
  })
  if (!row) return null
  return {
    ...row,
    items: safeParseGrnItems(row.items),
  } as GoodsReceivedNoteRow
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function safeParsePoItems(raw: string): PurchaseOrderItemStored[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as PurchaseOrderItemStored[]
  } catch {
    return []
  }
}

function safeParseGrnItems(raw: string): GrnItemStored[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as GrnItemStored[]
  } catch {
    return []
  }
}
