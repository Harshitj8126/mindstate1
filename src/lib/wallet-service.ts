// src/lib/wallet-service.ts
//
// ASSET consumer wallet — Phase 5.
//
// The consumer wallet holds store credit / refund balances for an AssetConsumer.
// It is the single source of truth for:
//   - store_credit refunds (returns-refunds-service credits the wallet + 10% bonus)
//   - wallet-as-payment-method at checkout (checkout-service debits the wallet)
//   - admin top-ups / adjustments (future admin route)
//   - expiry of stale credits (1-year TTL — cron calls expireWalletCredits())
//
// All money in paise (Int). Every credit/debit creates an immutable
// WalletTransaction row with balanceAfterPaise so the ledger is reconstructable.
//
// Models used:
//   - ConsumerWallet    (one per consumer, balancePaise)
//   - WalletTransaction (credit|debit ledger, reason-tagged)
//
// Reason codes:
//   refund        — refund credited from an order return
//   store_credit  — store-credit refund with 10% bonus (refund + bonus bundled)
//   topup         — admin/manual top-up
//   purchase      — wallet used as payment method at checkout
//   adjustment    — manual adjustment (positive or negative)
//   expiry        — credit expired (debit, reason="expiry")

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface WalletTransactionInput {
  consumerId: string
  amountPaise: number
  reason: string
  referenceType?: string
  referenceId?: string
  notes?: string
}

export interface WalletTransactionRow {
  id: string
  type: "credit" | "debit"
  amountPaise: number
  reason: string
  referenceType: string | null
  referenceId: string | null
  balanceAfterPaise: number
  notes: string | null
  createdAt: Date
}

// ─── getOrCreateWallet ───────────────────────────────────────────────────────
// Lazily create a ConsumerWallet row the first time a consumer's wallet is
// touched. Subsequent calls return the existing row.
export async function getOrCreateWallet(consumerId: string) {
  const existing = await db.consumerWallet.findUnique({
    where: { consumerId },
  })
  if (existing) return existing
  return db.consumerWallet.create({
    data: { consumerId, balancePaise: 0, currency: "INR" },
  })
}

// ─── getWalletBalance ────────────────────────────────────────────────────────
export async function getWalletBalance(consumerId: string): Promise<number> {
  const wallet = await db.consumerWallet.findUnique({
    where: { consumerId },
    select: { balancePaise: true },
  })
  return wallet?.balancePaise ?? 0
}

// ─── creditWallet ─────────────────────────────────────────────────────────────
// Credits the wallet + appends a credit ledger row. Uses a Prisma transaction
// so balance + ledger are atomic. Returns the new balance.
export async function creditWallet(params: WalletTransactionInput): Promise<{
  balanceAfterPaise: number
  transactionId: string
}> {
  if (params.amountPaise <= 0) {
    throw new Error("creditWallet: amountPaise must be > 0")
  }
  const wallet = await getOrCreateWallet(params.consumerId)
  const result = await db.$transaction(async (tx) => {
    const updated = await tx.consumerWallet.update({
      where: { id: wallet.id },
      data: { balancePaise: { increment: params.amountPaise } },
    })
    const txn = await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: "credit",
        amountPaise: params.amountPaise,
        reason: params.reason,
        referenceType: params.referenceType ?? null,
        referenceId: params.referenceId ?? null,
        balanceAfterPaise: updated.balancePaise,
        notes: params.notes ?? null,
      },
    })
    return { balanceAfterPaise: updated.balancePaise, transactionId: txn.id }
  })
  return result
}

// ─── debitWallet ──────────────────────────────────────────────────────────────
// Validates the wallet has sufficient balance, then debits + appends a debit
// ledger row. Throws if insufficient balance — the caller (checkout, loyalty
// redemption) must surface the error to the consumer.
export async function debitWallet(params: WalletTransactionInput): Promise<{
  balanceAfterPaise: number
  transactionId: string
}> {
  if (params.amountPaise <= 0) {
    throw new Error("debitWallet: amountPaise must be > 0")
  }
  const wallet = await getOrCreateWallet(params.consumerId)
  if (wallet.balancePaise < params.amountPaise) {
    throw new Error(
      `debitWallet: insufficient balance (have ${wallet.balancePaise}, need ${params.amountPaise})`,
    )
  }
  const result = await db.$transaction(async (tx) => {
    // Re-read inside the transaction for the freshest balance.
    const fresh = await tx.consumerWallet.findUniqueOrThrow({
      where: { id: wallet.id },
      select: { balancePaise: true },
    })
    if (fresh.balancePaise < params.amountPaise) {
      throw new Error("debitWallet: insufficient balance (race)")
    }
    const updated = await tx.consumerWallet.update({
      where: { id: wallet.id },
      data: { balancePaise: { decrement: params.amountPaise } },
    })
    const txn = await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: "debit",
        amountPaise: params.amountPaise,
        reason: params.reason,
        referenceType: params.referenceType ?? null,
        referenceId: params.referenceId ?? null,
        balanceAfterPaise: updated.balancePaise,
        notes: params.notes ?? null,
      },
    })
    return { balanceAfterPaise: updated.balancePaise, transactionId: txn.id }
  })
  return result
}

