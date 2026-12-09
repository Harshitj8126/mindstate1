import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { calculateCart } from "@/lib/kirana-cart"
import { z } from "zod"

// ─── POST /api/v1/kirana/cart/[id]/calculate ──────────────────────────────────
// Preview the cart's totals with optional bill-level discount + credit applied.
// Does NOT modify the cart row — returns a projection so the caller can show
// "Your total after discount: ₹X" before confirming.
//
// Body: { discountAmount?, creditApplied? }
const schema = z.object({
  discountAmount: z.number().nonnegative().optional(),
  creditApplied: z.number().nonnegative().optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const cart = await calculateCart(id)

    // Verify the cart belongs to this tenant (calculateCart doesn't check)
    if (cart.tenantId !== ctx.tenant.id) {
      return errorResponse("Cart not found", 404)
    }

    const discountAmount = parsed.data.discountAmount ?? cart.discountAmount ?? 0
    const creditApplied = parsed.data.creditApplied ?? 0
    const payableAfterDiscount = Math.max(0, cart.subtotal + cart.taxAmount - discountAmount)
    const remainingAfterCredit = Math.max(0, payableAfterDiscount - creditApplied)

    return json({
      cart,
      calculation: {
        subtotal: cart.subtotal,
        taxAmount: cart.taxAmount,
        discountAmount,
        payableAfterDiscount,
        creditApplied,
        remainingToPay: remainingAfterCredit,
        totalAmount: payableAfterDiscount,
      },
    })
  } catch (err: any) {
    const msg = err?.message || "Failed to calculate cart"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}

// Also expose the raw DB row in case the caller wants the persisted totals
// without applying a discount preview.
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
  return json({ cart })
}
