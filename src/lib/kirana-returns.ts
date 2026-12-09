// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Returns with original-payment resolution (Part 6)
// ─────────────────────────────────────────────────────────────────────────────
// Handles product returns against a previously-billed OrderEvent. The tricky
// bit is `refundMethod: "original_payment"` — we inspect the original invoice's
// paymentMode to decide how to refund:
//   - cash         → refund as cash (physical money back)
//   - upi / card   → refund to the original electronic method (we record as "credit"
//                    to the customer's khaata since we can't actually push to UPI)
//   - khaata       → reduce the customer's khaata balance (they owe less now)
//   - bank_transfer → refund to bank (recorded as "credit" on ledger)
//   - split        → refund as "credit" (mixed payment — credit is the safe default)
//
// Each return writes a ReturnRecord row + StockMovement rows for restocked
// (not_damaged) items + updates OrderEvent.returnedAmount + hasReturns. If the
// refund is credit, also logs a CustomerLedgerEntry to reduce khaata balance.

import { db } from "@/lib/db"
import { logStockMovement } from "./kirana-stock-ledger"
import { logCustomerLedgerEntry } from "./kirana-customer-ledger"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface ReturnItemInput {
  productId: string
  returnedQty: number
  condition: "good" | "damaged" | "expired"   // good → restock, others → no restock
  reason?: string
}

export interface CreateReturnInput {
  tenantId: string
  invoiceId: string
  items: ReturnItemInput[]
  refundMethod: "original_payment" | "cash" | "credit" | "upi" | "bank_transfer"
  notes?: string
  createdBy?: string
}

export interface CreateReturnResult {
  returnId: string
  returnCode: string
  totalReturnAmount: number
  actualRefundMethod: string
  restockedItems: Array<{ productId: string; quantityRestocked: number }>
  customerLedgerEntryId?: string
}

