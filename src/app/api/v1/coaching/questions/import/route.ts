import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { importQuestions } from "@/lib/coaching-erp/question-service"

// ─── POST /api/v1/coaching/questions/import ────────────────────────────────
// Body: { questions: [...] } — bulk import (up to 500 at a time)
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!Array.isArray(body.questions)) {
    return errorResponse("questions array is required", 422)
  }
  if (body.questions.length === 0) {
    return errorResponse("questions array cannot be empty", 422)
  }
  if (body.questions.length > 500) {
    return errorResponse("Max 500 questions per import", 422)
  }
  try {
    const result = await importQuestions(ctx.tenant.id, body.questions)
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to import questions", 400)
  }
}