// ─── getWalletTransactions ────────────────────────────────────────────────────
// Paginated (newest-first) list of WalletTransaction rows for a consumer's
// wallet. Used by the consumer app's wallet history screen.
export async function getWalletTransactions(
  consumerId: string,
  pagination: { page: number; pageSize: number },
): Promise<{ items: WalletTransactionRow[]; total: number }> {
  const wallet = await db.consumerWallet.findUnique({
    where: { consumerId },
    select: { id: true },
  })
  if (!wallet) return { items: [], total: 0 }
  const { page, pageSize } = pagination
  const [rows, total] = await Promise.all([
    db.walletTransaction.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.walletTransaction.count({ where: { walletId: wallet.id } }),
  ])
  return {
    items: rows.map((r) => ({
      id: r.id,
      type: r.type as "credit" | "debit",
      amountPaise: r.amountPaise,
      reason: r.reason,
      referenceType: r.referenceType,
      referenceId: r.referenceId,
      balanceAfterPaise: r.balanceAfterPaise,
      notes: r.notes,
      createdAt: r.createdAt,
    })),
    total,
  }
}

// ─── walletPayForOrder ──────────────────────────────────────────────────────
// Convenience wrapper for checkout: debits the wallet with reason="purchase"
// and referenceType="order" + referenceId=orderId. Used by checkout-service when
// paymentMethod === "wallet". (Renamed from useWalletForOrder to avoid the
// React Hooks rules-of-hooks lint rule tripping on the `use` prefix.)
export async function walletPayForOrder(
  consumerId: string,
  orderId: string,
  amountPaise: number,
): Promise<{ balanceAfterPaise: number; transactionId: string }> {
  return debitWallet({
    consumerId,
    amountPaise,
    reason: "purchase",
    referenceType: "order",
    referenceId: orderId,
    notes: `Wallet payment for order ${orderId}`,
  })
}

// ─── refundToWallet ───────────────────────────────────────────────────────────
// Credits a refund amount to the wallet with reason="store_credit" + a 10%
// bonus (incentive for the consumer to choose wallet/store-credit over source
// refund). The bonus is added on top of the requested amount — both the
// principal and the bonus land as a single credit ledger row.
//
// The 10% bonus is capped at ₹500 (50000 paise) per refund so the platform
// doesn't over-subsidise large refunds.
const STORE_CREDIT_BONUS_PCT = 0.10
const STORE_CREDIT_BONUS_CAP_PAISE = 50_000

export async function refundToWallet(
  consumerId: string,
  orderId: string,
  amountPaise: number,
): Promise<{
  creditedPaise: number
  bonusPaise: number
  balanceAfterPaise: number
  transactionId: string
}> {
  const bonusPaise = Math.min(
    Math.round(amountPaise * STORE_CREDIT_BONUS_PCT),
    STORE_CREDIT_BONUS_CAP_PAISE,
  )
  const totalCredit = amountPaise + bonusPaise
  const result = await creditWallet({
    consumerId,
    amountPaise: totalCredit,
    reason: "store_credit",
    referenceType: "order_refund",
    referenceId: orderId,
    notes: `Store-credit refund for order ${orderId} (+10% bonus ₹${(bonusPaise / 100).toFixed(2)})`,
  })
  return {
    creditedPaise: amountPaise,
    bonusPaise,
    balanceAfterPaise: result.balanceAfterPaise,
    transactionId: result.transactionId,
  }
}

// ─── expireWalletCredits (cron) ──────────────────────────────────────────────
// Expires wallet credits older than 1 year. Implemented as a single ledger
// adjustment: any consumer whose oldest unexpired credit is older than the
// threshold has their balance zeroed out + a debit ledger row written with
// reason="expiry" + referenceType="expiry_run".
//
// In a real implementation this would track per-credit TTLs (each credit
// would have its own expiry date). For Phase 5 we implement the coarse
// version: any wallet that's had no activity for 365+ days is expired to
// zero (the ledger rows are kept for audit).
const EXPIRY_TTL_DAYS = 365

export async function expireWalletCredits(): Promise<{
  expiredWallets: number
  totalExpiredPaise: number
}> {
  const cutoff = new Date(Date.now() - EXPIRY_TTL_DAYS * 24 * 60 * 60 * 1000)
  // Find wallets with a positive balance whose newest transaction is older
  // than the TTL — those have been dormant and should be expired.
  const wallets = await db.consumerWallet.findMany({
    where: { balancePaise: { gt: 0 } },
    select: { id: true, consumerId: true, balancePaise: true },
  })
  let expiredWallets = 0
  let totalExpiredPaise = 0
  for (const w of wallets) {
    const last = await db.walletTransaction.findFirst({
      where: { walletId: w.id },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    })
    if (!last || last.createdAt >= cutoff) continue
    await db.$transaction(async (tx) => {
      await tx.consumerWallet.update({
        where: { id: w.id },
        data: { balancePaise: 0 },
      })
      await tx.walletTransaction.create({
        data: {
          walletId: w.id,
          type: "debit",
          amountPaise: w.balancePaise,
          reason: "expiry",
          referenceType: "expiry_run",
          referenceId: null,
          balanceAfterPaise: 0,
          notes: `Auto-expiry: wallet dormant since ${last.createdAt.toISOString()}`,
        },
      })
    })
    expiredWallets += 1
    totalExpiredPaise += w.balancePaise
  }
  console.log(
    `[wallet-service] expireWalletCredits: ${expiredWallets} wallets expired, total ₹${(totalExpiredPaise / 100).toFixed(2)}`,
  )
  return { expiredWallets, totalExpiredPaise }
}
