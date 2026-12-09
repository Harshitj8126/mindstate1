import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { bumpTicket, type KdsTicketStatus } from "@/lib/restaurant-erp/kds-service"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const bumpSchema = z.object({
  newStatus: z.enum(["new", "cooking", "ready", "served", "dispatched", "recalled"]),
})

// POST /api/v1/restaurant/kds/[ticketId]/bump
// Body: { newStatus: "cooking" | "ready" | "served" | "dispatched" }
// Returns the updated ticket + the parent order's new aggregate status.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { ticketId } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = bumpSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await bumpTicket(ctx.tenant.id, ticketId, ctx.user.id, parsed.data.newStatus as KdsTicketStatus)
  if (!result.success) {
    if (result.error.includes("Invalid transition")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data)
}
