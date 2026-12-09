// ecom-review-service.ts — Customer reviews for ASSET e-commerce.
// MSME ERP Phase 3.

import { db } from "../db"

export async function createReview(tenantId: string, input: {
  listingId?: string; orderId?: string; consumerId?: string; reviewerName: string; rating: number; title?: string; body?: string; photosJson?: string
}) {
  // Check if verified purchase (consumer has a delivered order for this listing).
  let isVerifiedPurchase = false
  if (input.orderId) {
    const order = await db.msmeEcomOrder.findFirst({ where: { id: input.orderId, tenantId, fulfillmentStatus: "delivered" } })
    if (order) isVerifiedPurchase = true
  }

  return db.msmeEcomReview.create({
    data: {
      tenantId, listingId: input.listingId || null, orderId: input.orderId || null,
      consumerId: input.consumerId || null, reviewerName: input.reviewerName,
      rating: input.rating, title: input.title || null, body: input.body || null,
      photosJson: input.photosJson || null, isVerifiedPurchase,
    },
  })
}

export async function getReviews(tenantId: string, filter: { listingId?: string; rating?: number; status?: string; page?: number; pageSize?: number } = {}) {
  const where: any = { tenantId, status: "published" }
  if (filter.listingId) where.listingId = filter.listingId
  if (filter.rating) where.rating = filter.rating
  if (filter.status) where.status = filter.status
  const page = filter.page || 1, pageSize = filter.pageSize || 20
  return db.msmeEcomReview.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ isVerifiedPurchase: "desc" }, { createdAt: "desc" }] })
}

export async function getAverageRating(tenantId: string, listingId: string) {
  const reviews = await db.msmeEcomReview.findMany({ where: { tenantId, listingId, status: "published" }, select: { rating: true, isVerifiedPurchase: true } })
  if (reviews.length === 0) return { avgRating: 0, totalReviews: 0, verifiedCount: 0 }
  const avg = reviews.reduce((s, r) => s + r.rating, 0) / reviews.length
  const verified = reviews.filter(r => r.isVerifiedPurchase).length
  return { avgRating: Math.round(avg * 10) / 10, totalReviews: reviews.length, verifiedCount: verified }
}

export async function replyToReview(tenantId: string, reviewId: string, reply: string) {
  return db.msmeEcomReview.update({ where: { id: reviewId }, data: { ownerReply: reply, ownerRepliedAt: new Date() } })
}

export async function hideReview(tenantId: string, reviewId: string) {
  return db.msmeEcomReview.update({ where: { id: reviewId }, data: { status: "hidden" } })
}
