// review-service.ts — Customer reviews for sales, service, products.
//
// Electronics ERP Phase 2.
//
// Three review types:
//   - "product": review of a product (referenceId = productId, productId set)
//   - "service": review of a service visit (referenceId = serviceRequestId)
//   - "store":  review of the store / overall experience (referenceId = tenantId
//               or a synthetic id)
//
// recordReview creates ElecReview + (if service) also writes
// ElecServiceRequest.customerRating + customerFeedback.
// verifyReview confirms the customer actually bought / used (via ElecSale or
// ElecServiceRequest link) + flips isVerified.
// pushToGoogleReview sends the customer a Google review link via WhatsApp.

import { db } from "../db"
import { sendMessage } from "../whatsapp-service"

// ─── Types ────────────────────────────────────────────────────────────────────

export type ReviewType = "product" | "service" | "store"

export interface ReviewInput {
  customerPhone: string
  customerName?: string | null
  reviewType: ReviewType | string
  referenceId: string
  productId?: string | null
  rating: number // 1-5
  title?: string | null
  feedback?: string | null
  photosJson?: string[] | null
  source?: string
}

export interface ReviewFilter {
  reviewType?: string
  referenceId?: string
  productId?: string
  customerPhone?: string
  isPublic?: boolean
  isVerified?: boolean
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface ReviewListResult {
  reviews: any[]
  total: number
  page: number
  pageSize: number
}

export interface AverageRatingResult {
  averageRating: number
  count: number
  distribution: Record<number, number> // 1-5 → count
}

export interface PushToGoogleReviewResult {
  reviewId: string
  customerPhone: string
  googleReviewUrl: string
  sent: boolean
  sendError: string | null
}

// ─── Constants ────────────────────────────────────────────────────────────────

const GOOGLE_REVIEW_BASE = "https://www.google.com/search?q="

// ─── recordReview ────────────────────────────────────────────────────────────

export async function recordReview(
  tenantId: string,
  input: ReviewInput,
) {
  if (!input.customerPhone) throw new Error("customerPhone required")
  if (input.rating < 1 || input.rating > 5) {
    throw new Error(`rating must be 1–5 (got ${input.rating})`)
  }
  if (!input.reviewType) throw new Error("reviewType required")
  if (!input.referenceId) throw new Error("referenceId required")

  // For a product review, productId must be present (or derivable from
  // referenceId). For a service review, referenceId is the service request id.
  let productId = input.productId ?? null
  if (input.reviewType === "product" && !productId) {
    productId = input.referenceId
  }

  const review = await db.elecReview.create({
    data: {
      tenantId,
      customerPhone: input.customerPhone,
      customerName: input.customerName ?? null,
      reviewType: input.reviewType,
      referenceId: input.referenceId,
      productId,
      rating: Math.round(input.rating),
      title: input.title ?? null,
      feedback: input.feedback ?? null,
      photosJson: input.photosJson ? JSON.stringify(input.photosJson) : null,
      isPublic: true,
      isVerified: false,
      source: input.source ?? "post_service_whatsapp",
    },
  })

  // If this is a service review, mirror the rating onto the service request.
  if (input.reviewType === "service") {
    try {
      const req = await db.elecServiceRequest.findFirst({
        where: { id: input.referenceId, tenantId, customerPhone: input.customerPhone },
        select: { id: true },
      })
      if (req) {
        await db.elecServiceRequest.update({
          where: { id: req.id },
          data: {
            customerRating: Math.round(input.rating),
            customerFeedback: input.feedback ?? null,
          },
        })
      }
    } catch (err: any) {
      console.error(`[review-service] mirror to service request failed: ${err?.message}`)
    }
  }

  // Auto-verify if we can prove the customer actually bought / used.
  await verifyReview(tenantId, review.id).catch(() => {})

  return review
}

// ─── verifyReview ────────────────────────────────────────────────────────────

export async function verifyReview(
  tenantId: string,
  reviewId: string,
) {
  const review = await db.elecReview.findFirst({
    where: { id: reviewId, tenantId },
    select: { id: true, customerPhone: true, reviewType: true, referenceId: true, productId: true },
  })
  if (!review) throw new Error(`Review ${reviewId} not found`)
  if (!review.customerPhone) return false

  let verified = false

  if (review.reviewType === "product") {
    // Customer must have bought the product (sale with this customerPhone +
    // productId, OR with a serial linked to the warranty card the customer
    // uploaded).
    const sale = await db.elecSale.findFirst({
      where: {
        tenantId,
        customerPhone: review.customerPhone,
        productId: review.productId ?? review.referenceId,
      },
      select: { id: true },
    })
    if (sale) verified = true
  } else if (review.reviewType === "service") {
    const req = await db.elecServiceRequest.findFirst({
      where: { id: review.referenceId, tenantId, customerPhone: review.customerPhone },
      select: { id: true },
    })
    if (req) verified = true
  } else if (review.reviewType === "store") {
    // Any past purchase counts.
    const sale = await db.elecSale.findFirst({
      where: { tenantId, customerPhone: review.customerPhone },
      select: { id: true },
    })
    if (sale) verified = true
  }

  if (verified) {
    await db.elecReview.update({
      where: { id: reviewId },
      data: { isVerified: true, verifiedAt: new Date() },
    })
  }
  return verified
}

// ─── respondToReview ──────────────────────────────────────────────────────────

export async function respondToReview(
  tenantId: string,
  reviewId: string,
  ownerResponse: string,
) {
  const review = await db.elecReview.findFirst({
    where: { id: reviewId, tenantId },
    select: { id: true },
  })
  if (!review) throw new Error(`Review ${reviewId} not found`)

  return db.elecReview.update({
    where: { id: reviewId },
    data: {
      ownerResponse,
      ownerRespondedAt: new Date(),
    },
  })
}

// ─── getReviews ──────────────────────────────────────────────────────────────

export async function getReviews(
  tenantId: string,
  filter: ReviewFilter,
): Promise<ReviewListResult> {
  const where: any = { tenantId }
  if (filter.reviewType) where.reviewType = filter.reviewType
  if (filter.referenceId) where.referenceId = filter.referenceId
  if (filter.productId) where.productId = filter.productId
  if (filter.customerPhone) where.customerPhone = filter.customerPhone
  if (filter.isPublic !== undefined) where.isPublic = filter.isPublic
  if (filter.isVerified !== undefined) where.isVerified = filter.isVerified
  if (filter.dateRange) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const page = Math.max(1, filter.page)
  const pageSize = Math.min(Math.max(filter.pageSize ?? 20, 1), 100)

  const [reviews, total] = await Promise.all([
    db.elecReview.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.elecReview.count({ where }),
  ])

  return { reviews, total, page, pageSize }
}

// ─── getAverageRating ────────────────────────────────────────────────────────

export async function getAverageRating(
  tenantId: string,
  reviewType?: string,
  referenceId?: string,
  productId?: string,
): Promise<AverageRatingResult> {
  const where: any = { tenantId, isPublic: true }
  if (reviewType) where.reviewType = reviewType
  if (referenceId) where.referenceId = referenceId
  if (productId) where.productId = productId

  const reviews = await db.elecReview.findMany({
    where,
    select: { rating: true },
  })

  const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  let sum = 0
  for (const r of reviews) {
    const rating = Math.max(1, Math.min(5, r.rating))
    distribution[rating] = (distribution[rating] ?? 0) + 1
    sum += rating
  }

  const count = reviews.length
  const averageRating = count > 0
    ? Math.round((sum / count) * 100) / 100
    : 0

  return { averageRating, count, distribution }
}

// ─── pushToGoogleReview ────────────────────────────────────────────────────────

export async function pushToGoogleReview(
  tenantId: string,
  reviewId: string,
): Promise<PushToGoogleReviewResult> {
  const review = await db.elecReview.findFirst({
    where: { id: reviewId, tenantId },
    select: {
      id: true, customerPhone: true, customerName: true,
      reviewType: true, referenceId: true, productId: true,
    },
  })
  if (!review) throw new Error(`Review ${reviewId} not found`)
  if (!review.customerPhone) {
    throw new Error(`Review ${reviewId} has no customerPhone to send the link to`)
  }

  // Build a Google review URL. Phase 2 just generates a search query for the
  // tenant's store name (a real Google Business Profile link would come from
  // the tenant's onboarding — wired in Phase 3 via AssetConsumerAuth).
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  })
  const storeName = tenant?.name ?? "this store"
  const query = encodeURIComponent(`${storeName} reviews google`)
  const googleReviewUrl = `${GOOGLE_REVIEW_BASE}${query}`

  // Send the WhatsApp message asking the customer to leave a Google review.
  let sent = false
  let sendError: string | null = null
  const customerName = review.customerName ? ` ${review.customerName}` : ""
  const message = `Hi${customerName}, thanks for your feedback! Could you spare 30 seconds to leave us a Google review? It really helps other shoppers find us.\n\n${googleReviewUrl}`

  try {
    const res = await sendMessage(review.customerPhone, message)
    if (res?.success) {
      sent = true
    } else {
      sendError = res?.error ?? "send failed"
    }
  } catch (err: any) {
    sendError = err?.message ?? String(err)
  }

  // Record the URL on the review row (we do this regardless of send success so
  // the dashboard can display the link + owner can re-send).
  await db.elecReview.update({
    where: { id: reviewId },
    data: {
      googleReviewUrl,
      googleReviewSubmittedAt: sent ? new Date() : null,
    },
  })

  return {
    reviewId,
    customerPhone: review.customerPhone,
    googleReviewUrl,
    sent,
    sendError,
  }
}
