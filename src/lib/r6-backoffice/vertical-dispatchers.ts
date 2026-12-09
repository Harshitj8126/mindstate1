// src/lib/r6-backoffice/vertical-dispatchers.ts
//
// R6 Back-Office Assistant — Phase 1A: Per-Vertical Back-Office Dispatchers.
// Each dispatcher switches on businessType + calls the relevant vertical-specific
// service. Returns a normalized Fact that is vertical-agnostic.

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6SalesSummary {
  businessType: string
  todayRevenue: number
  todayOrders: number
  todayProfit?: number
  weekRevenue: number
  monthRevenue: number
  topProducts: Array<{ name: string; quantity: number; revenue: number }>
  paymentMethodBreakdown?: { cash: number; upi: number; card: number; other: number }
}

export interface R6StaffSummary {
  businessType: string
  shiftsToday: number
  presentCount: number
  absentCount: number
  lateArrivals: number
  noShows: number
  onLeave: number
  staff: Array<{ name: string; role: string; shiftStart: string; shiftEnd: string; status: string }>
}

export interface R6ComplianceSummary {
  businessType: string
  items: Array<{
    id: string
    type: string
    source: string
    dueDate: Date
    status: string
    daysUntilDue: number
  }>
}

export interface R6KhaataSummary {
  totalOutstanding: number
  customersWithDues: number
  agingBuckets: { "0-7": number; "8-15": number; "16-30": number; "31-60": number; "60+": number }
  topDebtors: Array<{ customerId: string; customerName: string; balance: number; oldestDueDays: number }>
}

export interface R6InventorySummary {
  lowStockCount: number
  criticalStockCount: number
  totalStockValue: number
}

// ─── 1. getSalesReport ──────────────────────────────────────────────────────────

