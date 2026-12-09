import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/salon/dashboard ──────────────────────────────────────────
// Summary: total services, stylists, appointments by status / source, revenue
//          from completed appointments (total + this month), appointments
//          scheduled today / upcoming, top services by booking count, top
//          stylists by rating & appointment count.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module is only available for salon / beauty parlor businesses", 403)
  }

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)

  const [
    totalServices,
    activeServices,
    totalStylists,
    activeStylists,
    totalAppointments,
    appointmentsByStatus,
    appointmentsBySource,
    servicesByCategory,
    revenueAgg,
    monthRevenueAgg,
    bookedToday,
    completedToday,
    cancelledToday,
    upcomingAppointments,
    topServices,
    topStylists,
  ] = await Promise.all([
    db.salonService.count({ where: { tenantId: ctx.tenant.id } }),
    db.salonService.count({ where: { tenantId: ctx.tenant.id, isAvailable: true } }),
    db.salonStylist.count({ where: { tenantId: ctx.tenant.id } }),
    db.salonStylist.count({ where: { tenantId: ctx.tenant.id, isActive: true } }),
    db.salonAppointment.count({ where: { tenantId: ctx.tenant.id } }),
    db.salonAppointment.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.salonAppointment.groupBy({ by: ["source"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.salonService.groupBy({ by: ["category"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.salonAppointment.aggregate({
      where: { tenantId: ctx.tenant.id, status: "completed" },
      _sum: { price: true },
    }),
    db.salonAppointment.aggregate({
      where: { tenantId: ctx.tenant.id, status: "completed", scheduledAt: { gte: monthStart } },
      _sum: { price: true },
    }),
    db.salonAppointment.count({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: todayStart, lt: todayEnd } },
    }),
    db.salonAppointment.count({
      where: {
        tenantId: ctx.tenant.id,
        status: "completed",
        scheduledAt: { gte: todayStart, lt: todayEnd },
      },
    }),
    db.salonAppointment.count({
      where: {
        tenantId: ctx.tenant.id,
        status: "cancelled",
        scheduledAt: { gte: todayStart, lt: todayEnd },
      },
    }),
    db.salonAppointment.findMany({
      where: {
        tenantId: ctx.tenant.id,
        scheduledAt: { gte: now },
        status: { in: ["booked"] },
      },
      orderBy: { scheduledAt: "asc" },
      take: 10,
      include: {
        service: { select: { id: true, name: true, category: true, duration: true, price: true } },
        stylist: { select: { id: true, name: true } },
      },
    }),
    db.salonService.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { _count: { select: { appointments: true } } },
    }),
    db.salonStylist.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { rating: "desc" },
      take: 8,
      include: { _count: { select: { appointments: true } } },
    }),
  ])

  // Average service price
  const avgServicePrice = totalServices > 0 ? (topServices.reduce((acc, s) => acc + s.price, 0) / topServices.length) : 0

  // Average revenue per appointment (completed)
  const completedCount = appointmentsByStatus.find((s) => s.status === "completed")?._count || 0
  const totalRevenue = revenueAgg._sum.price || 0
  const avgRevenue = completedCount > 0 ? totalRevenue / completedCount : 0

  return json({
    summary: {
      totalServices,
      activeServices,
      totalStylists,
      activeStylists,
      totalAppointments,
      bookedToday,
      completedToday,
      cancelledToday,
      totalRevenue,
      monthRevenue: monthRevenueAgg._sum.price || 0,
      avgRevenue,
      avgServicePrice,
    },
    appointmentsByStatus: appointmentsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    appointmentsBySource: appointmentsBySource.reduce((acc, s) => ({ ...acc, [s.source]: s._count }), {}),
    servicesByCategory: servicesByCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    upcomingAppointments,
    topServices,
    topStylists,
  })
}
