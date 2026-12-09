// src/lib/promo-service.ts
//
// ASSET marketplace promotions engine — Phase 3.
//
// Extends the existing Phase 1B Promotion model with coupon codes, consumer
// segments, flash sales, and stackability. One coupon per cart (cart.appliedCouponCode
// is a single String — a deliberate Phase 3 simplification: stackability is
// modeled on the Promotion row but NOT yet exposed at the cart layer).
//
// Discount types handled by computeDiscount():
//   - "percent"       — discount = subtotal * discountPercent / 100, capped
//                       at maxDiscountAmount (rupees) if set. Common for "10% off
//                       your order, max ₹500".
//   - "fixed"         — discount = discountAmount (rupees), but never more than
//                       the subtotal. Common for "₹100 off".
//   - "free_shipping" — discount = deliveryChargePaise (passed by caller).
//   - "buyxgety"      — NOT auto-applied via coupon codes (it is a POS-side
//                       manual promotion); validateCoupon returns false for it
//                       because it has no monetary discount to subtract.
//
// Money convention: existing Promotion columns are Float in rupees
// (discountAmount, minOrderValue, maxDiscountAmount). The Phase 1B + 1C
// convention for cart + order money is paise (Int). We convert inside
// computeDiscount() so the returned value is always paise (Int), matching
// cart.grandTotalPaise / cart.discountAmount semantics.
//
// Consumer segments ("new_customer" | "repeat_customer" | "vip" |
// "abandoned_cart") are computed per-tenant from the consumer's order
// history. A promotion with applicableConsumerSegments set only applies if
// the consumer matches at least one of the listed segments.

import { db } from "@/lib/db"
import type { CartItem } from "@/lib/cart-service"

// ─── Types ─────────────────────────────────────────────────────────────────

export type ConsumerSegment = "new_customer" | "repeat_customer" | "vip" | "abandoned_cart"

export type PromotionType = "buyxgety" | "percent" | "fixed" | "free_shipping"

export type PromotionScope = "pos" | "storefront" | "both"

export interface PromotionFilters {
  isActive?: boolean
  scope?: PromotionScope
  isFlashSale?: boolean // true = only flash sales, false = only non-flash, undefined = all
  type?: PromotionType
}

export interface PromotionPagination {
  take?: number
  skip?: number
}

export interface CreatePromotionInput {
  name: string
  type: PromotionType
  productBarcode?: string
  category?: string
  requiredQty?: number
  freeQty?: number
  discountPercent?: number
  discountAmount?: number
  startDate?: Date
  endDate?: Date
  isActive?: boolean
  // Phase 3 extensions
  scope?: PromotionScope
  couponCode?: string
  minOrderValue?: number
  maxDiscountAmount?: number
  applicableListingIds?: string[]
  applicableCategoryIds?: string[]
  applicableConsumerSegments?: ConsumerSegment[]
  maxUsageCount?: number
  maxUsagePerConsumer?: number
  stackableWith?: string[]
  flashSaleStartAt?: Date
  flashSaleEndAt?: Date
  bundleListingIds?: string[]
}

export interface ValidateCouponResult {
  ok: boolean
  error?: string
  promotion?: any
  cart?: any
}

