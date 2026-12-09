import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { softLockTable } from "@/lib/restaurant-erp/table-service"

// ─── POST /api/v1/restaurant/tables/[id]/soft-lock ───────────────────────────────
// Body: { reservationId: string, minutes?: number (default 5) }
//
// Build prompt non-negotiable #5: never confirm a table hold the kitchen
// cannot fulfil. Returns 409 if the table is already held by another
// reservation (with a non-expired lock) OR is currently occupied/cleaning.
//
// Idempotent: if the same reservation already holds the table, refreshes
// the heldUntil timestamp.
const lockSchema = z.object({
  reservationId: z.string().min(1, "reservationId is required"),
  minutes: z.number().int().min(1).max(60).optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = lockSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await softLockTable(
    ctx.tenant.id,
    id,
    parsed.data.reservationId,
    parsed.data.minutes ?? 5
  )

  if (!result.success) {
    return json(
      { error: result.error, heldUntil: (result as any).heldUntil ?? null },
      result.status
    )
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_table_soft_locked",
    properties: {
      tableId: id,
      reservationId: parsed.data.reservationId,
      minutes: parsed.data.minutes ?? 5,
    },
  })

  return json({ table: result.table }, 201)
}
