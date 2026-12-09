// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Server-side cart with stock reservation (Part 6)
// ─────────────────────────────────────────────────────────────────────────────
// Cart rows hold items in a JSON column AND reserve stock on the underlying
// InventoryItem rows (via the reservedStock field). This prevents overselling
// when an AI conversation adds items to a cart but the customer takes time to
// confirm. Reservations are released on:
//   - removeFromCart
//   - cart expiry (expireCarts())
//   - checkoutCart (the reservation converts to a real decrement via
//     recordKiranaSale)
//
// Expiry: carts have an `expiresAt` timestamp (default 30 minutes from last
// update). expireCarts() is invoked by the scheduler to release expired
// reservations.

import { db } from "@/lib/db"
import { recordKiranaSale, type KiranaSaleItem } from "./kirana-inventory"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface CartItem {
  productId: string
  name: string
  unitPrice: number                    // sell price per unit
  quantity: number
  unitOfMeasure: string
  gstRate: number
  lineTotal: number                    // unitPrice * quantity (pre-tax)
  lineTax: number                      // lineTotal * gstRate / 100
}

export interface CartState {
  id: string
  tenantId: string
  customerId: string | null
  customerPhone: string | null
  customerName: string | null
  sessionId: string | null
  items: CartItem[]
  subtotal: number
  taxAmount: number
  discountAmount: number
  totalAmount: number
  status: string                       // draft|confirmed|checked_out|expired|cancelled
  expiresAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const DEFAULT_CART_TTL_MIN = 30

// ─── createCart ──────────────────────────────────────────────────────────────
export interface CreateCartInput {
  tenantId: string
  customerId?: string
  customerPhone?: string
  customerName?: string
  sessionId?: string
  aiConversationId?: string
  createdBy?: string
}

export async function createCart(input: CreateCartInput): Promise<CartState> {
  const expiresAt = new Date(Date.now() + DEFAULT_CART_TTL_MIN * 60 * 1000)
  const cart = await db.cart.create({
    data: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      customerPhone: input.customerPhone,
      customerName: input.customerName,
      sessionId: input.sessionId,
      aiConversationId: input.aiConversationId,
      items: JSON.stringify([]),
      subtotal: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 0,
      status: "draft",
      expiresAt,
      createdBy: input.createdBy,
    },
  })
  return toCartState(cart)
}

// ─── addToCart ───────────────────────────────────────────────────────────────
export interface AddToCartInput {
  cartId: string
  productId: string
  quantity: number
  unitPriceOverride?: number
}

export async function addToCart(input: AddToCartInput): Promise<CartState> {
  if (input.quantity <= 0) {
    throw new Error("Quantity must be positive")
  }

  const cart = await db.cart.findUnique({
    where: { id: input.cartId },
    select: { id: true, tenantId: true, status: true, expiresAt: true, items: true },
  })
  if (!cart) throw new Error(`Cart ${input.cartId} not found`)
  if (cart.status !== "draft" && cart.status !== "confirmed") {
    throw new Error(`Cart is ${cart.status}, cannot add items`)
  }
  if (cart.expiresAt && cart.expiresAt < new Date()) {
    await expireCarts()
    throw new Error("Cart has expired")
  }

  // Fetch product + validate available stock (quantityInStock - reservedStock)
  const product = await db.inventoryItem.findUnique({
    where: { id: input.productId },
    select: {
      id: true, name: true, unitPrice: true, mrp: true, gstRate: true,
      quantityInStock: true, reservedStock: true, unitOfMeasure: true, isActive: true,
    },
  })
  if (!product) throw new Error(`Product ${input.productId} not found`)
  if (!product.isActive) throw new Error(`Product "${product.name}" is inactive`)

  const items: CartItem[] = JSON.parse(cart.items || "[]")
  const existing = items.find((i) => i.productId === input.productId)
  const currentQty = existing?.quantity ?? 0
  const newQty = currentQty + input.quantity
  const availableStock = product.quantityInStock - product.reservedStock
  if (newQty > availableStock) {
    throw new Error(
      `Insufficient available stock for "${product.name}": requested ${newQty}, available ${availableStock}`
    )
  }

  // Reserve the additional quantity atomically
  await db.inventoryItem.update({
    where: { id: product.id },
    data: { reservedStock: { increment: input.quantity } },
  })

  // Update cart items
  const sellPrice = input.unitPriceOverride ?? product.unitPrice
  const lineTotal = round2(sellPrice * newQty)
  const lineTax = round2((lineTotal * (product.gstRate ?? 0)) / 100)
  const newItem: CartItem = {
    productId: product.id,
    name: product.name,
    unitPrice: sellPrice,
    quantity: newQty,
    unitOfMeasure: product.unitOfMeasure,
    gstRate: product.gstRate ?? 0,
    lineTotal,
    lineTax,
  }
  if (existing) {
    items[items.findIndex((i) => i.productId === input.productId)] = newItem
  } else {
    items.push(newItem)
  }

  const totals = computeTotals(items)
  const updated = await db.cart.update({
    where: { id: cart.id },
    data: {
      items: JSON.stringify(items),
      ...totals,
      expiresAt: new Date(Date.now() + DEFAULT_CART_TTL_MIN * 60 * 1000),
    },
  })
  return toCartState(updated)
}

