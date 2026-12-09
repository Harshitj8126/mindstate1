// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Bank accounts + cash/bank ledger (BizzAI gap #2)
// ─────────────────────────────────────────────────────────────────────────────
// Manages the tenant's bank accounts + a unified cash/bank ledger
// (CashbankTransaction). Every money movement — expense paid by cash or bank,
// supplier bill payment, customer receipt, owner capital injection, fund
// transfer between accounts — is recorded as a CashbankTransaction row.
//
// The ledger supports a virtual "cash" pseudo-account (in addition to real
// BankAccount rows) so the owner can track cash-in-hand separately from bank
// balances. `getCashBalance` returns the running cash balance derived from
// the ledger.
//
// ─── Schema note (FK workaround) ─────────────────────────────────────────────
// The CashbankTransaction model has:
//
//   bankAccount  BankAccount? @relation(fields: [fromAccountId], references: [id])
//
// This makes `fromAccountId` a real foreign key — storing the literal string
// "cash" would violate the FK constraint (no BankAccount row has id="cash").
// `toAccountId` is a plain String with no FK, so storing "cash" there is fine.
//
// To represent cash as the SOURCE of a transaction, we set:
//   fromAccountId = null  (FK allows null)
//   description    = "[CASH] {actual description}"  (sentinel for cash source)
//
// To represent cash as the DESTINATION, we simply set toAccountId="cash".
//
// `getCashBalance` uses these conventions to compute the net cash position.

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────
export type BankAccountType = "savings" | "current" | "overdraft" | "loan"
export type CashbankTxType = "transfer" | "in" | "out"
/**
 * Payment mode used by both expense tracking (kirana-expenses.ts) and bill
 * payment (kirana-bills.ts). Exported here so both libs share the same type.
 */
export type ExpensePaymentMode = "cash" | "upi" | "card" | "bank_transfer"

export interface CreateBankAccountInput {
  bankName: string
  accountNumber: string
  accountType?: BankAccountType
  branch?: string
  ifsc?: string
  openingBalance?: number
}

export interface BankAccountRow {
  id: string
  tenantId: string
  bankName: string
  accountNumber: string
  accountType: string
  branch: string | null
  ifsc: string | null
  openingBalance: number
  currentBalance: number
  status: string
  createdAt: Date
  updatedAt: Date
}

export interface TransferFundsInput {
  fromAccountId: string         // source BankAccount.id
  toAccountId: string           // destination BankAccount.id
  amount: number
  description?: string
  reference?: string
  createdBy?: string
}

export interface TransferFundsResult {
  transactionId: string
  fromAccountNewBalance: number
  toAccountNewBalance: number
}

export interface GetCashbankTransactionsFilters {
  from?: Date
  to?: Date
  type?: CashbankTxType
  fromAccountId?: string
  toAccountId?: string
  limit?: number
  offset?: number
}

export interface CashbankTransactionRow {
  id: string
  tenantId: string
  type: string
  amount: number
  fromAccountId: string | null
  toAccountId: string | null
  description: string | null
  reference: string | null
  transactionDate: Date
  reconciled: boolean
  reconciledAt: Date | null
  reconciledBy: string | null
  createdBy: string | null
  createdAt: Date
}

// ─── createBankAccount ───────────────────────────────────────────────────────
export async function createBankAccount(
  tenantId: string,
  input: CreateBankAccountInput
): Promise<BankAccountRow> {
  if (!input.bankName?.trim()) {
    throw new Error("Bank name is required")
  }
  if (!input.accountNumber?.trim()) {
    throw new Error("Account number is required")
  }
  const openingBalance = round2(input.openingBalance ?? 0)
  const created = await db.bankAccount.create({
    data: {
      tenantId,
      bankName: input.bankName.trim(),
      accountNumber: input.accountNumber.trim(),
      accountType: input.accountType ?? "savings",
      branch: input.branch?.trim() || null,
      ifsc: input.ifsc?.trim().toUpperCase() || null,
      openingBalance,
      currentBalance: openingBalance,
      status: "active",
    },
  })
  return created as BankAccountRow
}

// ─── getBankAccounts ─────────────────────────────────────────────────────────
export async function getBankAccounts(
  tenantId: string,
  includeInactive = false
): Promise<BankAccountRow[]> {
  const rows = await db.bankAccount.findMany({
    where: includeInactive ? { tenantId } : { tenantId, status: "active" },
    orderBy: { createdAt: "asc" },
  })
  return rows as BankAccountRow[]
}

// ─── updateBankAccount ───────────────────────────────────────────────────────
export interface BankAccountPatch {
  bankName?: string
  accountType?: BankAccountType
  branch?: string | null
  ifsc?: string | null
  status?: "active" | "inactive"
}

