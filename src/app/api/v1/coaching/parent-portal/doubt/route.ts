// POST /api/v1/coaching/parent-portal/doubt — parent raises a new doubt for their child
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyParentJwt, extractParentJwtFromRequest } from "@/lib/coaching-erp/parent-otp-service"
import { getChildInfo } from "@/lib/coaching-erp/parent-portal-service"
import { createDoubt } from "@/lib/coaching-erp/ai-doubt-service"

export async function POST(req: NextRequest) {
  const jwt = extractParentJwtFromRequest(req)
  if (!jwt) return errorResponse("Parent JWT required", 401)
  let auth
  try { auth = verifyParentJwt(jwt) } catch (e: any) { return errorResponse(e.message || "Invalid JWT", 401) }

  const body = await req.json().catch(() => ({}))
  if (!body.question) return errorResponse("question is required", 400)

  try {
    // Verify the child belongs to this parent (scope enforcement)
    const child = await getChildInfo(auth.tenantId, auth.studentId)
    const result = await createDoubt(auth.tenantId, {
      studentId: child.id,
      parentPhone: child.parentPhone || undefined,
      subject: body.subject,
      question: body.question,
      questionImageUrl: body.questionImageUrl,
      channel: "portal",
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to raise doubt", 422)
  }
}
