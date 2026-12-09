import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { startAttempt, listAttempts } from "@/lib/coaching-erp/attempt-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const examId = req.nextUrl.searchParams.get("examId") || undefined
  const dppId = req.nextUrl.searchParams.get("dppId") || undefined
  const studentId = req.nextUrl.searchParams.get("studentId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listAttempts(ctx.tenant.id, { examId, dppId, studentId, status, limit, offset })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.studentId) {
    return errorResponse("studentId is required (and examId | dppId | mockTestId)", 422)
  }
  if (!body.examId && !body.dppId && !body.mockTestId) {
    return errorResponse("One of examId, dppId, mockTestId is required", 422)
  }
  try {
    const attempt = await startAttempt(ctx.tenant.id, {
      examId: body.examId,
      dppId: body.dppId,
      mockTestId: body.mockTestId,
      studentId: body.studentId,
    })
    return json({ attempt }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to start attempt", 400)
  }
}
