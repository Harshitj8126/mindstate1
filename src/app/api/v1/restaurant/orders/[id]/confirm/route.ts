import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { confirmOrder } from "@/lib/restaurant-erp/order-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/orders/[id]/confirm
// Build prompt non-negotiable #5 — capacity check before commit. Returns 409
// "Kitchen at capacity" or "Table hold expired" so the caller (chatbot, FoH
// dashboard) can show the right retry UX.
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

  const result = await confirmOrder(ctx.tenant.id, id)
  if (!result.success) {
    if (
      result.error.includes("capacity") ||
      result.error.includes("Table hold expired")
    ) {
      return errorResponse(result.error, 409)
    }
    return errorResponse(result.error, 400)
  }
  return json(result.data)
}
