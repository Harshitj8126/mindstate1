import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { recordPayment, finalizeInvoice, voidInvoice } from "@/lib/invoice-engine"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/invoices/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const invoice = await db.universalInvoice.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      taxSnapshot: { orderBy: { sortOrder: "asc" } },
      payments: { orderBy: { paymentDate: "desc" } },
    },
  })
  if (!invoice) return errorResponse("Invoice not found", 404)
  return json({ invoice })
}

// POST /api/v1/invoices/[id]?action=record-payment|finalize|void
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "record-payment"
  const body = await req.json().catch(() => ({}))

  if (action === "record-payment") {
    const schema = z.object({
      amount: z.number().min(0.01),
      method: z.enum(["cash", "upi", "card", "wallet", "razorpay", "cashfree", "membership", "loyalty", "voucher", "split"]),
      referenceNumber: z.string().optional(),
      gatewayPaymentId: z.string().optional(),
    })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await recordPayment(id, parsed.data.amount, parsed.data.method, parsed.data.referenceNumber, parsed.data.gatewayPaymentId, ctx.user.id)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ payment: result.data })
  }

  if (action === "finalize") {
    const result = await finalizeInvoice(id)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  if (action === "void") {
    const schema = z.object({ reason: z.string().min(1) })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await voidInvoice(id, parsed.data.reason)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  return errorResponse("Unknown action. Use ?action=record-payment|finalize|void", 400)
}