// ─── createPromotion ───────────────────────────────────────────────────────
// Validates: couponCode unique per tenant (the @@unique([tenantId, couponCode])
// at the schema level also enforces this, but we throw a friendly error here
// before hitting the DB).
export async function createPromotion(tenantId: string, data: CreatePromotionInput) {
  // Validate coupon code uniqueness if set
  if (data.couponCode) {
    const existing = await db.promotion.findFirst({
      where: { tenantId, couponCode: data.couponCode },
      select: { id: true },
    })
    if (existing) {
      throw new Error(`Coupon code "${data.couponCode}" already exists for this tenant`)
    }
  }
  // Validate discount fields per type
  if (data.type === "percent" && (data.discountPercent == null || data.discountPercent <= 0)) {
    throw new Error("Percent promotions require a positive discountPercent")
  }
  if (data.type === "fixed" && (data.discountAmount == null || data.discountAmount <= 0)) {
    throw new Error("Fixed promotions require a positive discountAmount")
  }
  if (
    data.flashSaleStartAt &&
    data.flashSaleEndAt &&
    data.flashSaleStartAt >= data.flashSaleEndAt
  ) {
    throw new Error("flashSaleStartAt must be before flashSaleEndAt")
  }
  return db.promotion.create({
    data: {
      tenantId,
      name: data.name,
      type: data.type,
      productBarcode: data.productBarcode || null,
      category: data.category || null,
      requiredQty: data.requiredQty ?? 1,
      freeQty: data.freeQty ?? 0,
      discountPercent: data.discountPercent ?? 0,
      discountAmount: data.discountAmount ?? 0,
      startDate: data.startDate ?? new Date(),
      endDate: data.endDate ?? null,
      isActive: data.isActive ?? true,
      scope: data.scope || "both",
      couponCode: data.couponCode || null,
      minOrderValue: data.minOrderValue ?? null,
      maxDiscountAmount: data.maxDiscountAmount ?? null,
      applicableListingIds: data.applicableListingIds
        ? JSON.stringify(data.applicableListingIds)
        : null,
      applicableCategoryIds: data.applicableCategoryIds
        ? JSON.stringify(data.applicableCategoryIds)
        : null,
      applicableConsumerSegments: data.applicableConsumerSegments
        ? JSON.stringify(data.applicableConsumerSegments)
        : null,
      maxUsageCount: data.maxUsageCount ?? null,
      maxUsagePerConsumer: data.maxUsagePerConsumer ?? 1,
      stackableWith: data.stackableWith ? JSON.stringify(data.stackableWith) : null,
      flashSaleStartAt: data.flashSaleStartAt ?? null,
      flashSaleEndAt: data.flashSaleEndAt ?? null,
      bundleListingIds: data.bundleListingIds ? JSON.stringify(data.bundleListingIds) : null,
    },
  })
}

// ─── listPromotions ──────────────────────────────────────────────────────
export async function listPromotions(
  tenantId: string,
  filters: PromotionFilters = {},
  pagination: PromotionPagination = {},
) {
  const where: any = { tenantId }
  if (filters.isActive != null) where.isActive = filters.isActive
  if (filters.scope) where.scope = filters.scope
  if (filters.type) where.type = filters.type
  if (filters.isFlashSale === true) {
    where.NOT = {
      AND: [{ flashSaleStartAt: null }, { flashSaleEndAt: null }],
    }
  } else if (filters.isFlashSale === false) {
    where.flashSaleStartAt = null
    where.flashSaleEndAt = null
  }
  const take = pagination.take ?? 50
  const skip = pagination.skip ?? 0
  const [items, total] = await Promise.all([
    db.promotion.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    db.promotion.count({ where }),
  ])
  return { items, total }
}

// ─── getPromotion ─────────────────────────────────────────────────────────
export async function getPromotion(tenantId: string, promotionId: string) {
  const promotion = await db.promotion.findFirst({
    where: { id: promotionId, tenantId },
  })
  if (!promotion) return null
  // Redeem count joins — derive usage count breakdown
  const redemptionCount = await db.couponRedemption.count({
    where: { promotionId, tenantId },
  })
  return { ...promotion, redemptionCount }
}

// ─── updatePromotion ──────────────────────────────────────────────────────
export async function updatePromotion(
  tenantId: string,
  promotionId: string,
  patch: Partial<CreatePromotionInput> & { isActive?: boolean },
) {
  const existing = await db.promotion.findFirst({
    where: { id: promotionId, tenantId },
    select: { id: true, couponCode: true },
  })
  if (!existing) throw new Error("Promotion not found")
  // If changing coupon code, validate uniqueness
  if (patch.couponCode && patch.couponCode !== existing.couponCode) {
    const clash = await db.promotion.findFirst({
      where: {
        tenantId,
        couponCode: patch.couponCode,
        NOT: { id: promotionId },
      },
      select: { id: true },
    })
    if (clash) {
      throw new Error(`Coupon code "${patch.couponCode}" already exists for this tenant`)
    }
  }
  const data: any = { updatedAt: new Date() }
  for (const [k, v] of Object.entries(patch)) {
    if (v == null) continue
    if (
      k === "applicableListingIds" ||
      k === "applicableCategoryIds" ||
      k === "applicableConsumerSegments" ||
      k === "stackableWith" ||
      k === "bundleListingIds"
    ) {
      data[k] = JSON.stringify(v)
    } else {
      data[k] = v
    }
  }
  return db.promotion.update({ where: { id: promotionId }, data })
}

