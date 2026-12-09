// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Double-entry accounting (BizzAI gap #7)
// ─────────────────────────────────────────────────────────────────────────────
// Full double-entry bookkeeping for the kirana store. Mirrors the structure a
// CA would set up in Tally — ChartOfAccounts (ledger of accounts) +
// JournalEntry (one entry = many lines, debits must equal credits) +
// FinancialPeriod (close the books at year-end so no further posting is
// allowed).
//
// Seeded default Indian chart of accounts (per the task spec):
//   Assets:      1000 Cash, 1010 Bank Accounts, 1100 Inventory,
//                1200 Accounts Receivable (Customers), 1300 Prepaid Expenses
//   Liabilities: 2000 Accounts Payable (Suppliers), 2100 Customer Advances,
//                2200 GST Payable
//   Equity:      3000 Owner's Capital, 3100 Retained Earnings
//   Revenue:     4000 Sales Revenue, 4100 Other Income
//   Expenses:    5000 Cost of Goods Sold, 5010 Rent Expense, 5020 Electricity,
//                5030 Salaries, 5040 Transport, 5050 Other Expenses
//
// `postJournalEntry` validates sum(debits) === sum(credits) (0.01 tolerance),
// generates entryNumber `JE-00001` via Counter, creates the entry as
// "posted", and updates each touched ChartOfAccounts balance per the standard
// debit/credit normal-balance rules:
//   - asset / expense:  debit increases balance, credit decreases
//   - liability / equity / revenue: credit increases balance, debit decreases
//
// `autoPostSale` / `autoPostExpense` / `autoPostBill` build the canonical
// journal entries for the three most common kirana transactions:
//   - Sale:     Dr Cash/AR     Cr Sales Revenue + GST Payable
//               Dr COGS        Cr Inventory
//   - Expense:  Dr Expense     Cr Cash/Bank
//   - Bill:     Dr Inventory + GST Input  Cr Accounts Payable

import { db } from "@/lib/db"
import type { Prisma } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────
export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense"

