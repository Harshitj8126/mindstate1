import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { manualGradeAttempt } from "@/lib/coaching-erp/attempt-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (body.manualMarks === undefined || typeof body.manualMarks !== "number") {
    return errorResponse("manualMarks (number) is required", 422)
  }
  try {
    const updated = await manualGradeAttempt(ctx.tenant.id, id, body.manualMarks, ctx.user.id)
    return json({ attempt: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to manually grade attempt", 400)
  }
}
