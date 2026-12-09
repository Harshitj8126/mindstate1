// GET /api/v1/coaching/parent-portal/results — child published report cards
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyParentJwt, extractParentJwtFromRequest } from "@/lib/coaching-erp/parent-otp-service"
import { getChildResults } from "@/lib/coaching-erp/parent-portal-service"

export async function GET(req: NextRequest) {
  const jwt = extractParentJwtFromRequest(req)
  if (!jwt) return errorResponse("Parent JWT required", 401)
  let auth
  try { auth = verifyParentJwt(jwt) } catch (e: any) { return errorResponse(e.message || "Invalid JWT", 401) }

  try {
    const result = await getChildResults(auth.tenantId, auth.studentId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to load results", 422)
  }
}
