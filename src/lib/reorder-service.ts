// src/lib/reorder-service.ts
//
// ASSET marketplace reorder service — Phase 3.
//
// Lets a consumer re-purchase a past delivered order in one tap. The reorder
// flow:
//   1. canReorder()  — pre-check: are ALL items from the past order still
//                      published + in stock? Returns {canReorder, unavailableItems}.
//                      The consumer app uses this to either enable the
//                      "Reorder" CTA (green) or surface a partial-reorder
//                      warning with the unavailable items.
//   2. reorder()     — creates a fresh draft cart on the same storefront +
//                      calls cart-service.addItemToCart for each item. Returns
//                      the new cartId. Already-reserved stock from the past
//                      order is NOT touched (it was released when the past
//                      cart was confirmed→checked_out → cancelled).
//   3. getReorderSuggestions() — list past delivered orders with their items
//                      still in stock, for the "Buy it again" carousel.
//
// Money: all values are in paise (Int) where mentioned, rupees (Float) for
// AssetListing.price/sellingPrice compatibility. The reorder service does
// not recompute totals — that is done by cart-service.computeCartTotals
// inside addItemToCart.

import { db } from "@/lib/db"
import { addItemToCart } from "@/lib/cart-service"

// ─── Types ─────────────────────────────────────────────────────────────────

export interface ReorderItemCheck {
  listingId: string
  title: string
  variantId?: string
  variantName?: string
  quantity: number
  available: boolean
  reason?: string // "unpublished" | "out_of_stock" | "listing_deleted"
}

export interface CanReorderResult {
  canReorder: boolean
  unavailableItems: ReorderItemCheck[]
  storefrontId: string
  tenantId: string
}

export interface ReorderPagination {
  take?: number
  skip?: number
}

// ─── parseItemsSnapshot (helper) ─────────────────────────────────────────
// Safe JSON.parse for the items snapshot stored on MarketplaceOrder. The
// snapshot is an array of {listingId, title, image, variantId, variantName,
// quantity, unitPrice, lineTotal, hsn, gstRate, refundPolicyId,
// refundPolicySnapshot} — only the subset we care about here is typed.
interface OrderItemSnapshot {
  listingId: string
  title: string
  variantId?: string
  variantName?: string
  quantity: number
  unitPrice: number
}

function parseItemsSnapshot(json: string | null | undefined): OrderItemSnapshot[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? (parsed as OrderItemSnapshot[]) : []
  } catch {
    return []
  }
}

// ─── canReorder ──────────────────────────────────────────────────────────
// Pre-check used by the consumer app to decide whether to show the
// "Reorder" CTA + which items to skip. Does NOT mutate any state.
export async function canReorder(
  orderId: string,
  consumerId: string,
): Promise<CanReorderResult> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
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
  if (order.consumerId !== consumerId) {
    throw new Error("You can only reorder your own orders")
  }
  if (!["delivered", "completed"].includes(order.orderState)) {
    throw new Error("You can only reorder delivered orders")
  }
  const items = parseItemsSnapshot(order.itemsSnapshotJson)
  if (items.length === 0) {
    return {
      canReorder: false,
      unavailableItems: [],
      storefrontId: order.storefrontId,
      tenantId: order.tenantId,
    }
  }
  // Resolve all listings in one query
  const listingIds = items.map((i) => i.listingId)
  const listings = await db.assetListing.findMany({
    where: { id: { in: listingIds } },
    select: { id: true, isPublished: true, quantityInStock: true, title: true },
  })
  const listingMap = new Map(listings.map((l) => [l.id, l]))

  const unavailableItems: ReorderItemCheck[] = []
  for (const item of items) {
    const listing = listingMap.get(item.listingId)
    if (!listing) {
      unavailableItems.push({
        listingId: item.listingId,
        title: item.title,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        available: false,
        reason: "listing_deleted",
      })
      continue
    }
    if (!listing.isPublished) {
      unavailableItems.push({
        listingId: item.listingId,
        title: listing.title || item.title,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        available: false,
        reason: "unpublished",
      })
      continue
    }
    // quantityInStock null = unlimited; otherwise compare against requested qty
    if (
      listing.quantityInStock != null &&
      item.quantity > listing.quantityInStock
    ) {
      unavailableItems.push({
        listingId: item.listingId,
        title: listing.title || item.title,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        available: false,
        reason: "out_of_stock",
      })
    }
  }

  return {
    canReorder: unavailableItems.length === 0,
    unavailableItems,
    storefrontId: order.storefrontId,
    tenantId: order.tenantId,
  }
}

