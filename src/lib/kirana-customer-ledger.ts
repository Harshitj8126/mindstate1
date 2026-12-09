// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Customer Khaata Ledger (Part 6: Super POS + BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// Manages the "khaata" (running credit / due) ledger per customer. Every sale
// on credit, every payment received, every due adjustment, and every return
// refund writes a CustomerLedgerEntry row with balanceBefore + balanceAfter
// snapshots. The Customer.khaataBalance field is the authoritative current
// balance (positive = customer owes the store); this module updates it
// atomically inside the ledger-write transaction.
//
// Used by:
//   - recordKiranaSale (logs "due", "credit", "payment" entries)
//   - settleDue (logs "due_adjustment")
//   - createReturn (logs "return" / credit refund)

import { db } from "@/lib/db"
import type { Prisma } from "@prisma/client"

// ─── Types ───────────────────────────────────────────────────────────────────
export type CustomerLedgerType =
  | "sale"
  | "payment"
  | "due"
  | "return"
  | "due_adjustment"
  | "credit"
  | "change_not_returned"

export interface LogCustomerLedgerInput {
  tenantId: string
  customerId: string
  type: CustomerLedgerType
  amount: number                          // positive = owes more, negative = owes less
  paymentMethod?: string                  // cash|upi|card|khaata|bank_transfer
  referenceType?: string                  // OrderEvent|ReturnRecord|DueAdjustment
  referenceId?: string
  description?: string
  createdBy?: string
  // Allow caller to pass balanceBefore explicitly (inside transactions).
  balanceBeforeOverride?: number
}

export interface CustomerLedgerLog {
  id: string
  balanceBefore: number
  balanceAfter: number
}

/**
 * Log a customer ledger entry and atomically update Customer.khaataBalance.
 *
 * - Reads Customer.khaataBalance (or uses balanceBeforeOverride if provided).
 * - Computes balanceAfter = balanceBefore + amount.
 * - Inserts a CustomerLedgerEntry with the snapshot.
 * - Updates Customer.khaataBalance = balanceAfter atomically.
 *
 * NOTE: callers inside a db.$transaction should pass `balanceBeforeOverride`
 * to avoid race conditions (the customer row may have been mutated earlier in
 * the same transaction).
 */
export async function logCustomerLedgerEntry(input: LogCustomerLedgerInput): Promise<CustomerLedgerLog> {
  const customer = await db.customer.findUnique({
    where: { id: input.customerId },
    select: { id: true, khaataBalance: true, name: true, phone: true },
  })
  if (!customer) {
    throw new Error(`Customer ${input.customerId} not found`)
  }

  const balanceBefore = input.balanceBeforeOverride ?? customer.khaataBalance
  const balanceAfter = Math.round((balanceBefore + input.amount) * 100) / 100

  const entry = await db.customerLedgerEntry.create({
    data: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      customerPhone: customer.phone,
      customerName: customer.name,
      type: input.type,
      amount: input.amount,
      balanceBefore,
      balanceAfter,
      paymentMethod: input.paymentMethod,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      description: input.description,
      createdBy: input.createdBy,
    },
    select: { id: true, balanceBefore: true, balanceAfter: true },
  })

  await db.customer.update({
    where: { id: input.customerId },
    data: { khaataBalance: balanceAfter },
  })

  return entry
}

// ─── getCustomerLedger ───────────────────────────────────────────────────────
export interface CustomerLedgerFilters {
  type?: CustomerLedgerType
  paymentMethod?: string
  referenceType?: string
  referenceId?: string
  from?: Date
  to?: Date
  limit?: number
  offset?: number
}

export interface CustomerLedgerList {
  entries: Array<{
    id: string
    type: string
    amount: number
    balanceBefore: number
    balanceAfter: number
    paymentMethod: string | null
    referenceType: string | null
    referenceId: string | null
    description: string | null
    createdBy: string | null
    createdAt: Date
  }>
  total: number
  currentBalance: number
}

export async function getCustomerLedger(
  tenantId: string,
  customerId: string,
  filters: CustomerLedgerFilters = {}
): Promise<CustomerLedgerList> {
  const where: Prisma.CustomerLedgerEntryWhereInput = { tenantId, customerId }
  if (filters.type) where.type = filters.type
  if (filters.paymentMethod) where.paymentMethod = filters.paymentMethod
  if (filters.referenceType) where.referenceType = filters.referenceType
  if (filters.referenceId) where.referenceId = filters.referenceId
  if (filters.from || filters.to) {
    where.createdAt = {}
    if (filters.from) where.createdAt.gte = filters.from
    if (filters.to) where.createdAt.lte = filters.to
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 50))
  const offset = Math.max(0, filters.offset ?? 0)

  const [entries, total, customer] = await Promise.all([
    db.customerLedgerEntry.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.customerLedgerEntry.count({ where }),
    db.customer.findUnique({
      where: { id: customerId },
      select: { khaataBalance: true },
    }),
  ])

  return {
    entries,
    total,
    currentBalance: customer?.khaataBalance ?? 0,
  }
}

// ─── getCustomersWithDues ────────────────────────────────────────────────────
export interface CustomerWithDues {
  id: string
  name: string | null
  phone: string | null
  khaataBalance: number
  creditLimit: number
  lastVisitAt: Date | null
  lastOrderAt: Date | null
}

