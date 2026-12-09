// src/lib/cart-service.ts
//
// ASSET marketplace cart service — Phase 1B.
//
// Carts are per-consumer + per-storefront. One active draft cart per consumer
// (if the consumer adds an item from a different storefront, the previous
// draft cart is marked "expired" and a new one is created — this keeps the
// Phase 1B model simple: one active cart per consumer).
//
// Stock reservation model:
//   - addItemToCart: validates + decrements InventoryItem.quantityInStock +
//     increments InventoryItem.reservedStock (so the merchant sees the
//     reservation live in their dashboard). The AssetListing.quantityInStock
//     is NOT touched here — it is re-synced from InventoryItem by the existing
//     msme-erp/asset-listing-service sync job. Listings without a linked
//     InventoryItem (sourceType !== "inventory_item") have no stock
//     decrement (we trust listing.quantityInStock as a soft cap).
//   - updateItemQty/removeItemFromCart/clearCart/releaseStock: restore the
//     reserved stock (increment quantityInStock, decrement reservedStock).
//   - reserveStock(cartId) at checkout time: just flips Cart.status to
//     "confirmed" — the reservation already happened at add-time. This is a
//     no-op for inventory, but the status flip is the trigger that locks the
//     cart from further mutation by the consumer.
//
// Tax computation:
//   - For each line, gstRate (%) + isInclusiveGst (bool) come from the listing
//     snapshot stored on the cart item.
//   - Inclusive GST (kirana default): the unit price already includes GST;
//     we extract the tax component for display = basePrice - basePrice/(1+rate).
//   - Exclusive GST (electronics default): the unit price is pre-tax; the
//     customer pays basePrice + tax; tax = basePrice * rate.
//   - subtotalPaise = sum of customer-facing line totals (post-tax for both
//     inclusive and exclusive). grandTotal = subtotal + delivery + platformFee.
//
// Platform fee per plan tier (all in paise):
//   - student: 0
//   - starter / growth: 0.5% of subtotal + ₹1 (100 paise)
//   - professional: 0.4% of subtotal + ₹1
//   - business: 0.3% of subtotal + ₹1
//
// The computeCartTotals() helper PERSISTS the computed totals back to the cart
// row (subtotal, taxAmount, totalAmount, grandTotalPaise, platformFeePaise,
// gstBreakupJson) so checkout-service can read them in one shot rather than
// recomputing. It also returns the totals for direct use.

import { db } from "@/lib/db"
import {
  getEffectivePolicyForListing,
  snapshotPolicy,
} from "@/lib/refund-policy-service"
// Phase 3: coupon engine lives in promo-service. We import it statically here
// (cart-service.applyCoupon delegates to promo-service.validateCoupon +
// applyCouponToCart). promo-service dynamically imports cart-service inside
// its applyCouponToCart / removeCouponFromCart function bodies, so the cycle
// is broken at module-load time (both files load fine; the cart-service
// reference inside promo-service is only resolved when those functions are
// actually called).
import {
  validateCoupon,
  applyCouponToCart,
  removeCouponFromCart,
} from "@/lib/promo-service"

// ─── Cart item shape (stored as JSON in Cart.items) ────────────────────────
export interface CartItem {
  listingId: string
  variantId?: string
  variantName?: string
  title: string
  image?: string
  quantity: number
  unitPrice: number // selling price in rupees (with variant delta applied)
  lineTotal: number // quantity * unitPrice (rupees)
  gstRate: number // %
  isInclusiveGst: boolean
  hsn?: string
  refundPolicyId?: string
  refundPolicySnapshot?: any
  sourceType?: string // manual|inventory_item|rest_menu_item|med_drug|elec_product|...
  sourceId?: string // InventoryItem id if sourceType = inventory_item
  stockUnit?: string // unitOfMeasure for inventory decrement
}

export interface CartTotals {
  subtotalPaise: number
  gstBreakup: { cgst: number; sgst: number; igst: number; totalTax: number }
  deliveryChargePaise: number
  platformFeePaise: number
  platformFeeRate: number
  platformFeeFlatPaise: number
  grandTotalPaise: number
}

// Plan-tier → platform fee config.
// rate is a fraction of subtotalPaise. flatPaise is added on top.
const PLATFORM_FEE_CONFIG: Record<string, { rate: number; flatPaise: number }> = {
  student: { rate: 0, flatPaise: 0 },
  starter: { rate: 0.005, flatPaise: 100 },
  growth: { rate: 0.005, flatPaise: 100 },
  professional: { rate: 0.004, flatPaise: 100 },
  business: { rate: 0.003, flatPaise: 100 },
}

