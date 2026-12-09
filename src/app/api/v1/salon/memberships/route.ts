import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { purchaseMembership, freezeMembership, transferMembership, getMembershipExpiryAlerts } from "@/lib/salon-membership"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/salon/memberships?customerId=...&status=active|expired|frozen
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const customerId = req.nextUrl.searchParams.get("customerId")
  const status = req.nextUrl.searchParams.get("status") || "active"

  const where: any = { tenantId: ctx.tenant.id }
  if (customerId) where.customerId = customerId
  if (status !== "all") where.status = status

  const memberships = await db.salonMembership.findMany({
    where,
    include: { plan: true, customer: { select: { id: true, name: true, phone: true } } },
    orderBy: { createdAt: "desc" },
  })
  return json({ memberships, count: memberships.length })
}

const purchaseSchema = z.object({
  customerId: z.string(),
  planId: z.string(),
  paymentMethod: z.enum(["cash", "upi", "card", "razorpay", "cashfree"]),
  paidAmount: z.number().min(0),
  autoRenew: z.boolean().optional(),
})

// POST /api/v1/salon/memberships — purchase a new membership
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = purchaseSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await purchaseMembership({
    tenantId: ctx.tenant.id,
    customerId: parsed.data.customerId,
    planId: parsed.data.planId,
    paymentMethod: parsed.data.paymentMethod,
    paidAmount: parsed.data.paidAmount,
    autoRenew: parsed.data.autoRenew ?? false,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ membership: result.data }, 201)
}
