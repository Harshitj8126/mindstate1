import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { notifyWaitlistOnTableRelease } from "@/lib/restaurant-erp/reservation-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/restaurant/waitlist/[id]/notify
// Manual trigger for the waitlist cascade — when a table is released (e.g.,
// FoH marks it "cleaned" and back to "open"), this endpoint notifies the
// top 2-3 matching waitlist entries simultaneously via WhatsApp.
//
// The auto-trigger is wired by the table-release hook (completeReservation
// calls notifyWaitlistOnTableRelease after the table transitions to "open").
// This endpoint exists for the manual "Notify waitlist" button on the
// dashboard and for testing.
//
// Path param `id` here is the TABLE id (not a waitlist entry id) — kept as
// `id` to stay consistent with the rest of the API surface, where the
// trailing path segment is always the resource being acted on.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id: tableId } = await params

  const result = await notifyWaitlistOnTableRelease(ctx.tenant.id, tableId)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}
