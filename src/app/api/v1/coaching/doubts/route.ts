// GET /api/v1/coaching/doubts — list doubts (filter: studentId, facultyId, status, channel)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listDoubts, getDoubtStats, createDoubt } from "@/lib/coaching-erp/ai-doubt-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const stats = req.nextUrl.searchParams.get("stats")
  if (stats === "true") {
    const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
    const toDate = req.nextUrl.searchParams.get("toDate") || undefined
    const result = await getDoubtStats(ctx.tenant.id, { fromDate, toDate })
    return json(result)
  }

  const studentId = req.nextUrl.searchParams.get("studentId") || undefined
  const facultyId = req.nextUrl.searchParams.get("facultyId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const channel = req.nextUrl.searchParams.get("channel") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100

  const result = await listDoubts(ctx.tenant.id, { studentId, facultyId, status, channel, limit })
  return json(result)
}

// POST /api/v1/coaching/doubts — create a new doubt (auto-classifies subject if missing)
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  try {
    const result = await createDoubt(ctx.tenant.id, {
      studentId: body.studentId,
      parentPhone: body.parentPhone,
      subject: body.subject,
      question: body.question,
      questionImageUrl: body.questionImageUrl,
      channel: body.channel || "whatsapp",
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create doubt", 422)
  }
}
