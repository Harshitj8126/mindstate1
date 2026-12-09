import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/travel/dashboard ───────────────────────────────────────────
// Summary: total customers, itineraries, bookings, revenue, upcoming trips,
//          bookings by status, by destination, by payment status.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const now = new Date()
  const next30 = new Date(now); next30.setDate(now.getDate() + 30)

  const [
    totalCustomers,
    customersWithPassport,
    totalItineraries,
    activeItineraries,
    totalBookings,
    upcomingBookings,
    upcomingTrips,
    bookingsByStatus,
    bookingsByPayment,
    bookingsByDestination,
    revenue,
    collected,
    pendingCollections,
    recentBookings,
    recentCustomers,
    popularItineraries,
  ] = await Promise.all([
    db.travelCustomer.count({ where: { tenantId: ctx.tenant.id } }),
    db.travelCustomer.count({ where: { tenantId: ctx.tenant.id, passportNumber: { not: null } } }),
    db.travelItinerary.count({ where: { tenantId: ctx.tenant.id } }),
    db.travelItinerary.count({ where: { tenantId: ctx.tenant.id, status: "active" } }),
    db.travelBooking.count({ where: { tenantId: ctx.tenant.id } }),
    db.travelBooking.count({
      where: {
        tenantId: ctx.tenant.id,
        travelDate: { gte: now },
        status: { not: "cancelled" },
      },
    }),
    db.travelBooking.findMany({
      where: {
        tenantId: ctx.tenant.id,
        travelDate: { gte: now, lte: next30 },
        status: { not: "cancelled" },
      },
      orderBy: { travelDate: "asc" },
      take: 10,
      include: {
        customer: { select: { id: true, name: true, phone: true, passportNumber: true } },
        itinerary: { select: { id: true, title: true, duration: true, pricePerPerson: true } },
      },
    }),
    db.travelBooking.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.travelBooking.groupBy({
      by: ["paymentStatus"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.travelBooking.groupBy({
      by: ["destination"],
      where: { tenantId: ctx.tenant.id, status: { not: "cancelled" } },
      _count: true,
    }),
    db.travelBooking.aggregate({
      where: { tenantId: ctx.tenant.id, status: { not: "cancelled" } },
      _sum: { totalAmount: true },
    }),
    db.travelBooking.aggregate({
      where: { tenantId: ctx.tenant.id, paymentStatus: { in: ["paid", "partial"] } },
      _sum: { paidAmount: true },
    }),
    db.travelBooking.aggregate({
      where: { tenantId: ctx.tenant.id, status: { not: "cancelled" } },
      _sum: { totalAmount: true, paidAmount: true },
    }),
    db.travelBooking.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        itinerary: { select: { id: true, title: true, duration: true } },
      },
    }),
    db.travelCustomer.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, phone: true, email: true, passportNumber: true, totalBookings: true, lifetimeValue: true, createdAt: true },
    }),
    db.travelItinerary.findMany({
      where: { tenantId: ctx.tenant.id, status: "active" },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, title: true, destination: true, duration: true, pricePerPerson: true, priceChild: true, maxGroupSize: true, imageUrl: true, status: true },
    }),
  ])

  const totalRevenue = revenue._sum.totalAmount || 0
  const totalCollected = collected._sum.paidAmount || 0
  const totalPending = (pendingCollections._sum.totalAmount || 0) - (pendingCollections._sum.paidAmount || 0)

  return json({
    summary: {
      totalCustomers,
      customersWithPassport,
      totalItineraries,
      activeItineraries,
      totalBookings,
      upcomingBookings,
      upcomingTrips: upcomingTrips.length,
      totalRevenue,
      totalCollected,
      totalPending,
    },
    bookingsByStatus: bookingsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    bookingsByPayment: bookingsByPayment.reduce((acc, p) => ({ ...acc, [p.paymentStatus]: p._count }), {}),
    bookingsByDestination: bookingsByDestination
      .map((d) => ({ destination: d.destination, count: d._count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    upcomingTrips,
    recentBookings,
    recentCustomers,
    popularItineraries,
  })
}
