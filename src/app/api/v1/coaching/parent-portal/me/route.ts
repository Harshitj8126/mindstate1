// GET /api/v1/coaching/parent-portal/me — verify parent JWT + return child info
// Uses parent JWT verification (NOT getAuthContext — parent is not a logged-in user).
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyParentJwt, extractParentJwtFromRequest, getParentScope } from "@/lib/coaching-erp/parent-otp-service"
import { getChildInfo } from "@/lib/coaching-erp/parent-portal-service"

export async function GET(req: NextRequest) {
  const jwt = extractParentJwtFromRequest(req)
  if (!jwt) return errorResponse("Parent JWT required (Authorization: Bearer or ?token=)", 401)
  let auth
  try {
    auth = verifyParentJwt(jwt)
  } catch (e: any) {
    return errorResponse(e.message || "Invalid JWT", 401)
  }
  try {
    const child = await getChildInfo(auth.tenantId, auth.studentId)
    const scope = getParentScope(auth.tenantId, auth.studentId)
    return json({ child, scope, tenantId: auth.tenantId })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to load child info", 422)
  }
}
