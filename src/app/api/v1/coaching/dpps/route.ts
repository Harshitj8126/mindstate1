import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createDpp, listDpps } from "@/lib/coaching-erp/dpp-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const subject = req.nextUrl.searchParams.get("subject") || undefined
  const topic = req.nextUrl.searchParams.get("topic") || undefined
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listDpps(ctx.tenant.id, { batchId, subject, topic, fromDate, toDate, limit, offset })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.batchId || !body.subject || !body.topic || !body.name || !body.scheduledDate || !body.submissionDeadline || !body.questionsJson) {
    return errorResponse("batchId, subject, topic, name, scheduledDate, submissionDeadline, questionsJson are required", 422)
  }
  try {
    const dpp = await createDpp(ctx.tenant.id, body)
    return json({ dpp }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create DPP", 400)
  }
}
