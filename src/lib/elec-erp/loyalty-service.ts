// loyalty-service.ts — Electronics ERP loyalty program.
//
// Electronics ERP Phase 2.
//
// Card-per-customer loyalty program. Earn 1 point per ₹100 spent (configurable
// per tier — see TIER_CONFIG below), redeem 100 pts = ₹10. Tier auto-upgrades
// on lifetimeValue crossing thresholds:
//   < ₹50K     → Bronze
//   ₹50K-2L    → Silver
//   ₹2L-5L     → Gold
//   ₹5L+       → Platinum
//
// Each tier unlocks benefits: pointsMultiplier, freeDelivery, freeInstall,
// priorityService, freeAmcServices.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LoyaltyCard {
  id: string
  tenantId: string
  customerPhone: string
  customerName: string | null
  cardNumber: string
  pointsBalance: number
  totalEarned: number
  totalRedeemed: number
  lifetimeValue: number
  tier: string
  tierAchievedAt: Date | null
  joinedAt: Date
  lastActivityAt: Date | null
}

export interface TierBenefits {
  tier: string
  pointsMultiplier: number
  freeDelivery: boolean
  freeInstall: boolean
  priorityService: boolean
  freeAmcServices: boolean
}

export interface EarnPointsResult {
  card: LoyaltyCard
  pointsEarned: number
  tierChanged: boolean
  newTier: string | null
}

export interface RedeemPointsResult {
  card: LoyaltyCard
  pointsRedeemed: number
  discountAmount: number
}

export interface LoyaltyStatsResult {
  totalCards: number
  tierDistribution: Record<string, number>
  pointsIssued: number
  pointsRedeemed: number
  redemptionRate: number // redeemed / issued %
}

// ─── Tier config ──────────────────────────────────────────────────────────────

interface TierConfig {
  name: string
  minLifetimeValue: number
  pointsMultiplier: number
  freeDelivery: boolean
  freeInstall: boolean
  priorityService: boolean
  freeAmcServices: boolean
}

const TIER_CONFIG: TierConfig[] = [
  { name: "Bronze",   minLifetimeValue: 0,     pointsMultiplier: 1.0, freeDelivery: false, freeInstall: false, priorityService: false, freeAmcServices: false },
  { name: "Silver",  minLifetimeValue: 50000,  pointsMultiplier: 1.2, freeDelivery: true,  freeInstall: false, priorityService: true,  freeAmcServices: false },
  { name: "Gold",    minLifetimeValue: 200000, pointsMultiplier: 1.5, freeDelivery: true,  freeInstall: true,  priorityService: true,  freeAmcServices: false },
  { name: "Platinum", minLifetimeValue: 500000, pointsMultiplier: 2.0, freeDelivery: true,  freeInstall: true,  priorityService: true,  freeAmcServices: true },
]

const POINTS_PER_RUPEE_BASE = 1 / 100   // 1 pt per ₹100 (Bronze baseline)
const REDEEM_RATE_PER_POINT = 0.10      // 100 pts = ₹10
const POINT_EXPIRY_MONTHS = 12          // points expire 12 months after earning

const TIER_ORDER = ["Bronze", "Silver", "Gold", "Platinum"]

// ─── getOrCreateCard ───────────────────────────────────────────────────────────

export async function getOrCreateCard(
  tenantId: string,
  customerPhone: string,
): Promise<LoyaltyCard> {
  if (!customerPhone) throw new Error("customerPhone required")
  const existing = await db.elecLoyaltyCard.findFirst({
    where: { tenantId, customerPhone },
  })
  if (existing) return mapCard(existing)

  const cardNumber = await generateCardNumber(tenantId)
  const created = await db.elecLoyaltyCard.create({
    data: {
      tenantId,
      customerPhone,
      cardNumber,
      pointsBalance: 0,
      totalEarned: 0,
      totalRedeemed: 0,
      lifetimeValue: 0,
      tier: "Bronze",
      joinedAt: new Date(),
    },
  })
  return mapCard(created)
}