export async function getSalesReport(tenantId: string, businessType: string): Promise<R6SalesSummary> {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const startOfWeek = new Date(Date.now() - 7 * 86400000)
  const startOfMonth = new Date()
  startOfMonth.setDate(1)
  startOfMonth.setHours(0, 0, 0, 0)

  const base: R6SalesSummary = {
    businessType, todayRevenue: 0, todayOrders: 0, weekRevenue: 0, monthRevenue: 0, topProducts: [],
  }

  try {
    if (businessType === "retail" || businessType === "services") {
      const [todayOrders, weekAgg, monthAgg] = await Promise.all([
        db.orderEvent.findMany({
          where: { tenantId, createdAt: { gte: startOfToday }, status: { not: "cancelled" } },
          select: { totalAmount: true, items: true },
        }).catch(() => []),
        db.orderEvent.aggregate({
          where: { tenantId, createdAt: { gte: startOfWeek }, status: { not: "cancelled" } },
          _sum: { totalAmount: true },
        }).catch(() => ({ _sum: { totalAmount: 0 } })),
        db.orderEvent.aggregate({
          where: { tenantId, createdAt: { gte: startOfMonth }, status: { not: "cancelled" } },
          _sum: { totalAmount: true },
        }).catch(() => ({ _sum: { totalAmount: 0 } })),
      ])
      base.todayRevenue = todayOrders.reduce((s, o) => s + o.totalAmount, 0)
      base.todayOrders = todayOrders.length
      base.weekRevenue = weekAgg._sum?.totalAmount || 0
      base.monthRevenue = monthAgg._sum?.totalAmount || 0

      const productMap = new Map<string, { quantity: number; revenue: number }>()
      for (const o of todayOrders) {
        try {
          const items = JSON.parse(o.items || "[]")
          for (const item of items) {
            const name = item.name || item.productName || "Unknown"
            const qty = item.quantity || 1
            const lineTotal = item.lineTotal || item.total || 0
            const existing = productMap.get(name) || { quantity: 0, revenue: 0 }
            existing.quantity += qty
            existing.revenue += lineTotal
            productMap.set(name, existing)
          }
        } catch {}
      }
      base.topProducts = Array.from(productMap.entries())
        .map(([name, data]) => ({ name, quantity: data.quantity, revenue: data.revenue }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
    } else {
      const [todayInvoices, weekAgg, monthAgg] = await Promise.all([
        db.universalInvoice.findMany({
          where: { tenantId, kind: "invoice", issuedAt: { gte: startOfToday }, status: { notIn: ["void", "cancelled"] } },
          select: { grandTotal: true, paymentMethod: true },
        }).catch(() => []),
        db.universalInvoice.aggregate({
          where: { tenantId, kind: "invoice", issuedAt: { gte: startOfWeek }, status: { notIn: ["void", "cancelled"] } },
          _sum: { grandTotal: true },
        }).catch(() => ({ _sum: { grandTotal: 0 } })),
        db.universalInvoice.aggregate({
          where: { tenantId, kind: "invoice", issuedAt: { gte: startOfMonth }, status: { notIn: ["void", "cancelled"] } },
          _sum: { grandTotal: true },
        }).catch(() => ({ _sum: { grandTotal: 0 } })),
      ])
      base.todayRevenue = todayInvoices.reduce((s, i) => s + i.grandTotal, 0)
      base.todayOrders = todayInvoices.length
      base.weekRevenue = weekAgg._sum?.grandTotal || 0
      base.monthRevenue = monthAgg._sum?.grandTotal || 0

      const breakdown = { cash: 0, upi: 0, card: 0, other: 0 }
      for (const inv of todayInvoices) {
        const method = (inv.paymentMethod || "other") as keyof typeof breakdown
        if (method in breakdown) breakdown[method] += inv.grandTotal
        else breakdown.other += inv.grandTotal
      }
      base.paymentMethodBreakdown = breakdown
    }
  } catch (err: any) {
    console.warn(`[r6-dispatch] getSalesReport failed for ${businessType}:`, err?.message || err)
  }
  return base
}

// ─── 2. getStaffSchedule ───────────────────────────────────────────────────────

export async function getStaffSchedule(tenantId: string, businessType: string, date: Date = new Date()): Promise<R6StaffSummary> {
  const startOfDay = new Date(date)
  startOfDay.setHours(0, 0, 0, 0)
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  const base: R6StaffSummary = {
    businessType, shiftsToday: 0, presentCount: 0, absentCount: 0, lateArrivals: 0, noShows: 0, onLeave: 0, staff: [],
  }

  try {
    if (businessType === "restaurant") {
      const shifts = await (db as any).restStaffShift?.findMany({
        where: { tenantId, shiftStart: { gte: startOfDay, lt: endOfDay } },
      }).catch(() => []) || []
      base.shiftsToday = shifts.length
      base.presentCount = shifts.filter((s: any) => s.status === "present" || s.status === "completed").length
      base.absentCount = shifts.filter((s: any) => s.status === "absent").length
      base.noShows = shifts.filter((s: any) => s.status === "absent").length
      base.staff = shifts.map((s: any) => ({
        name: s.staffName || "Unknown", role: s.role || "staff",
        shiftStart: s.shiftStart?.toISOString() || "", shiftEnd: s.shiftEnd?.toISOString() || "",
        status: s.status || "scheduled",
      }))
    } else if (businessType === "salon") {
      const attendance = await (db as any).salonAttendance?.findMany({
        where: { tenantId, date: startOfDay },
      }).catch(() => []) || []
      base.shiftsToday = attendance.length
      base.presentCount = attendance.filter((a: any) => a.status === "present").length
      base.absentCount = attendance.filter((a: any) => a.status === "absent").length
      base.lateArrivals = attendance.filter((a: any) => a.status === "late").length
      base.noShows = attendance.filter((a: any) => a.status === "absent").length
      const onLeave = await (db as any).salonLeave?.findMany({
        where: { tenantId, startDate: { lte: startOfDay }, endDate: { gte: startOfDay }, status: "approved" },
      }).catch(() => []) || []
      base.onLeave = onLeave.length
    } else if (businessType === "msme" || businessType === "services" || businessType === "d2c_brands") {
      const timesheets = await (db as any).msmeTimesheet?.findMany({
        where: { tenantId, date: startOfDay },
      }).catch(() => []) || []
      base.shiftsToday = timesheets.length
      base.presentCount = timesheets.filter((t: any) => t.endTime != null).length
      base.staff = timesheets.map((t: any) => ({
        name: t.employeeName || "Unknown", role: "worker",
        shiftStart: t.startTime || "", shiftEnd: t.endTime || "",
        status: t.endTime ? "completed" : "present",
      }))
    } else {
      const shifts = await db.staffSchedule.findMany({
        where: { tenantId, shiftStart: { gte: startOfDay, lt: endOfDay } },
      }).catch(() => [])
      base.shiftsToday = shifts.length
      base.presentCount = shifts.filter((s) => s.status === "present" || s.status === "completed").length
      base.absentCount = shifts.filter((s) => s.status === "absent").length
      base.noShows = shifts.filter((s) => s.status === "absent").length
      base.staff = shifts.map((s) => ({
        name: s.staffName, role: s.role || "staff",
        shiftStart: s.shiftStart.toISOString(), shiftEnd: s.shiftEnd.toISOString(),
        status: s.status,
      }))
    }
  } catch (err: any) {
    console.warn(`[r6-dispatch] getStaffSchedule failed for ${businessType}:`, err?.message || err)
  }
  return base
}

// ─── 3. getComplianceItems ─────────────────────────────────────────────────────

export async function getComplianceItems(tenantId: string, businessType: string): Promise<R6ComplianceSummary> {
  const items: R6ComplianceSummary["items"] = []
  const now = new Date()

  try {
    const trackerItems = await db.r7ComplianceTracker.findMany({
      where: { tenantId },
      select: { id: true, complianceType: true, dueDate: true, status: true },
    }).catch(() => [])
    for (const item of trackerItems) {
      items.push({
        id: item.id, type: item.complianceType, source: "R7ComplianceTracker",
        dueDate: item.dueDate, status: item.status,
        daysUntilDue: Math.ceil((item.dueDate.getTime() - now.getTime()) / 86400000),
      })
    }

    if (businessType === "restaurant") {
      const licenses = await (db as any).restComplianceLicense?.findMany({
        where: { tenantId }, select: { id: true, licenseType: true, validUntil: true },
      }).catch(() => []) || []
      for (const lic of licenses) {
        const dueDate = lic.validUntil ? new Date(lic.validUntil) : null
        if (!dueDate) continue
        items.push({
          id: lic.id, type: lic.licenseType || "license_renewal", source: "RestComplianceLicense",
          dueDate, status: dueDate < now ? "overdue" : "pending",
          daysUntilDue: Math.ceil((dueDate.getTime() - now.getTime()) / 86400000),
        })
      }
    }
  } catch (err: any) {
    console.warn(`[r6-dispatch] getComplianceItems failed for ${businessType}:`, err?.message || err)
  }
  return { businessType, items }
}

// ─── 4. getKhaataDues ──────────────────────────────────────────────────────────

export async function getKhaataDues(tenantId: string, _businessType: string): Promise<R6KhaataSummary> {
  const base: R6KhaataSummary = {
    totalOutstanding: 0, customersWithDues: 0,
    agingBuckets: { "0-7": 0, "8-15": 0, "16-30": 0, "31-60": 0, "60+": 0 },
    topDebtors: [],
  }

  try {
    const { getKhataAging } = await import("../kirana/khata-analytics-service")
    const aging = await getKhataAging({ tenantId, includeZero: false, topNPerBucket: 3 })
    base.totalOutstanding = aging.totalOutstanding || 0
    base.customersWithDues = aging.totalCustomers || 0
    if (aging.buckets && Array.isArray(aging.buckets)) {
      for (const bucket of aging.buckets) {
        const label = bucket.label || bucket.bucket || ""
        const total = bucket.totalAmount || bucket.total || 0
        if (label.includes("0") || label.includes("7")) base.agingBuckets["0-7"] += total
        else if (label.includes("8") || label.includes("15")) base.agingBuckets["8-15"] += total
        else if (label.includes("16") || label.includes("30")) base.agingBuckets["16-30"] += total
        else if (label.includes("31") || label.includes("60")) base.agingBuckets["31-60"] += total
        else if (label.includes("60")) base.agingBuckets["60+"] += total
      }
    }

    const topDebtorsRaw = await db.customer.findMany({
      where: { tenantId, khaataBalance: { gt: 0 } },
      select: { id: true, name: true, khaataBalance: true, lastVisitAt: true },
      orderBy: { khaataBalance: "desc" }, take: 5,
    }).catch(() => [])
    const now = Date.now()
    base.topDebtors = topDebtorsRaw.map((c) => ({
      customerId: c.id, customerName: c.name, balance: c.khaataBalance,
      oldestDueDays: c.lastVisitAt ? Math.floor((now - c.lastVisitAt.getTime()) / 86400000) : 0,
    }))
  } catch (err: any) {
    console.warn(`[r6-dispatch] getKhaataDues failed:`, err?.message || err)
  }
  return base
}

// ─── 5. getInventorySnapshot ──────────────────────────────────────────────────
// Delegates to R4 via shared context (R6 does NOT duplicate R4's inventory logic)

export async function getInventorySnapshot(tenantId: string, businessType: string): Promise<R6InventorySummary> {
  const base: R6InventorySummary = { lowStockCount: 0, criticalStockCount: 0, totalStockValue: 0 }
  try {
    const { getStockLevels } = await import("../r4-inventory/vertical-dispatchers")
    const stockLevels = await getStockLevels(tenantId, businessType)
    base.lowStockCount = stockLevels.filter((s) => s.isLow).length
    base.criticalStockCount = stockLevels.filter((s) => s.isCritical).length
    base.totalStockValue = stockLevels.reduce((sum, s) => sum + (s.unitCost || 0) * s.quantity, 0)
  } catch (err: any) {
    console.warn(`[r6-dispatch] getInventorySnapshot failed for ${businessType}:`, err?.message || err)
  }
  return base
}