export async function updateBankAccount(
  tenantId: string,
  id: string,
  patch: BankAccountPatch
): Promise<BankAccountRow> {
  const existing = await db.bankAccount.findFirst({
    where: { id, tenantId },
    select: { id: true },
  })
  if (!existing) {
    throw new Error(`Bank account ${id} not found for tenant`)
  }
  const updated = await db.bankAccount.update({
    where: { id },
    data: {
      ...(patch.bankName !== undefined ? { bankName: patch.bankName.trim() } : {}),
      ...(patch.accountType !== undefined ? { accountType: patch.accountType } : {}),
      ...(patch.branch !== undefined ? { branch: patch.branch } : {}),
      ...(patch.ifsc !== undefined ? { ifsc: patch.ifsc?.toUpperCase() ?? null } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    },
  })
  return updated as BankAccountRow
}

// ─── transferFunds ───────────────────────────────────────────────────────────
/**
 * Transfer funds between two real bank accounts. Wraps the balance updates +
 * the ledger row in a single transaction so the books can never go out of
 * sync. Validates that the source account has sufficient balance.
 */
export async function transferFunds(
  tenantId: string,
  input: TransferFundsInput
): Promise<TransferFundsResult> {
  if (input.amount <= 0) {
    throw new Error("Transfer amount must be positive")
  }
  if (input.fromAccountId === input.toAccountId) {
    throw new Error("Source and destination accounts must differ")
  }
  const amount = round2(input.amount)

  return await db.$transaction(async (tx) => {
    // 1. Fetch both accounts inside the transaction (consistent snapshot).
    const fromAccount = await tx.bankAccount.findUnique({
      where: { id: input.fromAccountId },
      select: { id: true, tenantId: true, currentBalance: true, status: true, bankName: true },
    })
    if (!fromAccount || fromAccount.tenantId !== tenantId) {
      throw new Error(`Source bank account ${input.fromAccountId} not found`)
    }
    if (fromAccount.status !== "active") {
      throw new Error(`Source account "${fromAccount.bankName}" is not active`)
    }
    if (fromAccount.currentBalance < amount - 0.001) {
      throw new Error(
        `Insufficient balance in "${fromAccount.bankName}": have ₹${fromAccount.currentBalance.toFixed(2)}, need ₹${amount.toFixed(2)}`
      )
    }

    const toAccount = await tx.bankAccount.findUnique({
      where: { id: input.toAccountId },
      select: { id: true, tenantId: true, currentBalance: true, status: true, bankName: true },
    })
    if (!toAccount || toAccount.tenantId !== tenantId) {
      throw new Error(`Destination bank account ${input.toAccountId} not found`)
    }
    if (toAccount.status !== "active") {
      throw new Error(`Destination account "${toAccount.bankName}" is not active`)
    }

    // 2. Decrement source + increment destination atomically.
    const fromUpdated = await tx.bankAccount.update({
      where: { id: fromAccount.id },
      data: { currentBalance: { decrement: amount } },
      select: { currentBalance: true },
    })
    const toUpdated = await tx.bankAccount.update({
      where: { id: toAccount.id },
      data: { currentBalance: { increment: amount } },
      select: { currentBalance: true },
    })

    // 3. Race guard — if fromAccount went negative, roll back.
    if (fromUpdated.currentBalance < -0.001) {
      throw new Error(
        `Race condition: source account "${fromAccount.bankName}" went negative after transfer`
      )
    }

    // 4. Write the ledger row inside the same transaction.
    // fromAccountId is the FK → use fromAccount.id (real BankAccount id).
    // toAccountId is a plain String → use toAccount.id directly (also a real id here).
    const txn = await tx.cashbankTransaction.create({
      data: {
        tenantId,
        type: "transfer",
        amount,
        fromAccountId: fromAccount.id,
        toAccountId: toAccount.id,
        description: input.description ?? `Transfer from ${fromAccount.bankName} to ${toAccount.bankName}`,
        reference: input.reference,
        createdBy: input.createdBy,
      },
      select: { id: true },
    })

    return {
      transactionId: txn.id,
      fromAccountNewBalance: round2(fromUpdated.currentBalance),
      toAccountNewBalance: round2(toUpdated.currentBalance),
    }
  })
}

// ─── getCashBalance ──────────────────────────────────────────────────────────
/**
 * Compute the running cash balance for the tenant.
 *
 * Cash IN  = sum(amount) where toAccountId = "cash"
 * Cash OUT = sum(amount) where fromAccountId IS NULL AND description LIKE "[CASH]%"
 *
 * Returns the net cash position. Can be negative (owner withdrew more cash
 * than they had on hand).
 */
export async function getCashBalance(tenantId: string): Promise<number> {
  // Cash IN: money flowing INTO the cash box (toAccountId="cash").
  const cashInAgg = await db.cashbankTransaction.aggregate({
    where: { tenantId, toAccountId: "cash" },
    _sum: { amount: true },
  })
  // Cash OUT: money flowing OUT of the cash box (fromAccountId IS NULL +
  // description tagged with [CASH] sentinel — see file header for the FK
  // workaround rationale).
  const cashOutAgg = await db.cashbankTransaction.aggregate({
    where: {
      tenantId,
      fromAccountId: null,
      type: "out",
      description: { startsWith: "[CASH]" },
    },
    _sum: { amount: true },
  })
  const cashIn = cashInAgg._sum.amount ?? 0
  const cashOut = cashOutAgg._sum.amount ?? 0
  return round2(cashIn - cashOut)
}

// ─── getCashbankTransactions ─────────────────────────────────────────────────
export async function getCashbankTransactions(
  tenantId: string,
  filters: GetCashbankTransactionsFilters = {}
): Promise<{ entries: CashbankTransactionRow[]; total: number }> {
  const where: { tenantId: string; type?: string; fromAccountId?: string; toAccountId?: string; transactionDate?: { gte?: Date; lte?: Date } } = { tenantId }
  if (filters.type) where.type = filters.type
  if (filters.fromAccountId) where.fromAccountId = filters.fromAccountId
  if (filters.toAccountId) where.toAccountId = filters.toAccountId
  if (filters.from || filters.to) {
    where.transactionDate = {}
    if (filters.from) where.transactionDate.gte = filters.from
    if (filters.to) where.transactionDate.lte = filters.to
  }

  const limit = Math.min(1000, Math.max(1, filters.limit ?? 100))
  const offset = Math.max(0, filters.offset ?? 0)

  const [entries, total] = await Promise.all([
    db.cashbankTransaction.findMany({
      where,
      orderBy: { transactionDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.cashbankTransaction.count({ where }),
  ])

  return { entries: entries as CashbankTransactionRow[], total }
}

// ─── recordCashbankTransaction (internal helper) ─────────────────────────────
/**
 * Internal helper used by kirana-expenses.ts + kirana-bills.ts to record a
 * money movement in the cash/bank ledger. NOT exposed via the API directly —
 * callers should use the domain-specific functions (createExpense,
 * recordBillPayment, transferFunds).
 *
 * Source / destination can be:
 *   - "cash"  → virtual cash pseudo-account
 *   - <bankId> → real BankAccount.id
 *   - null    → no source / no destination (e.g., expense paid in cash with no
 *               explicit destination tracking)
 *
 * The FK workaround (see file header) is applied automatically:
 *   - If source is "cash" or null → fromAccountId = null + description tagged "[CASH]"
 *   - If destination is "cash" or a bankId → toAccountId = the literal value
 */
export async function recordCashbankTransaction(input: {
  tenantId: string
  type: CashbankTxType
  amount: number
  fromAccount?: string | null       // "cash" | <bankId> | null
  toAccount?: string | null         // "cash" | <bankId> | null
  description?: string
  reference?: string
  createdBy?: string
  transactionDate?: Date
}): Promise<CashbankTransactionRow> {
  if (input.amount <= 0) {
    throw new Error("CashbankTransaction amount must be positive")
  }
  const fromAccount = input.fromAccount ?? null
  const toAccount = input.toAccount ?? null

  // FK workaround: fromAccountId can only hold a real BankAccount id or null.
  const fromAccountId =
    fromAccount && fromAccount !== "cash" ? fromAccount : null
  // toAccountId is a plain String — "cash" or any bank id works directly.
  const toAccountId = toAccount // "cash" | <bankId> | null

  // Tag the description with [CASH] sentinel when the source is the cash
  // pseudo-account (so getCashBalance can identify cash-out movements).
  const isCashSource = fromAccount === "cash"
  const baseDescription = input.description ?? ""
  const description = isCashSource
    ? baseDescription.startsWith("[CASH]")
      ? baseDescription
      : `[CASH] ${baseDescription}`.trim()
    : baseDescription || null

  const row = await db.cashbankTransaction.create({
    data: {
      tenantId: input.tenantId,
      type: input.type,
      amount: round2(input.amount),
      fromAccountId,
      toAccountId,
      description,
      reference: input.reference ?? null,
      createdBy: input.createdBy ?? null,
      transactionDate: input.transactionDate ?? new Date(),
    },
  })
  return row as CashbankTransactionRow
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
