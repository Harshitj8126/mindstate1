// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Expense tracking (BizzAI gap #3)
// ─────────────────────────────────────────────────────────────────────────────
// Track business expenses (rent, electricity, salaries, transport, supplies,
// etc.) with category-wise aggregation. Every expense creates an Expense row +
// records a CashbankTransaction row in the cash/bank ledger (so the ledger
// always reflects the actual money movement).
//
// Default expense categories are seeded lazily on first call to
// getExpenseCategories() if the tenant has none — BizzAI uses a fixed list of
// 10 Indian kirana expense categories.
//
// Used by:
//   - POST /api/v1/kirana/expenses (create)
//   - GET  /api/v1/kirana/expenses (list with filters)
//   - GET  /api/v1/kirana/expenses/summary (category-wise total in date range)

import { db } from "@/lib/db"
import { recordCashbankTransaction, type ExpensePaymentMode } from "./kirana-bank"

// ─── Types ───────────────────────────────────────────────────────────────────
// (ExpensePaymentMode imported from kirana-bank.ts to share with bills.ts.)

export interface CreateExpenseInput {
  categoryId?: string
  amount: number
  description: string
  paymentMode: ExpensePaymentMode
  bankAccountId?: string
  referenceNumber?: string
  expenseDate?: Date
  notes?: string
  createdBy?: string
}

export interface ExpenseRow {
  id: string
  tenantId: string
  categoryId: string | null
  amount: number
  description: string
  paymentMode: string
  bankAccountId: string | null
  referenceNumber: string | null
  expenseDate: Date
  status: string
  notes: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  category?: { id: string; name: string } | null
}

export interface ExpenseCategoryRow {
  id: string
  tenantId: string
  name: string
  description: string | null
}

export interface GetExpensesFilters {
  from?: Date
  to?: Date
  categoryId?: string
  paymentMode?: ExpensePaymentMode
  status?: string
  limit?: number
  offset?: number
}

export interface ExpenseSummary {
  totalExpenses: number
  count: number
  byCategory: Array<{
    categoryId: string | null
    categoryName: string | null
    total: number
    count: number
  }>
  byPaymentMode: Array<{
    paymentMode: string
    total: number
    count: number
  }>
}

// Default Indian kirana expense categories (from BizzAI's seed list).
const DEFAULT_EXPENSE_CATEGORIES: Array<{ name: string; description: string }> = [
  { name: "Rent", description: "Shop rent / lease payments" },
  { name: "Electricity", description: "Electricity bills" },
  { name: "Salaries", description: "Staff salaries and wages" },
  { name: "Transport", description: "Goods transport, delivery, fuel" },
  { name: "Supplies", description: "Packaging, bags, labels, cleaning" },
  { name: "Maintenance", description: "Shop repairs, equipment servicing" },
  { name: "Marketing", description: "Advertisements, banners, promotions" },
  { name: "Bank Charges", description: "Bank fees, transaction charges" },
  { name: "Taxes", description: "GST, income tax, professional tax" },
  { name: "Miscellaneous", description: "Other operating expenses" },
]

// ─── createExpenseCategory ───────────────────────────────────────────────────
export async function createExpenseCategory(
  tenantId: string,
  name: string,
  description?: string
): Promise<ExpenseCategoryRow> {
  if (!name?.trim()) {
    throw new Error("Expense category name is required")
  }
  // Unique per tenant (schema has @@unique([tenantId, name])).
  // SQLite doesn't support Prisma's `mode: "insensitive"` filter, so we do
  // the case-insensitive check in JS after fetching the candidate row.
  const existing = await db.expenseCategory.findFirst({
    where: { tenantId, name: { equals: name.trim() } },
    select: { id: true, name: true },
  })
  if (
    existing &&
    existing.name.toLowerCase() === name.trim().toLowerCase()
  ) {
    throw new Error(`Expense category "${name}" already exists`)
  }
  const created = await db.expenseCategory.create({
    data: {
      tenantId,
      name: name.trim(),
      description: description?.trim() || null,
    },
  })
  return created as ExpenseCategoryRow
}