// ─── Create a new (empty) draft cart for a consumer on a storefront ────────
export async function createCart(consumerId: string, storefrontId: string) {
  const storefront = await db.assetStorefront.findUnique({
    where: { id: storefrontId },
    select: { tenantId: true },
  })
  if (!storefront) throw new Error("Storefront not found")
  // Mark any existing draft cart for this consumer as expired so we keep
  // the invariant "one active draft cart per consumer".
  await db.cart.updateMany({
    where: { consumerId, status: "draft" },
    data: { status: "expired" },
  })
  return db.cart.create({
    data: {
      tenantId: storefront.tenantId,
      storefrontId,
      consumerId,
      items: "[]",
      status: "draft",
    },
  })
}

// ─── Get the active draft cart for a consumer ─────────────────────────────
export async function getCart(consumerId: string) {
  return db.cart.findFirst({
    where: { consumerId, status: "draft" },
    orderBy: { createdAt: "desc" },
  })
}

// ─── Inventory reservation helpers (private) ──────────────────────────────
async function reserveInventoryForItem(
  listing: { sourceType: string; sourceId: string | null },
  quantity: number,
): Promise<void> {
  if (listing.sourceType === "inventory_item" && listing.sourceId) {
    await db.inventoryItem.update({
      where: { id: listing.sourceId },
      data: {
        quantityInStock: { decrement: quantity },
        reservedStock: { increment: quantity },
      },
    })
  }
}

async function releaseInventoryForItem(item: CartItem): Promise<void> {
  if (item.sourceType === "inventory_item" && item.sourceId) {
    await db.inventoryItem.update({
      where: { id: item.sourceId },
      data: {
        quantityInStock: { increment: item.quantity },
        reservedStock: { decrement: item.quantity },
      },
    })
  }
}

// ─── Add an item to the cart ───────────────────────────────────────────────
export async function addItemToCart(
  consumerId: string,
  listingId: string,
  variantId?: string,
  quantity: number = 1,
) {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Quantity must be a positive number")
  }
  const listing = await db.assetListing.findUnique({ where: { id: listingId } })
  if (!listing) throw new Error("Listing not found")
  if (!listing.isPublished) throw new Error("Listing is not published")
  if (listing.minOrderQty && quantity < listing.minOrderQty) {
    throw new Error(`Minimum order quantity is ${listing.minOrderQty}`)
  }

  // Resolve variant (if any) + compute unit price
  let unitPrice = listing.sellingPrice || listing.price
  let variantName: string | undefined
  if (variantId) {
    const variants: any[] = listing.variantsJson
      ? JSON.parse(listing.variantsJson)
      : []
    const variant = variants.find(
      (v) => v.id === variantId || v.value === variantId || v.sku === variantId,
    )
    if (!variant) throw new Error("Variant not found")
    unitPrice = unitPrice + (variant.priceDelta || 0)
    variantName = variant.value || variant.name
    if (variant.stock != null && quantity > variant.stock) {
      throw new Error(`Only ${variant.stock} of this variant in stock`)
    }
  }

  // Find or create the cart — must be on the listing's storefront/tenant
  let cart = await getCart(consumerId)
  if (cart && cart.storefrontId !== listing.storefrontId) {
    // Different storefront — expire the old cart + create new one
    await db.cart.update({
      where: { id: cart.id },
      data: { status: "expired" },
    })
    cart = null
  }
  if (!cart) {
    if (!listing.storefrontId) throw new Error("Listing has no storefront")
    cart = await createCart(consumerId, listing.storefrontId)
  }

  const items: CartItem[] = JSON.parse(cart.items || "[]")
  const existingIdx = items.findIndex(
    (i) =>
      i.listingId === listingId &&
      ((i.variantId || null) === (variantId || null)),
  )
  const finalQty =
    existingIdx >= 0 ? items[existingIdx].quantity + quantity : quantity
  if (listing.maxOrderQty && finalQty > listing.maxOrderQty) {
    throw new Error(`Maximum order quantity is ${listing.maxOrderQty}`)
  }
  if (listing.quantityInStock != null && finalQty > listing.quantityInStock) {
    throw new Error(
      `Only ${listing.quantityInStock} ${listing.unitOfMeasure || "units"} in stock`,
    )
  }

  // Refund policy snapshot (effective policy for this listing at add-time)
  const policy = await getEffectivePolicyForListing(listingId)
  let refundPolicyId: string | undefined
  let refundPolicySnapshot: any = null
  if (policy) {
    refundPolicyId = policy.id
    refundPolicySnapshot = await snapshotPolicy(policy.id)
  }

  const images: string[] = listing.images ? JSON.parse(listing.images) : []
  const lineTotal = unitPrice * quantity
  const newItem: CartItem = {
    listingId,
    variantId,
    variantName,
    title: listing.title,
    image: images[0],
    quantity,
    unitPrice,
    lineTotal,
    gstRate: listing.gstRate || 0,
    isInclusiveGst: listing.isInclusiveGst,
    hsn: listing.hsnCode || undefined,
    refundPolicyId,
    refundPolicySnapshot,
    sourceType: listing.sourceType,
    sourceId: listing.sourceId || undefined,
    stockUnit: listing.unitOfMeasure || undefined,
  }

  if (existingIdx >= 0) {
    items[existingIdx].quantity = finalQty
    items[existingIdx].lineTotal = finalQty * items[existingIdx].unitPrice
  } else {
    items.push(newItem)
  }

  // Reserve stock — decrement inventory for linked items
  await reserveInventoryForItem(listing, quantity)

  return db.cart.update({
    where: { id: cart.id },
    data: { items: JSON.stringify(items), updatedAt: new Date() },
  })
}

