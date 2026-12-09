// GET /api/v1/coaching/parent-portal/fees — child fee records with pay links
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyParentJwt, extractParentJwtFromRequest } from "@/lib/coaching-erp/parent-otp-service"
import { getChildFees } from "@/lib/coaching-erp/parent-portal-service"

export async function GET(req: NextRequest) {
  const jwt = extractParentJwtFromRequest(req)
  if (!jwt) return errorResponse("Parent JWT required", 401)
  let auth
  try { auth = verifyParentJwt(jwt) } catch (e: any) { return errorResponse(e.message || "Invalid JWT", 401) }

  try {
    const result = await getChildFees(auth.tenantId, auth.studentId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to load fees", 422)
  }
}
