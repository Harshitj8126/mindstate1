import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { rescheduleInstall } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

const schema = z.object({
  newDate: z.coerce.date(),
  newSlot: z.string().min(1, "newSlot is required"),
})

// ─── POST /api/v1/electronics/install-bookings/[id]/reschedule ─────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const booking = await rescheduleInstall(ctx.tenant.id, id, parsed.data.newDate, parsed.data.newSlot)
    return json({ booking })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reschedule install booking", 422)
  }
}
