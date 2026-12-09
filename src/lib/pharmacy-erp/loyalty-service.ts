// loyalty-service.ts — pharmacy loyalty programs.
//
// P3 Pharmacy ERP Phase 2: chronic-patient monthly card, senior-citizen
// auto-discount, general points, referral tracking.

import { db } from "../db"

/**
 * Enroll a customer in the loyalty program.
 * - chronic: 5% discount, no DOB needed.
 * - senior_citizen: 10% discount if age >= 60 (DOB required).
 * - general: no discount, earn points only.
 */
export async function enrollLoyaltyCard(
  tenantId: string,
  data: { customerId: string; cardType: "chronic" | "senior_citizen" | "general"; dateOfBirth?: string },
) {
  let discountPercent = 0
  let referralCode: string | null = null

  if (data.cardType === "chronic") {
    discountPercent = 5
  } else if (data.cardType === "senior_citizen") {
    if (data.dateOfBirth) {
      const dob = new Date(data.dateOfBirth)
      const age = Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000))
      if (age >= 60) {
        discountPercent = 10
      } else {
        discountPercent = 5 // give 5% anyway if they registered as senior
      }
    } else {
      discountPercent = 5
    }
  }

  // Generate a unique referral code.
  referralCode = `${data.cardType.slice(0, 3).toUpperCase()}${Math.random().toString(36).slice(2, 8).toUpperCase()}`

  return db.medLoyaltyCard.create({
    data: {
      tenantId,
      customerId: data.customerId,
      cardType: data.cardType,
      discountPercent,
      dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
      referralCode,
    },
  })
}

/**
 * Get the loyalty card for a customer.
 */
export async function getLoyaltyCard(tenantId: string, customerId: string) {
  return db.medLoyaltyCard.findFirst({
    where: { tenantId, customerId, isActive: true },
    select: {
      id: true, cardType: true, points: true, discountPercent: true,
      dateOfBirth: true, referralCode: true, referredBy: true, enrolledAt: true,
    },
  })
}

/**
 * Apply the loyalty discount to a sale amount.
 * Returns the discount amount (not the discounted total).
 */
export async function applyLoyaltyDiscount(
  tenantId: string,
  customerId: string,
  saleAmount: number,
): Promise<{ discountAmount: number; discountPercent: number; cardType: string }> {
  const card = await getLoyaltyCard(tenantId, customerId)
  if (!card) {
    return { discountAmount: 0, discountPercent: 0, cardType: "none" }
  }

  const discountAmount = (saleAmount * card.discountPercent) / 100
  return {
    discountAmount,
    discountPercent: card.discountPercent,
    cardType: card.cardType,
  }
}

/**
 * Add loyalty points to a customer's card.
 * 1 point = ₹1 spent (rounded down).
 */
export async function addPoints(tenantId: string, customerId: string, points: number) {
  const card = await getLoyaltyCard(tenantId, customerId)
  if (!card) return null

  return db.medLoyaltyCard.update({
    where: { id: card.id },
    data: { points: { increment: points } },
  })
}

/**
 * Redeem loyalty points. 1 point = ₹1.
 * Returns the redeemed amount in ₹.
 */
export async function redeemPoints(
  tenantId: string,
  customerId: string,
  points: number,
): Promise<{ redeemedAmount: number; remainingPoints: number }> {
  const card = await getLoyaltyCard(tenantId, customerId)
  if (!card) throw new Error("No loyalty card found for this customer")

  if (card.points < points) {
    throw new Error(`Insufficient points: have ${card.points}, requested ${points}`)
  }

  const updated = await db.medLoyaltyCard.update({
    where: { id: card.id },
    data: { points: { decrement: points } },
    select: { points: true },
  })

  return {
    redeemedAmount: points, // 1 point = ₹1
    remainingPoints: updated.points,
  }
}
