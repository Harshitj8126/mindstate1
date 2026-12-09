import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { earnLoyaltyPoints, redeemLoyaltyPoints } from "@/lib/salon-membership"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/loyalty?customerPhone=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const phone = req.nextUrl.searchParams.get("customerPhone")
  if (!phone) return errorResponse("customerPhone is required", 422)
  const customer = await db.salonCustomer.findUnique({
    where: { tenantId_phone: { tenantId: ctx.tenant.id, phone } },
    select: { id: true, name: true, loyaltyPoints: true, lifetimePointsEarned: true, lifetimePointsRedeemed: true },
  })
  if (!customer) return errorResponse("Customer not found", 404)
  return json({ customer })
}

const redeemSchema = z.object({
  customerPhone: z.string(),
  pointsToRedeem: z.number().int().min(1),
  referenceType: z.string().optional(),
  referenceId: z.string().optional(),
})

// POST /api/v1/salon/loyalty/redeem
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = redeemSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const customer = await db.salonCustomer.findUnique({
    where: { tenantId_phone: { tenantId: ctx.tenant.id, phone: parsed.data.customerPhone } },
    select: { id: true },
  })
  if (!customer) return errorResponse("Customer not found", 404)

  const result = await redeemLoyaltyPoints({
    tenantId: ctx.tenant.id,
    customerId: customer.id,
    pointsToRedeem: parsed.data.pointsToRedeem,
    referenceType: parsed.data.referenceType,
    referenceId: parsed.data.referenceId,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ result: result.data })
}
