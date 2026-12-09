import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { recallTicket } from "@/lib/restaurant-erp/kds-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/kds/[ticketId]/recall
// PRD §6.2 — recall a mistakenly-bumped ticket back to active queue.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { ticketId } = await params

  const result = await recallTicket(ctx.tenant.id, ticketId, ctx.user.id)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
