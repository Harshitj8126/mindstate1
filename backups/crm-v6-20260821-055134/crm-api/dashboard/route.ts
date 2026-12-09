import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const now = new Date()
  const next7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const [
    totalLeads,
    leadsByStatus,
    leadsByPriority,
    totalProperties,
    propertiesByStatus,
    propertiesByType,
    upcomingSiteVisits,
    upcomingFollowUps,
    recentLeads,
    highValueLeads,
    convertedLeads,
  ] = await Promise.all([
    db.crmLead.count({ where: { tenantId: ctx.tenant.id } }),
    db.crmLead.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.crmLead.groupBy({ by: ["priority"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.crmProperty.count({ where: { tenantId: ctx.tenant.id } }),
    db.crmProperty.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.crmProperty.groupBy({ by: ["propertyType"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.crmSiteVisit.findMany({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: now }, status: "scheduled" },
      orderBy: { scheduledAt: "asc" },
      take: 10,
      include: { lead: { select: { id: true, name: true, phone: true } }, property: { select: { id: true, title: true, location: true, price: true } } },
    }),
    db.crmFollowUp.findMany({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: now, lte: next7Days }, status: "pending" },
      orderBy: { scheduledAt: "asc" },
      take: 10,
      include: { lead: { select: { id: true, name: true, phone: true, status: true, priority: true } } },
    }),
    db.crmLead.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, phone: true, preferredLocation: true, budget: true, status: true, priority: true, qualificationScore: true, createdAt: true },
    }),
    db.crmLead.findMany({
      where: { tenantId: ctx.tenant.id, priority: "high", status: { in: ["new", "contacted", "qualified"] } },
      orderBy: { qualificationScore: "desc" },
      take: 5,
      select: { id: true, name: true, phone: true, budget: true, preferredLocation: true, bHKPreference: true, qualificationScore: true, status: true },
    }),
    db.crmLead.findMany({
      where: { tenantId: ctx.tenant.id, status: "closed-won" },
      orderBy: { convertedAt: "desc" },
      take: 5,
      select: { id: true, name: true, phone: true, budget: true, preferredLocation: true, convertedAt: true },
    }),
  ])

  // Calculate pipeline value (sum of budgets for non-lost leads)
  const allLeads = await db.crmLead.findMany({
    where: { tenantId: ctx.tenant.id, status: { not: "closed-lost" } },
    select: { budget: true },
  })
  let pipelineValue = 0
  for (const lead of allLeads) {
    // Parse budget ranges like "1-1.5 Cr" → take midpoint in lakhs
    if (lead.budget) {
      const match = lead.budget.match(/([\d.]+)\s*[-–]\s*([\d.]+)\s*(cr|lakh|l)?/i)
      if (match) {
        const min = parseFloat(match[1])
        const max = parseFloat(match[2])
        const unit = (match[3] || "").toLowerCase()
        let multiplier = 1
        if (unit === "cr") multiplier = 10000000
        else if (unit === "l" || unit === "lakh") multiplier = 100000
        pipelineValue += ((min + max) / 2) * multiplier
      }
    }
  }

  // Calculate conversion rate
  const convertedCount = leadsByStatus.find((s) => s.status === "closed-won")?._count || 0
  const lostCount = leadsByStatus.find((s) => s.status === "closed-lost")?._count || 0
  const conversionRate = convertedCount + lostCount > 0 ? Math.round((convertedCount / (convertedCount + lostCount)) * 100) : 0

  return json({
    summary: {
      totalLeads,
      totalProperties,
      upcomingSiteVisits: upcomingSiteVisits.length,
      upcomingFollowUps: upcomingFollowUps.length,
      pipelineValue,
      conversionRate,
      convertedLeads: convertedCount,
    },
    leadsByStatus: leadsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    leadsByPriority: leadsByPriority.reduce((acc, s) => ({ ...acc, [s.priority]: s._count }), {}),
    propertiesByStatus: propertiesByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    propertiesByType: propertiesByType.reduce((acc, s) => ({ ...acc, [s.propertyType]: s._count }), {}),
    upcomingSiteVisits,
    upcomingFollowUps,
    recentLeads,
    highValueLeads,
    convertedLeads,
  })
}
