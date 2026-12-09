import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { tool_hold_slot, tool_check_availability } from "@/lib/salon-ai-tools"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/slot-holds/check?stylistId=...&startAt=ISO&durationMin=...
// Returns whether the slot is currently held (and by whom)
// POST /api/v1/salon/slot-holds — create a 5-min soft-lock
// DELETE /api/v1/salon/slot-holds/[id] — release (by ID, only if heldBy matches)

const holdSchema = z.object({
  stylistId: z.string(),
  startAt: z.string(),
  durationMin: z.number().int().min(5),
  heldBy: z.string(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = holdSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await tool_hold_slot(ctx.tenant.id, {
    stylistId: parsed.data.stylistId,
    startAt: parsed.data.startAt,
    durationMin: parsed.data.durationMin,
    heldBy: parsed.data.heldBy,
  })
  if (!result.success) return json({ error: result.error, conflicts: result.data?.conflicts }, 409)
  return json({ hold: result.data }, 201)
}