// ─── createReturn ────────────────────────────────────────────────────────────
export async function createReturn(input: CreateReturnInput): Promise<CreateReturnResult> {
  if (input.items.length === 0) {
    throw new Error("Cannot create return with 0 items")
  }

  // ─── 1. Fetch the original OrderEvent + parse items ───────────────────────
  const invoice = await db.orderEvent.findUnique({
    where: { id: input.invoiceId },
    include: {
      customer: {
        select: { id: true, name: true, phone: true, khaataBalance: true },
      },
    },
  })

  if (!invoice) {
    throw new Error(`Invoice ${input.invoiceId} not found`)
  }
  if (invoice.tenantId !== input.tenantId) {
    throw new Error("Invoice does not belong to this tenant")
  }
  if (invoice.status === "cancelled") {
    throw new Error("Cannot return items against a cancelled invoice")
  }

  const originalItems: Array<{
    productId: string
    name: string
    qty: number
    price: number
    mrp?: number | null
    gstRate?: number
    lineTotal: number
    lineTax: number
  }> = JSON.parse(invoice.items || "[]")

  // ─── 2. Resolve actualRefundMethod ────────────────────────────────────────
  const actualRefundMethod = resolveRefundMethod(input.refundMethod, invoice.paymentMode)

  // ─── 3. Validate each return item against the original invoice ─────────────
  // Track already-returned qty per product (from previous ReturnRecords on this invoice)
  const previousReturns = await db.returnRecord.findMany({
    where: { tenantId: input.tenantId, invoiceId: input.invoiceId, status: "processed" },
    select: { items: true },
  })
  const alreadyReturnedByProduct = new Map<string, number>()
  for (const prev of previousReturns) {
    const prevItems: Array<{ productId: string; returnedQty: number }> = JSON.parse(prev.items || "[]")
    for (const pi of prevItems) {
      alreadyReturnedByProduct.set(
        pi.productId,
        (alreadyReturnedByProduct.get(pi.productId) ?? 0) + pi.returnedQty
      )
    }
  }

  const validatedItems: Array<{
    productId: string
    name: string
    returnedQty: number
    condition: "good" | "damaged" | "expired"
    reason?: string
    unitPrice: number
    gstRate: number
    lineTotal: number
    lineTax: number
  }> = []

  for (const ri of input.items) {
    if (ri.returnedQty <= 0) {
      throw new Error(`Return quantity for product ${ri.productId} must be positive`)
    }
    const orig = originalItems.find((o) => o.productId === ri.productId)
    if (!orig) {
      throw new Error(`Product ${ri.productId} not found on invoice ${invoice.invoiceNumber ?? invoice.id}`)
    }
    const alreadyReturned = alreadyReturnedByProduct.get(ri.productId) ?? 0
    if (alreadyReturned + ri.returnedQty > orig.qty) {
      throw new Error(
        `Return qty ${ri.returnedQty} + already returned ${alreadyReturned} exceeds original qty ${orig.qty} for "${orig.name}"`
      )
    }
    validatedItems.push({
      productId: ri.productId,
      name: orig.name,
      returnedQty: ri.returnedQty,
      condition: ri.condition,
      reason: ri.reason,
      unitPrice: orig.price,
      gstRate: orig.gstRate ?? 0,
      lineTotal: round2(orig.price * ri.returnedQty),
      lineTax: round2((orig.price * ri.returnedQty * (orig.gstRate ?? 0)) / 100),
    })
    // Mark as already-returned for subsequent items in the same call
    alreadyReturnedByProduct.set(
      ri.productId,
      alreadyReturned + ri.returnedQty
    )
  }

  const subtotal = round2(validatedItems.reduce((s, i) => s + i.lineTotal, 0))
  const taxAmount = round2(validatedItems.reduce((s, i) => s + i.lineTax, 0))
  const totalReturnAmount = round2(subtotal + taxAmount)

  // ─── 4. Generate returnCode via Counter ────────────────────────────────────
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId: input.tenantId, name: "return" } },
    create: { tenantId: input.tenantId, name: "return", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const returnCode = `RET-${String(counter.seq).padStart(5, "0")}`

  // ─── 5. db.$transaction: ReturnRecord + restock + ledger ──────────────────
  const restockItems: Array<{ productId: string; productName: string; qty: number; stockBefore: number; stockAfter: number }> = []

  const txResult = await db.$transaction(async (tx) => {
    // 5a. Create ReturnRecord
    const returnRecord = await tx.returnRecord.create({
      data: {
        tenantId: input.tenantId,
        returnCode,
        invoiceId: input.invoiceId,
        invoiceNumber: invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        returnType: validatedItems.some((i) => i.condition !== "good") ? "partial" : "full",
        refundMethod: input.refundMethod,
        actualRefundMethod,
        refundProcessed: true,
        items: JSON.stringify(validatedItems),
        subtotal,
        taxAmount,
        discountAmount: 0,
        totalReturnAmount,
        status: "processed",
        notes: input.notes,
        createdBy: input.createdBy,
      },
      select: { id: true, returnCode: true },
    })

    // 5b. Restock good-condition items + capture snapshot for StockMovement
    for (const vi of validatedItems) {
      if (vi.condition !== "good") continue // damaged / expired → no restock
      const product = await tx.inventoryItem.findUnique({
        where: { id: vi.productId },
        select: { id: true, name: true, quantityInStock: true },
      })
      if (!product) continue
      const updated = await tx.inventoryItem.update({
        where: { id: vi.productId },
        data: { quantityInStock: { increment: vi.returnedQty } },
        select: { quantityInStock: true, name: true },
      })
      restockItems.push({
        productId: vi.productId,
        productName: updated.name,
        qty: vi.returnedQty,
        stockBefore: product.quantityInStock,
        stockAfter: updated.quantityInStock,
      })
    }

    // 5c. Update OrderEvent (returnedAmount, hasReturns)
    const newReturnedAmount = round2(invoice.returnedAmount + totalReturnAmount)
    await tx.orderEvent.update({
      where: { id: input.invoiceId },
      data: {
        returnedAmount: newReturnedAmount,
        hasReturns: true,
        // If everything has been returned, flip status to "returned"
        ...(newReturnedAmount >= invoice.totalAmount - 0.001
          ? { status: "refunded", orderState: "returned" }
          : {}),
      },
    })

    // 5d. If credit refund: log CustomerLedgerEntry to reduce khaata
    let ledgerEntryId: string | undefined
    if ((actualRefundMethod === "credit" || actualRefundMethod === "khaata") && invoice.customerId) {
      const customer = invoice.customer
      const balanceBefore = customer?.khaataBalance ?? 0
      const balanceAfter = round2(balanceBefore - totalReturnAmount)
      const entry = await tx.customerLedgerEntry.create({
        data: {
          tenantId: input.tenantId,
          customerId: invoice.customerId,
          customerPhone: invoice.customerPhone,
          customerName: invoice.customerName,
          type: "return",
          amount: -totalReturnAmount,
          balanceBefore,
          balanceAfter,
          paymentMethod: actualRefundMethod,
          referenceType: "ReturnRecord",
          referenceId: returnRecord.id,
          description: `Return ${returnCode} for invoice ${invoice.invoiceNumber ?? invoice.id}`,
          createdBy: input.createdBy,
        },
        select: { id: true },
      })
      ledgerEntryId = entry.id
      await tx.customer.update({
        where: { id: invoice.customerId },
        data: { khaataBalance: balanceAfter },
      })
    }

    return { returnId: returnRecord.id, returnCode: returnRecord.returnCode!, ledgerEntryId }
  })

  // ─── 6. Post-transaction: log StockMovements for restocked items ───────────
  try {
    await Promise.all(
      restockItems.map((ri) =>
        logStockMovement({
          tenantId: input.tenantId,
          productId: ri.productId,
          productName: ri.productName,
          type: "RETURN",
          quantityChange: ri.qty,
          previousStock: ri.stockBefore,
          newStock: ri.stockAfter,
          reason: `Return ${txResult.returnCode}`,
          referenceType: "ReturnRecord",
          referenceId: txResult.returnId,
          createdBy: input.createdBy,
        })
      )
    )
  } catch (err) {
    console.error("[kirana-returns] StockMovement logging failed (return still recorded):", err)
  }

  return {
    returnId: txResult.returnId,
    returnCode: txResult.returnCode,
    totalReturnAmount,
    actualRefundMethod,
    restockedItems: restockItems.map((r) => ({
      productId: r.productId,
      quantityRestocked: r.qty,
    })),
    customerLedgerEntryId: txResult.ledgerEntryId,
  }
}

