import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAttendanceReport } from "@/lib/coaching-erp/attendance-service"

// ─── GET /api/v1/coaching/attendance/report ────────────────────────────────
// Query: studentId, month=YYYY-MM
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const studentId = req.nextUrl.searchParams.get("studentId")
  const month = req.nextUrl.searchParams.get("month")
  if (!studentId || !month) return errorResponse("studentId and month (YYYY-MM) are required", 422)
  try {
    const report = await getAttendanceReport(ctx.tenant.id, { studentId, month })
    return json({ report })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to build report", 400)
  }
}
