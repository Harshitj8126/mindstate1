// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Supplier Bill accounting (BizzAI gap #1)
// ─────────────────────────────────────────────────────────────────────────────
// Records supplier invoices (the bills a kirana store receives from its
// wholesalers / distributors when purchasing stock). Each Bill captures:
//   - supplier info (optional)
//   - line items with qty, purchase rate, tax rate, HSN code
//   - computed CGST / SGST / IGST split via calculateGstSplit
//   - item-level + bill-level discounts + shipping
//   - paid / outstanding amounts + payment status (unpaid/partial/paid)
//
// Payments against a bill are recorded via `recordBillPayment`, which:
//   - updates Bill.paidAmount / outstandingAmount
//   - recomputes paymentStatus
//   - writes a CashbankTransaction (cash / bank outflow)
//   - decrements Supplier.outstandingBalance
//
// Aging analysis (`getBillAging`) buckets outstanding bills by due date:
//   Not Due / Due Today / 1-30 Days Overdue / 31-60 Days / 60+ Days
//
// NOTE on state for GST split:
// The Prisma schema doesn't have a `state` field on Tenant. The buyer state is
// passed as a parameter (buyerState) by the caller — typically read from env
// or a config table. Supplier state comes from the Supplier.state column. If
// either is null/missing, we default to INTRA-state (CGST/SGST split).

import { db } from "@/lib/db"
import {
  calculateGstSplit,
  type InvoiceGstItem,
} from "./kirana-gst"
import { recordCashbankTransaction, type ExpensePaymentMode } from "./kirana-bank"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface BillItemInput {
  itemId?: string                 // optional InventoryItem id (for stock linkage)
  name: string
  qty: number
  purchaseRate: number           // per-unit pre-tax rate
  taxRate: number                // %
  hsnCode?: string | null
  discount?: number              // flat ₹ discount on this line (optional)
}

export interface CreateBillInput {
  supplierId?: string
  supplierInvoiceNo?: string
  billDate?: Date
  dueDate?: Date
  items: BillItemInput[]
  itemDiscount?: number          // total ₹ discount on items
  billDiscount?: number          // additional bill-level ₹ discount
  shippingCharges?: number
  paymentStatus?: string         // unpaid|partial|paid (default: unpaid)
  notes?: string
  createdBy?: string
  /** Buyer's state (for inter-state GST logic). If null, defaults to intra-state. */
  buyerState?: string | null
}