// ─── resolveRefundMethod ─────────────────────────────────────────────────────
function resolveRefundMethod(
  requested: CreateReturnInput["refundMethod"],
  originalPaymentMode: string
): string {
  if (requested !== "original_payment") return requested
  // Inspect the invoice's paymentMode
  switch (originalPaymentMode) {
    case "cash":
      return "cash"
    case "upi":
    case "card":
    case "split":
      return "credit" // can't actually push to UPI/card — record as credit on khaata
    case "khaata":
      return "credit" // reduce khaata balance
    case "bank_transfer":
      return "bank_transfer"
    default:
      return "credit"
  }
}

// ─── getReturns / getReturnById / deleteReturn ───────────────────────────────
export interface ReturnFilters {
  invoiceId?: string
  customerId?: string
  refundMethod?: string
  status?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export async function getReturns(tenantId: string, filters: ReturnFilters = {}) {
  const where: any = { tenantId }
  if (filters.invoiceId) where.invoiceId = filters.invoiceId
  if (filters.customerId) where.customerId = filters.customerId
  if (filters.refundMethod) where.refundMethod = filters.refundMethod
  if (filters.status) where.status = filters.status
  if (filters.from || filters.to) {
    where.returnDate = {}
    if (filters.from) where.returnDate.gte = filters.from
    if (filters.to) where.returnDate.lte = filters.to
  }
  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [returns, total] = await Promise.all([
    db.returnRecord.findMany({
      where,
      orderBy: { returnDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.returnRecord.count({ where }),
  ])

  return { returns, total }
}

export async function getReturnById(tenantId: string, returnId: string) {
  const record = await db.returnRecord.findFirst({
    where: { tenantId, id: returnId },
  })
  return record
}

/**
 * FULL REVERSAL of a previously-processed return:
 *  - Re-reverse inventory (decrement stock for previously-restocked items)
 *  - Restore OrderEvent.returnedAmount + hasReturns
 *  - If credit was applied, reverse the CustomerLedgerEntry (re-add to khaata)
 *  - Mark ReturnRecord as "reversed"
 *
 * Use this for genuine mistakes; for partial returns create a new return instead.
 */
export async function deleteReturn(
  tenantId: string,
  returnId: string,
  createdBy?: string
): Promise<{ reversed: boolean; reversedStockItems: Array<{ productId: string; qtyReversed: number }> }> {
  const record = await db.returnRecord.findFirst({
    where: { tenantId, id: returnId },
  })
  if (!record) throw new Error(`Return ${returnId} not found`)
  if (record.status === "reversed") {
    throw new Error(`Return ${returnId} is already reversed`)
  }

  const items: Array<{
    productId: string
    name: string
    returnedQty: number
    condition: string
  }> = JSON.parse(record.items || "[]")

  const restockItems = items.filter((i) => i.condition === "good")
  const totalReturnAmount = record.totalReturnAmount

  // ─── Reverse everything inside a transaction ──────────────────────────────
  const txResult = await db.$transaction(async (tx) => {
    // 1. Re-reverse inventory (decrement previously-restocked items)
    const reversedStockItems: Array<{ productId: string; productName: string; qtyReversed: number; stockBefore: number; stockAfter: number }> = []
    for (const ri of restockItems) {
      const product = await tx.inventoryItem.findUnique({
        where: { id: ri.productId },
        select: { id: true, name: true, quantityInStock: true },
      })
      if (!product) continue
      const updated = await tx.inventoryItem.update({
        where: { id: ri.productId },
        data: { quantityInStock: { decrement: ri.returnedQty } },
        select: { quantityInStock: true, name: true },
      })
      if (updated.quantityInStock < 0) {
        throw new Error(
          `Reversal would make stock negative for "${updated.name}" (${updated.quantityInStock})`
        )
      }
      reversedStockItems.push({
        productId: ri.productId,
        productName: updated.name,
        qtyReversed: ri.returnedQty,
        stockBefore: product.quantityInStock,
        stockAfter: updated.quantityInStock,
      })
    }

    // 2. Restore OrderEvent.returnedAmount + hasReturns
    const invoice = await tx.orderEvent.findUnique({
      where: { id: record.invoiceId },
      select: { id: true, returnedAmount: true, totalAmount: true, status: true, orderState: true },
    })
    if (invoice) {
      const newReturned = Math.max(0, invoice.returnedAmount - totalReturnAmount)
      const fullyReturned = newReturned >= invoice.totalAmount - 0.001
      await tx.orderEvent.update({
        where: { id: invoice.id },
        data: {
          returnedAmount: newReturned,
          hasReturns: newReturned > 0.001,
          // Restore from "refunded"/"returned" back to "completed" if the reversal removes all returns
          ...(invoice.status === "refunded" && !fullyReturned ? { status: "completed", orderState: "completed" } : {}),
        },
      })
    }

    // 3. Reverse CustomerLedgerEntry (re-add to khaata) if credit was applied
    if ((record.actualRefundMethod === "credit" || record.actualRefundMethod === "khaata") && record.customerId) {
      const customer = await tx.customer.findUnique({
        where: { id: record.customerId },
        select: { id: true, khaataBalance: true, name: true, phone: true },
      })
      if (customer) {
        const balanceBefore = customer.khaataBalance
        const balanceAfter = round2(balanceBefore + totalReturnAmount)
        await tx.customerLedgerEntry.create({
          data: {
            tenantId,
            customerId: record.customerId,
            customerPhone: customer.phone,
            customerName: customer.name,
            type: "return", // mirror the original credit's type
            amount: totalReturnAmount, // positive = customer owes more (reversal of credit)
            balanceBefore,
            balanceAfter,
            paymentMethod: record.actualRefundMethod,
            referenceType: "ReturnRecord",
            referenceId: record.id,
            description: `REVERSAL of return ${record.returnCode ?? record.id}`,
            createdBy,
          },
        })
        await tx.customer.update({
          where: { id: customer.id },
          data: { khaataBalance: balanceAfter },
        })
      }
    }

    // 4. Mark ReturnRecord as reversed
    await tx.returnRecord.update({
      where: { id: returnId },
      data: { status: "reversed", notes: `${record.notes ?? ""}\n[Reversed by ${createdBy ?? "system"} on ${new Date().toISOString()}]`.trim() },
    })

    return { reversedStockItems }
  })

  // ─── Post-tx: log StockMovements for the reversal ─────────────────────────
  try {
    await Promise.all(
      txResult.reversedStockItems.map((ri) =>
        logStockMovement({
          tenantId,
          productId: ri.productId,
          productName: ri.productName,
          type: "ADJUSTMENT",
          quantityChange: -ri.qtyReversed,
          previousStock: ri.stockBefore,
          newStock: ri.stockAfter,
          reason: `Reversal of return ${record.returnCode ?? record.id}`,
          referenceType: "ReturnRecord",
          referenceId: record.id,
          createdBy,
        })
      )
    )
  } catch (err) {
    console.error("[kirana-returns] StockMovement reversal logging failed:", err)
  }

  return {
    reversed: true,
    reversedStockItems: txResult.reversedStockItems.map((r) => ({
      productId: r.productId,
      qtyReversed: r.qtyReversed,
    })),
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