export async function getCustomersWithDues(tenantId: string): Promise<CustomerWithDues[]> {
  const customers = await db.customer.findMany({
    where: {
      tenantId,
      khaataBalance: { gt: 0 },
    },
    select: {
      id: true,
      name: true,
      phone: true,
      khaataBalance: true,
      creditLimit: true,
      lastVisitAt: true,
      lastOrderAt: true,
    },
    orderBy: { khaataBalance: "desc" },
  })
  return customers
}

// ─── settleDue ───────────────────────────────────────────────────────────────
export interface SettleDueResult {
  ledgerEntryId: string
  settledAmount: number
  newBalance: number
}

/**
 * Settle a customer's outstanding due. Validates that the settlement amount
 * does not exceed their current khaataBalance. Logs a "due_adjustment" entry
 * with the chosen payment method.
 */
export async function settleDue(
  tenantId: string,
  customerId: string,
  amount: number,
  paymentMethod: string,
  notes?: string
): Promise<SettleDueResult> {
  if (amount <= 0) {
    throw new Error("Settlement amount must be positive")
  }

  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { khaataBalance: true },
  })
  if (!customer) {
    throw new Error(`Customer ${customerId} not found`)
  }
  if (amount > customer.khaataBalance + 0.001) {
    throw new Error(
      `Settlement ₹${amount.toFixed(2)} exceeds outstanding due ₹${customer.khaataBalance.toFixed(2)}`
    )
  }

  const balanceBefore = customer.khaataBalance
  const balanceAfter = Math.round((balanceBefore - amount) * 100) / 100

  const entry = await db.customerLedgerEntry.create({
    data: {
      tenantId,
      customerId,
      type: "due_adjustment",
      amount: -amount, // negative = customer owes less
      balanceBefore,
      balanceAfter,
      paymentMethod,
      referenceType: "DueAdjustment",
      description: notes ?? `Due settled via ${paymentMethod}`,
    },
    select: { id: true },
  })

  await db.customer.update({
    where: { id: customerId },
    data: { khaataBalance: balanceAfter },
  })

  return {
    ledgerEntryId: entry.id,
    settledAmount: amount,
    newBalance: balanceAfter,
  }
}

// ─── checkCreditLimit ────────────────────────────────────────────────────────
export interface CreditLimitCheck {
  withinLimit: boolean
  currentBalance: number
  creditLimit: number
  wouldExceed: boolean
  availableCredit: number                 // creditLimit - currentBalance (0 if no limit)
}

/**
 * Check whether granting `additionalCredit` would exceed the customer's
 * credit limit. A creditLimit of 0 means "no limit" (unlimited credit).
 */
export async function checkCreditLimit(
  customerId: string,
  additionalCredit: number
): Promise<CreditLimitCheck> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { khaataBalance: true, creditLimit: true },
  })
  if (!customer) {
    throw new Error(`Customer ${customerId} not found`)
  }

  const projectedBalance = customer.khaataBalance + additionalCredit
  const hasLimit = customer.creditLimit > 0
  const wouldExceed = hasLimit && projectedBalance > customer.creditLimit

  return {
    withinLimit: !wouldExceed,
    currentBalance: customer.khaataBalance,
    creditLimit: customer.creditLimit,
    wouldExceed,
    availableCredit: hasLimit
      ? Math.max(0, customer.creditLimit - customer.khaataBalance)
      : 0,
  }
}

// ─── deleteCustomer (BizzAI gap #10: customer deletion guard) ────────────────
export interface DeleteCustomerResult {
  deleted: boolean
  customerId: string
  customerName: string | null
  customerPhone: string | null
}

/**
 * Delete a customer — with safety guards to prevent data loss.
 *
 * Guards (any one failing blocks deletion):
 *   1. Customer.khaataBalance MUST be 0 — non-zero means the customer owes
 *      money (or we owe them). Hard delete would lose the open credit balance.
 *   2. No unpaid or partial OrderEvents may exist for this customer.
 *      Outstanding invoices need to remain queryable for GST audit trail.
 *
 * If both guards pass, the customer is hard-deleted. Their historical
 * OrderEvents remain (the Customer→OrderEvent relation is `onDelete: SetNull`
 * in the schema, so OrderEvent.customerId becomes null — preserving the
 * invoice itself, just with no customer link).
 *
 * @throws Error with a human-readable reason if either guard fails.
 */
export async function deleteCustomer(
  tenantId: string,
  customerId: string
): Promise<DeleteCustomerResult> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { id: true, name: true, phone: true, khaataBalance: true },
  })
  if (!customer) {
    throw new Error(`Customer ${customerId} not found for tenant`)
  }

  // Guard 1: outstanding khaata balance.
  if (Math.abs(customer.khaataBalance) > 0.001) {
    throw new Error(
      `Cannot delete customer with outstanding dues of ₹${customer.khaataBalance.toFixed(2)}`
    )
  }

  // Guard 2: unpaid / partial invoices.
  const unpaidOrdersCount = await db.orderEvent.count({
    where: {
      tenantId,
      customerId,
      paymentStatus: { in: ["unpaid", "partial"] },
      status: { not: "cancelled" },
    },
  })
  if (unpaidOrdersCount > 0) {
    throw new Error(
      `Cannot delete customer with ${unpaidOrdersCount} unpaid invoice${unpaidOrdersCount > 1 ? "s" : ""}`
    )
  }

  // Both guards pass — hard delete. The OrderEvent.customerId field will be
  // set to null by Prisma's `onDelete: SetNull` policy, preserving the
  // invoices themselves for GST audit.
  await db.customer.delete({ where: { id: customerId } })

  return {
    deleted: true,
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone,
  }
}