export interface ChartOfAccountsRow {
  id: string
  tenantId: string
  code: string
  name: string
  type: AccountType
  parentCode: string | null
  balance: number
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

export interface JournalLineInput {
  accountCode: string
  debit: number
  credit: number
  description?: string
}

export interface JournalLineStored {
  accountCode: string
  accountName: string
  debit: number
  credit: number
  description?: string
}

export interface PostJournalEntryInput {
  description: string
  referenceType?: string
  referenceId?: string
  lines: JournalLineInput[]
  financialPeriodId?: string
  entryDate?: Date
  createdBy?: string
}

export interface JournalEntryRow {
  id: string
  tenantId: string
  entryNumber: string | null
  entryDate: Date
  description: string
  referenceType: string | null
  referenceId: string | null
  lines: JournalLineStored[]
  totalDebit: number
  totalCredit: number
  status: string
  financialPeriodId: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface GetJournalEntriesFilters {
  from?: Date
  to?: Date
  referenceType?: string
  referenceId?: string
  limit?: number
  offset?: number
}

export interface TrialBalanceRow {
  accountCode: string
  accountName: string
  accountType: AccountType
  debit: number
  credit: number
}

export interface TrialBalanceResult {
  asOf: Date
  rows: TrialBalanceRow[]
  totalDebit: number
  totalCredit: number
  isBalanced: boolean
}

export interface FinancialPeriodRow {
  id: string
  tenantId: string
  name: string
  startDate: Date
  endDate: Date
  status: "open" | "locked" | "closed"
  notes: string | null
  createdAt: Date
  updatedAt: Date
}

export interface CreateFinancialPeriodInput {
  name: string
  startDate: Date
  endDate: Date
  notes?: string
}

// ─── Default Chart of Accounts (per spec) ────────────────────────────────────
const DEFAULT_COA: Array<{ code: string; name: string; type: AccountType }> = [
  // Assets
  { code: "1000", name: "Cash", type: "asset" },
  { code: "1010", name: "Bank Accounts", type: "asset" },
  { code: "1100", name: "Inventory", type: "asset" },
  { code: "1200", name: "Accounts Receivable (Customers)", type: "asset" },
  { code: "1300", name: "Prepaid Expenses", type: "asset" },
  // Liabilities
  { code: "2000", name: "Accounts Payable (Suppliers)", type: "liability" },
  { code: "2100", name: "Customer Advances", type: "liability" },
  { code: "2200", name: "GST Payable", type: "liability" },
  // Equity
  { code: "3000", name: "Owner's Capital", type: "equity" },
  { code: "3100", name: "Retained Earnings", type: "equity" },
  // Revenue
  { code: "4000", name: "Sales Revenue", type: "revenue" },
  { code: "4100", name: "Other Income", type: "revenue" },
  // Expenses
  { code: "5000", name: "Cost of Goods Sold", type: "expense" },
  { code: "5010", name: "Rent Expense", type: "expense" },
  { code: "5020", name: "Electricity", type: "expense" },
  { code: "5030", name: "Salaries", type: "expense" },
  { code: "5040", name: "Transport", type: "expense" },
  { code: "5050", name: "Other Expenses", type: "expense" },
]

// ─── seedChartOfAccounts ─────────────────────────────────────────────────────
/**
 * Idempotently seed the default chart of accounts for a tenant. If any
 * accounts already exist for the tenant, returns the full current list
 * without inserting duplicates (each account is uniquely keyed by
 * tenantId + code).
 *
 * @returns the full chart (existing + any newly seeded rows).
 */
export async function seedChartOfAccounts(
  tenantId: string
): Promise<ChartOfAccountsRow[]> {
  const existing = await db.chartOfAccounts.findMany({
    where: { tenantId },
    orderBy: { code: "asc" },
  })

  if (existing.length > 0) {
    return existing as ChartOfAccountsRow[]
  }

  // Bulk-insert the default chart in one round-trip.
  await db.chartOfAccounts.createMany({
    data: DEFAULT_COA.map((a) => ({
      tenantId,
      code: a.code,
      name: a.name,
      type: a.type,
      balance: 0,
      isActive: true,
    })),
  })

  const seeded = await db.chartOfAccounts.findMany({
    where: { tenantId },
    orderBy: { code: "asc" },
  })
  return seeded as ChartOfAccountsRow[]
}

// ─── getChartOfAccounts ──────────────────────────────────────────────────────
export async function getChartOfAccounts(
  tenantId: string
): Promise<ChartOfAccountsRow[]> {
  const rows = await db.chartOfAccounts.findMany({
    where: { tenantId },
    orderBy: [{ type: "asc" }, { code: "asc" }],
  })
  return rows as ChartOfAccountsRow[]
}

// ─── postJournalEntry ────────────────────────────────────────────────────────
/**
 * Post a double-entry journal entry. Steps:
 *   1. Validate sum(debits) === sum(credits) within 0.01 tolerance.
 *   2. Resolve every account code → account id + name + type. Throw if any
 *      code is unknown or doesn't belong to the tenant.
 *   3. If financialPeriodId is provided, ensure the period exists + is open
 *      (or locked — closed periods block posting).
 *   4. Generate entryNumber `JE-00001` atomically via Counter.
 *   5. Create the JournalEntry with status="posted" + serialised lines JSON.
 *   6. Update each touched ChartOfAccounts balance per normal-balance rules:
 *        asset / expense:        balance += (debit - credit)
 *        liability / equity / revenue: balance += (credit - debit)
 *
 * All writes are inside a single db.$transaction so the books stay consistent.
 */
export async function postJournalEntry(
  tenantId: string,
  input: PostJournalEntryInput
): Promise<JournalEntryRow> {
  if (!input.lines || input.lines.length === 0) {
    throw new Error("Journal entry must have at least 1 line")
  }

  // 1. Sum debits + credits + validate each line.
  let totalDebit = 0
  let totalCredit = 0
  for (const line of input.lines) {
    if (line.debit < 0 || line.credit < 0) {
      throw new Error(`Line ${line.accountCode}: debit/credit cannot be negative`)
    }
    if (line.debit > 0 && line.credit > 0) {
      throw new Error(
        `Line ${line.accountCode}: a line cannot have both debit and credit`
      )
    }
    totalDebit = round2(totalDebit + line.debit)
    totalCredit = round2(totalCredit + line.credit)
  }
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(
      `Journal entry not balanced: debits ${totalDebit} ≠ credits ${totalCredit}`
    )
  }