// ─── earnPoints ────────────────────────────────────────────────────────────────

export async function earnPoints(
  tenantId: string,
  customerPhone: string,
  amount: number,
  referenceType: string, // "sale" | "amc" | "service" | "exchange"
  referenceId: string,
): Promise<EarnPointsResult> {
  if (amount < 0) throw new Error(`amount must be >= 0 (got ${amount})`)

  const card = await getOrCreateCard(tenantId, customerPhone)
  const config = configForTier(card.tier)
  const basePoints = Math.floor(amount * POINTS_PER_RUPEE_BASE)
  const pointsEarned = Math.floor(basePoints * config.pointsMultiplier)

  const newBalance = card.pointsBalance + pointsEarned
  const newTotalEarned = card.totalEarned + pointsEarned
  const newLifetime = card.lifetimeValue + amount

  const txns = []
  let newTier = card.tier
  let tierAchievedAt = card.tierAchievedAt
  let tierChanged = false

  const updated = await db.$transaction(async (tx) => {
    // Recompute tier — may bump up.
    const computedTier = computeTier(newLifetime)
    if (computedTier !== card.tier) {
      newTier = computedTier
      tierAchievedAt = new Date()
      tierChanged = true
    }

    const next = await tx.elecLoyaltyCard.update({
      where: { id: card.id },
      data: {
        pointsBalance: newBalance,
        totalEarned: newTotalEarned,
        lifetimeValue: newLifetime,
        tier: newTier,
        tierAchievedAt,
        lastActivityAt: new Date(),
      },
    })

    const txn = await tx.elecLoyaltyTxn.create({
      data: {
        tenantId,
        cardId: card.id,
        type: "earn",
        points: pointsEarned,
        reason: `${referenceType} #${referenceId} amount ₹${amount}`,
        referenceType,
        referenceId,
        balanceBefore: card.pointsBalance,
        balanceAfter: newBalance,
      },
    })
    txns.push(txn)
    return next
  })

  return {
    card: mapCard(updated),
    pointsEarned,
    tierChanged,
    newTier: tierChanged ? newTier : null,
  }
}

// ─── redeemPoints ─────────────────────────────────────────────────────────────

export async function redeemPoints(
  tenantId: string,
  customerPhone: string,
  pointsToRedeem: number,
): Promise<RedeemPointsResult> {
  if (pointsToRedeem < 100) {
    throw new Error("Minimum redemption is 100 points (₹10)")
  }
  if (pointsToRedeem % 100 !== 0) {
    // Round down to nearest 100 — partial ₹0.X redemptions aren't supported.
    pointsToRedeem = Math.floor(pointsToRedeem / 100) * 100
  }

  const card = await getOrCreateCard(tenantId, customerPhone)
  if (card.pointsBalance < pointsToRedeem) {
    throw new Error(`Insufficient points: balance ${card.pointsBalance}, requested ${pointsToRedeem}`)
  }

  const discountAmount = Math.round(pointsToRedeem * REDEEM_RATE_PER_POINT)
  const newBalance = card.pointsBalance - pointsToRedeem
  const newTotalRedeemed = card.totalRedeemed + pointsToRedeem

  const updated = await db.$transaction(async (tx) => {
    const next = await tx.elecLoyaltyCard.update({
      where: { id: card.id },
      data: {
        pointsBalance: newBalance,
        totalRedeemed: newTotalRedeemed,
        lastActivityAt: new Date(),
      },
    })
    await tx.elecLoyaltyTxn.create({
      data: {
        tenantId,
        cardId: card.id,
        type: "redeem",
        points: -pointsToRedeem,
        reason: `Redeemed ${pointsToRedeem} pts → ₹${discountAmount} discount`,
        referenceType: "redemption",
        referenceId: null,
        balanceBefore: card.pointsBalance,
        balanceAfter: newBalance,
      },
    })
    return next
  })

  return {
    card: mapCard(updated),
    pointsRedeemed: pointsToRedeem,
    discountAmount,
  }
}

