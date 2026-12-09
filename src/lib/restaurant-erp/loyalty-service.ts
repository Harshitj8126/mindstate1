// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Guest profile + Loyalty service.
// Phase 4 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §12 (Guest CRM + Loyalty):
//
//   upsertGuestProfile(tenantId, { phone, name?, email?, prefs? }) — create
//     or update a guest profile keyed by phone (primary identifier for most
//     Indian customers — PRD §12.1).
//   addLoyaltyPoints(tenantId, guestId, points) — add points, recompute tier.
//   redeemLoyaltyPoints(tenantId, guestId, points) — deduct points (if
//     sufficient balance).
//   getGuestProfile(tenantId, guestId) — full profile + order history + favorites.
//   getGuestByPhone(tenantId, phone) — lookup.
//   deriveFavoriteItems(tenantId, guestId) — scan order history, compute top 3
//     most-ordered items, persist favoriteItems JSON on the profile (PRD §12.1
//     — powers "your usual?" + reorder nudges).
//   computeVisitFrequency(tenantId, guestId) — visit count + average days
//     between visits — for lapse/winback triggers.
//   updateLoyaltyTier(tenantId, guestId) — recompute tier based on points
//     balance (bronze → silver at 1000 pts, gold at 5000, platinum at 10000).
//
// Tier thresholds are configurable via the TIER_THRESHOLDS constant.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export type LoyaltyTier = "bronze" | "silver" | "gold" | "platinum"

export interface UpsertGuestInput {
  phone: string
  name?: string | null
  email?: string | null
  dietaryPreferences?: string[] | null
  allergenAvoid?: string[] | null
  marketingOptIn?: boolean
}

export interface GuestProfileFull {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  dietaryPreferences: string[]
  allergenAvoid: string[]
  favoriteItems: string[]
  preferredChannel: string | null
  visitCount: number
  lastVisitAt: Date | null
  averageOrderValue: number
  totalSpend: number
  loyaltyPoints: number
  loyaltyTier: LoyaltyTier
  lastFeedbackRating: number | null
  marketingOptIn: boolean
  createdAt: Date
  updatedAt: Date
  recentOrders: any[]
}

export interface VisitFrequency {
  visitCount: number
  firstVisitAt: Date | null
  lastVisitAt: Date | null
  averageDaysBetweenVisits: number | null
}

// ─── Constants ───────────────────────────────────────────────────────────────

/** Tier thresholds (PRD §12.2). Configurable — swap to a tenant override JSON
 *  later if a tenant wants custom thresholds. */
export const TIER_THRESHOLDS: Record<LoyaltyTier, number> = {
  bronze: 0,
  silver: 1000,
  gold: 5000,
  platinum: 10000,
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return JSON.stringify(value)
}

