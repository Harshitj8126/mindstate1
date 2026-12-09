import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const upcoming = req.nextUrl.searchParams.get("upcoming") === "true"

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (upcoming) where.scheduledAt = { gte: new Date() }

  const followUps = await db.crmFollowUp.findMany({
    where,
    orderBy: { scheduledAt: "asc" },
    include: { lead: { select: { id: true, name: true, phone: true, status: true, priority: true } } },
  })

  return json({ followUps })
}

const followUpSchema = z.object({
  leadId: z.string(),
  scheduledAt: z.string(),
  type: z.string().optional(),
  note: z.string().optional(),
  status: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = followUpSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const lead = await db.crmLead.findFirst({ where: { id: parsed.data.leadId, tenantId: ctx.tenant.id } })
  if (!lead) return errorResponse("Lead not found", 404)

  const followUp = await db.crmFollowUp.create({
    data: {
      leadId: parsed.data.leadId,
      tenantId: ctx.tenant.id,
      scheduledAt: new Date(parsed.data.scheduledAt),
      type: parsed.data.type || "call",
      note: parsed.data.note,
      status: parsed.data.status || "pending",
    },
    include: { lead: { select: { id: true, name: true, phone: true } } },
  })

  return json({ followUp }, 201)
}
