import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getExam, updateExam, deleteExam } from "@/lib/coaching-erp/exam-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const exam = await getExam(ctx.tenant.id, id)
  if (!exam) return errorResponse("Exam not found", 404)
  return json({ exam })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await updateExam(ctx.tenant.id, id, body)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_exam_updated",
      properties: { examId: id },
    })
    return json({ exam: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update exam", 400)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  try {
    const result = await deleteExam(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to delete exam", 400)
  }
}
