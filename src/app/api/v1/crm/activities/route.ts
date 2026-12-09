import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/activities?leadId=...&bookingId=...&type=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const leadId = req.nextUrl.searchParams.get("leadId")
  const bookingId = req.nextUrl.searchParams.get("bookingId")
  const type = req.nextUrl.searchParams.get("type")
  const where: any = { tenantId: ctx.tenant.id }
  if (leadId) where.leadId = leadId
  if (bookingId) where.bookingId = bookingId
  if (type) where.type = type

  const activities = await db.crmActivity.findMany({
    where, orderBy: { createdAt: "desc" }, take: 50,
  })
  return json({ activities, count: activities.length })
}

const activitySchema = z.object({
  leadId: z.string().optional(), bookingId: z.string().optional(),
  type: z.string().min(1), title: z.string().min(1),
  description: z.string().optional(), outcome: z.string().optional(),
  scheduledAt: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = activitySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const activity = await db.crmActivity.create({
    data: {
      tenantId: ctx.tenant.id,
      ...parsed.data,
      scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
      agentId: ctx.user.id,
    },
  })
  return json({ activity }, 201)
}