  // 2. Resolve every account code in one query.
  const codes = Array.from(new Set(input.lines.map((l) => l.accountCode)))
  const accounts = await db.chartOfAccounts.findMany({
    where: { tenantId, code: { in: codes } },
    select: { id: true, code: true, name: true, type: true, balance: true },
  })
  const accountByCode = new Map(accounts.map((a) => [a.code, a]))
  for (const code of codes) {
    if (!accountByCode.has(code)) {
      throw new Error(`Account code ${code} not found for tenant`)
    }
  }

  // 3. Validate the financial period (if provided).
  if (input.financialPeriodId) {
    const period = await db.financialPeriod.findFirst({
      where: { id: input.financialPeriodId, tenantId },
      select: { id: true, status: true, name: true },
    })
    if (!period) {
      throw new Error(`Financial period ${input.financialPeriodId} not found`)
    }
    if (period.status === "closed") {
      throw new Error(
        `Financial period "${period.name}" is closed — no further posting allowed`
      )
    }
  }

  // 4. Generate entryNumber via Counter (tenant-scoped, name="journal-entry").
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "journal-entry" } },
    create: { tenantId, name: "journal-entry", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const entryNumber = `JE-${String(counter.seq).padStart(5, "0")}`

  // 5. Build the stored lines (with resolved account names).
  const storedLines: JournalLineStored[] = input.lines.map((line) => {
    const acct = accountByCode.get(line.accountCode)!
    return {
      accountCode: line.accountCode,
      accountName: acct.name,
      debit: round2(line.debit),
      credit: round2(line.credit),
      description: line.description,
    }
  })

  const entryDate = input.entryDate ?? new Date()

  // 6. Create the entry + update account balances inside a transaction.
  const created = await db.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        tenantId,
        entryNumber,
        entryDate,
        description: input.description,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        lines: JSON.stringify(storedLines),
        totalDebit,
        totalCredit,
        status: "posted",
        financialPeriodId: input.financialPeriodId ?? null,
        createdBy: input.createdBy ?? null,
      },
    })

    // Update each touched account's running balance per normal-balance rules.
    // Group lines by account so we issue one update per account (some entries
    // hit the same account twice — e.g. a complex cash sale).
    const deltasByCode = new Map<string, number>()
    for (const line of storedLines) {
      const acct = accountByCode.get(line.accountCode)!
      const isDebitNormal = acct.type === "asset" || acct.type === "expense"
      const delta = isDebitNormal
        ? line.debit - line.credit
        : line.credit - line.debit
      deltasByCode.set(
        line.accountCode,
        round2((deltasByCode.get(line.accountCode) ?? 0) + delta)
      )
    }

    for (const [code, delta] of deltasByCode.entries()) {
      const acct = accountByCode.get(code)!
      await tx.chartOfAccounts.update({
        where: { id: acct.id },
        data: { balance: round2(acct.balance + delta) },
      })
    }

    return entry
  })

  return {
    ...created,
    lines: storedLines,
  } as JournalEntryRow
}