// ─── updateCartItem ──────────────────────────────────────────────────────────
export async function updateCartItem(
  cartId: string,
  productId: string,
  newQuantity: number
): Promise<CartState> {
  if (newQuantity < 0) throw new Error("Quantity cannot be negative")

  const cart = await db.cart.findUnique({
    where: { id: cartId },
    select: { id: true, tenantId: true, status: true, items: true, expiresAt: true },
  })
  if (!cart) throw new Error(`Cart ${cartId} not found`)
  if (cart.status !== "draft" && cart.status !== "confirmed") {
    throw new Error(`Cart is ${cart.status}, cannot update items`)
  }
  if (cart.expiresAt && cart.expiresAt < new Date()) {
    await expireCarts()
    throw new Error("Cart has expired")
  }

  const items: CartItem[] = JSON.parse(cart.items || "[]")
  const idx = items.findIndex((i) => i.productId === productId)
  if (idx === -1) throw new Error(`Product ${productId} not in cart`)

  const existing = items[idx]
  const delta = newQuantity - existing.quantity

  if (newQuantity === 0) {
    // Remove from cart + release reservation
    await db.inventoryItem.update({
      where: { id: productId },
      data: { reservedStock: { decrement: existing.quantity } },
    })
    items.splice(idx, 1)
  } else {
    if (delta > 0) {
      // Need to reserve more — check available stock
      const product = await db.inventoryItem.findUnique({
        where: { id: productId },
        select: { quantityInStock: true, reservedStock: true, name: true },
      })
      if (!product) throw new Error(`Product ${productId} not found`)
      const available = product.quantityInStock - product.reservedStock
      if (delta > available) {
        throw new Error(
          `Insufficient available stock for "${product.name}": requested ${newQuantity}, available ${product.reservedStock + available}`
        )
      }
      await db.inventoryItem.update({
        where: { id: productId },
        data: { reservedStock: { increment: delta } },
      })
    } else if (delta < 0) {
      // Release the difference
      await db.inventoryItem.update({
        where: { id: productId },
        data: { reservedStock: { decrement: -delta } },
      })
    }

    items[idx] = {
      ...existing,
      quantity: newQuantity,
      lineTotal: round2(existing.unitPrice * newQuantity),
      lineTax: round2((existing.unitPrice * newQuantity * existing.gstRate) / 100),
    }
  }

  const totals = computeTotals(items)
  const updated = await db.cart.update({
    where: { id: cart.id },
    data: {
      items: JSON.stringify(items),
      ...totals,
      expiresAt: new Date(Date.now() + DEFAULT_CART_TTL_MIN * 60 * 1000),
    },
  })
  return toCartState(updated)
}

// ─── removeFromCart ──────────────────────────────────────────────────────────
export async function removeFromCart(cartId: string, productId: string): Promise<CartState> {
  return updateCartItem(cartId, productId, 0)
}

// ─── calculateCart ───────────────────────────────────────────────────────────
export async function calculateCart(cartId: string): Promise<CartState> {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error(`Cart ${cartId} not found`)
  return toCartState(cart)
}

// ─── checkoutCart ────────────────────────────────────────────────────────────
export interface CheckoutInput {
  paymentMode: "cash" | "upi" | "card" | "khaata" | "split" | "bank_transfer"
  paidAmount?: number
  creditApplied?: number
  discountAmount?: number
  upiReference?: string
  changeReturned?: number
  previousDueAmount?: number
  createdBy?: string
}

export interface CheckoutResult {
  cartId: string
  orderEventId: string
  invoiceNumber: string
  totalAmount: number
  paymentStatus: string
}

/**
 * Checkout: revalidate stock, convert cart → OrderEvent via recordKiranaSale,
 * release all reservations, mark cart as "checked_out".
 *
 * IMPORTANT: recordKiranaSale does its OWN stock revalidation + atomic
 * decrement. We release the reservations AFTER the sale completes so there's
 * no race where stock briefly looks "double available" between release and
 * sale.
 */
