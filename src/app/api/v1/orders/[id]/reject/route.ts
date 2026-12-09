// Merchant: reject an order (triggers refund stub)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { rejectOrder } from "@/lib/order-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
    return errorResponse("Only owners or admins can reject orders", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const reason = String(body.reason || "Merchant rejected the order").slice(0, 500)
  const result = await rejectOrder(ctx.tenant.id, id, reason, ctx.user.id)
  if (!result.ok) return errorResponse(result.error || "Failed to reject order", 400)
  return json(result)
}