// ─── reorder ─────────────────────────────────────────────────────────────
// Creates a fresh draft cart on the same storefront and re-adds each
// available item. The new cart will replace any existing draft cart for the
// consumer (cart-service.addItemToCart creates a new cart when the storefront
// differs from the existing draft — so if the consumer has a draft cart for
// a DIFFERENT storefront, the old one is expired + a new one created; if
// the same storefront, items are appended to the existing draft).
//
// Returns { cartId, addedItems, skippedItems } — the consumer app can show
// "Added 3 of 4 items; 'Soap' was out of stock" toast on success.
export async function reorder(
  orderId: string,
  consumerId: string,
): Promise<{
  cartId: string
  addedItems: { listingId: string; title: string; quantity: number }[]
  skippedItems: ReorderItemCheck[]
}> {
  const check = await canReorder(orderId, consumerId)
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { itemsSnapshotJson: true },
  })
  if (!order) throw new Error("Order not found")
  const items = parseItemsSnapshot(order.itemsSnapshotJson)
  const unavailableSet = new Set(
    check.unavailableItems.map((u) => `${u.listingId}:${u.variantId || ""}`),
  )
  const toAdd = items.filter(
    (i) => !unavailableSet.has(`${i.listingId}:${i.variantId || ""}`),
  )

  if (toAdd.length === 0) {
    throw new Error("None of the items from this order are available to reorder")
  }

  // Create the cart by adding the first item (addItemToCart auto-creates a
  // draft cart if none exists for this storefront). Subsequent items are
  // appended to the same cart.
  let cartId: string | null = null
  const addedItems: { listingId: string; title: string; quantity: number }[] = []
  for (const item of toAdd) {
    try {
      const updatedCart = await addItemToCart(
        consumerId,
        item.listingId,
        item.variantId,
        item.quantity,
      )
      cartId = updatedCart.id
      addedItems.push({
        listingId: item.listingId,
        title: item.title,
        quantity: item.quantity,
      })
    } catch (e) {
      // An item may fail mid-loop (e.g. someone else just bought the last
      // unit) — record it as skipped + continue with the remaining items.
      check.unavailableItems.push({
        listingId: item.listingId,
        title: item.title,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        available: false,
        reason: e instanceof Error ? e.message : "add_failed",
      })
    }
  }
  if (!cartId) {
    throw new Error("Failed to create a cart for the reordered items")
  }
  return { cartId, addedItems, skippedItems: check.unavailableItems }
}

// ─── getReorderSuggestions ────────────────────────────────────────────────
// For the consumer's "Buy it again" carousel. Lists past delivered orders
// with at least one item still in stock. Ordered by placedAt desc so the
// most recent purchases show first. Pagination is at the ORDER level (not
// the item level) — typical carousel shows 10-20 orders at a time.
export async function getReorderSuggestions(
  consumerId: string,
  pagination: ReorderPagination = {},
) {
  const take = pagination.take ?? 20
  const skip = pagination.skip ?? 0
  const orders = await db.marketplaceOrder.findMany({
    where: {
      consumerId,
      orderState: { in: ["delivered", "completed"] },
    },
    select: {
      id: true,
      orderNumber: true,
      storefrontId: true,
      tenantId: true,
      placedAt: true,
      itemsSnapshotJson: true,
    },
    orderBy: { placedAt: "desc" },
    take,
    skip,
  })
  if (orders.length === 0) return []
  // For each order, check if at least one item is still in stock. We batch
  // all listing IDs from all orders into a single query to keep this O(1)
  // round-trips instead of O(orders).
  const allListingIds = new Set<string>()
  const orderItemsMap = new Map<string, OrderItemSnapshot[]>()
  for (const o of orders) {
    const items = parseItemsSnapshot(o.itemsSnapshotJson)
    orderItemsMap.set(o.id, items)
    for (const i of items) allListingIds.add(i.listingId)
  }
  const listings = await db.assetListing.findMany({
    where: { id: { in: Array.from(allListingIds) } },
    select: { id: true, isPublished: true, quantityInStock: true, title: true },
  })
  const listingMap = new Map(listings.map((l) => [l.id, l]))

  // Filter orders that have at least one still-available item
  return orders
    .map((o) => {
      const items = orderItemsMap.get(o.id) || []
      const availableItems = items.filter((i) => {
        const l = listingMap.get(i.listingId)
        if (!l || !l.isPublished) return false
        if (l.quantityInStock != null && i.quantity > l.quantityInStock) return false
        return true
      })
      return {
        orderId: o.id,
        orderNumber: o.orderNumber,
        storefrontId: o.storefrontId,
        tenantId: o.tenantId,
        placedAt: o.placedAt,
        availableItemCount: availableItems.length,
        totalItemCount: items.length,
      }
    })
    .filter((o) => o.availableItemCount > 0)
}
