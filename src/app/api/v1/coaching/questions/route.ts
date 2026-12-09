import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createQuestion, listQuestions } from "@/lib/coaching-erp/question-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const subject = req.nextUrl.searchParams.get("subject") || undefined
  const topic = req.nextUrl.searchParams.get("topic") || undefined
  const difficulty = req.nextUrl.searchParams.get("difficulty") || undefined
  const aiGenerated = req.nextUrl.searchParams.get("aiGenerated")
  const questionType = req.nextUrl.searchParams.get("questionType") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listQuestions(ctx.tenant.id, {
    subject, topic, difficulty,
    aiGenerated: aiGenerated === "true" ? true : aiGenerated === "false" ? false : undefined,
    questionType, limit, offset,
  })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  try {
    const q = await createQuestion(ctx.tenant.id, { ...body, createdBy: ctx.user.id })
    return json({ question: q }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create question", 400)
  }
}
