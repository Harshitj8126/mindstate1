import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { recordKiranaSale, type KiranaSaleItem } from "@/lib/kirana-inventory"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── POST /api/v1/kirana/sales ────────────────────────────────────────────────
// Atomic POS sale. Body:
//   { items: [{productId, quantity, unitPrice?, discount?}],
//     paymentMode: "cash"|"upi"|"card"|"khaata"|"split"|"bank_transfer",
//     customerPhone?, customerName?, customerEmail?,
//     upiReference?, discountAmount?, paidAmount?, creditApplied?,
//     changeReturned?, previousDueAmount?, channel?, conversationId?,
//     splitPaymentDetails?: [{method, amount}] }
const itemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative().optional(),
  discount: z.number().nonnegative().optional(),
})

const saleSchema = z.object({
  items: z.array(itemSchema).min(1),
  paymentMode: z.enum(["cash", "upi", "card", "khaata", "split", "bank_transfer"]),
  customerPhone: z.string().max(20).optional(),
  customerName: z.string().max(120).optional(),
  customerEmail: z.string().email().optional(),
  upiReference: z.string().max(80).optional(),
  discountAmount: z.number().nonnegative().optional(),
  paidAmount: z.number().nonnegative().optional(),
  creditApplied: z.number().nonnegative().optional(),
  changeReturned: z.number().nonnegative().optional(),
  previousDueAmount: z.number().nonnegative().optional(),
  channel: z.string().max(20).optional(),
  conversationId: z.string().optional(),
  splitPaymentDetails: z
    .array(z.object({ method: z.string().max(30), amount: z.number().nonnegative() }))
    .optional(),
  // ─── SuperPOS gap #5: idempotency key ────────────────────────────────────
  // Optional client-supplied idempotency key. If provided, recordKiranaSale
  // looks up any existing OrderEvent with the same (tenantId, externalId) and
  // returns it immediately without creating a duplicate — protects against
  // double-charging on retry (network blip, offline-queue replay, user
  // double-click). Generate once per sale (e.g. crypto.randomUUID()) and
  // reuse on retry.
  externalId: z.string().max(200).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = saleSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const sale = await recordKiranaSale(
      ctx.tenant.id,
      parsed.data.items as KiranaSaleItem[],
      parsed.data.paymentMode,
      {
        customerPhone: parsed.data.customerPhone,
        customerName: parsed.data.customerName,
        customerEmail: parsed.data.customerEmail,
        upiReference: parsed.data.upiReference,
        discountAmount: parsed.data.discountAmount,
        paidAmount: parsed.data.paidAmount,
        creditApplied: parsed.data.creditApplied,
        changeReturned: parsed.data.changeReturned,
        previousDueAmount: parsed.data.previousDueAmount,
        channel: parsed.data.channel || "pos",
        conversationId: parsed.data.conversationId,
        splitPaymentDetails: parsed.data.splitPaymentDetails,
        createdBy: ctx.user.id,
        externalId: parsed.data.externalId,
      }
    )

    // Fetch the customer row (if any) so the caller gets the post-sale state
    const customer = sale.customer.id
      ? await db.customer.findUnique({
          where: { id: sale.customer.id },
          select: {
            id: true,
            name: true,
            phone: true,
            khaataBalance: true,
            lifetimeValue: true,
            totalOrders: true,
            lastOrderAt: true,
          },
        })
      : null

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_sale_recorded",
        orderEventId: sale.orderEventId,
        invoiceNumber: sale.invoiceNumber,
        totalAmount: sale.totalAmount,
        paymentMode: parsed.data.paymentMode,
      },
    }).catch(() => {})

    // `sale` has its own `customer` (id/name/phone snapshot at sale time) which
    // we strip here so the freshly-fetched `customer` (with post-sale balance /
    // LTV) is what the caller sees.
    const { customer: _saleCustomer, ...saleWithoutCustomer } = sale
    return json(
      {
        orderEvent: { id: sale.orderEventId, invoiceNumber: sale.invoiceNumber },
        customer,
        ...saleWithoutCustomer,
      },
      201
    )
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to record sale", 500)
  }
}

// ─── GET /api/v1/kirana/sales?from=&to=&limit= ────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))
  const paymentMode = params.get("paymentMode") || undefined
  const paymentStatus = params.get("paymentStatus") || undefined

  const where: {
    tenantId: string
    createdAt?: { gte?: Date; lt?: Date }
    paymentMode?: string
    paymentStatus?: string
  } = { tenantId: ctx.tenant.id }
  if (fromStr || toStr) {
    where.createdAt = {}
    if (fromStr) where.createdAt.gte = new Date(fromStr)
    if (toStr) where.createdAt.lt = new Date(toStr)
  }
  if (paymentMode) where.paymentMode = paymentMode
  if (paymentStatus) where.paymentStatus = paymentStatus

  const [sales, total] = await Promise.all([
    db.orderEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        invoiceNumber: true,
        customerName: true,
        customerPhone: true,
        items: true,
        subtotal: true,
        taxAmount: true,
        discountAmount: true,
        totalAmount: true,
        paidAmount: true,
        creditApplied: true,
        changeReturned: true,
        previousDueAmount: true,
        paymentMode: true,
        upiReference: true,
        paymentStatus: true,
        orderState: true,
        status: true,
        channel: true,
        createdAt: true,
      },
    }),
    db.orderEvent.count({ where }),
  ])

  return json({ sales, total, limit, offset })
}
