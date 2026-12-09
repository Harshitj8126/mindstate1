import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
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
  status: z.enum(["new", "contacted", "qualified", "site-visit", "negotiation", "closed-won", "closed-lost"]).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  source: z.string().optional(),
  assignedAgent: z.string().optional(),
  lastContactedAt: z.string().optional(),
  convertedAt: z.string().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const lead = await db.crmLead.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      propertyInterest: { include: { property: true } },
      siteVisits: { include: { property: true }, orderBy: { scheduledAt: "desc" } },
      followUps: { orderBy: { scheduledAt: "asc" } },
      conversation: { include: { messages: { orderBy: { createdAt: "asc" } } } },
    },
  })
  if (!lead) return errorResponse("Lead not found", 404)

  return json({ lead })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmLead.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Lead not found", 404)

  const updateData: any = { ...parsed.data }
  // Handle date conversions
  if (parsed.data.lastContactedAt) updateData.lastContactedAt = new Date(parsed.data.lastContactedAt)
  if (parsed.data.convertedAt) updateData.convertedAt = new Date(parsed.data.convertedAt)
  // Auto-set convertedAt when status becomes closed-won
  if (parsed.data.status === "closed-won" && !existing.convertedAt) {
    updateData.convertedAt = new Date()
  }

  const lead = await db.crmLead.update({ where: { id }, data: updateData })

  // Recompute qualification score
  const score = computeQualificationScore({ ...existing, ...parsed.data })
  await db.crmLead.update({ where: { id }, data: { qualificationScore: score } })

  return json({ lead: { ...lead, qualificationScore: score } })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.crmLead.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Lead not found", 404)

  await db.crmLead.delete({ where: { id } })
  return json({ success: true })
}

function computeQualificationScore(lead: any): number {
  const fields = [
    lead.name, lead.phone, lead.email, lead.budget, lead.preferredLocation,
    lead.propertyType, lead.timeline, lead.bHKPreference, lead.furnishingPreference,
    lead.loanRequired !== undefined ? "yes" : null,
  ]
  const filled = fields.filter((f) => f !== null && f !== undefined && f !== "").length
  return Math.round((filled / fields.length) * 100)
}
