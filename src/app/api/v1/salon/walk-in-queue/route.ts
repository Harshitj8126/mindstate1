import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { issueWalkInToken, getActiveWalkInQueue, callNextToken, getEstimatedWaitTime } from "@/lib/salon-waitlist"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/walk-in-queue — list active tokens + estimated wait
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const [queueResult, waitResult] = await Promise.all([
    getActiveWalkInQueue(ctx.tenant.id),
    getEstimatedWaitTime(ctx.tenant.id),
  ])
  return json({
    queue: queueResult.success ? queueResult.data : [],
    estimatedWaitMin: waitResult.success ? waitResult.data.estimatedWaitMin : 0,
  })
}

const issueSchema = z.object({
  customerName: z.string().min(1),
  customerPhone: z.string().optional(),
  serviceId: z.string().optional(),
  stylistId: z.string().optional(),
})

// POST /api/v1/salon/walk-in-queue?action=issue|call-next
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const action = req.nextUrl.searchParams.get("action") || "issue"
  const body = await req.json().catch(() => ({}))

  if (action === "issue") {
    const parsed = issueSchema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await issueWalkInToken({
      tenantId: ctx.tenant.id,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone,
      serviceId: parsed.data.serviceId,
      stylistId: parsed.data.stylistId,
    })
    if (!result.success) return errorResponse(result.error, 400)
    return json({ token: result.data }, 201)
  }
  if (action === "call-next") {
    const schema = z.object({ stylistId: z.string().optional() })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await callNextToken(ctx.tenant.id, parsed.data.stylistId)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ token: result.data })
  }
  return errorResponse("Unknown action", 400)
}