// ─── Update item quantity (0 = remove) ────────────────────────────────────
export async function updateItemQty(
  consumerId: string,
  listingId: string,
  quantity: number,
) {
  const cart = await getCart(consumerId)
  if (!cart) throw new Error("No active cart")
  const items: CartItem[] = JSON.parse(cart.items || "[]")
  const idx = items.findIndex((i) => i.listingId === listingId)
  if (idx < 0) throw new Error("Item not in cart")

  if (quantity <= 0) {
    // Release the full reserved stock + remove the line
    await releaseInventoryForItem(items[idx])
    items.splice(idx, 1)
  } else {
    const delta = quantity - items[idx].quantity
    if (delta > 0) {
      // Adding more — validate + reserve the delta
      const listing = await db.assetListing.findUnique({
        where: { id: listingId },
      })
      if (listing && listing.quantityInStock != null && delta > listing.quantityInStock) {
        throw new Error(`Only ${listing.quantityInStock} more available`)
      }
      await reserveInventoryForItem(
        {
          sourceType: items[idx].sourceType || "manual",
          sourceId: items[idx].sourceId || null,
        },
        delta,
      )
    } else if (delta < 0) {
      // Removing some — release the absolute delta
      await releaseInventoryForItem({ ...items[idx], quantity: -delta })
    }
    items[idx].quantity = quantity
    items[idx].lineTotal = quantity * items[idx].unitPrice
  }

  return db.cart.update({
    where: { id: cart.id },
    data: { items: JSON.stringify(items), updatedAt: new Date() },
  })
}

// ─── Remove an item from the cart (releases stock) ─────────────────────────
export async function removeItemFromCart(consumerId: string, listingId: string) {
  return updateItemQty(consumerId, listingId, 0)
}

// ─── Clear all items (releases all stock) ─────────────────────────────────
export async function clearCart(consumerId: string) {
  const cart = await getCart(consumerId)
  if (!cart) return null
  const items: CartItem[] = JSON.parse(cart.items || "[]")
  for (const item of items) {
    try {
      await releaseInventoryForItem(item)
    } catch (e) {
      console.error("[cart-service] releaseInventoryForItem failed:", e)
    }
  }
  return db.cart.update({
    where: { id: cart.id },
    data: { items: "[]", status: "cancelled", updatedAt: new Date() },
  })
}

// ─── Compute + persist cart totals ─────────────────────────────────────────
export async function computeCartTotals(cartId: string): Promise<CartTotals> {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error("Cart not found")
  const items: CartItem[] = JSON.parse(cart.items || "[]")

  let subtotalPaise = 0
  let totalTaxPaise = 0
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
    subtotalPaise += item.isInclusiveGst
      ? basePaise // customer pays the inclusive price
      : basePaise + taxPaise // customer pays base + tax
    totalTaxPaise += taxPaise
  }

  // Platform fee from tenant's plan tier
  const tenant = await db.tenant.findUnique({
    where: { id: cart.tenantId },
    select: { planTier: true },
  })
  const planTier = tenant?.planTier || "growth"
  const feeConfig = PLATFORM_FEE_CONFIG[planTier] || PLATFORM_FEE_CONFIG.growth
  const platformFeePaise =
    Math.round(subtotalPaise * feeConfig.rate) + feeConfig.flatPaise

  const deliveryChargePaise = Math.round((cart.deliveryCharge || 0) * 100)
  const grandTotalPaise = subtotalPaise + deliveryChargePaise + platformFeePaise

  // All tax as IGST for Phase 1B (Phase 1C will split into CGST+SGST for
  // intra-state based on tenant.state vs delivery.state).
  const gstBreakup = {
    cgst: 0,
    sgst: 0,
    igst: totalTaxPaise,
    totalTax: totalTaxPaise,
  }

  // Persist back to the cart so checkout-service can read in one shot
  await db.cart.update({
    where: { id: cartId },
    data: {
      subtotal: subtotalPaise / 100,
      taxAmount: totalTaxPaise / 100,
      totalAmount: grandTotalPaise / 100,
      grandTotalPaise,
      platformFeePaise,
      gstBreakupJson: JSON.stringify(gstBreakup),
    },
  })

  return {
    subtotalPaise,
    gstBreakup,
    deliveryChargePaise,
    platformFeePaise,
    platformFeeRate: feeConfig.rate,
    platformFeeFlatPaise: feeConfig.flatPaise,
    grandTotalPaise,
  }
}

