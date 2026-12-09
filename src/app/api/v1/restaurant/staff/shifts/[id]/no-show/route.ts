import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { markNoShow } from "@/lib/restaurant-erp/staff-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/staff/shifts/[id]/no-show
// Transitions scheduled → no_show. Per PRD §11.1, called by a cron if the
// shift started > 30 min ago and is still in "scheduled" status.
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
  const result = await markNoShow(ctx.tenant.id, id)
  if (!result.success) {
    if (result.error.includes("must be")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data)
}
