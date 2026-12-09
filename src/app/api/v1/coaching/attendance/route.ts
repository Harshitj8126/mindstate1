import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { markAttendance, listAttendance } from "@/lib/coaching-erp/attendance-service"

// ─── GET /api/v1/coaching/attendance ───────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const studentId = req.nextUrl.searchParams.get("studentId") || undefined
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listAttendance(ctx.tenant.id, { studentId, batchId, status, fromDate, toDate, limit, offset })
  return json(result)
}

// ─── POST /api/v1/coaching/attendance ──────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.studentId || !body.date || !body.status) {
    return errorResponse("studentId, date, status are required", 422)
  }
  try {
    const att = await markAttendance(ctx.tenant.id, {
      studentId: body.studentId,
      batchId: body.batchId,
      date: body.date,
      status: body.status,
      notes: body.notes,
      markedBy: ctx.user.id,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_attendance_marked_api",
      properties: { attendanceId: att.id, studentId: body.studentId, status: body.status },
    })
    return json({ attendance: att }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to mark attendance", 400)
  }
}
