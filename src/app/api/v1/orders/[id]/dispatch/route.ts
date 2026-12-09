// Merchant: dispatch an order (packed → ready_for_pickup)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { dispatchOrder } from "@/lib/order-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
    return errorResponse("Only owners or admins can dispatch orders", 403)
  }
  const { id } = await params
  const result = await dispatchOrder(ctx.tenant.id, id, ctx.user.id)
  if (!result.ok) return errorResponse(result.error || "Failed to dispatch order", 400)
  return json(result)
}
