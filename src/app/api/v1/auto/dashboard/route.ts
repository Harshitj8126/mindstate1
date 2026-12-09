import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/auto/dashboard ─────────────────────────────────────────────
// Summary: total vehicles, job cards by status, total revenue, service history
//          count, vehicles by fuel type / make, recent job cards, recent
//          service records, vehicles due for service.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)

  const [
    totalVehicles,
    totalJobCards,
    jobCardsByStatus,
    jobCardsByPriority,
    jobCardsByServiceType,
    vehiclesByFuelType,
    vehiclesByMake,
    revenueAgg,
    monthRevenueAgg,
    pendingJobCards,
    inProgressJobCards,
    completedToday,
    totalServiceRecords,
    serviceDueSoon,
    recentJobCards,
    recentServiceRecords,
    upcomingDeliveries,
  ] = await Promise.all([
    db.autoVehicle.count({ where: { tenantId: ctx.tenant.id } }),
    db.autoJobCard.count({ where: { tenantId: ctx.tenant.id } }),
    db.autoJobCard.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.autoJobCard.groupBy({ by: ["priority"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.autoJobCard.groupBy({ by: ["serviceType"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.autoVehicle.groupBy({ by: ["fuelType"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.autoVehicle.groupBy({ by: ["make"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.autoJobCard.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["completed", "delivered"] } },
      _sum: { totalAmount: true, laborCharge: true, partsTotal: true },
    }),
    db.autoJobCard.aggregate({
      where: {
        tenantId: ctx.tenant.id,
        status: { in: ["completed", "delivered"] },
        completedAt: { gte: monthStart },
      },
      _sum: { totalAmount: true },
    }),
    db.autoJobCard.count({ where: { tenantId: ctx.tenant.id, status: "pending" } }),
    db.autoJobCard.count({ where: { tenantId: ctx.tenant.id, status: "in-progress" } }),
    db.autoJobCard.count({
      where: {
        tenantId: ctx.tenant.id,
        status: "completed",
        completedAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
    }),
    db.autoServiceRecord.count({ where: { tenantId: ctx.tenant.id } }),
    db.autoVehicle.count({
      where: { tenantId: ctx.tenant.id, nextServiceDue: { gte: now, lte: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000) } },
    }),
    db.autoJobCard.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: {
        vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true, fuelType: true } },
      },
    }),
    db.autoServiceRecord.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { serviceDate: "desc" },
      take: 25,
      include: {
        vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true, fuelType: true, odometer: true } },
      },
    }),
    db.autoJobCard.findMany({
      where: {
        tenantId: ctx.tenant.id,
        estimatedDelivery: { gte: now },
        status: { in: ["pending", "diagnosed", "in-progress"] },
      },
      orderBy: { estimatedDelivery: "asc" },
      take: 10,
      include: {
        vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true } },
      },
    }),
  ])

  // Average job card value
  const completedCount = jobCardsByStatus.find((s) => s.status === "completed")?._count || 0
  const deliveredCount = jobCardsByStatus.find((s) => s.status === "delivered")?._count || 0
  const billedCount = completedCount + deliveredCount
  const totalRevenue = revenueAgg._sum.totalAmount || 0
  const avgJobValue = billedCount > 0 ? totalRevenue / billedCount : 0

  return json({
    summary: {
      totalVehicles,
      totalJobCards,
      pendingJobCards,
      inProgressJobCards,
      completedToday,
      totalServiceRecords,
      serviceDueSoon,
      totalRevenue,
      monthRevenue: monthRevenueAgg._sum.totalAmount || 0,
      avgJobValue,
      laborRevenue: revenueAgg._sum.laborCharge || 0,
      partsRevenue: revenueAgg._sum.partsTotal || 0,
    },
    jobCardsByStatus: jobCardsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    jobCardsByPriority: jobCardsByPriority.reduce((acc, p) => ({ ...acc, [p.priority]: p._count }), {}),
    jobCardsByServiceType: jobCardsByServiceType.reduce((acc, s) => ({ ...acc, [s.serviceType]: s._count }), {}),
    vehiclesByFuelType: vehiclesByFuelType.reduce((acc, f) => ({ ...acc, [f.fuelType]: f._count }), {}),
    vehiclesByMake: vehiclesByMake.reduce((acc, m) => ({ ...acc, [m.make]: m._count }), {}),
    recentJobCards,
    serviceHistory: recentServiceRecords,
    upcomingDeliveries,
  })
}
