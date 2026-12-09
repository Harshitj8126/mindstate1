import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createSalonDepositPaymentLink } from "@/lib/salon-billing"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

const schema = z.object({
  appointmentId: z.string(),
  amount: z.number().min(1),
})

// POST /api/v1/salon/deposit-link — generate a Razorpay Payment Link for the deposit
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await createSalonDepositPaymentLink(ctx.tenant.id, parsed.data.appointmentId, parsed.data.amount)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ link: result.data }, 201)
}