function parseJsonArray<T = any>(s: string | null | undefined): T[] {
  if (!s) return []
  try {
    const parsed = JSON.parse(s)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function tierForPoints(points: number): LoyaltyTier {
  if (points >= TIER_THRESHOLDS.platinum) return "platinum"
  if (points >= TIER_THRESHOLDS.gold) return "gold"
  if (points >= TIER_THRESHOLDS.silver) return "silver"
  return "bronze"
}

// ─── upsertGuestProfile ──────────────────────────────────────────────────────
/**
 * Create or update a guest profile keyed by phone. If a guest with the same
 * phone already exists, update the name/email/preferences; otherwise create.
 *
 * Phone is the primary identifier (PRD §12.1). Email is secondary.
 */
export async function upsertGuestProfile(
  tenantId: string,
  input: UpsertGuestInput
): Promise<ServiceResult<{ guest: any; created: boolean }>> {
  if (!input.phone || input.phone.trim() === "") {
    return { success: false, error: "Phone is required" }
  }
  const phone = input.phone.trim()

  const existing = await db.restGuestProfile.findFirst({
    where: { tenantId, phone },
  })

  if (existing) {
    const updateData: any = {}
    if (input.name !== undefined) updateData.name = input.name
    if (input.email !== undefined) updateData.email = input.email
    if (input.dietaryPreferences !== undefined) {
      updateData.dietaryPreferences = serializeJson(input.dietaryPreferences)
    }
    if (input.allergenAvoid !== undefined) {
      updateData.allergenAvoid = serializeJson(input.allergenAvoid)
    }
    if (input.marketingOptIn !== undefined) {
      updateData.marketingOptIn = input.marketingOptIn
    }
    const guest = await db.restGuestProfile.update({
      where: { id: existing.id },
      data: updateData,
    })
    return { success: true, data: { guest, created: false } }
  }

  const guest = await db.restGuestProfile.create({
    data: {
      tenantId,
      phone,
      name: input.name ?? null,
      email: input.email ?? null,
      dietaryPreferences: serializeJson(input.dietaryPreferences),
      allergenAvoid: serializeJson(input.allergenAvoid),
      marketingOptIn: input.marketingOptIn ?? true,
    },
  })
  return { success: true, data: { guest, created: true } }
}

// ─── addLoyaltyPoints ────────────────────────────────────────────────────────
/**
 * Add loyalty points to a guest. Recomputes tier after the add.
 *
 * Also upserts the RestLoyaltyMember row so the loyalty balance is mirrored
 * there (PRD §12.2 — RestLoyaltyMember is the membership record; points
 * earned/redeemed totals tracked there).
 */
export async function addLoyaltyPoints(
  tenantId: string,
  guestId: string,
  points: number
): Promise<ServiceResult<{ guest: any; tierChanged: boolean; newTier: LoyaltyTier; previousTier: LoyaltyTier }>> {
  if (!Number.isInteger(points) || points <= 0) {
    return { success: false, error: "points must be a positive integer" }
  }
  const existing = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
  })
  if (!existing) {
    return { success: false, error: "Guest not found" }
  }

  const previousTier = existing.loyaltyTier as LoyaltyTier
  const newPoints = (existing.loyaltyPoints || 0) + points
  const newTier = tierForPoints(newPoints)

  const guest = await db.restGuestProfile.update({
    where: { id: guestId },
    data: {
      loyaltyPoints: newPoints,
      loyaltyTier: newTier,
    },
  })

  // ── Mirror to RestLoyaltyMember ────────────────────────────────────────
  const member = await db.restLoyaltyMember.findFirst({
    where: { tenantId, guestId },
  })
  if (member) {
    await db.restLoyaltyMember.update({
      where: { id: member.id },
      data: {
        pointsBalance: newPoints,
        pointsEarned: (member.pointsEarned || 0) + points,
        tier: newTier,
      },
    })
  } else {
    await db.restLoyaltyMember.create({
      data: {
        tenantId,
        guestId,
        tier: newTier,
        pointsBalance: newPoints,
        pointsEarned: points,
        pointsRedeemed: 0,
      },
    })
  }

  return {
    success: true,
    data: {
      guest,
      tierChanged: previousTier !== newTier,
      newTier,
      previousTier,
    },
  }
}

// ─── redeemLoyaltyPoints ──────────────────────────────────────────────────────
/**
 * Deduct loyalty points from a guest. Refuses if the guest doesn't have
 * enough balance. Recomputes tier after the deduction (a redemption that
 * drops the balance below a tier threshold downgrades the tier).
 */
export async function redeemLoyaltyPoints(
  tenantId: string,
  guestId: string,
  points: number
): Promise<ServiceResult<{ guest: any; tierChanged: boolean; newTier: LoyaltyTier; previousTier: LoyaltyTier }>> {
  if (!Number.isInteger(points) || points <= 0) {
    return { success: false, error: "points must be a positive integer" }
  }
  const existing = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
  })
  if (!existing) {
    return { success: false, error: "Guest not found" }
  }
  if ((existing.loyaltyPoints || 0) < points) {
    return {
      success: false,
      error: `Insufficient balance — guest has ${existing.loyaltyPoints || 0}, tried to redeem ${points}`,
    }
  }

  const previousTier = existing.loyaltyTier as LoyaltyTier
  const newPoints = (existing.loyaltyPoints || 0) - points
  const newTier = tierForPoints(newPoints)

  const guest = await db.restGuestProfile.update({
    where: { id: guestId },
    data: {
      loyaltyPoints: newPoints,
      loyaltyTier: newTier,
    },
  })

  // ── Mirror to RestLoyaltyMember ────────────────────────────────────────
  const member = await db.restLoyaltyMember.findFirst({
    where: { tenantId, guestId },
  })
  if (member) {
    await db.restLoyaltyMember.update({
      where: { id: member.id },
      data: {
        pointsBalance: newPoints,
        pointsRedeemed: (member.pointsRedeemed || 0) + points,
        tier: newTier,
      },
    })
  }

  return {
    success: true,
    data: {
      guest,
      tierChanged: previousTier !== newTier,
      newTier,
      previousTier,
    },
  }
}

