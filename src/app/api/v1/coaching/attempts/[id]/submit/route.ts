import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { submitAttempt } from "@/lib/coaching-erp/attempt-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (!body.answersJson) {
    return errorResponse("answersJson is required", 422)
  }
  try {
    const updated = await submitAttempt(ctx.tenant.id, id, body.answersJson)
    return json({ attempt: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to submit attempt", 400)
  }
}
