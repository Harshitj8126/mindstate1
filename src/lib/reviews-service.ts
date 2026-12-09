// src/lib/reviews-service.ts
//
// ASSET marketplace reviews service — Phase 3.
//
// One review per delivered order (orderId @unique). The merchant can post a
// single merchantReply (set merchantReply + merchantReplyAt). Reviews are
// "verified purchase" by construction — they can only be created for an order
// the consumer actually placed + that has been delivered.
//
// Lifecycle: published (default) → flagged (moderator) → hidden (moderator).
// The createReview path is the only one a consumer can call; flag/hide/reply
// are merchant-or-admin paths. A published review is visible on the public
// storefront + listing pages; a flagged or hidden review is hidden from public
// listings but still visible in the merchant's "all reviews" view.
//
// Rating summary: getListingRatingSummary returns the average + total + a
// 5-bucket distribution {5,4,3,2,1}. Used by the listing page to show "4.3★
// (123 reviews)" with a star distribution bar.getStorefrontRatingSummary is
// the aggregate across all listings on a storefront.

import { db } from "@/lib/db"

// ─── Types ─────────────────────────────────────────────────────────────────

export interface ReviewPagination {
  take?: number
  skip?: number
}

export interface ReviewFilters {
  status?: "published" | "flagged" | "hidden"
  minRating?: number
  maxRating?: number
  listingId?: string
  hasMerchantReply?: boolean
}

export interface CreateReviewParams {
  orderId: string
  consumerId: string
  rating: number // 1-5
  reviewText?: string
  reviewImageUrls?: string[]
  listingId?: string // optional — set if the order had exactly one listing
}

export interface RatingSummary {
  avgRating: number
  totalReviews: number
  distribution: { 5: number; 4: number; 3: number; 2: number; 1: number }
}

// ─── createReview ──────────────────────────────────────────────────────────
// Validates: order exists + delivered + consumer owns it + not already
// reviewed. The (orderId) @unique constraint on OrderReview is the
// hard-de-duplication guard, but we pre-check to throw a friendly error.
export async function createReview(params: CreateReviewParams) {
  if (params.rating < 1 || params.rating > 5 || !Number.isInteger(params.rating)) {
    throw new Error("Rating must be an integer between 1 and 5")
  }
  const order = await db.marketplaceOrder.findUnique({
    where: { id: params.orderId },
    select: {
      id: true,
      consumerId: true,
      tenantId: true,
      storefrontId: true,
      orderState: true,
      itemsSnapshotJson: true,
    },
  })
  if (!order) throw new Error("Order not found")
  if (order.consumerId !== params.consumerId) {
    throw new Error("You can only review your own orders")
  }
  // Order must be delivered or completed (not cancelled, not refunded-only)
  if (!["delivered", "completed"].includes(order.orderState)) {
    throw new Error("You can only review orders that have been delivered")
  }
  // Pre-check existing review (the @unique constraint will also enforce)
  const existing = await db.orderReview.findUnique({
    where: { orderId: params.orderId },
    select: { id: true },
  })
  if (existing) {
    throw new Error("You have already reviewed this order")
  }
  // If listingId was not provided, infer it from the items snapshot when the
  // order had exactly one listing. For multi-item orders, listingId stays
  // null and the review is associated with the storefront (not a single
  // listing) — useful for "store experience" reviews.
  let listingId = params.listingId
  if (!listingId) {
    try {
      const items: any[] = JSON.parse(order.itemsSnapshotJson || "[]")
      if (items.length === 1) listingId = items[0].listingId
    } catch {
      // ignore parse error — listingId stays null
    }
  }
  return db.orderReview.create({
    data: {
      orderId: params.orderId,
      consumerId: params.consumerId,
      tenantId: order.tenantId,
      listingId: listingId || null,
      rating: params.rating,
      reviewText: params.reviewText || null,
      reviewImageUrls: params.reviewImageUrls
        ? JSON.stringify(params.reviewImageUrls)
        : null,
      isVerifiedPurchase: true,
      status: "published",
    },
  })
}

// ─── listReviewsForListing ────────────────────────────────────────────────
// Public listing page view — only published reviews, ordered newest-first.
// Use the listingId @@index for fast lookup.
export async function listReviewsForListing(
  listingId: string,
  pagination: ReviewPagination = {},
) {
  const take = pagination.take ?? 20
  const skip = pagination.skip ?? 0
  return db.orderReview.findMany({
    where: { listingId, status: "published" },
    orderBy: { createdAt: "desc" },
    take,
    skip,
  })
}

