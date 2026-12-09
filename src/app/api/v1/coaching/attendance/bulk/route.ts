import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { bulkMarkAttendance } from "@/lib/coaching-erp/attendance-service"

// ─── POST /api/v1/coaching/attendance/bulk ─────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.batchId || !body.date || !Array.isArray(body.entries) || body.entries.length === 0) {
    return errorResponse("batchId, date, entries[] are required", 422)
  }
  try {
    const result = await bulkMarkAttendance(ctx.tenant.id, {
      batchId: body.batchId,
      date: body.date,
      entries: body.entries,
      markedBy: ctx.user.id,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_attendance_bulk_marked_api",
      properties: { batchId: body.batchId, date: body.date, marked: result.marked },
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to bulk mark attendance", 400)
  }
}
