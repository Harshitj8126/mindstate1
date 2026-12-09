import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { createAddOnOrder } from "@/lib/add-on-billing-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/admin/billing/add-on/purchase
// Owner-only. Initiates a Razorpay-backed add-on purchase. Creates a Razorpay
// order + an AddOnPurchase row with status="pending". The client opens the
// Razorpay checkout modal using the returned order_id + key. After the
// customer pays, the client calls /verify to confirm + grant the allowance.
//
// In DEV MODE (no RAZORPAY_KEY_ID/SECRET env vars), the order is simulated
// + the verify endpoint skips the signature check — so the dev-mode admin
// console can exercise the full flow without real money.
const bodySchema = z.object({
  metric: z.enum(["team_seats", "ai_usage", "broadcasts", "connected_channels"]),
  quantity: z.number().int().positive(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can purchase add-ons", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const [user, tenant] = await Promise.all([
    db.user.findUnique({ where: { id: ctx.user.id }, select: { email: true, name: true } }),
    db.tenant.findUnique({ where: { id: ctx.tenant.id }, select: { name: true, whatsappNumber: true } }),
  ])
  try {
    const result = await createAddOnOrder({
      tenantId: ctx.tenant.id,
      metric: parsed.data.metric,
      quantity: parsed.data.quantity,
      customerEmail: user?.email || undefined,
      customerName: user?.name || tenant?.name || undefined,
      customerPhone: tenant?.whatsappNumber || undefined,
    })
    if (!result.success) {
      return json(result, 502)
    }
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create add-on order", 400)
  }
}
