import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createExam, listExams } from "@/lib/coaching-erp/exam-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const subject = req.nextUrl.searchParams.get("subject") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listExams(ctx.tenant.id, { batchId, subject, status, fromDate, toDate, limit, offset })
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
    const exam = await createExam(ctx.tenant.id, {
      batchId: body.batchId,
      testSeriesId: body.testSeriesId,
      name: body.name,
      subject: body.subject,
      examDate: body.examDate,
      totalMarks: body.totalMarks,
      durationMinutes: body.durationMinutes,
      passPercentage: body.passPercentage,
      negativeMarkPerWrong: body.negativeMarkPerWrong,
      questionPaperJson: body.questionPaperJson,
      answerKeyJson: body.answerKeyJson,
      createdBy: ctx.user.id,
    })
    return json({ exam }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create exam", 400)
  }
}