// ─── Validate cart for checkout ───────────────────────────────────────────
export async function validateCartForCheckout(
  cartId: string,
  deliveryMode: string,
  paymentMethod: string,
): Promise<{ valid: boolean; errors: string[] }> {
  const errors: string[] = []
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) return { valid: false, errors: ["Cart not found"] }
  if (cart.status !== "draft") {
    errors.push(`Cart is in ${cart.status} state, not draft`)
  }
  const items: CartItem[] = JSON.parse(cart.items || "[]")
  if (items.length === 0) errors.push("Cart is empty")

  // Verify each item is still published + stock available
  for (const item of items) {
    const listing = await db.assetListing.findUnique({
      where: { id: item.listingId },
    })
    if (!listing) {
      errors.push(`Listing "${item.title}" no longer exists`)
      continue
    }
    if (!listing.isPublished) {
      errors.push(`Listing "${item.title}" is no longer published`)
    }
    if (listing.quantityInStock != null && item.quantity > listing.quantityInStock) {
      errors.push(`Insufficient stock for "${item.title}"`)
    }
    if (listing.fulfillmentModesJson) {
      try {
        const modes = JSON.parse(listing.fulfillmentModesJson)
        if (Array.isArray(modes) && modes.length > 0 && !modes.includes(deliveryMode)) {
          errors.push(`"${item.title}" does not support ${deliveryMode}`)
        }
      } catch {
        // ignore parse error
      }
    }
  }

  // Delivery address required for any non-click_collect mode
  if (deliveryMode !== "click_collect" && !cart.deliveryAddressJson) {
    errors.push("Delivery address required for the selected delivery mode")
  }

  // Payment method allow-list
  if (!["upi", "card", "netbanking", "cod", "wallet"].includes(paymentMethod)) {
    errors.push("Invalid payment method")
  }

  return { valid: errors.length === 0, errors }
}

// ─── Reserve stock (flip cart to confirmed) ───────────────────────────────
// Stock was already reserved at add-time. This call just locks the cart from
// further mutation by flipping status to "confirmed".
export async function reserveStock(cartId: string) {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error("Cart not found")
  return db.cart.update({
    where: { id: cartId },
    data: { status: "confirmed" },
  })
}

// ─── Release all reserved stock (cancel cart) ─────────────────────────────
export async function releaseStock(cartId: string) {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error("Cart not found")
  const items: CartItem[] = JSON.parse(cart.items || "[]")
  for (const item of items) {
    try {
      await releaseInventoryForItem(item)
    } catch (e) {
      console.error("[cart-service] releaseInventoryForItem failed:", e)
    }
  }
  return db.cart.update({
    where: { id: cartId },
    data: { status: "cancelled" },
  })
}

// ─── Coupon (Phase 3: wired to promo-service) ───────────────────────────────
// Phase 3 replaces the Phase 1B stub with a real implementation that delegates
// to promo-service.validateCoupon + applyCouponToCart. The contract is
// preserved (consumerId + couponCode in, ok/error out) so existing callers
// keep working.
export async function applyCoupon(consumerId: string, couponCode: string) {
  const cart = await getCart(consumerId)
  if (!cart) {
    return {
      ok: false,
      error: "No active cart to apply the coupon to",
      couponCode,
    }
  }
  const validation = await validateCoupon(cart.tenantId, couponCode, cart.id)
  if (!validation.ok || !validation.promotion) {
    return { ok: false, error: validation.error, couponCode }
  }
  try {
    const updatedCart = await applyCouponToCart(cart.id, validation.promotion.id)
    return {
      ok: true,
      couponCode,
      cartId: updatedCart.id,
      discountAmount: updatedCart.discountAmount,
      grandTotalPaise: updatedCart.grandTotalPaise,
    }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Failed to apply coupon",
      couponCode,
    }
  }
}

export async function removeCoupon(consumerId: string) {
  const cart = await getCart(consumerId)
  if (!cart) return null
  return removeCouponFromCart(cart.id)
}
