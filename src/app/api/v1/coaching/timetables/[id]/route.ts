import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTimetable, updateTimetable, archiveTimetable } from "@/lib/coaching-erp/timetable-service"

// ─── GET /api/v1/coaching/timetables/[id] ───────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const timetable = await getTimetable(ctx.tenant.id, id)
  if (!timetable) return errorResponse("Timetable not found", 404)
  return json({ timetable })
}

// ─── PATCH /api/v1/coaching/timetables/[id] ────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const timetable = await updateTimetable(ctx.tenant.id, id, {
      academicYear: body.academicYear,
      effectiveFrom: body.effectiveFrom,
      effectiveTo: body.effectiveTo,
      status: body.status,
    })
    return json({ timetable })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update timetable", 422)
  }
}

// ─── DELETE /api/v1/coaching/timetables/[id] ────────────────────────────────
// DELETE = archive
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const timetable = await archiveTimetable(ctx.tenant.id, id)
    return json({ timetable })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to archive timetable", 422)
  }
}
