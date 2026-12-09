import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { cancelOrder } from "@/lib/restaurant-erp/order-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const cancelSchema = z.object({
  reason: z.string().min(1, "Cancellation reason is required"),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = cancelSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await cancelOrder(ctx.tenant.id, id, parsed.data.reason, ctx.user.id)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
