import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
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

  const visits = await db.crmSiteVisit.findMany({
    where,
    orderBy: { scheduledAt: "asc" },
    include: {
      lead: { select: { id: true, name: true, phone: true, email: true } },
      property: { select: { id: true, title: true, location: true, price: true } },
    },
  })

  return json({ visits })
}

const visitSchema = z.object({
  leadId: z.string(),
  propertyId: z.string(),
  scheduledAt: z.string(),    // ISO string
  duration: z.number().optional(),
  status: z.string().optional(),
  agentNotes: z.string().optional(),
  customerNotes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = visitSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Verify lead and property belong to tenant
  const [lead, property] = await Promise.all([
    db.crmLead.findFirst({ where: { id: parsed.data.leadId, tenantId: ctx.tenant.id } }),
    db.crmProperty.findFirst({ where: { id: parsed.data.propertyId, tenantId: ctx.tenant.id } }),
  ])
  if (!lead) return errorResponse("Lead not found", 404)
  if (!property) return errorResponse("Property not found", 404)

  const visit = await db.crmSiteVisit.create({
    data: {
      leadId: parsed.data.leadId,
      propertyId: parsed.data.propertyId,
      tenantId: ctx.tenant.id,
      scheduledAt: new Date(parsed.data.scheduledAt),
      duration: parsed.data.duration || 60,
      status: parsed.data.status || "scheduled",
      agentNotes: parsed.data.agentNotes,
      customerNotes: parsed.data.customerNotes,
    },
    include: {
      lead: { select: { id: true, name: true, phone: true } },
      property: { select: { id: true, title: true, location: true } },
    },
  })

  // Update lead status to site-visit
  await db.crmLead.update({
    where: { id: parsed.data.leadId },
    data: { status: "site-visit", lastContactedAt: new Date() },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "site_visit_scheduled", visitId: visit.id, leadId: parsed.data.leadId },
  })

  return json({ visit }, 201)
}
