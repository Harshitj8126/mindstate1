import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { scheduleVisit } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({
  assignmentId: z.string().min(1, "assignmentId is required"),
  scheduledAt: z.coerce.date(),
  notes: z.string().optional(),
})

// ─── POST /api/v1/electronics/service-visits ────────────────────────────────
// scheduleVisit (body: assignmentId, scheduledAt)
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const visit = await scheduleVisit(
      ctx.tenant.id,
      parsed.data.assignmentId,
      parsed.data.scheduledAt,
      parsed.data.notes,
    )
    return json({ visit }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to schedule visit", 422)
  }
}
