// asset-promotion-wallet.ts — prepaid wallet service for paid ASSET
// promotions.
//
// Phase 3:
//   - One wallet per tenant (AssetPromotionWallet, tenantId @unique).
//   - Topped up via Razorpay (AssetPromotionPurchase tracks the order).
//   - Debited on paid-promotion creation (type="promo_send").
//   - Refunded on admin rejection (type="refund").
//   - Every operation creates an AssetPromotionWalletTxn row for the audit
//     trail.
//
// All operations are wrapped in db.$transaction to ensure atomicity —
// the wallet balance + the txn row always move together. If either
// fails, the whole operation rolls back.

import { db } from "./db"

/**
 * Get the wallet for a tenant, creating it on first access (balance=0).
 *
 * Used by:
 *   - GET /wallet (display the balance + txns)
 *   - POST /wallet/topup (before creating the Razorpay order)
 *   - POST /promotion (paid flow — check balance)
 *   - sendAssetPromotion + admin/reject (debit + refund)
 */
export async function getOrCreateWallet(tenantId: string): Promise<{
  id: string
  balancePaise: number
}> {
  const existing = await db.assetPromotionWallet.findUnique({
    where: { tenantId },
    select: { id: true, balancePaise: true },
  })
  if (existing) return existing

  // Create with balance=0. Use upsert to be safe against concurrent callers
  // (two requests at the same time would race on the findUnique).
  const created = await db.assetPromotionWallet.upsert({
    where: { tenantId },
    create: { tenantId, balancePaise: 0 },
    update: {},  // no-op if it already exists
    select: { id: true, balancePaise: true },
  })
  return created
}

/**
 * Get the current wallet balance for a tenant. Returns 0 if no wallet
 * exists yet (cheap — used for the audience-estimate endpoint).
 */
export async function getWalletBalance(tenantId: string): Promise<number> {
  const wallet = await db.assetPromotionWallet.findUnique({
    where: { tenantId },
    select: { balancePaise: true },
  })
  return wallet?.balancePaise || 0
}

/**
 * Credit the wallet after a successful Razorpay topup.
 *
 * @param tenantId
 * @param amountPaise  the topup amount (positive)
 * @param razorpayOrderId  the Razorpay order ID (for the txn log)
 * @returns the new balance
 *
 * Atomic: balance + txn row in a single $transaction.
 */
export async function creditWalletForTopup(
  tenantId: string,
  amountPaise: number,
  razorpayOrderId: string,
): Promise<number> {
  if (amountPaise <= 0) throw new Error("creditWalletForTopup: amountPaise must be positive")
  return await db.$transaction(async (tx) => {
    const wallet = await tx.assetPromotionWallet.upsert({
      where: { tenantId },
      create: { tenantId, balancePaise: amountPaise },
      update: { balancePaise: { increment: amountPaise } },
      select: { id: true, balancePaise: true },
    })
    await tx.assetPromotionWalletTxn.create({
      data: {
        walletId: wallet.id,
        amountPaise,  // positive = credit
        type: "topup",
        razorpayOrderId,
      },
    })
    return wallet.balancePaise
  })
}

/**
 * Debit the wallet for a paid promotion send. Throws if insufficient
 * balance (defensive — the route layer should check before calling).
 *
 * @param tenantId
 * @param amountPaise  the total cost (positive)
 * @param promotionId  the AssetPromotion being charged
 * @returns the new balance
 *
 * Atomic: balance + txn row in a single $transaction. If the wallet
 * doesn't exist (no prior topup), throws — paid promotions require a
 * topup first.
 */
export async function debitWalletForPromo(
  tenantId: string,
  amountPaise: number,
  promotionId: string,
): Promise<number> {
  if (amountPaise <= 0) throw new Error("debitWalletForPromo: amountPaise must be positive")
  return await db.$transaction(async (tx) => {
    const wallet = await tx.assetPromotionWallet.findUnique({
      where: { tenantId },
      select: { id: true, balancePaise: true },
    })
    if (!wallet) {
      throw new Error("Wallet not found — top up your wallet first")
    }
    if (wallet.balancePaise < amountPaise) {
      throw new Error(`Insufficient wallet balance: have ${wallet.balancePaise}, need ${amountPaise}`)
    }
    const updated = await tx.assetPromotionWallet.update({
      where: { id: wallet.id },
      data: { balancePaise: { decrement: amountPaise } },
      select: { balancePaise: true },
    })
    await tx.assetPromotionWalletTxn.create({
      data: {
        walletId: wallet.id,
        amountPaise: -amountPaise,  // negative = debit
        type: "promo_send",
        promotionId,
      },
    })
    return updated.balancePaise
  })
}

/**
 * Refund the wallet after an admin rejects a paid promotion.
 *
 * @param tenantId
 * @param amountPaise  the original cost (positive)
 * @param promotionId  the AssetPromotion being refunded
 * @returns the new balance
 *
 * Atomic: balance + txn row in a single $transaction.
 */
export async function refundWalletForPromo(
  tenantId: string,
  amountPaise: number,
  promotionId: string,
): Promise<number> {
  if (amountPaise <= 0) throw new Error("refundWalletForPromo: amountPaise must be positive")
  return await db.$transaction(async (tx) => {
    const wallet = await tx.assetPromotionWallet.upsert({
      where: { tenantId },
      create: { tenantId, balancePaise: amountPaise },  // edge case: wallet deleted between charge + refund
      update: { balancePaise: { increment: amountPaise } },
      select: { id: true, balancePaise: true },
    })
    await tx.assetPromotionWalletTxn.create({
      data: {
        walletId: wallet.id,
        amountPaise,  // positive = credit (refund)
        type: "refund",
        promotionId,
      },
    })
    return wallet.balancePaise
  })
}

/**
 * List recent wallet transactions for display in the dashboard.
 *
 * @param tenantId
 * @param limit  default 20, max 100
 * @returns the txns (newest first)
 */
export async function listWalletTxns(
  tenantId: string,
  limit: number = 20,
): Promise<Array<{
  id: string
  amountPaise: number
  type: string
  razorpayOrderId: string | null
  promotionId: string | null
  createdAt: Date
}>> {
  const wallet = await db.assetPromotionWallet.findUnique({
    where: { tenantId },
    select: { id: true },
  })
  if (!wallet) return []
  return await db.assetPromotionWalletTxn.findMany({
    where: { walletId: wallet.id },
    orderBy: { createdAt: "desc" },
    take: Math.min(limit, 100),
    select: {
      id: true,
      amountPaise: true,
      type: true,
      razorpayOrderId: true,
      promotionId: true,
      createdAt: true,
    },
  })
}
