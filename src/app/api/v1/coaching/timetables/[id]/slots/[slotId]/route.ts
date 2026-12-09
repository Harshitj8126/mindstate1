import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { updateSlot, deleteSlot } from "@/lib/coaching-erp/timetable-service"

// ─── PATCH /api/v1/coaching/timetables/[id]/slots/[slotId] ──────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; slotId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { slotId } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await updateSlot(ctx.tenant.id, slotId, {
      facultyId: body.facultyId,
      dayOfWeek: body.dayOfWeek,
      specificDate: body.specificDate,
      startTime: body.startTime,
      endTime: body.endTime,
      subject: body.subject,
      roomId: body.roomId,
      topic: body.topic,
      slotType: body.slotType,
      override: body.override,
    })
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update slot", 422)
  }
}

// ─── DELETE /api/v1/coaching/timetables/[id]/slots/[slotId] ─────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; slotId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { slotId } = await params
  try {
    const result = await deleteSlot(ctx.tenant.id, slotId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to delete slot", 422)
  }
}
