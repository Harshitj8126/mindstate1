import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getOrder, updateOrderStatus, type OrderStatus } from "@/lib/restaurant-erp/order-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const patchSchema = z.object({
  status: z.enum([
    "new",
    "confirmed",
    "preparing",
    "ready",
    "served",
    "dispatched",
    "completed",
    "cancelled",
    "no-show",
  ]),
})

// GET /api/v1/restaurant/orders/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params
  const result = await getOrder(ctx.tenant.id, id)
  if (!result.success) return errorResponse(result.error, 404)
  return json(result.data)
}

// PATCH /api/v1/restaurant/orders/[id] — status transitions
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await updateOrderStatus(ctx.tenant.id, id, parsed.data.status as OrderStatus, ctx.user.id)
  if (!result.success) {
    if (result.error.includes("Invalid transition")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data)
}
