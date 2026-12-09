import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import type { CartItem } from "@/lib/kirana-cart"

// ─── GET /api/v1/kirana/cart/[id] ─────────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const cart = await db.cart.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!cart) return errorResponse("Cart not found", 404)

  let parsedItems: CartItem[] = []
  try {
    parsedItems = JSON.parse(cart.items || "[]")
  } catch {
    parsedItems = []
  }

  return json({ cart: { ...cart, parsedItems } })
}

// ─── DELETE /api/v1/kirana/cart/[id] ──────────────────────────────────────────
// Cancel a cart: release all stock reservations + mark the cart as "cancelled".
// Cannot cancel carts that are already checked_out or expired.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const cart = await db.cart.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true, items: true, status: true },
  })
  if (!cart) return errorResponse("Cart not found", 404)

  if (cart.status === "checked_out") {
    return errorResponse("Cannot cancel a checked-out cart", 409)
  }
  if (cart.status === "expired") {
    return errorResponse("Cart already expired", 409)
  }
  if (cart.status === "cancelled") {
    return json({ cancelled: true, alreadyCancelled: true })
  }

  // Release reservations for every item
  let reservationsReleased = 0
  let items: CartItem[] = []
  try {
    items = JSON.parse(cart.items || "[]")
  } catch {
    items = []
  }
  for (const item of items) {
    try {
      await db.inventoryItem.update({
        where: { id: item.productId },
        data: { reservedStock: { decrement: item.quantity } },
      })
      reservationsReleased++
    } catch (err) {
      console.error(
        `[kirana/cart/${id}] failed to release reservation for ${item.productId}:`,
        err
      )
    }
  }

  await db.cart.update({
    where: { id: cart.id },
    data: { status: "cancelled" },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "kirana_cart_cancelled",
      cartId: cart.id,
      reservationsReleased,
    },
  }).catch(() => {})

  return json({ cancelled: true, reservationsReleased })
}
