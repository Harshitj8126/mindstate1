import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

const utrSchema = z.object({
  orderId: z.string().min(1, "orderId is required"),
  utr: z.string().regex(/^[A-Za-z0-9]{10,24}$/, "Valid 12-digit UTR / ApprovalRefNo is required"),
  amountInr: z.number().positive().optional(),
  invoiceId: z.string().optional(),
})

// ─── POST /api/v1/orders/verify-utr ──────────────────────────────────────────
// Direct Resident-to-Merchant UPI Order Loop (PRD Step 4):
// Marks OrderEvent / MarketplaceOrder / UniversalInvoice as PAID with the 12-digit UTR.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = utrSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid UTR payload", 422)
  }

  const { orderId, utr, invoiceId } = parsed.data
  const tenantId = ctx.tenant.id
  const now = new Date()

  try {
    const [orderEvent, marketplaceOrder, invoice] = await Promise.all([
      db.orderEvent.findFirst({
        where: { tenantId, OR: [{ id: orderId }, { invoiceNumber: orderId }] },
      }),
      db.marketplaceOrder.findFirst({
        where: { tenantId, OR: [{ id: orderId }, { orderNumber: orderId }] },
      }),
      invoiceId
        ? db.universalInvoice.findFirst({ where: { id: invoiceId, tenantId } })
        : db.universalInvoice.findFirst({
            where: { tenantId, OR: [{ referenceNumber: orderId }, { invoiceNumber: orderId }] },
          }),
    ])

    if (!orderEvent && !marketplaceOrder && !invoice) {
      return errorResponse("Order or invoice not found", 404)
    }

    const updated: Record<string, any> = { utr, verifiedAt: now.toISOString() }

    if (orderEvent) {
      await db.orderEvent.update({
        where: { id: orderEvent.id },
        data: {
          paymentStatus: "paid",
          paymentMode: "upi",
          upiReference: utr,
          paidAmount: orderEvent.totalAmount,
          status: orderEvent.status === "pending" ? "completed" : orderEvent.status,
        },
      })
      updated.orderEventId = orderEvent.id
    }

    if (marketplaceOrder) {
      await db.marketplaceOrder.update({
        where: { id: marketplaceOrder.id },
        data: {
          paymentStatus: "paid",
          paymentMethod: "upi_direct",
          razorpayPaymentId: utr,
        },
      })
      updated.marketplaceOrderId = marketplaceOrder.id
    }

    if (invoice) {
      await db.universalInvoice.update({
        where: { id: invoice.id },
        data: {
          paymentStatus: "paid",
          paidAmount: invoice.grandTotal,
          status: "finalized",
          notes: `${invoice.notes ? `${invoice.notes} | ` : ""}UPI UTR: ${utr}`,
        },
      })
      updated.invoiceId = invoice.id
    }

    await logEvent({
      tenantId,
      eventType: "upi_utr_verified",
      properties: { orderId, utr, invoiceId: invoice?.id, verifiedBy: ctx.user.id },
    }).catch(() => {})

    return json({ verified: true, ...updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to verify UTR", 500)
  }
}
