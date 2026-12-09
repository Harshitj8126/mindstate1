import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/agency/dashboard ──────────────────────────────────────────
// Summary for Agency / Reseller module:
//   - total clients (active + trial + churned + suspended)
//   - active, trial, churned, suspended breakdown
//   - monthly recurring revenue (sum of monthlyFee for active+trial)
//   - monthly cost (sum of costPrice for active+trial)
//   - monthly margin (revenue − cost) + margin %
//   - by client type (restaurant, medical_store, salon, etc.)
//   - by plan tier (starter / growth / professional / business)
//   - average monthly fee / margin
//   - churned in last 30 days (clients with endDate in last 30d)
//   - new clients in last 30 days (startDate in last 30d)
//   - top clients by monthly fee
//   - recent clients (last 5)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "agency") {
    return errorResponse("Agency module is only available for reseller / agency businesses", 403)
  }

  const now = new Date()
  const last30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

  const [
    totalClients,
    byStatus,
    byType,
    byPlan,
    revenueAgg,
    costAgg,
    marginAgg,
    newClients30,
    churned30,
    topClients,
    recentClients,
  ] = await Promise.all([
    db.agencyClient.count({ where: { tenantId: ctx.tenant.id } }),
    db.agencyClient.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.agencyClient.groupBy({ by: ["clientType"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.agencyClient.groupBy({ by: ["planTier"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.agencyClient.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      _sum: { monthlyFee: true },
    }),
    db.agencyClient.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      _sum: { costPrice: true },
    }),
    db.agencyClient.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      _sum: { margin: true },
    }),
    db.agencyClient.count({
      where: { tenantId: ctx.tenant.id, startDate: { gte: last30 } },
    }),
    db.agencyClient.count({
      where: { tenantId: ctx.tenant.id, status: "churned", endDate: { gte: last30 } },
    }),
    db.agencyClient.findMany({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      orderBy: { monthlyFee: "desc" },
      take: 10,
    }),
    db.agencyClient.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ])

  const monthlyRevenue = revenueAgg._sum.monthlyFee || 0
  const monthlyCost = costAgg._sum.costPrice || 0
  const monthlyMargin = marginAgg._sum.margin || 0
  const marginPct = monthlyRevenue > 0 ? (monthlyMargin / monthlyRevenue) * 100 : 0
  const activeCount = (byStatus.find(s => s.status === "active")?._count || 0) + (byStatus.find(s => s.status === "trial")?._count || 0)
  const avgMonthlyFee = activeCount > 0 ? monthlyRevenue / activeCount : 0

  // Approximate annual revenue (MRR × 12)
  const annualRevenue = monthlyRevenue * 12

  return json({
    summary: {
      totalClients,
      activeClients: byStatus.find(s => s.status === "active")?._count || 0,
      trialClients: byStatus.find(s => s.status === "trial")?._count || 0,
      churnedClients: byStatus.find(s => s.status === "churned")?._count || 0,
      suspendedClients: byStatus.find(s => s.status === "suspended")?._count || 0,
      newClients30,
      churned30,
      monthlyRevenue,
      monthlyCost,
      monthlyMargin,
      marginPct,
      avgMonthlyFee,
      annualRevenue,
    },
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status || "active"]: s._count }), {}),
    byType: byType.reduce((acc, c) => ({ ...acc, [c.clientType || "unspecified"]: c._count }), {}),
    byPlan: byPlan.reduce((acc, p) => ({ ...acc, [p.planTier || "growth"]: p._count }), {}),
    topClients,
    recentClients,
  })
}
