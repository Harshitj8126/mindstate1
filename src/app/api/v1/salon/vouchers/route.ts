import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { purchaseGiftVoucher, redeemGiftVoucher } from "@/lib/salon-membership"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/vouchers?status=active|redeemed|expired
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const status = req.nextUrl.searchParams.get("status") || "active"
  const where: any = { tenantId: ctx.tenant.id }
  if (status !== "all") where.status = status

  const vouchers = await db.salonGiftVoucher.findMany({
    where,
    orderBy: { createdAt: "desc" },
  })
  return json({ vouchers, count: vouchers.length })
}

const purchaseSchema = z.object({
  amount: z.number().min(1),
  recipientName: z.string().optional(),
  recipientPhone: z.string().optional(),
  recipientEmail: z.string().email().optional(),
  purchaserCustomerId: z.string().optional(),
  paymentMethod: z.enum(["cash", "upi", "card", "razorpay", "cashfree"]).optional(),
})

// POST /api/v1/salon/vouchers — purchase a new gift voucher
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = purchaseSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await purchaseGiftVoucher({
    tenantId: ctx.tenant.id,
    amount: parsed.data.amount,
    recipientName: parsed.data.recipientName,
    recipientPhone: parsed.data.recipientPhone,
    recipientEmail: parsed.data.recipientEmail,
    purchaserCustomerId: parsed.data.purchaserCustomerId,
    paymentMethod: parsed.data.paymentMethod,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ voucher: result.data }, 201)
}