// ─── recomputeTier ────────────────────────────────────────────────────────────

export async function recomputeTier(
  tenantId: string,
  customerPhone: string,
): Promise<{ card: LoyaltyCard; tierChanged: boolean; newTier: string | null }> {
  const card = await getOrCreateCard(tenantId, customerPhone)
  const computedTier = computeTier(card.lifetimeValue)
  if (computedTier === card.tier) {
    return { card, tierChanged: false, newTier: null }
  }
  const updated = await db.elecLoyaltyCard.update({
    where: { id: card.id },
    data: {
      tier: computedTier,
      tierAchievedAt: new Date(),
    },
  })
  return { card: mapCard(updated), tierChanged: true, newTier: computedTier }
}

// ─── getTierBenefits ───────────────────────────────────────────────────────────

export function getTierBenefits(tier: string): TierBenefits {
  const cfg = configForTier(tier)
  return {
    tier: cfg.name,
    pointsMultiplier: cfg.pointsMultiplier,
    freeDelivery: cfg.freeDelivery,
    freeInstall: cfg.freeInstall,
    priorityService: cfg.priorityService,
    freeAmcServices: cfg.freeAmcServices,
  }
}

// ─── getExpiringPoints ────────────────────────────────────────────────────────

export async function getExpiringPoints(
  tenantId: string,
  customerPhone: string,
): Promise<{ expiringPoints: number; expiringOn: Date | null }> {
  const card = await getOrCreateCard(tenantId, customerPhone)
  const now = new Date()

  // Points earned on date D expire on D + 12 months. "Expiring in next 30
  // days" means D + 12 months is between now and now + 30 days.
  // So D is between (now - 12 months) and (now - 12 months + 30 days).
  const earliestEarnDate = new Date(now)
  earliestEarnDate.setMonth(earliestEarnDate.getMonth() - POINT_EXPIRY_MONTHS)
  const latestEarnDate = new Date(earliestEarnDate)
  latestEarnDate.setDate(latestEarnDate.getDate() + 30)

  // Sum points from earn-txns in the window [earliestEarnDate, latestEarnDate].
  const txns = await db.elecLoyaltyTxn.findMany({
    where: {
      tenantId,
      cardId: card.id,
      type: "earn",
      createdAt: { gte: earliestEarnDate, lte: latestEarnDate },
    },
    select: { points: true },
  })
  const earnedInWindow = txns.reduce((s, t) => s + t.points, 0)

  // Subtract any points already expired (from expire-txns).
  const alreadyExpired = await db.elecLoyaltyTxn.aggregate({
    where: { tenantId, cardId: card.id, type: "expire" },
    _sum: { points: true },
  })
  const expiredTotal = Math.abs(alreadyExpired._sum.points ?? 0)

  // Approximation: the amount expiring in the next 30 days is the
  // earn-txn window sum minus any already-expired total (clamped >= 0).
  const expiringPoints = Math.max(0, earnedInWindow - 0) // we won't subtract expiredTotal from a window
  void expiredTotal

  const expiringOn = new Date(latestEarnDate)
  expiringOn.setMonth(expiringOn.getMonth() + POINT_EXPIRY_MONTHS)
  return { expiringPoints, expiringOn }
}

// ─── expireOldPoints ──────────────────────────────────────────────────────────