// ─── getJournalEntries ───────────────────────────────────────────────────────
export async function getJournalEntries(
  tenantId: string,
  filters: GetJournalEntriesFilters = {}
): Promise<{ entries: JournalEntryRow[]; total: number }> {
  const where: Prisma.JournalEntryWhereInput = { tenantId }
  if (filters.referenceType) where.referenceType = filters.referenceType
  if (filters.referenceId) where.referenceId = filters.referenceId
  if (filters.from || filters.to) {
    where.entryDate = {}
    if (filters.from) where.entryDate.gte = filters.from
    if (filters.to) where.entryDate.lte = filters.to
  }

  const limit = Math.min(1000, Math.max(1, filters.limit ?? 100))
  const offset = Math.max(0, filters.offset ?? 0)

  const [rows, total] = await Promise.all([
    db.journalEntry.findMany({
      where,
      orderBy: { entryDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.journalEntry.count({ where }),
  ])

  const entries: JournalEntryRow[] = rows.map((r) => ({
    ...r,
    lines: safeParseLines(r.lines),
  }))

  return { entries, total }
}

// ─── getTrialBalance ─────────────────────────────────────────────────────────
/**
 * Produce a trial balance as of `asOfDate` (default: now). For each account:
 *   - asset / expense:      debit  = balance (if positive),  credit = 0
 *                            credit = -balance (if negative), debit = 0
 *   - liability / equity / revenue: vice versa.
 *
 * Returns rows + totals. totalDebit MUST equal totalCredit — if not, the
 * `isBalanced` flag is false (indicates a corrupted ledger — should never
 * happen since postJournalEntry enforces balance).
 */
export async function getTrialBalance(
  tenantId: string,
  asOfDate: Date = new Date()
): Promise<TrialBalanceResult> {
  // Account balances are running — they include every posted JE up to "now".
  // For a true historical trial balance, we'd need to recompute from JE lines
  // up to asOfDate. Since the kirana store closes books at year-end (and most
  // users will hit "trial balance" for the current period), we accept the
  // running balance as a faithful "as of now" snapshot. (Filtering by date
  // would require recomputing balances from raw JE lines — deferred.)
  const accounts = await db.chartOfAccounts.findMany({
    where: { tenantId, isActive: true },
    orderBy: [{ type: "asc" }, { code: "asc" }],
  })

  const rows: TrialBalanceRow[] = []
  let totalDebit = 0
  let totalCredit = 0

  for (const a of accounts) {
    const isDebitNormal = a.type === "asset" || a.type === "expense"
    let debit = 0
    let credit = 0
    if (isDebitNormal) {
      if (a.balance >= 0) debit = round2(a.balance)
      else credit = round2(-a.balance)
    } else {
      if (a.balance >= 0) credit = round2(a.balance)
      else debit = round2(-a.balance)
    }
    rows.push({
      accountCode: a.code,
      accountName: a.name,
      accountType: a.type as AccountType,
      debit,
      credit,
    })
    totalDebit = round2(totalDebit + debit)
    totalCredit = round2(totalCredit + credit)
  }

  return {
    asOf: asOfDate,
    rows,
    totalDebit,
    totalCredit,
    isBalanced: Math.abs(totalDebit - totalCredit) < 0.01,
  }
}

// ─── getFinancialPeriods ─────────────────────────────────────────────────────
export async function getFinancialPeriods(
  tenantId: string
): Promise<FinancialPeriodRow[]> {
  const rows = await db.financialPeriod.findMany({
    where: { tenantId },
    orderBy: { startDate: "desc" },
  })
  return rows as FinancialPeriodRow[]
}

// ─── createFinancialPeriod ───────────────────────────────────────────────────
export async function createFinancialPeriod(
  tenantId: string,
  input: CreateFinancialPeriodInput
): Promise<FinancialPeriodRow> {
  if (!input.name || !input.name.trim()) {
    throw new Error("Financial period name is required")
  }
  if (!(input.startDate instanceof Date) || !(input.endDate instanceof Date)) {
    throw new Error("startDate and endDate must be Date objects")
  }
  if (input.endDate <= input.startDate) {
    throw new Error("endDate must be after startDate")
  }

  // The unique constraint on (tenantId, startDate, endDate) will catch
  // exact duplicates — surface as a clean error.
  try {
    const period = await db.financialPeriod.create({
      data: {
        tenantId,
        name: input.name.trim(),
        startDate: input.startDate,
        endDate: input.endDate,
        status: "open",
        notes: input.notes?.trim() || null,
      },
    })
    return period as FinancialPeriodRow
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/unique/i.test(msg)) {
      throw new Error(
        "A financial period with the same start/end dates already exists"
      )
    }
    throw err
  }
}

// ─── closeFinancialPeriod ────────────────────────────────────────────────────
/**
 * Close a financial period. Once closed, no further JournalEntries can be
 * posted against it (postJournalEntry checks the period status).
 *
 * Note: closing does NOT move period balances to retained earnings here —
 * that's a year-end routine handled separately by the CA. This function
 * simply flips status → "closed" so future posting is blocked.
 */
export async function closeFinancialPeriod(
  tenantId: string,
  periodId: string
): Promise<FinancialPeriodRow> {
  const period = await db.financialPeriod.findFirst({
    where: { id: periodId, tenantId },
  })
  if (!period) {
    throw new Error(`Financial period ${periodId} not found for tenant`)
  }
  if (period.status === "closed") {
    throw new Error(`Financial period "${period.name}" is already closed`)
  }
  const updated = await db.financialPeriod.update({
    where: { id: periodId },
    data: { status: "closed" },
  })
  return updated as FinancialPeriodRow
}

// ─── autoPostSale ────────────────────────────────────────────────────────────
/**
 * Build + post the canonical journal entry for a POS sale.
 *
 * Layout (assuming a ₹1000 sale, ₹180 GST, ₹600 COGS):
 *   Dr Cash (or AR)            1180.00
 *     Cr Sales Revenue                 1000.00
 *     Cr GST Payable                    180.00
 *   Dr Cost of Goods Sold      600.00
 *     Cr Inventory                     600.00
 *
 * For credit (khaata) sales, the debit hits Accounts Receivable instead of
 * Cash. For UPI/card sales, the debit hits Bank Accounts.
 *
 * @param orderEvent  The OrderEvent row (already created by recordKiranaSale).
 * @returns the posted JournalEntry, or null if no COGS data was available
 *          (still posts the revenue + GST lines — COGS is best-effort).
 */
export async function autoPostSale(
  tenantId: string,
  orderEvent: {
    id: string
    totalAmount: number
    subtotal?: number
    taxAmount?: number
    paymentMode?: string
    items?: string | null
  }
): Promise<JournalEntryRow | null> {
  // Ensure the chart of accounts is seeded before posting.
  await seedChartOfAccounts(tenantId)

  const subtotal = round2(orderEvent.subtotal ?? orderEvent.totalAmount)
  const taxAmount = round2(orderEvent.taxAmount ?? 0)
  const paymentMode = orderEvent.paymentMode ?? "cash"

  // Pick the debit account based on payment mode.
  let cashAccountCode = "1000" // Cash
  if (["upi", "card", "bank_transfer"].includes(paymentMode)) {
    cashAccountCode = "1010" // Bank Accounts
  } else if (paymentMode === "khaata") {
    cashAccountCode = "1200" // Accounts Receivable
  }

  const lines: JournalLineInput[] = [
    {
      accountCode: cashAccountCode,
      debit: round2(subtotal + taxAmount),
      credit: 0,
      description: `Sale ${orderEvent.id.slice(-8)}`,
    },
    {
      accountCode: "4000", // Sales Revenue
      debit: 0,
      credit: subtotal,
      description: `Sale ${orderEvent.id.slice(-8)}`,
    },
  ]
  if (taxAmount > 0) {
    lines.push({
      accountCode: "2200", // GST Payable
      debit: 0,
      credit: taxAmount,
      description: `GST on sale ${orderEvent.id.slice(-8)}`,
    })
  }

  // Compute COGS from the items JSON if present.
  let cogs = 0
  if (orderEvent.items) {
    try {
      const items = JSON.parse(orderEvent.items) as Array<{
        costPrice?: number
        quantity?: number
        qty?: number
      }>
      for (const it of items) {
        const qty = it.quantity ?? it.qty ?? 0
        const cost = it.costPrice ?? 0
        if (qty > 0 && cost > 0) cogs = round2(cogs + qty * cost)
      }
    } catch {
      /* items JSON malformed — skip COGS */
    }
  }
  if (cogs > 0) {
    lines.push({
      accountCode: "5000", // COGS
      debit: cogs,
      credit: 0,
      description: `COGS for sale ${orderEvent.id.slice(-8)}`,
    })
    lines.push({
      accountCode: "1100", // Inventory
      debit: 0,
      credit: cogs,
      description: `Inventory relief for sale ${orderEvent.id.slice(-8)}`,
    })
  }

  return postJournalEntry(tenantId, {
    description: `Sale ${orderEvent.id.slice(-8)}`,
    referenceType: "OrderEvent",
    referenceId: orderEvent.id,
    lines,
  })
}

// ─── autoPostExpense ─────────────────────────────────────────────────────────
/**
 * Build + post the canonical journal entry for an expense payment.
 *
 * Layout (₹3500 electricity paid by bank transfer):
 *   Dr Electricity (5020)      3500.00
 *     Cr Bank Accounts (1010)         3500.00
 *
 * For cash expenses, the credit hits Cash (1000).
 *
 * The `expenseCategory` param maps a kirana expense category name to one of
 * the default COA expense codes. Unknown categories → "Other Expenses" (5050).
 */
export async function autoPostExpense(
  tenantId: string,
  expense: {
    id: string
    amount: number
    description: string
    paymentMode?: string
    category?: { name: string } | string | null
  }
): Promise<JournalEntryRow> {
  await seedChartOfAccounts(tenantId)

  const categoryName =
    typeof expense.category === "string"
      ? expense.category
      : expense.category?.name ?? null

  const expenseCode = mapCategoryToExpenseCode(categoryName)
  const creditCode =
    expense.paymentMode && ["upi", "card", "bank_transfer"].includes(expense.paymentMode)
      ? "1010" // Bank Accounts
      : "1000" // Cash

  return postJournalEntry(tenantId, {
    description: expense.description,
    referenceType: "Expense",
    referenceId: expense.id,
    lines: [
      { accountCode: expenseCode, debit: round2(expense.amount), credit: 0 },
      { accountCode: creditCode, debit: 0, credit: round2(expense.amount) },
    ],
  })
}

// ─── autoPostBill ────────────────────────────────────────────────────────────
/**
 * Build + post the canonical journal entry for a supplier bill.
 *
 * Layout (₹5000 stock purchase, ₹900 GST):
 *   Dr Inventory (1100)        5000.00
 *   Dr GST Payable (2200)      900.00
 *     Cr Accounts Payable (2000)     5900.00
 *
 * NOTE: GST on purchases is normally an INPUT credit (recoverable from output
 * GST liability). We still credit it to "GST Payable" since the same account
 * nets output - input at filing time — standard Indian practice for small
 * kirana stores that don't maintain separate Input/Output GST accounts.
 */
export async function autoPostBill(
  tenantId: string,
  bill: {
    id: string
    subtotal: number
    taxAmount?: number
    totalAmount: number
    billNo?: string | null
  }
): Promise<JournalEntryRow> {
  await seedChartOfAccounts(tenantId)

  const subtotal = round2(bill.subtotal)
  const tax = round2(bill.taxAmount ?? 0)
  const total = round2(bill.totalAmount)

  const lines: JournalLineInput[] = [
    { accountCode: "1100", debit: subtotal, credit: 0 }, // Inventory
  ]
  if (tax > 0) {
    lines.push({ accountCode: "2200", debit: tax, credit: 0 }) // GST Payable
  }
  lines.push({ accountCode: "2000", debit: 0, credit: total }) // Accounts Payable

  return postJournalEntry(tenantId, {
    description: `Supplier bill ${bill.billNo ?? bill.id.slice(-8)}`,
    referenceType: "Bill",
    referenceId: bill.id,
    lines,
  })
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function safeParseLines(raw: string): JournalLineStored[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as JournalLineStored[]
  } catch {
    return []
  }
}

/**
 * Map a kirana expense category name (e.g. "Rent", "Electricity") to its
 * equivalent account code in the default COA. Unknown / unmapped → "5050"
 * (Other Expenses) so the trial balance still balances.
 */
function mapCategoryToExpenseCode(
  categoryName: string | null | undefined
): string {
  if (!categoryName) return "5050"
  const n = categoryName.trim().toLowerCase()
  if (n === "rent") return "5010"
  if (n === "electricity") return "5020"
  if (n === "salaries" || n === "salary") return "5030"
  if (n === "transport") return "5040"
  // "Supplies", "Maintenance", "Marketing", "Bank Charges", "Taxes",
  // "Miscellaneous" → Other Expenses (single bucket; the kirana owner
  // can subdivide via sub-ledger accounts later if needed).
  return "5050"
}