// ─── listReviewsForStorefront ─────────────────────────────────────────────
// Public storefront view — all published reviews for any listing on the
// storefront (and reviews with listingId=null that are tied to the storefront
// via the order). Resolves via the MarketplaceOrder join since OrderReview
// itself doesn't store storefrontId — we lookup order IDs first.
export async function listReviewsForStorefront(
  storefrontId: string,
  pagination: ReviewPagination = {},
) {
  const take = pagination.take ?? 20
  const skip = pagination.skip ?? 0
  // Find order IDs for this storefront that have a review
  const orders = await db.marketplaceOrder.findMany({
    where: { storefrontId },
    select: { id: true },
  })
  const orderIds = orders.map((o) => o.id)
  if (orderIds.length === 0) return []
  return db.orderReview.findMany({
    where: {
      orderId: { in: orderIds },
      status: "published",
    },
    orderBy: { createdAt: "desc" },
    take,
    skip,
  })
}

// ─── listReviewsForTenant ─────────────────────────────────────────────────
// Merchant view — all reviews for the tenant (all statuses). Supports
// filters for status, rating range, listing, has-merchant-reply.
export async function listReviewsForTenant(
  tenantId: string,
  filters: ReviewFilters = {},
  pagination: ReviewPagination = {},
) {
  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  if (filters.listingId) where.listingId = filters.listingId
  if (filters.minRating != null || filters.maxRating != null) {
    where.rating = {}
    if (filters.minRating != null) where.rating.gte = filters.minRating
    if (filters.maxRating != null) where.rating.lte = filters.maxRating
  }
  if (filters.hasMerchantReply === true) {
    where.merchantReply = { not: null }
  } else if (filters.hasMerchantReply === false) {
    where.merchantReply = null
  }
  const take = pagination.take ?? 20
  const skip = pagination.skip ?? 0
  const [items, total] = await Promise.all([
    db.orderReview.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    db.orderReview.count({ where }),
  ])
  return { items, total }
}

// ─── replyToReview ──────────────────────────────────────────────────────
// Merchant posts a single reply to a review. Idempotent: if a reply already
// exists, it is overwritten + merchantReplyAt is updated (allowing edit).
export async function replyToReview(
  tenantId: string,
  reviewId: string,
  replyText: string,
) {
  if (!replyText || replyText.trim().length === 0) {
    throw new Error("Reply text cannot be empty")
  }
  const review = await db.orderReview.findFirst({
    where: { id: reviewId, tenantId },
    select: { id: true },
  })
  if (!review) throw new Error("Review not found")
  return db.orderReview.update({
    where: { id: reviewId },
    data: {
      merchantReply: replyText,
      merchantReplyAt: new Date(),
      updatedAt: new Date(),
    },
  })
}

// ─── flagReview ──────────────────────────────────────────────────────────
// Moderator marks a review as flagged (hidden from public listing pages,
// kept for moderator review). Status moves from "published" → "flagged".
export async function flagReview(tenantId: string, reviewId: string, reason: string) {
  if (!reason || reason.trim().length === 0) {
    throw new Error("Flag reason cannot be empty")
  }
  const review = await db.orderReview.findFirst({
    where: { id: reviewId, tenantId },
    select: { id: true },
  })
  if (!review) throw new Error("Review not found")
  return db.orderReview.update({
    where: { id: reviewId },
    data: {
      status: "flagged",
      flagReason: reason,
      updatedAt: new Date(),
    },
  })
}

// ─── hideReview ───────────────────────────────────────────────────────────
// Moderator hides a flagged review permanently (or hides a published one
// without flagging first). Status → "hidden", flagReason stores the reason
// for audit. Hidden reviews are excluded from public listing/storefront
// queries but stay visible in the merchant "all reviews" view (filtered by
// status=hidden).
export async function hideReview(tenantId: string, reviewId: string, reason: string) {
  if (!reason || reason.trim().length === 0) {
    throw new Error("Hide reason cannot be empty")
  }
  const review = await db.orderReview.findFirst({
    where: { id: reviewId, tenantId },
    select: { id: true },
  })
  if (!review) throw new Error("Review not found")
  return db.orderReview.update({
    where: { id: reviewId },
    data: {
      status: "hidden",
      flagReason: reason,
      updatedAt: new Date(),
    },
  })
}

// ─── getListingRatingSummary ─────────────────────────────────────────────
// Returns the average rating + total review count + distribution across
// 5 buckets. Only counts published reviews. Used by the listing page to show
// "4.3★ (123 reviews)" with a 5-bucket bar chart.
export async function getListingRatingSummary(
  listingId: string,
): Promise<RatingSummary> {
  const reviews = await db.orderReview.findMany({
    where: { listingId, status: "published" },
    select: { rating: true },
  })
  return computeRatingSummary(reviews.map((r) => r.rating))
}

