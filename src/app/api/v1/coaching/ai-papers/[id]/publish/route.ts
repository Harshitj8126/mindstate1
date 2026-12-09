// POST /api/v1/coaching/ai-papers/[id]/publish — set status=published + create CoachExam (draft)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { publishAiPaper } from "@/lib/coaching-erp/ai-paper-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const { id } = await params
  try {
    const result = await publishAiPaper(ctx.tenant.id, id)
    return json({ examId: result.examId })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to publish AI paper", 422)
  }
}
