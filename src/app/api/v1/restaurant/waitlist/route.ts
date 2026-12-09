import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { joinWaitlist, listWaitlist } from "@/lib/restaurant-erp/reservation-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/restaurant/waitlist
// Returns waitlist entries (RestReservation rows with status="waitlist").
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const result = await listWaitlist(ctx.tenant.id)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ waitlist: result.data, count: result.data.length })
}

const joinSchema = z.object({
  partySize: z.number().int().min(1, "partySize must be >= 1"),
  customerName: z.string().min(1, "customerName is required"),
  customerPhone: z.string().min(1, "customerPhone is required"),
  preferredTime: z.string().optional(),
})

// POST /api/v1/restaurant/waitlist
// PRD §4.2 — adds a party to the waitlist. Stored as a RestReservation with
// status="waitlist" (no schema change in Phase 2). The partySize drives the
// cascade match when a table is released.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = joinSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await joinWaitlist(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ waitlistEntry: result.data }, 201)
}