// ─── getStorefrontRatingSummary ──────────────────────────────────────────
// Same as getListingRatingSummary but aggregates all reviews across the
// storefront (reviews with listingId pointing to any listing on the
// storefront + reviews with listingId=null that are tied to an order on the
// storefront).
export async function getStorefrontRatingSummary(
  storefrontId: string,
): Promise<RatingSummary> {
  // Resolve all order IDs for this storefront, then look up reviews by
  // orderId. The order count is bounded by storefront activity so this is
  // safe at our scale (Phase 1C traffic — single-digit-thousand orders per
  // busy storefront per year). For very large storefronts a denormalized
  // counter on AssetStorefront would be added (Phase 4 optimization).
  const orders = await db.marketplaceOrder.findMany({
    where: { storefrontId },
    select: { id: true },
  })
  const orderIds = orders.map((o) => o.id)
  if (orderIds.length === 0) return emptyRatingSummary()
  const reviews = await db.orderReview.findMany({
    where: { orderId: { in: orderIds }, status: "published" },
    select: { rating: true },
  })
  return computeRatingSummary(reviews.map((r) => r.rating))
}

function emptyRatingSummary(): RatingSummary {
  return {
    avgRating: 0,
    totalReviews: 0,
    distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
  }
}

function computeRatingSummary(ratings: number[]): RatingSummary {
  const totalReviews = ratings.length
  if (totalReviews === 0) return emptyRatingSummary()
  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }
  let sum = 0
  for (const r of ratings) {
    sum += r
    if (r >= 1 && r <= 5) distribution[r as 1 | 2 | 3 | 4 | 5] += 1
  }
  return {
    avgRating: Math.round((sum / totalReviews) * 10) / 10,
    totalReviews,
    distribution,
  }
}

// ─── isReviewable ─────────────────────────────────────────────────────────
// Light-weight pre-check used by the consumer app to decide whether to show
// the "Rate your order" CTA on an order in the consumer's order history.
export async function isReviewable(orderId: string): Promise<boolean> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { orderState: true },
  })
  if (!order) return false
  if (!["delivered", "completed"].includes(order.orderState)) return false
  const existing = await db.orderReview.findUnique({
    where: { orderId },
    select: { id: true },
  })
  return !existing
}

// ─── autoSendReviewPrompt ──────────────────────────────────────────────────
// Cron: orders delivered > 24h ago that have no review yet → enqueue a
// "Rate your order" notification. The actual notification dispatch is a
// console.log stub for Phase 3 — the production wiring would push via
// consumer-push-service (FCM) or SMS via sms-service.
//
// Recommended schedule: every 1 hour. Idempotent via a status flag (e.g. a
// "reviewPromptSentAt" column on MarketplaceOrder — to be added by a
// follow-on task if needed). For now we use the existence of any prior
// OrderReview + a simple "deliveredAt < now - 24h" check.
export async function autoSendReviewPrompt(): Promise<{
  scanned: number
  prompted: number
}> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000)
  // Find delivered orders older than the cutoff that have no review yet.
  // We use the OrderReview orderId @unique join via NOT EXISTS pattern.
  const candidates = await db.marketplaceOrder.findMany({
    where: {
      orderState: { in: ["delivered", "completed"] },
      deliveredAt: { lte: cutoff },
    },
    select: { id: true, consumerId: true, orderNumber: true, tenantId: true },
  })
  if (candidates.length === 0) return { scanned: 0, prompted: 0 }

  // Filter out orders that already have a review (or were already prompted —
  // for Phase 3 we use "review exists" as the only de-duplication signal).
  const orderIds = candidates.map((o) => o.id)
  const reviewed = await db.orderReview.findMany({
    where: { orderId: { in: orderIds } },
    select: { orderId: true },
  })
  const reviewedSet = new Set(reviewed.map((r) => r.orderId))
  const pending = candidates.filter((c) => !reviewedSet.has(c.id))

  for (const order of pending) {
    // Stub: production would call consumer-push-service.sendPush(
    //   order.consumerId, { title: "Rate your order", body: `How was ${order.orderNumber}?`, deepLink: `asset://orders/${order.id}/review` })
    console.log(
      `[reviews-service.autoSendReviewPrompt] enqueue review prompt for order ${order.orderNumber} (consumer ${order.consumerId}, tenant ${order.tenantId})`,
    )
  }
  return { scanned: candidates.length, prompted: pending.length }
}