export async function checkoutCart(
  cartId: string,
  input: CheckoutInput
): Promise<CheckoutResult> {
  const cart = await db.cart.findUnique({
    where: { id: cartId },
    select: { id: true, tenantId: true, items: true, status: true, expiresAt: true, customerId: true, customerPhone: true, customerName: true, aiConversationId: true },
  })
  if (!cart) throw new Error(`Cart ${cartId} not found`)
  if (cart.status !== "draft" && cart.status !== "confirmed") {
    throw new Error(`Cart is ${cart.status}, cannot checkout`)
  }
  if (cart.expiresAt && cart.expiresAt < new Date()) {
    await expireCarts()
    throw new Error("Cart has expired")
  }

  const items: CartItem[] = JSON.parse(cart.items || "[]")
  if (items.length === 0) {
    throw new Error("Cannot checkout empty cart")
  }

  // 1. Convert to KiranaSaleItem[] — revalidate stock inside recordKiranaSale
  const saleItems: KiranaSaleItem[] = items.map((i) => ({
    productId: i.productId,
    quantity: i.quantity,
    unitPrice: i.unitPrice,
  }))

  // 2. Record the sale (atomic with stock decrement)
  const sale = await recordKiranaSale(cart.tenantId, saleItems, input.paymentMode, {
    customerPhone: cart.customerPhone ?? undefined,
    customerName: cart.customerName ?? undefined,
    upiReference: input.upiReference,
    discountAmount: input.discountAmount,
    paidAmount: input.paidAmount,
    creditApplied: input.creditApplied,
    changeReturned: input.changeReturned,
    previousDueAmount: input.previousDueAmount,
    channel: cart.aiConversationId ? "whatsapp" : "pos",
    conversationId: cart.aiConversationId ?? undefined,
    createdBy: input.createdBy,
  })

  // 3. Release ALL reservations (sale has already decremented stock)
  for (const item of items) {
    try {
      await db.inventoryItem.update({
        where: { id: item.productId },
        data: { reservedStock: { decrement: item.quantity } },
      })
    } catch (err) {
      console.error(`[kirana-cart] Failed to release reservation for ${item.productId}:`, err)
    }
  }

  // 4. Mark cart as checked_out
  await db.cart.update({
    where: { id: cart.id },
    data: { status: "checked_out" },
  })

  return {
    cartId: cart.id,
    orderEventId: sale.orderEventId,
    invoiceNumber: sale.invoiceNumber,
    totalAmount: sale.totalAmount,
    paymentStatus: sale.paymentStatus,
  }
}

// ─── expireCarts ─────────────────────────────────────────────────────────────
/**
 * Find all carts that have passed their expiresAt timestamp and are still in
 * draft/confirmed status. Releases reservations + marks them expired.
 *
 * Should be called periodically by the scheduler (e.g. every 5 minutes).
 */
export async function expireCarts(): Promise<{ expired: number; reservationsReleased: number }> {
  const now = new Date()
  const expiredCarts = await db.cart.findMany({
    where: {
      expiresAt: { lt: now },
      status: { in: ["draft", "confirmed"] },
    },
    select: { id: true, items: true },
  })

  if (expiredCarts.length === 0) {
    return { expired: 0, reservationsReleased: 0 }
  }

  let reservationsReleased = 0
  for (const cart of expiredCarts) {
    const items: CartItem[] = JSON.parse(cart.items || "[]")
    for (const item of items) {
      try {
        await db.inventoryItem.update({
          where: { id: item.productId },
          data: { reservedStock: { decrement: item.quantity } },
        })
        reservationsReleased++
      } catch (err) {
        console.error(`[kirana-cart] Failed to release reservation on expiry for ${item.productId}:`, err)
      }
    }
    await db.cart.update({
      where: { id: cart.id },
      data: { status: "expired" },
    })
  }

  return { expired: expiredCarts.length, reservationsReleased }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function computeTotals(items: CartItem[]): {
  subtotal: number
  taxAmount: number
  totalAmount: number
} {
  const subtotal = round2(items.reduce((s, i) => s + i.lineTotal, 0))
  const taxAmount = round2(items.reduce((s, i) => s + i.lineTax, 0))
  return {
    subtotal,
    taxAmount,
    totalAmount: round2(subtotal + taxAmount),
  }
}

function toCartState(c: any): CartState {
  const items: CartItem[] = typeof c.items === "string" ? JSON.parse(c.items || "[]") : (c.items || [])
  return {
    id: c.id,
    tenantId: c.tenantId,
    customerId: c.customerId,
    customerPhone: c.customerPhone,
    customerName: c.customerName,
    sessionId: c.sessionId,
    items,
    subtotal: c.subtotal,
    taxAmount: c.taxAmount,
    discountAmount: c.discountAmount,
    totalAmount: c.totalAmount,
    status: c.status,
    expiresAt: c.expiresAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
