// Merchant: accept an order (placed|confirmed → accepted)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { acceptOrder } from "@/lib/order-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
    return errorResponse("Only owners or admins can accept orders", 403)
  }
  const { id } = await params
  const result = await acceptOrder(ctx.tenant.id, id, ctx.user.id)
  if (!result.ok) return errorResponse(result.error || "Failed to accept order", 400)
  return json(result)
}