export interface BillRow {
  id: string
  tenantId: string
  supplierId: string | null
  billNo: string | null
  billDate: Date
  dueDate: Date | null
  supplierInvoiceNo: string | null
  items: string                  // JSON
  subtotal: number
  itemDiscount: number
  billDiscount: number
  shippingCharges: number
  totalCGST: number
  totalSGST: number
  totalIGST: number
  roundOff: number
  totalAmount: number
  paidAmount: number
  outstandingAmount: number
  paymentStatus: string
  approvalStatus: string
  notes: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface CreateBillResult extends BillRow {
  isInterState: boolean
  supplierState: string | null
  buyerState: string | null
  itemsParsed: Array<InvoiceGstItem & { itemId?: string; discount?: number }>
}

export interface GetBillsFilters {
  supplierId?: string
  paymentStatus?: string
  approvalStatus?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface RecordBillPaymentInput {
  amount: number
  paymentMode: ExpensePaymentMode
  bankAccountId?: string
  reference?: string
  createdBy?: string
  paymentDate?: Date
}

export interface RecordBillPaymentResult {
  billId: string
  billNo: string | null
  paidThisTime: number
  paidAmount: number
  outstandingAmount: number
  paymentStatus: string
  supplierOutstandingBalance: number | null
  cashbankTransactionId: string
}

export interface BillAgingResult {
  asOf: Date
  buckets: Array<{
    bucket: "Not Due" | "Due Today" | "1-30 Days" | "31-60 Days" | "60+ Days"
    count: number
    totalOutstanding: number
    bills: Array<{
      id: string
      billNo: string | null
      supplierId: string | null
      billDate: Date
      dueDate: Date | null
      outstandingAmount: number
      daysOverdue: number
    }>
  }>
  totalOutstanding: number
  totalCount: number
}

// ─── createBill ──────────────────────────────────────────────────────────────
export async function createBill(
  tenantId: string,
  input: CreateBillInput
): Promise<CreateBillResult> {
  if (!input.items || input.items.length === 0) {
    throw new Error("Bill must have at least 1 item")
  }

  // 1. Resolve supplier (optional). If provided, fetch state for GST logic.
  let supplierState: string | null = null
  let supplierId: string | null = null
  if (input.supplierId) {
    const supplier = await db.supplier.findFirst({
      where: { id: input.supplierId, tenantId },
      select: { id: true, state: true, businessName: true, status: true },
    })
    if (!supplier) {
      throw new Error(`Supplier ${input.supplierId} not found for tenant`)
    }
    if (supplier.status !== "active") {
      throw new Error(`Supplier "${supplier.businessName}" is not active`)
    }
    supplierId = supplier.id
    supplierState = supplier.state ?? null
  }

  const buyerState = input.buyerState ?? null
  const isInterState =
    !!supplierState &&
    !!buyerState &&
    supplierState.trim().toLowerCase() !== buyerState.trim().toLowerCase()

  // 2. Compute GST per line + totals.
  const computedItems: Array<InvoiceGstItem & { itemId?: string; discount?: number }> = []
  let subtotal = 0
  let totalCGST = 0
  let totalSGST = 0
  let totalIGST = 0

  for (const item of input.items) {
    if (item.qty <= 0) {
      throw new Error(`Item "${item.name}" has non-positive quantity`)
    }
    if (item.purchaseRate < 0) {
      throw new Error(`Item "${item.name}" has negative purchase rate`)
    }
    const lineGross = round2(item.qty * item.purchaseRate)
    const lineDiscount = round2(item.discount ?? 0)
    const taxableValue = round2(Math.max(0, lineGross - lineDiscount))
    const split = calculateGstSplit(taxableValue, item.taxRate, isInterState)
    const lineTotal = round2(taxableValue + split.totalTax)

    computedItems.push({
      name: item.name,
      hsnCode: item.hsnCode ?? null,
      quantity: item.qty,
      taxableValue,
      gstRate: item.taxRate,
      cgst: split.cgst,
      sgst: split.sgst,
      igst: split.igst,
      totalTax: split.totalTax,
      total: lineTotal,
      itemId: item.itemId,
      discount: item.discount,
    })

    subtotal = round2(subtotal + taxableValue)
    totalCGST = round2(totalCGST + split.cgst)
    totalSGST = round2(totalSGST + split.sgst)
    totalIGST = round2(totalIGST + split.igst)
  }

  const itemDiscount = round2(input.itemDiscount ?? 0)
  const billDiscount = round2(input.billDiscount ?? 0)
  const shippingCharges = round2(input.shippingCharges ?? 0)
  // Apply bill-level discount + shipping AFTER tax (standard Indian practice).
  const totalBeforeRound = round2(
    subtotal - billDiscount + totalCGST + totalSGST + totalIGST + shippingCharges
  )
  const totalAmount = Math.round(totalBeforeRound)
  const roundOff = round2(totalAmount - totalBeforeRound)

  const paidAmount = 0 // bills start unpaid; payments via recordBillPayment
  const outstandingAmount = totalAmount
  const paymentStatus = input.paymentStatus ?? "unpaid"

  // 3. Generate billNo atomically via Counter: BILL-YYYYMMDD-{seq}.
  const billDate = input.billDate ?? new Date()
  const yyyymmdd = formatYmd(billDate)
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: `bill-${yyyymmdd}` } },
    create: { tenantId, name: `bill-${yyyymmdd}`, seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const billNo = `BILL-${yyyymmdd}-${String(counter.seq).padStart(3, "0")}`

  // 4. Create the Bill row + update supplier outstanding inside a transaction.
  const created = await db.$transaction(async (tx) => {
    const bill = await tx.bill.create({
      data: {
        tenantId,
        supplierId,
        billNo,
        billDate,
        dueDate: input.dueDate ?? null,
        supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
        items: JSON.stringify(computedItems),
        subtotal,
        itemDiscount,
        billDiscount,
        shippingCharges,
        totalCGST,
        totalSGST,
        totalIGST,
        roundOff,
        totalAmount,
        paidAmount,
        outstandingAmount,
        paymentStatus,
        approvalStatus: "approved",
        notes: input.notes?.trim() || null,
        createdBy: input.createdBy ?? null,
      },
    })

    // Update Supplier.outstandingBalance if a supplier was linked.
    if (supplierId) {
      await tx.supplier.update({
        where: { id: supplierId },
        data: {
          outstandingBalance: { increment: totalAmount },
          totalPurchases: { increment: totalAmount },
        },
      })
    }

    return bill
  })

  return {
    ...(created as BillRow),
    isInterState,
    supplierState,
    buyerState,
    itemsParsed: computedItems,
  }
}

// ─── getBills ────────────────────────────────────────────────────────────────
export async function getBills(
  tenantId: string,
  filters: GetBillsFilters = {}
): Promise<{ entries: BillRow[]; total: number }> {
  const where: {
    tenantId: string
    supplierId?: string
    paymentStatus?: string
    approvalStatus?: string
    billDate?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (filters.supplierId) where.supplierId = filters.supplierId
  if (filters.paymentStatus) where.paymentStatus = filters.paymentStatus
  if (filters.approvalStatus) where.approvalStatus = filters.approvalStatus
  if (filters.from || filters.to) {
    where.billDate = {}
    if (filters.from) where.billDate.gte = filters.from
    if (filters.to) where.billDate.lte = filters.to
  }

  const limit = Math.min(1000, Math.max(1, filters.limit ?? 100))
  const offset = Math.max(0, filters.offset ?? 0)

  const [entries, total] = await Promise.all([
    db.bill.findMany({
      where,
      orderBy: { billDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.bill.count({ where }),
  ])

  return { entries: entries as BillRow[], total }
}

// ─── recordBillPayment ───────────────────────────────────────────────────────
/**
 * Record a payment against a supplier bill. Steps:
 *   1. Fetch the bill + validate ownership + check outstanding > 0.
 *   2. Clamp payment amount to outstanding (no overpayment).
 *   3. Update Bill.paidAmount += amount, outstandingAmount -= amount.
 *   4. Recompute paymentStatus: paid if outstanding ≤ 0, partial if paid > 0
 *      but outstanding > 0, unpaid if paid == 0.
 *   5. If supplier linked: decrement Supplier.outstandingBalance.
 *   6. Record a CashbankTransaction (cash out / bank out).
 *
 * All steps inside a single db.$transaction so the bill + supplier books stay
 * consistent. The ledger row is recorded separately (best-effort) — same
 * pattern as recordKiranaSale + logStockMovement.
 */
export async function recordBillPayment(
  tenantId: string,
  billId: string,
  input: RecordBillPaymentInput
): Promise<RecordBillPaymentResult> {
  if (input.amount <= 0) {
    throw new Error("Payment amount must be positive")
  }

  const result = await db.$transaction(async (tx) => {
    // 1. Fetch the bill.
    const bill = await tx.bill.findUnique({
      where: { id: billId },
      select: {
        id: true, tenantId: true, billNo: true, supplierId: true,
        totalAmount: true, paidAmount: true, outstandingAmount: true,
        paymentStatus: true,
      },
    })
    if (!bill || bill.tenantId !== tenantId) {
      throw new Error(`Bill ${billId} not found for tenant`)
    }
    if (bill.outstandingAmount <= 0.001) {
      throw new Error(`Bill ${bill.billNo ?? billId} is already fully paid`)
    }

    // 2. Clamp payment to outstanding (no overpayment).
    const paymentAmount = round2(Math.min(input.amount, bill.outstandingAmount))
    const newPaidAmount = round2(bill.paidAmount + paymentAmount)
    const newOutstanding = round2(bill.outstandingAmount - paymentAmount)

    // 3. Recompute payment status.
    let newStatus: string
    if (newOutstanding <= 0.001) {
      newStatus = "paid"
    } else if (newPaidAmount > 0) {
      newStatus = "partial"
    } else {
      newStatus = "unpaid"
    }

    // 4. Update the bill.
    await tx.bill.update({
      where: { id: billId },
      data: {
        paidAmount: newPaidAmount,
        outstandingAmount: newOutstanding,
        paymentStatus: newStatus,
      },
    })

    // 5. Decrement supplier outstanding if linked.
    let supplierOutstanding: number | null = null
    if (bill.supplierId) {
      const supplier = await tx.supplier.update({
        where: { id: bill.supplierId },
        data: { outstandingBalance: { decrement: paymentAmount } },
        select: { outstandingBalance: true },
      })
      supplierOutstanding = round2(supplier.outstandingBalance)
    }

    return {
      billId: bill.id,
      billNo: bill.billNo,
      paidThisTime: paymentAmount,
      paidAmount: newPaidAmount,
      outstandingAmount: newOutstanding,
      paymentStatus: newStatus,
      supplierOutstandingBalance: supplierOutstanding,
    }
  })

  // 6. Record the CashbankTransaction (best-effort — fire-and-forget).
  let cashbankTransactionId = ""
  try {
    const usesBank = !!input.bankAccountId && input.paymentMode !== "cash"
    const txn = await recordCashbankTransaction({
      tenantId,
      type: "out",
      amount: result.paidThisTime,
      fromAccount: usesBank ? input.bankAccountId! : "cash",
      toAccount: usesBank ? "cash" : null,
      description: `Bill payment: ${result.billNo ?? billId}`,
      reference: input.reference,
      createdBy: input.createdBy,
      transactionDate: input.paymentDate,
    })
    cashbankTransactionId = txn.id

    // Decrement the bank balance (since recordCashbankTransaction doesn't
    // mutate BankAccount — only the ledger). For consistency with createExpense
    // which does this inside its own transaction.
    if (usesBank && input.bankAccountId) {
      await db.bankAccount.update({
        where: { id: input.bankAccountId },
        data: { currentBalance: { decrement: result.paidThisTime } },
      })
    }
  } catch (err) {
    console.error("[kirana-bills] CashbankTransaction logging failed (bill payment still recorded):", err)
  }

  return {
    ...result,
    cashbankTransactionId,
  }
}

// ─── getBillAging ────────────────────────────────────────────────────────────
/**
 * Bucket outstanding supplier bills by overdue age (as of today / `asOf`):
 *
 *   - "Not Due"     → dueDate is null OR dueDate > today
 *   - "Due Today"   → dueDate == today
 *   - "1-30 Days"   → 1-30 days overdue
 *   - "31-60 Days"  → 31-60 days overdue
 *   - "60+ Days"    → more than 60 days overdue
 *
 * Only bills with outstandingAmount > 0 are included.
 */
export async function getBillAging(
  tenantId: string,
  asOf: Date = new Date()
): Promise<BillAgingResult> {
  const bills = await db.bill.findMany({
    where: {
      tenantId,
      outstandingAmount: { gt: 0 },
    },
    select: {
      id: true,
      billNo: true,
      supplierId: true,
      billDate: true,
      dueDate: true,
      outstandingAmount: true,
    },
    orderBy: { dueDate: "asc" },
  })

  const buckets: BillAgingResult["buckets"] = [
    { bucket: "Not Due", count: 0, totalOutstanding: 0, bills: [] },
    { bucket: "Due Today", count: 0, totalOutstanding: 0, bills: [] },
    { bucket: "1-30 Days", count: 0, totalOutstanding: 0, bills: [] },
    { bucket: "31-60 Days", count: 0, totalOutstanding: 0, bills: [] },
    { bucket: "60+ Days", count: 0, totalOutstanding: 0, bills: [] },
  ]
  const startOfAsOf = startOfDay(asOf)
  const msPerDay = 24 * 60 * 60 * 1000

  for (const bill of bills) {
    let daysOverdue = 0
    if (bill.dueDate) {
      const startOfDue = startOfDay(bill.dueDate)
      daysOverdue = Math.floor((startOfAsOf.getTime() - startOfDue.getTime()) / msPerDay)
    }
    const entry = {
      id: bill.id,
      billNo: bill.billNo,
      supplierId: bill.supplierId,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      outstandingAmount: round2(bill.outstandingAmount),
      daysOverdue,
    }
    let bucketIdx: number
    if (!bill.dueDate || daysOverdue < 0) bucketIdx = 0      // Not Due
    else if (daysOverdue === 0) bucketIdx = 1                // Due Today
    else if (daysOverdue <= 30) bucketIdx = 2                // 1-30 Days
    else if (daysOverdue <= 60) bucketIdx = 3                // 31-60 Days
    else bucketIdx = 4                                        // 60+ Days

    buckets[bucketIdx].count += 1
    buckets[bucketIdx].totalOutstanding = round2(
      buckets[bucketIdx].totalOutstanding + bill.outstandingAmount
    )
    buckets[bucketIdx].bills.push(entry)
  }

  const totalOutstanding = round2(
    buckets.reduce((s, b) => s + b.totalOutstanding, 0)
  )
  const totalCount = buckets.reduce((s, b) => s + b.count, 0)

  return {
    asOf: startOfAsOf,
    buckets,
    totalOutstanding,
    totalCount,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function formatYmd(d: Date): string {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, "0")
  const day = String(d.getUTCDate()).padStart(2, "0")
  return `${y}${m}${day}`
}

function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}
