import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { redeemGiftVoucher } from "@/lib/salon-membership"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/salon/vouchers/[code]/redeem
// Body: { amount: number, invoiceId?: string }
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { code } = await params

  const body = await req.json().catch(() => ({}))
  const schema = z.object({ amount: z.number().min(1), invoiceId: z.string().optional() })
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await redeemGiftVoucher({ code, amountToRedeem: parsed.data.amount, invoiceId: parsed.data.invoiceId })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ voucher: result.data })
}
