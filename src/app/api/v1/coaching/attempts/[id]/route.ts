import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAttempt } from "@/lib/coaching-erp/attempt-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const attempt = await getAttempt(ctx.tenant.id, id)
  if (!attempt) return errorResponse("Attempt not found", 404)
  return json({ attempt })
}

// ─── PATCH — update answers (only if in_progress)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const attempt = await db.coachAttempt.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!attempt) return errorResponse("Attempt not found", 404)
  if (attempt.status !== "in_progress") {
    return errorResponse(`Cannot update attempt in status "${attempt.status}"`, 400)
  }
  const updated = await db.coachAttempt.update({
    where: { id },
    data: {
      answersJson: body.answersJson ? (typeof body.answersJson === "string" ? body.answersJson : JSON.stringify(body.answersJson)) : attempt.answersJson,
    },
  })
  return json({ attempt: updated })
}
