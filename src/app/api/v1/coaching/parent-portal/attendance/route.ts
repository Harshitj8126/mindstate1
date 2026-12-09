// GET /api/v1/coaching/parent-portal/attendance?month=YYYY-MM — child attendance
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyParentJwt, extractParentJwtFromRequest } from "@/lib/coaching-erp/parent-otp-service"
import { getChildAttendance } from "@/lib/coaching-erp/parent-portal-service"

export async function GET(req: NextRequest) {
  const jwt = extractParentJwtFromRequest(req)
  if (!jwt) return errorResponse("Parent JWT required", 401)
  let auth
  try { auth = verifyParentJwt(jwt) } catch (e: any) { return errorResponse(e.message || "Invalid JWT", 401) }

  const month = req.nextUrl.searchParams.get("month") || new Date().toISOString().slice(0, 7)
  try {
    const report = await getChildAttendance(auth.tenantId, auth.studentId, month)
    return json(report)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to load attendance", 422)
  }
}
