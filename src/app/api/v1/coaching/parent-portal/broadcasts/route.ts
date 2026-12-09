// GET /api/v1/coaching/parent-portal/broadcasts — list parent's broadcasts
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyParentJwt, extractParentJwtFromRequest } from "@/lib/coaching-erp/parent-otp-service"
import { getChildBroadcasts } from "@/lib/coaching-erp/parent-portal-service"

export async function GET(req: NextRequest) {
  const jwt = extractParentJwtFromRequest(req)
  if (!jwt) return errorResponse("Parent JWT required", 401)
  let auth
  try { auth = verifyParentJwt(jwt) } catch (e: any) { return errorResponse(e.message || "Invalid parent JWT", 401) }

  try {
    const result = await getChildBroadcasts(auth.tenantId, auth.studentId)
    return json({ broadcasts: result.broadcasts })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to load broadcasts", 422)
  }
}