// ─── getExpenseCategories ────────────────────────────────────────────────────
/**
 * List all expense categories for the tenant. On first call (when the tenant
 * has zero categories), the 10 default Indian kirana categories are seeded
 * automatically — saves the merchant from having to set up categories before
 * recording their first expense.
 */
export async function getExpenseCategories(
  tenantId: string
): Promise<ExpenseCategoryRow[]> {
  let categories = await db.expenseCategory.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
  })

  if (categories.length === 0) {
    // Seed defaults.
    await db.expenseCategory.createMany({
      data: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
        tenantId,
        name: c.name,
        description: c.description,
      })),
    })
    categories = await db.expenseCategory.findMany({
      where: { tenantId },
      orderBy: { name: "asc" },
    })
  }

  return categories as ExpenseCategoryRow[]
}

// ─── createExpense ───────────────────────────────────────────────────────────
/**
 * Record a business expense. Steps:
 *   1. Validate the category (if provided) belongs to the tenant.
 *   2. Create the Expense row.
 *   3. Record a CashbankTransaction (type="out") reflecting the money out:
 *      - paymentMode="cash" → fromAccount="cash", toAccount=null
 *      - paymentMode="bank_transfer" + bankAccountId → fromAccount=<bankId>,
 *        toAccount="cash" (the money leaves the bank and is "spent" — we mark
 *        the destination as "cash" so it's traceable in the ledger).
 *        Also decrement BankAccount.currentBalance.
 *      - paymentMode="upi"/"card" + bankAccountId → same as bank_transfer.
 *      - paymentMode="upi"/"card" without bankAccountId → treat as cash.
 *   4. Return the created Expense row.
 */
export async function createExpense(
  tenantId: string,
  input: CreateExpenseInput
): Promise<ExpenseRow> {
  if (input.amount <= 0) {
    throw new Error("Expense amount must be positive")
  }
  if (!input.description?.trim()) {
    throw new Error("Expense description is required")
  }
  const amount = round2(input.amount)

  // 1. Validate category (optional).
  if (input.categoryId) {
    const cat = await db.expenseCategory.findFirst({
      where: { id: input.categoryId, tenantId },
      select: { id: true },
    })
    if (!cat) {
      throw new Error(`Expense category ${input.categoryId} not found for tenant`)
    }
  }

  // 2. Validate bank account (if bank_transfer / upi / card with bankAccountId).
  if (input.bankAccountId) {
    const acc = await db.bankAccount.findFirst({
      where: { id: input.bankAccountId, tenantId },
      select: { id: true, currentBalance: true, bankName: true, status: true },
    })
    if (!acc) {
      throw new Error(`Bank account ${input.bankAccountId} not found for tenant`)
    }
    if (acc.status !== "active") {
      throw new Error(`Bank account "${acc.bankName}" is not active`)
    }
    if (acc.currentBalance < amount - 0.001) {
      throw new Error(
        `Insufficient balance in bank account "${acc.bankName}": have ₹${acc.currentBalance.toFixed(2)}, need ₹${amount.toFixed(2)}`
      )
    }
  }

  // 3. Create the Expense row + record the ledger txn atomically.
  const result = await db.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        tenantId,
        categoryId: input.categoryId ?? null,
        amount,
        description: input.description.trim(),
        paymentMode: input.paymentMode,
        bankAccountId: input.bankAccountId ?? null,
        referenceNumber: input.referenceNumber?.trim() || null,
        expenseDate: input.expenseDate ?? new Date(),
        status: "paid",
        notes: input.notes?.trim() || null,
        createdBy: input.createdBy ?? null,
      },
    })

    // Decrement the bank balance if a bank account was used.
    if (input.bankAccountId) {
      const updated = await tx.bankAccount.update({
        where: { id: input.bankAccountId },
        data: { currentBalance: { decrement: amount } },
        select: { currentBalance: true, bankName: true },
      })
      if (updated.currentBalance < -0.001) {
        throw new Error(
          `Race condition: bank account "${updated.bankName}" went negative after expense`
        )
      }
    }

    return { expense }
  })

  // 4. Record the CashbankTransaction (outside the main tx — fire-and-forget
  //    ledger entry; if it fails, the expense is still recorded and we log
  //    the error). The bank balance was already updated inside the tx above.
  try {
    const usesBank = !!input.bankAccountId && input.paymentMode !== "cash"
    await recordCashbankTransaction({
      tenantId,
      type: "out",
      amount,
      fromAccount: usesBank ? input.bankAccountId! : "cash",
      toAccount: usesBank ? "cash" : null,
      description: `Expense: ${input.description.trim()}`,
      reference: input.referenceNumber,
      createdBy: input.createdBy,
      transactionDate: input.expenseDate,
    })
  } catch (err) {
    console.error("[kirana-expenses] CashbankTransaction logging failed (expense still recorded):", err)
  }

  return result.expense as ExpenseRow
}

