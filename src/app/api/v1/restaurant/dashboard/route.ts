import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/restaurant/dashboard ────────────────────────────────────────
// Summary: total menu items, today's reservations, active specials, low-stock alerts,
//          today's party-size total, by category, by reservation status, top items.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const now = new Date()
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(now); dayEnd.setHours(23, 59, 59, 999)

  const [
    totalMenuItems,
    itemsByCategory,
    itemsByVeg,
    unavailableItems,
    todayReservations,
    todaysReservations,
    todaySpecials,
    upcomingReservations,
    reservationsByStatus,
    totalPartySizeToday,
    recentMenuItems,
    todaySpecialDetails,
  ] = await Promise.all([
    db.restMenuItem.count({ where: { tenantId: ctx.tenant.id } }),
    db.restMenuItem.groupBy({ by: ["category"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.restMenuItem.groupBy({ by: ["isVeg"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.restMenuItem.count({ where: { tenantId: ctx.tenant.id, isAvailable: false } }),
    db.restReservation.count({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: dayStart, lte: dayEnd } },
    }),
    db.restReservation.findMany({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: dayStart, lte: dayEnd } },
      orderBy: { scheduledAt: "asc" },
      take: 25,
    }),
    db.restDailySpecial.count({
      where: { tenantId: ctx.tenant.id, availableDate: { gte: dayStart, lte: dayEnd }, isActive: true },
    }),
    db.restReservation.findMany({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: now }, status: { not: "cancelled" } },
      orderBy: { scheduledAt: "asc" },
      take: 10,
    }),
    db.restReservation.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: dayStart, lte: dayEnd } },
      _count: true,
    }),
    db.restReservation.aggregate({
      where: { tenantId: ctx.tenant.id, scheduledAt: { gte: dayStart, lte: dayEnd }, status: { not: "cancelled" } },
      _sum: { partySize: true },
    }),
    db.restMenuItem.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, category: true, price: true, isAvailable: true, isSpecial: true },
    }),
    db.restDailySpecial.findMany({
      where: { tenantId: ctx.tenant.id, availableDate: { gte: dayStart, lte: dayEnd }, isActive: true },
    }),
  ])

  // Low-stock = unavailable items (conceptually items that can't be served right now)
  const lowStockAlerts = unavailableItems

  return json({
    summary: {
      totalMenuItems,
      todaysReservations: todayReservations,
      upcomingReservations: upcomingReservations.length,
      activeSpecials: todaySpecials,
      unavailableItems,
      lowStockAlerts,
      totalGuestsToday: totalPartySizeToday._sum.partySize || 0,
      vegCount: itemsByVeg.find((v) => v.isVeg === true)?._count || 0,
      nonVegCount: itemsByVeg.find((v) => v.isVeg === false)?._count || 0,
    },
    itemsByCategory: itemsByCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    todaysReservationsByStatus: reservationsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    todaysReservations,
    todaySpecials: todaySpecialDetails,
    upcomingReservations,
    recentMenuItems,
  })
}
