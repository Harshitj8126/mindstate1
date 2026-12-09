import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/retail/dashboard ──────────────────────────────────────────
// Summary for Kirana / Retail Loyalty module:
//   - total customers (total + active in last 30d)
//   - by tier (bronze/silver/gold/platinum)
//   - total points in circulation
//   - total spent across all customers (lifetime)
//   - total visits
//   - this month: new signups, total spent, points earned (proxy = sum of pointsBalance)
//   - top customers by totalSpent and by pointsBalance
//   - recent customers (last 5)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Retail Loyalty module is only available for kirana / retail stores", 403)
  }

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const last30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

  const [
    totalCustomers,
    activeCustomers,
    byTier,
    pointsAgg,
    spentAgg,
    visitsAgg,
    monthSignups,
    monthSpentAgg,
    topBySpent,
    topByPoints,
    recentCustomers,
  ] = await Promise.all([
    db.kiranaLoyaltyCustomer.count({ where: { tenantId: ctx.tenant.id } }),
    db.kiranaLoyaltyCustomer.count({
      where: { tenantId: ctx.tenant.id, lastVisit: { gte: last30 } },
    }),
    db.kiranaLoyaltyCustomer.groupBy({
      by: ["tier"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.kiranaLoyaltyCustomer.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { pointsBalance: true },
    }),
    db.kiranaLoyaltyCustomer.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { totalSpent: true },
    }),
    db.kiranaLoyaltyCustomer.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { visitsCount: true },
    }),
    db.kiranaLoyaltyCustomer.count({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: monthStart } },
    }),
    db.kiranaLoyaltyCustomer.aggregate({
      // Approximation: month spend = totalSpent for customers whose lastVisit is in this month
      where: { tenantId: ctx.tenant.id, lastVisit: { gte: monthStart } },
      _sum: { totalSpent: true },
    }),
    db.kiranaLoyaltyCustomer.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { totalSpent: "desc" },
      take: 10,
    }),
    db.kiranaLoyaltyCustomer.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { pointsBalance: "desc" },
      take: 10,
    }),
    db.kiranaLoyaltyCustomer.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ])

  const totalPoints = pointsAgg._sum.pointsBalance || 0
  const totalSpent = spentAgg._sum.totalSpent || 0
  const totalVisits = visitsAgg._sum.visitsCount || 0
  const avgSpentPerCustomer = totalCustomers > 0 ? totalSpent / totalCustomers : 0
  const avgVisitsPerCustomer = totalCustomers > 0 ? totalVisits / totalCustomers : 0

  return json({
    summary: {
      totalCustomers,
      activeCustomers,
      totalPoints,
      totalSpent,
      totalVisits,
      monthSignups,
      monthSpent: monthSpentAgg._sum.totalSpent || 0,
      avgSpentPerCustomer,
      avgVisitsPerCustomer,
    },
    byTier: byTier.reduce((acc, t) => ({ ...acc, [t.tier || "bronze"]: t._count }), {}),
    topCustomers: topBySpent,
    topByPoints,
    recentCustomers,
  })
}
