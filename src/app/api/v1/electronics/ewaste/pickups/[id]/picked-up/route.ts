import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markPickedUp } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

const schema = z.object({
  driverName: z.string().min(1, "driverName is required"),
  vehicleNo: z.string().min(1, "vehicleNo is required"),
  arrivedAt: z.coerce.date().optional().nullable(),
  notes: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/ewaste/pickups/[id]/picked-up ────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const pickup = await markPickedUp(ctx.tenant.id, id, {
      driverName: parsed.data.driverName,
      vehicleNo: parsed.data.vehicleNo,
      arrivedAt: parsed.data.arrivedAt ?? null,
      notes: parsed.data.notes ?? null,
    })
    return json({ pickup })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark pickup as picked up", 422)
  }
}
