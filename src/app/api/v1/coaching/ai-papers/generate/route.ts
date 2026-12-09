// POST /api/v1/coaching/ai-papers/generate — generate an AI exam paper via LLM
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateExamPaper } from "@/lib/coaching-erp/ai-paper-service"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  try {
    const result = await generateExamPaper(ctx.tenant.id, {
      batchId: body.batchId,
      subject: body.subject,
      examName: body.examName,
      syllabusJson: body.syllabusJson,
      difficultyDistribution: body.difficultyDistribution,
      questionTypeDistribution: body.questionTypeDistribution,
      totalMarks: body.totalMarks,
      durationMinutes: body.durationMinutes,
      questionCount: body.questionCount,
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to generate AI paper", 422)
  }
}
