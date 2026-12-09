import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { checkIn } from "@/lib/restaurant-erp/staff-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/staff/shifts/[id]/check-in
// Transitions scheduled → checked_in, sets checkedInAt = now(). Idempotent.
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
  const result = await checkIn(ctx.tenant.id, id)
  if (!result.success) {
    if (result.error.includes("must be")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data)
}
