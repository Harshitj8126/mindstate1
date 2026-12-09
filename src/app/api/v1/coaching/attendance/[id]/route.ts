import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"

// ─── GET /api/v1/coaching/attendance/[id] ──────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const att = await db.coachingAttendance.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { student: { select: { id: true, name: true } }, batch: { select: { id: true, name: true } } },
  })
  if (!att) return errorResponse("Attendance not found", 404)
  return json({ attendance: att })
}

// ─── PATCH /api/v1/coaching/attendance/[id] ───────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const att = await db.coachingAttendance.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!att) return errorResponse("Attendance not found", 404)
  const data: any = { markedAt: new Date() }
  if (body.status) data.status = body.status
  if (body.notes !== undefined) data.notes = body.notes
  if (body.batchId !== undefined) data.batchId = body.batchId
  const updated = await db.coachingAttendance.update({ where: { id }, data })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_attendance_updated",
    properties: { attendanceId: id },
  })
  return json({ attendance: updated })
}

// ─── DELETE /api/v1/coaching/attendance/[id] ──────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const att = await db.coachingAttendance.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!att) return errorResponse("Attendance not found", 404)
  await db.coachingAttendance.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_attendance_deleted",
    properties: { attendanceId: id },
  })
  return json({ deleted: true })
}
