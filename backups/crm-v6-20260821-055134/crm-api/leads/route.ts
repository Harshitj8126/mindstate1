import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  // Only real estate tenants can access CRM
  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const priority = req.nextUrl.searchParams.get("priority")
  const search = req.nextUrl.searchParams.get("search")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (priority) where.priority = priority
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
      { preferredLocation: { contains: search } },
    ]
  }

  const [leads, total, byStatus] = await Promise.all([
    db.crmLead.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { propertyInterest: true, siteVisits: true, followUps: true } },
        propertyInterest: { include: { property: { select: { id: true, title: true, location: true, price: true } } } },
      },
    }),
    db.crmLead.count({ where }),
    db.crmLead.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    leads: leads.map((l) => ({
      ...l,
      qualificationScore: computeQualificationScore(l),
    })),
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
  })
}

const leadSchema = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  budget: z.string().optional(),
  preferredLocation: z.string().optional(),
  propertyType: z.string().optional(),
  timeline: z.string().optional(),
  bHKPreference: z.string().optional(),
  furnishingPreference: z.string().optional(),
  loanRequired: z.boolean().optional(),
  notes: z.string().optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  source: z.string().optional(),
  conversationId: z.string().optional(),
  chatbotId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = leadSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const lead = await db.crmLead.create({
    data: {
      ...parsed.data,
      tenantId: ctx.tenant.id,
      qualificationScore: 0,
    },
  })

  // Recompute qualification score
  const score = computeQualificationScore(parsed.data)
  await db.crmLead.update({ where: { id: lead.id }, data: { qualificationScore: score } })

  await logEvent({
    tenantId: ctx.tenant.id,
    chatbotId: parsed.data.chatbotId,
    eventType: "session_started",
    properties: { action: "crm_lead_created", leadId: lead.id },
  })

  return json({ lead: { ...lead, qualificationScore: score } }, 201)
}

// Compute 0-100 qualification score based on how many fields are filled
function computeQualificationScore(lead: any): number {
  const fields = [
    lead.name, lead.phone, lead.email, lead.budget, lead.preferredLocation,
    lead.propertyType, lead.timeline, lead.bHKPreference, lead.furnishingPreference,
    lead.loanRequired !== undefined ? "yes" : null,
  ]
  const filled = fields.filter((f) => f !== null && f !== undefined && f !== "").length
  return Math.round((filled / fields.length) * 100)
}