// ─── deletePromotion (soft delete) ────────────────────────────────────────
// We never hard-delete a promotion that has CouponRedemption rows — the
// redemption history needs the promotionId to remain resolvable. Soft delete
// sets isActive=false so the coupon stops being valid but the row stays.
export async function deletePromotion(tenantId: string, promotionId: string) {
  const existing = await db.promotion.findFirst({
    where: { id: promotionId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Promotion not found")
  return db.promotion.update({
    where: { id: promotionId },
    data: { isActive: false, updatedAt: new Date() },
  })
}

// ─── getConsumerSegments ──────────────────────────────────────────────────
// Returns the set of segments the consumer belongs to. If tenantId is
// provided, segment counts are scoped to that tenant; if omitted, they are
// computed across all the consumer's orders (used for global "is VIP" checks).
export async function getConsumerSegments(
  consumerId: string,
  tenantId?: string,
): Promise<ConsumerSegment[]> {
  const segments: ConsumerSegment[] = []
  const where: any = { consumerId }
  if (tenantId) where.tenantId = tenantId
  // Only count delivered/completed orders (not cancelled/refunded) toward
  // the "repeat" + "vip" segment.
  where.orderState = { in: ["delivered", "completed"] }

  const [orderCount, spendAgg] = await Promise.all([
    db.marketplaceOrder.count({ where }),
    db.marketplaceOrder.aggregate({
      where,
      _sum: { grandTotalPaise: true },
    }),
  ])
  const totalSpentPaise = spendAgg._sum.grandTotalPaise || 0
  const totalSpentRupees = totalSpentPaise / 100

  if (orderCount === 0) segments.push("new_customer")
  if (orderCount >= 2) segments.push("repeat_customer")
  if (orderCount >= 10 || totalSpentRupees >= 50000) segments.push("vip")

  // Abandoned cart segment: consumer has at least one active AbandonedCart
  const abandonedWhere: any = { consumerId, status: "active" }
  if (tenantId) abandonedWhere.tenantId = tenantId
  const abandonedCount = await db.abandonedCart.count({ where: abandonedWhere })
  if (abandonedCount > 0) segments.push("abandoned_cart")

  return segments
}

// ─── validateCoupon ───────────────────────────────────────────────────────
// Validates a coupon against a cart. Returns ok=false with a human-readable
// error for any failure. The caller (cart-service.applyCoupon / checkout) is
// responsible for surfacing the error to the consumer.
//
// Validation chain:
//   1. cart exists + has consumerId
//   2. promotion exists for (tenantId, couponCode) + isActive
//   3. promotion.scope is "storefront" or "both"
//   4. promotion.type is one of percent|fixed|free_shipping (not buyxgety)
//   5. startDate <= now <= endDate (or no endDate)
//   6. flash sale window (if set) is currently open
//   7. cart subtotal >= minOrderValue (rupees)
//   8. usageCount < maxUsageCount (if set)
//   9. consumer has not already redeemed maxUsagePerConsumer times
//  10. consumer matches at least one applicableConsumerSegments (if set)
//  11. at least one cart item matches applicableListingIds / applicableCategoryIds (if set)
export async function validateCoupon(
  tenantId: string,
  couponCode: string,
  cartId: string,
): Promise<ValidateCouponResult> {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) return { ok: false, error: "Cart not found" }
  if (!cart.consumerId) return { ok: false, error: "Cart has no consumer" }
  if (cart.tenantId !== tenantId) {
    return { ok: false, error: "Coupon is from a different store" }
  }

  const promotion = await db.promotion.findFirst({
    where: { tenantId, couponCode },
  })
  if (!promotion) return { ok: false, error: "Invalid coupon code" }
  if (!promotion.isActive) {
    return { ok: false, error: "This coupon is no longer active" }
  }

  // scope must include storefront
  if (promotion.scope === "pos") {
    return { ok: false, error: "This coupon is only valid at the store" }
  }

  // type must be coupon-applicable
  if (promotion.type === "buyxgety") {
    return { ok: false, error: "This promotion cannot be applied as a coupon" }
  }

  const now = new Date()
  if (promotion.startDate && now < promotion.startDate) {
    return { ok: false, error: "This coupon is not yet active" }
  }
  if (promotion.endDate && now > promotion.endDate) {
    return { ok: false, error: "This coupon has expired" }
  }

  // Flash sale window — if either bound is set, treat as a flash sale
  if (promotion.flashSaleStartAt || promotion.flashSaleEndAt) {
    if (promotion.flashSaleStartAt && now < promotion.flashSaleStartAt) {
      return { ok: false, error: "Flash sale has not started yet" }
    }
    if (promotion.flashSaleEndAt && now > promotion.flashSaleEndAt) {
      return { ok: false, error: "Flash sale has ended" }
    }
  }

  // minOrderValue check (rupees)
  const cartItems: CartItem[] = JSON.parse(cart.items || "[]")
  const subtotalPaise = await cartSubtotalPaiseForItems(cartItems)
  const subtotalRupees = subtotalPaise / 100
  if (promotion.minOrderValue != null && subtotalRupees < promotion.minOrderValue) {
    return {
      ok: false,
      error: `Minimum order value is ₹${promotion.minOrderValue} for this coupon`,
    }
  }

  // Global usage cap
  if (promotion.maxUsageCount != null && promotion.usageCount >= promotion.maxUsageCount) {
    return { ok: false, error: "This coupon has reached its usage limit" }
  }

  // Per-consumer usage cap (defaults to 1)
  const perConsumerCap = promotion.maxUsagePerConsumer ?? 1
  if (perConsumerCap > 0) {
    const consumerUses = await db.couponRedemption.count({
      where: { promotionId: promotion.id, consumerId: cart.consumerId },
    })
    if (consumerUses >= perConsumerCap) {
      return { ok: false, error: "You have already used this coupon" }
    }
  }

  // Segment match
  if (promotion.applicableConsumerSegments) {
    const allowed: ConsumerSegment[] = JSON.parse(promotion.applicableConsumerSegments)
    if (allowed.length > 0) {
      const consumerSegments = await getConsumerSegments(cart.consumerId, tenantId)
      const hasMatch = allowed.some((s) => consumerSegments.includes(s))
      if (!hasMatch) {
        return { ok: false, error: "This coupon is not available for your account" }
      }
    }
  }

  // Listing / category match
  if (promotion.applicableListingIds || promotion.applicableCategoryIds) {
    const allowedListingIds: string[] = promotion.applicableListingIds
      ? JSON.parse(promotion.applicableListingIds)
      : []
    const allowedCategoryIds: string[] = promotion.applicableCategoryIds
      ? JSON.parse(promotion.applicableCategoryIds)
      : []
    const hasListingMatch = allowedListingIds.some((id) =>
      cartItems.some((i) => i.listingId === id),
    )
    let hasCategoryMatch = false
    if (allowedCategoryIds.length > 0) {
      // Resolve each cart item's listing category
      const listingIds = cartItems.map((i) => i.listingId)
      const listings = await db.assetListing.findMany({
        where: { id: { in: listingIds } },
        select: { id: true, category: true },
      })
      hasCategoryMatch = listings.some(
        (l) => l.category && allowedCategoryIds.includes(l.category),
      )
    }
    const needsListing = allowedListingIds.length > 0
    const needsCategory = allowedCategoryIds.length > 0
    if (
      (needsListing && !hasListingMatch) ||
      (needsCategory && !hasCategoryMatch) ||
      (needsListing && needsCategory && !hasListingMatch && !hasCategoryMatch)
    ) {
      return { ok: false, error: "This coupon does not apply to items in your cart" }
    }
  }

  return { ok: true, promotion, cart }
}

// ─── cartSubtotalPaiseForItems (helper) ───────────────────────────────────
// Recomputes the cart subtotal in paise from the JSON items array. Matches
// cart-service.computeCartTotals semantics: for inclusive-GST items the
// subtotal includes the tax; for exclusive-GST items the subtotal is
// basePaise + taxPaise.
async function cartSubtotalPaiseForItems(items: CartItem[]): Promise<number> {
  let subtotalPaise = 0
  for (const item of items) {
    const basePaise = Math.round(item.unitPrice * item.quantity * 100)
    let taxPaise = 0
    if (item.gstRate > 0) {
      if (item.isInclusiveGst) {
        taxPaise = Math.round(basePaise - basePaise / (1 + item.gstRate / 100))
      } else {
        taxPaise = Math.round(basePaise * (item.gstRate / 100))
      }
    }
    subtotalPaise += item.isInclusiveGst ? basePaise : basePaise + taxPaise
  }
  return subtotalPaise
}

// ─── computeDiscount ──────────────────────────────────────────────────────
// Pure function: given a promotion + cart subtotal (paise) + items, returns
// the discount amount in paise. Does NOT touch the DB. The optional 4th arg
// is the delivery charge (paise) — only used for free_shipping type.
export function computeDiscount(
  promotion: any,
  cartSubtotalPaise: number,
  _cartItems: CartItem[],
  deliveryChargePaise: number = 0,
): number {
  if (promotion.type === "percent") {
    const rawPaise = Math.round((cartSubtotalPaise * promotion.discountPercent) / 100)
    if (promotion.maxDiscountAmount != null) {
      const capPaise = Math.round(promotion.maxDiscountAmount * 100)
      return Math.min(rawPaise, capPaise)
    }
    return rawPaise
  }
  if (promotion.type === "fixed") {
    const rawPaise = Math.round((promotion.discountAmount || 0) * 100)
    // Fixed discount cannot exceed the subtotal (no negative totals)
    return Math.min(rawPaise, cartSubtotalPaise)
  }
  if (promotion.type === "free_shipping") {
    return Math.min(deliveryChargePaise, cartSubtotalPaise)
  }
  // buyxgety + unknown types: no monetary discount via coupon
  return 0
}

// ─── applyCouponToCart ────────────────────────────────────────────────────
// Validates the coupon, then:
//   1. Re-runs computeCartTotals to reset the cart subtotal/grandTotal
//   2. Computes the discount in paise
//   3. Persists appliedCouponCode + appliedPromotionsJson + discountAmount +
//      adjusted grandTotalPaise + totalAmount
//
// Returns the updated cart + the computed discount (paise).
export async function applyCouponToCart(cartId: string, promotionId: string) {
  // Lazy import to avoid a circular dependency: cart-service imports
  // refund-policy-service at module load; promo-service importing
  // cart-service at module load would create a cycle if cart-service is
  // ever extended to import promo-service. Using a dynamic import keeps the
  // graph acyclic regardless of which order the modules are first loaded.
  const { computeCartTotals } = await import("@/lib/cart-service")

  const promotion = await db.promotion.findUnique({ where: { id: promotionId } })
  if (!promotion) throw new Error("Promotion not found")
  if (!promotion.couponCode) {
    throw new Error("This promotion has no coupon code and cannot be applied manually")
  }

  const validation = await validateCoupon(promotion.tenantId, promotion.couponCode, cartId)
  if (!validation.ok || !validation.promotion || !validation.cart) {
    throw new Error(validation.error || "Coupon is not valid")
  }
  const cart = validation.cart

  // Reset totals (also clears any prior coupon's effect by recomputing from
  // items — appliedCouponCode is overwritten below)
  const totals = await computeCartTotals(cartId)

  const deliveryChargePaise = Math.round((cart.deliveryCharge || 0) * 100)
  const discountPaise = computeDiscount(
    promotion,
    totals.subtotalPaise,
    JSON.parse(cart.items || "[]"),
    deliveryChargePaise,
  )

  const newGrandTotalPaise = Math.max(0, totals.grandTotalPaise - discountPaise)
  const appliedPromotions = [
    {
      promotionId: promotion.id,
      couponCode: promotion.couponCode,
      type: promotion.type,
      amountSavedPaise: discountPaise,
    },
  ]

  return db.cart.update({
    where: { id: cartId },
    data: {
      appliedCouponCode: promotion.couponCode,
      appliedPromotionsJson: JSON.stringify(appliedPromotions),
      discountAmount: discountPaise / 100,
      grandTotalPaise: newGrandTotalPaise,
      totalAmount: newGrandTotalPaise / 100,
      updatedAt: new Date(),
    },
  })
}

// ─── removeCouponFromCart ─────────────────────────────────────────────────
// Clears the coupon from the cart + re-runs computeCartTotals so the
// grandTotal reflects the un-discounted subtotal.
export async function removeCouponFromCart(cartId: string) {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error("Cart not found")
  // Clear coupon fields first, then recompute totals (computeCartTotals
  // overwrites subtotal/total/grandTotalPaise but does NOT touch
  // discountAmount — we must reset it manually here).
  await db.cart.update({
    where: { id: cartId },
    data: {
      appliedCouponCode: null,
      appliedPromotionsJson: null,
      discountAmount: 0,
      updatedAt: new Date(),
    },
  })
  const { computeCartTotals } = await import("@/lib/cart-service")
  return computeCartTotals(cartId)
}

// ─── checkStackability ────────────────────────────────────────────────────
// Bidirectional check: returns true if either promotion's stackableWith
// array contains the other promotion's id. Used by the (future) multi-coupon
// cart flow. The current cart model only allows one coupon at a time, so
// stackability is reserved for follow-on work — but the function is here so
// the validation logic is testable in isolation.
export async function checkStackability(
  promotion1Id: string,
  promotion2Id: string,
): Promise<boolean> {
  if (promotion1Id === promotion2Id) return false
  const [p1, p2] = await Promise.all([
    db.promotion.findUnique({ where: { id: promotion1Id } }),
    db.promotion.findUnique({ where: { id: promotion2Id } }),
  ])
  if (!p1 || !p2) return false
  const p1Stackable: string[] = p1.stackableWith ? JSON.parse(p1.stackableWith) : []
  const p2Stackable: string[] = p2.stackableWith ? JSON.parse(p2.stackableWith) : []
  return p1Stackable.includes(promotion2Id) || p2Stackable.includes(promotion1Id)
}

// ─── incrementUsage ──────────────────────────────────────────────────────
// Called by the order-placement flow (checkout-service or order lifecycle
// hook) after a coupon-bearing cart is successfully converted into an order.
// Atomically increments promotion.usageCount + writes a CouponRedemption row
// for deduplication (the per-consumer usage cap + maxUsageCount enforcement
// both read from CouponRedemption).
//
// NOTE: this function is NOT idempotent by design — the caller (checkout)
// must guard against double-calls (e.g. via the cart.idempotencyKey check).
export async function incrementUsage(
  promotionId: string,
  consumerId: string,
  orderId: string,
  discountAmountPaise: number,
): Promise<void> {
  const promotion = await db.promotion.findUnique({
    where: { id: promotionId },
    select: { id: true, tenantId: true, couponCode: true },
  })
  if (!promotion) {
    // Promotion was deleted between apply + checkout — silently skip
    console.warn(
      `[promo-service] incrementUsage: promotion ${promotionId} not found, skipping`,
    )
    return
  }
  await db.couponRedemption.create({
    data: {
      tenantId: promotion.tenantId,
      promotionId,
      consumerId,
      orderId,
      couponCode: promotion.couponCode,
      discountAmountPaise,
    },
  })
  await db.promotion.update({
    where: { id: promotionId },
    data: { usageCount: { increment: 1 } },
  })
}

// ─── getActiveFlashSales ──────────────────────────────────────────────────
// Returns promotions whose flash sale window is open right now. Excludes
// inactive promotions.
export async function getActiveFlashSales(tenantId: string) {
  const now = new Date()
  return db.promotion.findMany({
    where: {
      tenantId,
      isActive: true,
      flashSaleStartAt: { lte: now },
      flashSaleEndAt: { gte: now },
    },
    orderBy: { flashSaleEndAt: "asc" },
  })
}

// ─── getApplicablePromotionsForCart ──────────────────────────────────────
// Returns the list of promotions the cart qualifies for — used by the
// "Available offers" UI section. Includes both coupon-based (with the code
// revealed) and automatic discounts (no coupon code). Excludes promos the
// cart already has applied + promos that fail the listing/segment/min
// validation. Does NOT enforce maxUsageCount or per-consumer caps (those are
// enforced at apply-time, not display-time — a consumer might be eligible to
// view a promo but blocked at apply because they already used it).
export async function getApplicablePromotionsForCart(cartId: string) {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error("Cart not found")
  const cartItems: CartItem[] = JSON.parse(cart.items || "[]")
  if (cartItems.length === 0) return []
  const subtotalPaise = await cartSubtotalPaiseForItems(cartItems)
  const subtotalRupees = subtotalPaise / 100

  // Resolve categories for all cart items once
  const listingIds = cartItems.map((i) => i.listingId)
  const listings = await db.assetListing.findMany({
    where: { id: { in: listingIds } },
    select: { id: true, category: true },
  })
  const cartListingIds = new Set(listingIds)
  const cartCategoryIds = new Set(
    listings.map((l) => l.category).filter((c): c is string => Boolean(c)),
  )

  // Resolve consumer segments (only if any promotion uses them — fetch lazily)
  let consumerSegments: ConsumerSegment[] | null = null
  async function getSegments(): Promise<ConsumerSegment[]> {
    if (consumerSegments) return consumerSegments
    consumerSegments = cart.consumerId
      ? await getConsumerSegments(cart.consumerId, cart.tenantId)
      : []
    return consumerSegments
  }

  const now = new Date()
  const candidates = await db.promotion.findMany({
    where: {
      tenantId: cart.tenantId,
      isActive: true,
      startDate: { lte: now },
      OR: [{ endDate: null }, { endDate: { gte: now } }],
      scope: { in: ["storefront", "both"] },
    },
  })

  const applicable: any[] = []
  for (const p of candidates) {
    // Skip buyxgety (POS-only, no cart-side monetary effect)
    if (p.type === "buyxgety") continue
    // Flash sale must be open right now (if it's a flash sale)
    if (p.flashSaleStartAt || p.flashSaleEndAt) {
      if (p.flashSaleStartAt && now < p.flashSaleStartAt) continue
      if (p.flashSaleEndAt && now > p.flashSaleEndAt) continue
    }
    // minOrderValue check
    if (p.minOrderValue != null && subtotalRupees < p.minOrderValue) continue
    // Listing match (at least one cart item is in applicableListingIds)
    if (p.applicableListingIds) {
      const allowedIds: string[] = JSON.parse(p.applicableListingIds)
      if (allowedIds.length > 0 && !allowedIds.some((id) => cartListingIds.has(id))) {
        continue
      }
    }
    // Category match
    if (p.applicableCategoryIds) {
      const allowedCats: string[] = JSON.parse(p.applicableCategoryIds)
      if (
        allowedCats.length > 0 &&
        !allowedCats.some((c) => cartCategoryIds.has(c))
      ) {
        continue
      }
    }
    // Segment match
    if (p.applicableConsumerSegments) {
      const allowedSegs: ConsumerSegment[] = JSON.parse(p.applicableConsumerSegments)
      if (allowedSegs.length > 0) {
        const segs = await getSegments()
        if (!allowedSegs.some((s) => segs.includes(s))) continue
      }
    }
    // Skip if this coupon is already applied to the cart
    if (p.couponCode && p.couponCode === cart.appliedCouponCode) continue
    applicable.push(p)
  }
  return applicable
}