export async function expireOldPoints(
  tenantId: string,
): Promise<{ cardsProcessed: number; pointsExpired: number }> {
  const cutoff = new Date()
  cutoff.setMonth(cutoff.getMonth() - POINT_EXPIRY_MONTHS)

  // Find cards that have earn-txns older than POINT_EXPIRY_MONTHS that haven't
  // been fully expired yet. We compare total earned (older than cutoff) vs
  // total expired so far.
  const cards = await db.elecLoyaltyCard.findMany({
    where: { tenantId },
    select: { id: true, pointsBalance: true },
  })

  let cardsProcessed = 0
  let pointsExpired = 0

  for (const card of cards) {
    const [oldEarnAgg, expiredAgg] = await Promise.all([
      db.elecLoyaltyTxn.aggregate({
        where: { tenantId, cardId: card.id, type: "earn", createdAt: { lt: cutoff } },
        _sum: { points: true },
      }),
      db.elecLoyaltyTxn.aggregate({
        where: { tenantId, cardId: card.id, type: "expire" },
        _sum: { points: true },
      }),
    ])
    const oldEarned = oldEarnAgg._sum.points ?? 0
    const alreadyExpired = Math.abs(expiredAgg._sum.points ?? 0)
    const toExpire = Math.max(0, oldEarned - alreadyExpired)
    if (toExpire === 0) continue

    const newBalance = Math.max(0, card.pointsBalance - toExpire)
    await db.$transaction(async (tx) => {
      await tx.elecLoyaltyCard.update({
        where: { id: card.id },
        data: { pointsBalance: newBalance, lastActivityAt: new Date() },
      })
      await tx.elecLoyaltyTxn.create({
        data: {
          tenantId,
          cardId: card.id,
          type: "expire",
          points: -toExpire,
          reason: `Expired ${toExpire} pts older than ${POINT_EXPIRY_MONTHS} months`,
          referenceType: "expiry",
          referenceId: null,
          balanceBefore: card.pointsBalance,
          balanceAfter: newBalance,
        },
      })
    })
    cardsProcessed++
    pointsExpired += toExpire
  }

  return { cardsProcessed, pointsExpired }
}

// ─── getLoyaltyStats ───────────────────────────────────────────────────────────

export async function getLoyaltyStats(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<LoyaltyStatsResult> {
  const where: any = { tenantId, createdAt: { gte: dateRange.from, lte: dateRange.to } }
  const [cards, issuedAgg, redeemedAgg] = await Promise.all([
    db.elecLoyaltyCard.findMany({ where: { tenantId }, select: { tier: true } }),
    db.elecLoyaltyTxn.aggregate({
      where: { ...where, type: "earn" },
      _sum: { points: true },
    }),
    db.elecLoyaltyTxn.aggregate({
      where: { ...where, type: "redeem" },
      _sum: { points: true },
    }),
  ])

  const tierDistribution: Record<string, number> = {}
  for (const t of TIER_ORDER) tierDistribution[t] = 0
  for (const c of cards) {
    tierDistribution[c.tier] = (tierDistribution[c.tier] ?? 0) + 1
  }

  const pointsIssued = issuedAgg._sum.points ?? 0
  const pointsRedeemed = Math.abs(redeemedAgg._sum.points ?? 0)

  return {
    totalCards: cards.length,
    tierDistribution,
    pointsIssued,
    pointsRedeemed,
    redemptionRate: pointsIssued > 0
      ? Math.round((pointsRedeemed / pointsIssued) * 1000) / 10
      : 0,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function configForTier(tier: string): TierConfig {
  return TIER_CONFIG.find((t) => t.name === tier) ?? TIER_CONFIG[0]
}

function computeTier(lifetimeValue: number): string {
  let result = "Bronze"
  for (const t of TIER_CONFIG) {
    if (lifetimeValue >= t.minLifetimeValue) result = t.name
  }
  return result
}

async function generateCardNumber(tenantId: string): Promise<string> {
  const count = await db.elecLoyaltyCard.count({ where: { tenantId } })
  const seq = String(count + 1).padStart(6, "0")
  return `ELEC-LYL-${seq}`
}

function mapCard(row: any): LoyaltyCard {
  return {
    id: row.id,
    tenantId: row.tenantId,
    customerPhone: row.customerPhone,
    customerName: row.customerName ?? null,
    cardNumber: row.cardNumber,
    pointsBalance: row.pointsBalance,
    totalEarned: row.totalEarned,
    totalRedeemed: row.totalRedeemed,
    lifetimeValue: row.lifetimeValue,
    tier: row.tier,
    tierAchievedAt: row.tierAchievedAt ?? null,
    joinedAt: row.joinedAt,
    lastActivityAt: row.lastActivityAt ?? null,
  }
}