// ─── updateLoyaltyTier ───────────────────────────────────────────────────────
/**
 * Recompute the loyalty tier based on the current points balance. Useful
 * when external changes (manual adjustment) have invalidated the stored
 * tier field.
 */
export async function updateLoyaltyTier(
  tenantId: string,
  guestId: string
): Promise<ServiceResult<{ guest: any; tier: LoyaltyTier; tierChanged: boolean; previousTier: LoyaltyTier }>> {
  const existing = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
  })
  if (!existing) {
    return { success: false, error: "Guest not found" }
  }
  const previousTier = existing.loyaltyTier as LoyaltyTier
  const newTier = tierForPoints(existing.loyaltyPoints || 0)
  if (previousTier === newTier) {
    return {
      success: true,
      data: { guest: existing, tier: newTier, tierChanged: false, previousTier },
    }
  }
  const guest = await db.restGuestProfile.update({
    where: { id: guestId },
    data: { loyaltyTier: newTier },
  })
  return {
    success: true,
    data: { guest, tier: newTier, tierChanged: true, previousTier },
  }
}

// ─── getGuestProfile ──────────────────────────────────────────────────────────
/**
 * Full guest profile + recent orders (last 20) + favorite items (parsed
 * from JSON). Used by the AI chatbot for the "your usual?" + reorder nudges
 * (PRD §12.1).
 */
export async function getGuestProfile(
  tenantId: string,
  guestId: string
): Promise<ServiceResult<GuestProfileFull>> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }

  // ── Recent orders linked by customerPhone ──────────────────────────────
  const recentOrders = guest.phone
    ? await db.restOrder.findMany({
        where: { tenantId, customerPhone: guest.phone },
        orderBy: { placedAt: "desc" },
        take: 20,
        select: {
          id: true,
          orderNumber: true,
          channel: true,
          totalAmount: true,
          status: true,
          placedAt: true,
          items: true,
        },
      })
    : []

  return {
    success: true,
    data: {
      id: guest.id,
      name: guest.name,
      phone: guest.phone,
      email: guest.email,
      dietaryPreferences: parseJsonArray<string>(guest.dietaryPreferences),
      allergenAvoid: parseJsonArray<string>(guest.allergenAvoid),
      favoriteItems: parseJsonArray<string>(guest.favoriteItems),
      preferredChannel: guest.preferredChannel,
      visitCount: guest.visitCount,
      lastVisitAt: guest.lastVisitAt,
      averageOrderValue: Number(guest.averageOrderValue) || 0,
      totalSpend: Number(guest.totalSpend) || 0,
      loyaltyPoints: guest.loyaltyPoints,
      loyaltyTier: guest.loyaltyTier as LoyaltyTier,
      lastFeedbackRating: guest.lastFeedbackRating,
      marketingOptIn: guest.marketingOptIn,
      createdAt: guest.createdAt,
      updatedAt: guest.updatedAt,
      recentOrders,
    },
  }
}

// ─── getGuestByPhone ─────────────────────────────────────────────────────────
/**
 * Lookup a guest by phone (the primary identifier — PRD §12.1).
 */
export async function getGuestByPhone(
  tenantId: string,
  phone: string
): Promise<ServiceResult<{ guest: any }>> {
  if (!phone) {
    return { success: false, error: "phone is required" }
  }
  const guest = await db.restGuestProfile.findFirst({
    where: { tenantId, phone: phone.trim() },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }
  return { success: true, data: { guest } }
}

// ─── deriveFavoriteItems ──────────────────────────────────────────────────────
/**
 * Scan the guest's order history (by customerPhone), aggregate units sold
 * per menuItemId, take the top 3, and persist on the profile's
 * favoriteItems JSON field (PRD §12.1 — powers "your usual?" + reorder
 * nudges).
 *
 * Returns the computed list (with the menu item names for display) AND
 * persists the menuItemId[] array.
 */
export async function deriveFavoriteItems(
  tenantId: string,
  guestId: string
): Promise<
  ServiceResult<{ favorites: Array<{ menuItemId: string; name: string; units: number }> }>
> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
    select: { id: true, phone: true },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }
  if (!guest.phone) {
    return { success: false, error: "Guest has no phone set — cannot link orders" }
  }

  // ── Aggregate units sold per menuItemId across all the guest's orders ──
  const orders = await db.restOrder.findMany({
    where: { tenantId, customerPhone: guest.phone },
    select: { items: true },
  })

  interface Acc {
    menuItemId: string
    name: string
    units: number
  }
  const byItem = new Map<string, Acc>()
  for (const o of orders) {
    let items: Array<{ menuItemId: string; name: string; quantity: number }> = []
    try {
      items = JSON.parse(o.items) as typeof items
    } catch {
      continue
    }
    for (const it of items) {
      const acc = byItem.get(it.menuItemId) || {
        menuItemId: it.menuItemId,
        name: it.name,
        units: 0,
      }
      acc.units += Number(it.quantity) || 1
      byItem.set(it.menuItemId, acc)
    }
  }

  const sorted = [...byItem.values()].sort((a, b) => b.units - a.units)
  const top3 = sorted.slice(0, 3)

  await db.restGuestProfile.update({
    where: { id: guestId },
    data: {
      favoriteItems: serializeJson(top3.map((t) => t.menuItemId)),
    },
  })

  return { success: true, data: { favorites: top3 } }
}

