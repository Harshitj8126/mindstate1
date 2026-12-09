import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { recordPayment, applyLoyaltyRedemption, applyMembershipDiscount, applyGiftVoucher, finalizeInvoice } from "@/lib/salon-billing"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/salon/invoices/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const invoice = await db.salonInvoice.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { items: true, appointment: { select: { id: true, identifier: true } } },
  })
  if (!invoice) return errorResponse("Invoice not found", 404)
  return json({ invoice })
}

// POST /api/v1/salon/invoices/[id]?action=record-payment|apply-loyalty|apply-membership|apply-voucher|finalize
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "record-payment"
  const body = await req.json().catch(() => ({}))

  if (action === "record-payment") {
    const schema = z.object({
      amount: z.number().min(0.01),
      method: z.enum(["cash", "upi", "card", "wallet", "razorpay", "cashfree"]),
      referenceNumber: z.string().optional(),
      gatewayPaymentId: z.string().optional(),
    })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await recordPayment(id, parsed.data.amount, parsed.data.method, parsed.data.referenceNumber, parsed.data.gatewayPaymentId, ctx.user.id)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  if (action === "apply-loyalty") {
    const schema = z.object({ pointsToRedeem: z.number().int().min(1) })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await applyLoyaltyRedemption(id, parsed.data.pointsToRedeem)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  if (action === "apply-membership") {
    const schema = z.object({ membershipId: z.string() })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await applyMembershipDiscount(id, parsed.data.membershipId)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  if (action === "apply-voucher") {
    const schema = z.object({ voucherCode: z.string() })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await applyGiftVoucher(id, parsed.data.voucherCode)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  if (action === "finalize") {
    const result = await finalizeInvoice(id)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data })
  }

  return errorResponse("Unknown action. Use ?action=record-payment|apply-loyalty|apply-membership|apply-voucher|finalize", 400)
}
