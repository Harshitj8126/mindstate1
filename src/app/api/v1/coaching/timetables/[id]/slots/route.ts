import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listSlots, addSlot } from "@/lib/coaching-erp/timetable-service"

// ─── GET /api/v1/coaching/timetables/[id]/slots ────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const slots = await listSlots(ctx.tenant.id, id)
  return json({ slots })
}

// ─── POST /api/v1/coaching/timetables/[id]/slots ───────────────────────────
// Add slot with clash detection (body may include override=true).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await addSlot(ctx.tenant.id, id, {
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
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to add slot", 422)
  }
}