// ─── computeVisitFrequency ───────────────────────────────────────────────────
/**
 * Compute visit count + average days between visits for lapse/winback
 * triggers (PRD §12.1).
 *
 * A "visit" = one order (any channel). Average days between visits is
 * computed across consecutive visit dates; null if < 2 visits.
 */
export async function computeVisitFrequency(
  tenantId: string,
  guestId: string
): Promise<ServiceResult<VisitFrequency>> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
    select: { id: true, phone: true },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }
  if (!guest.phone) {
    return {
      success: true,
      data: {
        visitCount: 0,
        firstVisitAt: null,
        lastVisitAt: null,
        averageDaysBetweenVisits: null,
      },
    }
  }

  const orderDates = await db.restOrder.findMany({
    where: { tenantId, customerPhone: guest.phone },
    orderBy: { placedAt: "asc" },
    select: { placedAt: true },
  })

  if (orderDates.length === 0) {
    return {
      success: true,
      data: {
        visitCount: 0,
        firstVisitAt: null,
        lastVisitAt: null,
        averageDaysBetweenVisits: null,
      },
    }
  }

  const visitCount = orderDates.length
  const firstVisitAt = orderDates[0].placedAt
  const lastVisitAt = orderDates[orderDates.length - 1].placedAt

  let averageDaysBetweenVisits: number | null = null
  if (orderDates.length >= 2) {
    let totalGapDays = 0
    for (let i = 1; i < orderDates.length; i++) {
      const gap =
        (orderDates[i].placedAt.getTime() -
          orderDates[i - 1].placedAt.getTime()) /
        (24 * 60 * 60 * 1000)
      totalGapDays += gap
    }
    averageDaysBetweenVisits = round2(
      totalGapDays / (orderDates.length - 1)
    )
  }

  // ── Mirror visitCount + lastVisitAt on the guest profile (PRD §12.1) ────
  await db.restGuestProfile.update({
    where: { id: guestId },
    data: { visitCount, lastVisitAt },
  })

  return {
    success: true,
    data: {
      visitCount,
      firstVisitAt,
      lastVisitAt,
      averageDaysBetweenVisits,
    },
  }
}

// ─── Punch card (Wave 5 — REST-GAP-W5) ────────────────────────────────────────
// PRD §12.2 — loyalty punch card with auto-award on checkout. After each
// completed order (or visit), the visit counter on the guest profile is
// incremented. When the counter reaches a configurable threshold (default
// 10), a free item is awarded. The award is logged to CrmCommunicationLog
// with subject="punch_card_reward:guestId=abc" so the audit trail works
// without a schema migration.
//
// visitCount is the existing RestGuestProfile.visitCount field (already
// incremented by computeVisitFrequency). addPunchCardVisit explicitly
// increments it after a checkout (independent of computeVisitFrequency —
// the latter only runs on a schedule).

/** Default punch-card threshold — 10 visits → 1 free item. Configurable via
 *  env var PUNCH_CARD_THRESHOLD. */
export const PUNCH_CARD_THRESHOLD = Number(
  process.env.PUNCH_CARD_THRESHOLD || 10,
)

/** Default reward — a free dessert. Configurable via env var
 *  PUNCH_CARD_FREE_ITEM. */
export const PUNCH_CARD_FREE_ITEM = process.env.PUNCH_CARD_FREE_ITEM || "Free Dessert"

