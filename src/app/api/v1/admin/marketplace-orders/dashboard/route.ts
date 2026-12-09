// Admin marketplace orders: dashboard stats
// GMV today/week/month, order count, average order value, refund rate (stub),
// settlement pending (stub).
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")

  const now = new Date()
  const todayStart = startOfDay(now)
  const weekStart = new Date(todayStart)
  weekStart.setDate(weekStart.getDate() - 7)
  const monthStart = new Date(todayStart)
  monthStart.setDate(monthStart.getDate() - 30)

  const sp = req.nextUrl.searchParams
  const tenantId = sp.get("tenantId") || undefined

  // GMV = sum of grandTotalPaise (in paise → rupees) for non-cancelled orders
  // placed in the window.
  const baseWhere: any = {
    orderState: { notIn: ["cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"] },
  }
  if (tenantId) baseWhere.tenantId = tenantId

  const [todayOrders, weekOrders, monthOrders, totalCancelled, totalRefunded] = await Promise.all([
    db.marketplaceOrder.aggregate({
      _sum: { grandTotalPaise: true },
      _count: true,
      where: { ...baseWhere, placedAt: { gte: todayStart } },
    }),
    db.marketplaceOrder.aggregate({
      _sum: { grandTotalPaise: true },
      _count: true,
      where: { ...baseWhere, placedAt: { gte: weekStart } },
    }),
    db.marketplaceOrder.aggregate({
      _sum: { grandTotalPaise: true },
      _count: true,
      where: { ...baseWhere, placedAt: { gte: monthStart } },
    }),
    db.marketplaceOrder.count({
      where: {
        ...baseWhere,
        orderState: { in: ["cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"] },
        placedAt: { gte: monthStart },
      },
    }),
    db.marketplaceOrder.count({
      where: { ...baseWhere, paymentStatus: "refunded", placedAt: { gte: monthStart } },
    }),
  ])

  const gmvTodayPaise = todayOrders._sum.grandTotalPaise || 0
  const gmvWeekPaise = weekOrders._sum.grandTotalPaise || 0
  const gmvMonthPaise = monthOrders._sum.grandTotalPaise || 0
  const ordersToday = todayOrders._count || 0
  const ordersWeek = weekOrders._count || 0
  const ordersMonth = monthOrders._count || 0
  const avgOrderValuePaise = ordersToday > 0 ? Math.round(gmvTodayPaise / ordersToday) : 0

  // Refund rate = refunded orders / total orders placed in the last 30 days
  const totalOrdersInWindow = ordersMonth + totalCancelled
  const refundRate = totalOrdersInWindow > 0 ? (totalRefunded / totalOrdersInWindow) * 100 : 0

  // Settlement pending — Phase 2 fills this in
  const settlementPendingPaise = 0

  return adminJson({
    gmvTodayPaise,
    gmvWeekPaise,
    gmvMonthPaise,
    gmvTodayRupees: gmvTodayPaise / 100,
    gmvWeekRupees: gmvWeekPaise / 100,
    gmvMonthRupees: gmvMonthPaise / 100,
    ordersToday,
    ordersWeek,
    ordersMonth,
    avgOrderValuePaise,
    avgOrderValueRupees: avgOrderValuePaise / 100,
    refundRate: Math.round(refundRate * 100) / 100,
    refundedOrdersInWindow: totalRefunded,
    cancelledOrdersInWindow: totalCancelled,
    settlementPendingPaise,
    settlementPendingRupees: settlementPendingPaise / 100,
  })
}
