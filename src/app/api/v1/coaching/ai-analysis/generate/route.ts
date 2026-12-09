// POST /api/v1/coaching/ai-analysis/generate — generate per-exam OR weekly analysis
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generatePerExamAnalysis, generateWeeklyAnalysis } from "@/lib/coaching-erp/ai-analysis-service"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  try {
    if (body.examId) {
      const result = await generatePerExamAnalysis(ctx.tenant.id, { studentId: body.studentId, examId: body.examId })
      return json(result, 201)
    } else {
      const weekStart = body.weekStart || new Date().toISOString()
      const result = await generateWeeklyAnalysis(ctx.tenant.id, { studentId: body.studentId, weekStart })
      return json(result, 201)
    }
  } catch (e: any) {
    return errorResponse(e.message || "Failed to generate analysis", 422)
  }
}