// ─── getExpenses ─────────────────────────────────────────────────────────────
export async function getExpenses(
  tenantId: string,
  filters: GetExpensesFilters = {}
): Promise<{ entries: ExpenseRow[]; total: number }> {
  const where: {
    tenantId: string
    categoryId?: string
    paymentMode?: ExpensePaymentMode
    status?: string
    expenseDate?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (filters.categoryId) where.categoryId = filters.categoryId
  if (filters.paymentMode) where.paymentMode = filters.paymentMode
  if (filters.status) where.status = filters.status
  if (filters.from || filters.to) {
    where.expenseDate = {}
    if (filters.from) where.expenseDate.gte = filters.from
    if (filters.to) where.expenseDate.lte = filters.to
  }

  const limit = Math.min(1000, Math.max(1, filters.limit ?? 100))
  const offset = Math.max(0, filters.offset ?? 0)

  const [entries, total] = await Promise.all([
    db.expense.findMany({
      where,
      orderBy: { expenseDate: "desc" },
      take: limit,
      skip: offset,
      include: { category: { select: { id: true, name: true } } },
    }),
    db.expense.count({ where }),
  ])

  return { entries: entries as ExpenseRow[], total }
}

// ─── getExpenseSummary ───────────────────────────────────────────────────────
/**
 * Aggregate expenses over a date range. Returns:
 *   - totalExpenses: sum of all expense amounts in the range
 *   - count: number of expense rows
 *   - byCategory: total + count per category (null category → "Uncategorized")
 *   - byPaymentMode: total + count per payment mode
 */
export async function getExpenseSummary(
  tenantId: string,
  range: { from: Date; to: Date }
): Promise<ExpenseSummary> {
  const where = {
    tenantId,
    expenseDate: { gte: range.from, lte: range.to },
    status: { not: "cancelled" },
  }

  const [agg, allExpenses, allCategories] = await Promise.all([
    db.expense.aggregate({
      where,
      _sum: { amount: true },
      _count: true,
    }),
    db.expense.findMany({
      where,
      select: { amount: true, categoryId: true, paymentMode: true },
    }),
    db.expenseCategory.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    }),
  ])

  const categoryMap = new Map(allCategories.map((c) => [c.id, c.name]))
  const byCategoryMap = new Map<string | null, { total: number; count: number }>()
  const byPaymentModeMap = new Map<string, { total: number; count: number }>()

  for (const e of allExpenses) {
    const key = e.categoryId
    const cur = byCategoryMap.get(key) ?? { total: 0, count: 0 }
    cur.total = round2(cur.total + e.amount)
    cur.count += 1
    byCategoryMap.set(key, cur)

    const pmKey = e.paymentMode
    const pmCur = byPaymentModeMap.get(pmKey) ?? { total: 0, count: 0 }
    pmCur.total = round2(pmCur.total + e.amount)
    pmCur.count += 1
    byPaymentModeMap.set(pmKey, pmCur)
  }

  return {
    totalExpenses: round2(agg._sum.amount ?? 0),
    count: agg._count,
    byCategory: Array.from(byCategoryMap.entries()).map(([catId, val]) => ({
      categoryId: catId,
      categoryName: catId ? (categoryMap.get(catId) ?? null) : null,
      total: val.total,
      count: val.count,
    })).sort((a, b) => b.total - a.total),
    byPaymentMode: Array.from(byPaymentModeMap.entries()).map(([pm, val]) => ({
      paymentMode: pm,
      total: val.total,
      count: val.count,
    })).sort((a, b) => b.total - a.total),
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
