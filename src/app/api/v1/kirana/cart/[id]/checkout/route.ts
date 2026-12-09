import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { checkoutCart } from "@/lib/kirana-cart"
import { z } from "zod"

// ─── POST /api/v1/kirana/cart/[id]/checkout ───────────────────────────────────
// Convert a cart into an OrderEvent (atomic POS sale). The cart's reservations
// are released AFTER the sale completes (so there's never a race where stock
// briefly looks "double available").
//
// Body: { paymentMode, paidAmount?, upiReference?, changeReturned?,
//         creditApplied?, discountAmount?, previousDueAmount? }
const schema = z.object({
  paymentMode: z.enum(["cash", "upi", "card", "khaata", "split", "bank_transfer"]),
  paidAmount: z.number().nonnegative().optional(),
  upiReference: z.string().max(80).optional(),
  changeReturned: z.number().nonnegative().optional(),
  creditApplied: z.number().nonnegative().optional(),
  discountAmount: z.number().nonnegative().optional(),
  previousDueAmount: z.number().nonnegative().optional(),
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
    const result = await checkoutCart(id, {
      paymentMode: parsed.data.paymentMode,
      paidAmount: parsed.data.paidAmount,
      upiReference: parsed.data.upiReference,
      changeReturned: parsed.data.changeReturned,
      creditApplied: parsed.data.creditApplied,
      discountAmount: parsed.data.discountAmount,
      previousDueAmount: parsed.data.previousDueAmount,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_cart_checked_out",
        cartId: result.cartId,
        orderEventId: result.orderEventId,
        invoiceNumber: result.invoiceNumber,
        totalAmount: result.totalAmount,
        paymentStatus: result.paymentStatus,
      },
    }).catch(() => {})

    return json({ ...result }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to checkout cart"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    if (msg.includes("expired") || msg.includes("Insufficient")) return errorResponse(msg, 409)
    return errorResponse(msg, 500)
  }
}