/** Increment a guest's visit counter. When the counter reaches the punch
 *  card threshold (default 10), award a free item — log it to
 *  CrmCommunicationLog with subject="punch_card_reward:guestId=abc".
 *
 *  Returns the new visit count, whether the threshold was crossed, and
 *  whether a free item was awarded on this call (only true if THIS call
 *  crossed the threshold — not on subsequent calls).
 *
 *  Idempotent within a visit: if the guest was already at >= threshold before
 *  the call, no new reward is awarded (the reward is for crossing the
 *  threshold, not for being above it). The threshold-crossing is one-shot. */
export async function addPunchCardVisit(
  tenantId: string,
  guestId: string,
): Promise<
  ServiceResult<{
    visits: number
    threshold: number
    freeItemAwarded: boolean
    freeItemName: string | null
  }>
> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
    select: { id: true, visitCount: true, name: true, phone: true },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }

  const previousCount = Number(guest.visitCount) || 0
  const newCount = previousCount + 1

  await db.restGuestProfile.update({
    where: { id: guestId },
    data: { visitCount: newCount, lastVisitAt: new Date() },
  })

  const crossedThreshold =
    previousCount < PUNCH_CARD_THRESHOLD && newCount >= PUNCH_CARD_THRESHOLD

  let freeItemAwarded = false
  let freeItemName: string | null = null

  if (crossedThreshold) {
    freeItemAwarded = true
    freeItemName = PUNCH_CARD_FREE_ITEM

    // Log the reward to CrmCommunicationLog — the audit trail + lookup.
    await db.crmCommunicationLog.create({
      data: {
        tenantId,
        channel: "system",
        direction: "outbound",
        subject: `punch_card_reward:guestId=${guestId}`,
        message: JSON.stringify({
          guestId,
          guestName: guest.name || undefined,
          visitsAtAward: newCount,
          threshold: PUNCH_CARD_THRESHOLD,
          freeItem: PUNCH_CARD_FREE_ITEM,
          awardedAt: new Date().toISOString(),
        }),
        templateUsed: "punch_card_award",
        status: "sent",
        agentId: "loyalty_service",
      },
    })

    // Best-effort WhatsApp notification (dev-mode logs).
    try {
      const { sendMessage } = await import("@/lib/whatsapp-service")
      if (guest.phone) {
        await sendMessage(
          guest.phone,
          `Hi ${guest.name || "Guest"}! 🎉 You've earned a ${PUNCH_CARD_FREE_ITEM} on us — your ${PUNCH_CARD_THRESHOLD}th visit punch card reward. Show this message to claim. — MindStack AI`,
        )
      }
    } catch (e: any) {
      console.warn(
        `[loyalty-service] punch-card WhatsApp send failed: ${e?.message || e}`,
      )
    }
  }

  return {
    success: true,
    data: {
      visits: newCount,
      threshold: PUNCH_CARD_THRESHOLD,
      freeItemAwarded,
      freeItemName,
    },
  }
}

/** Get the punch card progress for a guest — used by the checkout screen +
 *  the guest profile UI. */
export async function getPunchCardProgress(
  tenantId: string,
  guestId: string
): Promise<
  ServiceResult<{
    visits: number
    threshold: number
    progress: number
    freeItemAwarded: boolean
    nextAwardIn: number
  }>
> {
  const guest = await db.restGuestProfile.findFirst({
    where: { id: guestId, tenantId },
    select: { id: true, visitCount: true },
  })
  if (!guest) {
    return { success: false, error: "Guest not found" }
  }
  const visits = Number(guest.visitCount) || 0
  // Count the number of times the threshold has been crossed (lifetime) —
  // each crossing is a "free item awarded" event.
  const awards = await db.crmCommunicationLog.count({
    where: {
      tenantId,
      agentId: "loyalty_service",
      subject: { startsWith: `punch_card_reward:guestId=${guestId}` },
    },
  })
  return {
    success: true,
    data: {
      visits,
      threshold: PUNCH_CARD_THRESHOLD,
      progress: Math.min(1, (visits % PUNCH_CARD_THRESHOLD) / PUNCH_CARD_THRESHOLD),
      freeItemAwarded: awards > 0,
      nextAwardIn: Math.max(0, PUNCH_CARD_THRESHOLD - (visits % PUNCH_CARD_THRESHOLD)),
    },
  }
}
