// ─────────────────────────────────────────────────────────────────────────────
// Salon revenue dashboard — week/month metrics (Tangible-style).
// ─────────────────────────────────────────────────────────────────────────────
// Period selector: week (Mon-Sun) | month (1st-to-1st), with offset ≤ 0
// (no future). Computes:
//   - grandTotal (excludes FREE)
//   - 5 buckets: CASH | UPI | CARD | PENDING | FREE
//   - totalAppointments
//   - completedCount + cancelledCount + noShowCount
//   - averageTicket
//   - topStylists (by revenue)
//   - topServices (by revenue)
//   - revenueByDay (chart data)
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "./db"
import { startOfWeek, startOfMonth, addDays } from "./salon-scheduling"

export interface RevenuePeriod {
  kind: "week" | "month"
  offset: number  // 0=current, -1=previous, -2=two-ago…
  start: Date
  end: Date
  label: string
}

export interface RevenueBucket {
  paymentMode: string
  count: number
  amount: number
}

export interface RevenueDashboard {
  period: RevenuePeriod
  grandTotal: number
  totalAppointments: number
  completedCount: number
  cancelledCount: number
  noShowCount: number
  averageTicket: number
  buckets: RevenueBucket[]
  topStylists: Array<{ stylistId: string; stylistName: string; revenue: number; count: number; color: string }>
  topServices: Array<{ serviceId: string; serviceName: string; category: string; revenue: number; count: number }>
  revenueByDay: Array<{ date: string; revenue: number; count: number }>
}

export function resolvePeriod(kind: "week" | "month", offset: number): RevenuePeriod {
  if (offset > 0) offset = 0  // no future
  const now = new Date()
  let start: Date
  let end: Date
  let label: string

  if (kind === "week") {
    start = startOfWeek(now)
    start = addDays(start, offset * 7)
    end = addDays(start, 7)
    const weekNum = Math.ceil((start.getTime() - new Date(start.getFullYear(), 0, 1).getTime()) / (7 * 86400 * 1000))
    label = `Week ${weekNum} · ${start.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} – ${addDays(end, -1).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}`
  } else {
    start = startOfMonth(now)
    start.setMonth(start.getMonth() + offset)
    end = new Date(start.getFullYear(), start.getMonth() + 1, 1)
    label = start.toLocaleDateString("en-IN", { month: "long", year: "numeric" })
  }

  return { kind, offset, start, end, label }
}

export async function getRevenueDashboard(
  tenantId: string,
  kind: "week" | "month",
  offset: number
): Promise<RevenueDashboard> {
  const period = resolvePeriod(kind, offset)

  const appointments = await db.salonAppointment.findMany({
    where: {
      tenantId,
      scheduledAt: { gte: period.start, lt: period.end },
    },
    include: {
      service: { select: { id: true, name: true, category: true } },
      stylist: { select: { id: true, name: true, color: true } },
    },
  })

  // Filter out cancelled + no-show from revenue (Tangible counts only confirmed/completed)
  const revenueAppointments = appointments.filter(a => a.status === "completed" || a.status === "booked" || a.status === "confirmed")

  // Group by paymentMode bucket
  const bucketMap = new Map<string, RevenueBucket>()
  for (const a of revenueAppointments) {
    const mode = a.paymentStatus === "free" ? "FREE"
                : a.paymentStatus === "pending" ? "PENDING"
                : a.paymentMode?.toUpperCase() || "PENDING"
    const existing = bucketMap.get(mode) || { paymentMode: mode, count: 0, amount: 0 }
    existing.count++
    // Exclude FREE from revenue
    if (mode !== "FREE") existing.amount += a.paidAmount || a.price
    bucketMap.set(mode, existing)
  }
  const buckets = Array.from(bucketMap.values())

  // Grand total (excludes FREE)
  const grandTotal = buckets.filter(b => b.paymentMode !== "FREE").reduce((sum, b) => sum + b.amount, 0)

  // Top stylists by revenue
  const stylistMap = new Map<string, { stylistId: string; stylistName: string; revenue: number; count: number; color: string }>()
  for (const a of revenueAppointments) {
    if (!a.stylistId) continue
    const existing = stylistMap.get(a.stylistId) || {
      stylistId: a.stylistId,
      stylistName: a.stylist?.name || "Unknown",
      revenue: 0,
      count: 0,
      color: a.stylist?.color || "#7c3aed",
    }
    if (a.paymentStatus !== "free") existing.revenue += a.paidAmount || a.price
    existing.count++
    stylistMap.set(a.stylistId, existing)
  }
  const topStylists = Array.from(stylistMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 10)

  // Top services by revenue
  const serviceMap = new Map<string, { serviceId: string; serviceName: string; category: string; revenue: number; count: number }>()
  for (const a of revenueAppointments) {
    const existing = serviceMap.get(a.serviceId) || {
      serviceId: a.serviceId,
      serviceName: a.service.name,
      category: a.service.category,
      revenue: 0,
      count: 0,
    }
    if (a.paymentStatus !== "free") existing.revenue += a.paidAmount || a.price
    existing.count++
    serviceMap.set(a.serviceId, existing)
  }
  const topServices = Array.from(serviceMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 10)

  // Revenue by day (for chart)
  const dayMap = new Map<string, { date: string; revenue: number; count: number }>()
  const days = kind === "week" ? 7 : new Date(period.end.getFullYear(), period.end.getMonth(), 0).getDate()
  for (let i = 0; i < days; i++) {
    const day = addDays(period.start, i)
    if (day >= period.end) break
    const dateKey = day.toISOString().slice(0, 10)
    dayMap.set(dateKey, { date: dateKey, revenue: 0, count: 0 })
  }
  for (const a of revenueAppointments) {
    const dateKey = a.scheduledAt.toISOString().slice(0, 10)
    const existing = dayMap.get(dateKey)
    if (existing) {
      if (a.paymentStatus !== "free") existing.revenue += a.paidAmount || a.price
      existing.count++
    }
  }
  const revenueByDay = Array.from(dayMap.values())

  return {
    period,
    grandTotal,
    totalAppointments: appointments.length,
    completedCount: appointments.filter(a => a.status === "completed").length,
    cancelledCount: appointments.filter(a => a.status === "cancelled").length,
    noShowCount: appointments.filter(a => a.status === "no-show").length,
    averageTicket: revenueAppointments.length > 0 ? grandTotal / revenueAppointments.length : 0,
    buckets,
    topStylists,
    topServices,
    revenueByDay,
  }
}
