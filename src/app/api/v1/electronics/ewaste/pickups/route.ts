import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { schedulePickup } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

const schema = z.object({
  recyclingPartnerId: z.string().min(1, "recyclingPartnerId is required"),
  pickupDate: z.coerce.date(),
  ewasteLogIds: z.array(z.string().min(1)).min(1, "ewasteLogIds must contain at least one id"),
  notes: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/ewaste/pickups ──────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await schedulePickup(ctx.tenant.id, parsed.data)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to schedule pickup", 422)
  }
}
