import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createMockTest, listMockTests } from "@/lib/coaching-erp/mock-test-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listMockTests(ctx.tenant.id, limit, offset)
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.batchId || !body.name || !body.subject || !body.examDate || !body.questionPaperJson) {
    return errorResponse("batchId, name, subject, examDate, questionPaperJson are required", 422)
  }
  try {
    const result = await createMockTest(ctx.tenant.id, body)
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create mock test", 400)
  }
}
