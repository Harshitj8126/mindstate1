// POST /api/v1/coaching/doubts/[id]/faculty-reply — faculty replies to a doubt
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { facultyReply } from "@/lib/coaching-erp/ai-doubt-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (!body.reply) return errorResponse("reply is required", 400)
  if (!body.facultyId) return errorResponse("facultyId is required", 400)
  try {
    const result = await facultyReply(ctx.tenant.id, id, body.reply, body.facultyId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to record faculty reply", 422)
  }
}
