// src/lib/r7-assistant/context-builder.ts
//
// R7 Personal Assistant — Phase 1B: Cross-Vertical Context Builder.
//
// Loads business data from the tenant's vertical ERP tables. This mirrors R1's
// business-context-loader.ts but loads SUMMARY data for the briefing (not
// conversation context for RAG).
//
// The context builder queries different tables based on Tenant.businessType,
// using Promise.all for parallel loading. All queries are indexed
// (@@index([tenantId, createdAt]) or @@index([tenantId])) so the builder
// completes in <2s for any tenant.

import { db } from "@/lib/db"
import { getR7KeyDataSources } from "./vertical-configs"
import { redactName, redactPhone } from "./pii-redaction"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface R7BriefingContext {
  tenantId: string
  businessType: string
  businessName: string
  ownerName: string | null
  ownerPhone: string | null
  // ─── Yesterday's metrics (cross-vertical)
  yesterdayRevenue: number
  yesterdayOrderCount: number
  yesterdayNewCustomers: number
  // ─── Today's schedule (per vertical)
  todayAppointments: number
  todayReservations: number
  todayServiceBookings: number
  todayBatches: number
  // ─── Alerts
  lowStockItems: Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>
  khaataSummary: { totalOutstanding: number; overdueCount: number; topDues: Array<{ name: string; phone: string; balance: number; daysOverdue: number }> }
  expiringItems: Array<{ name: string; expiryDate: Date; daysToExpiry: number }>
  // ─── Compliance
  gstLiability: number
  gstDueDate: Date | null
  // ─── Staff
  staffOnLeave: Array<{ name: string; reason: string }>
  // ─── Insights
  topProducts: Array<{ name: string; qty: number; revenue: number }>
  churnRiskCustomers: Array<{ name: string; phone: string; churnRiskScore: number; lastVisitDays: number }>
  // ─── Festival
  upcomingFestival: { name: string; daysUntil: number; historicalSalesMultiplier: number } | null
  // ─── R1 status
  r1YesterdayConversations: number
  r1YesterdayEscalations: number
  r1YesterdayAutoResolved: number
}

// ─── Date helpers ─────────────────────────────────────────────────────────────

function getYesterdayStart(): Date {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  d.setHours(0, 0, 0, 0)
  return d
}

function getYesterdayEnd(): Date {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  d.setHours(23, 59, 59, 999)
  return d
}

function getTodayStart(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

function getTodayEnd(): Date {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d
}

function daysUntil(date: Date): number {
  return Math.floor((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
}

// ─── Main builder ─────────────────────────────────────────────────────────────

export async function buildR7BriefingContext(tenantId: string): Promise<R7BriefingContext> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, ownerPhone: true, subType: true },
  })
  if (!tenant) {
    throw new Error(`[r7] Tenant ${tenantId} not found`)
  }

  const businessType = tenant.businessType
  const yesterdayStart = getYesterdayStart()
  const yesterdayEnd = getYesterdayEnd()
  const todayStart = getTodayStart()
  const todayEnd = getTodayEnd()

  // ─── Cross-vertical data (always loaded) ──────────────────────────────────
  const [customerData, khaataData, r1Status, festivalData] = await Promise.all([
    loadCustomerData(tenantId, yesterdayStart, yesterdayEnd),
    loadKhaataData(tenantId),
    loadR1Status(tenantId, yesterdayStart, yesterdayEnd),
    loadFestivalData(),
  ])

  // ─── Vertical-specific data ──────────────────────────────────────────────
  let verticalData: {
    revenue: number
    orderCount: number
    appointments: number
    reservations: number
    serviceBookings: number
    batches: number
    lowStock: Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>
    expiring: Array<{ name: string; expiryDate: Date; daysToExpiry: number }>
    staffOnLeave: Array<{ name: string; reason: string }>
    topProducts: Array<{ name: string; qty: number; revenue: number }>
  }

  switch (businessType) {
    case "retail":
      verticalData = await loadRetailData(tenantId, yesterdayStart, yesterdayEnd)
      break
    case "restaurant":
      verticalData = await loadRestaurantData(tenantId, yesterdayStart, yesterdayEnd, todayStart, todayEnd)
      break
    case "salon":
      verticalData = await loadSalonData(tenantId, yesterdayStart, yesterdayEnd, todayStart, todayEnd)
      break
    case "coaching":
      verticalData = await loadCoachingData(tenantId, yesterdayStart, yesterdayEnd, todayStart, todayEnd)
      break
    default:
      // For all other verticals, load universal data (OrderEvent + InventoryItem)
      verticalData = await loadUniversalData(tenantId, yesterdayStart, yesterdayEnd)
      break
  }

  // ─── Assemble the context ──────────────────────────────────────────────────
  return {
    tenantId,
    businessType,
    businessName: tenant.name,
    ownerName: null,
    ownerPhone: tenant.ownerPhone,
    yesterdayRevenue: verticalData.revenue,
    yesterdayOrderCount: verticalData.orderCount,
    yesterdayNewCustomers: customerData.newCustomers,
    todayAppointments: verticalData.appointments,
    todayReservations: verticalData.reservations,
    todayServiceBookings: verticalData.serviceBookings,
    todayBatches: verticalData.batches,
    lowStockItems: verticalData.lowStock,
    khaataSummary: khaataData,
    expiringItems: verticalData.expiring,
    gstLiability: 0, // Phase 5 will compute GST liability
    gstDueDate: computeNextGstDueDate(),
    staffOnLeave: verticalData.staffOnLeave,
    topProducts: verticalData.topProducts,
    churnRiskCustomers: customerData.churnRisks,
    upcomingFestival: festivalData,
    r1YesterdayConversations: r1Status.conversations,
    r1YesterdayEscalations: r1Status.escalations,
    r1YesterdayAutoResolved: r1Status.autoResolved,
  }
}

// ─── Cross-vertical loaders ──────────────────────────────────────────────────

async function loadCustomerData(tenantId: string, start: Date, end: Date) {
  const [newCustomers, churnRisks] = await Promise.all([
    db.customer.count({
      where: { tenantId, createdAt: { gte: start, lte: end } },
    }),
    db.customer.findMany({
      where: { tenantId, churnRiskScore: { gte: 70 } },
      select: { id: true, name: true, phone: true, churnRiskScore: true, lastVisitAt: true },
      take: 5,
      orderBy: { churnRiskScore: "desc" },
    }),
  ])
  return {
    newCustomers,
    churnRisks: churnRisks.map((c) => ({
      name: redactName(c.name),
      phone: redactPhone(c.phone),
      churnRiskScore: c.churnRiskScore,
      lastVisitDays: c.lastVisitAt
        ? Math.floor((Date.now() - c.lastVisitAt.getTime()) / (24 * 60 * 60 * 1000))
        : 999,
    })),
  }
}

async function loadKhaataData(tenantId: string) {
  try {
    const customers = await db.customer.findMany({
      where: { tenantId, khaataBalance: { gt: 0 } },
      select: { id: true, name: true, phone: true, khaataBalance: true },
      orderBy: { khaataBalance: "desc" },
      take: 10,
    })
    const totalOutstanding = customers.reduce((sum, c) => sum + c.khaataBalance, 0)

    // Compute overdue: customers with khaataBalance > 0 + no payment in 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    let overdueCount = 0
    const topDues: Array<{ name: string; phone: string; balance: number; daysOverdue: number }> = []

    for (const c of customers) {
      const lastPayment = await db.customerLedgerEntry.findFirst({
        where: {
          tenantId,
          customerId: c.id,
          type: { in: ["payment", "due_adjustment"] },
          createdAt: { gte: thirtyDaysAgo },
        },
        select: { createdAt: true },
      })
      if (!lastPayment) {
        overdueCount++
        if (topDues.length < 5) {
          topDues.push({
            name: c.name || "Unknown",
            phone: c.phone || "",
            balance: c.khaataBalance,
            daysOverdue: 30,
          })
        }
      }
    }

    return { totalOutstanding, overdueCount, topDues: topDues.map((d) => ({
      ...d,
      name: redactName(d.name),
      phone: redactPhone(d.phone),
    })) }
  } catch {
    return { totalOutstanding: 0, overdueCount: 0, topDues: [] }
  }
}

async function loadR1Status(tenantId: string, start: Date, end: Date) {
  try {
    const [conversations, escalations] = await Promise.all([
      db.conversation.count({
        where: { tenantId, channel: "whatsapp", startedAt: { gte: start, lte: end } },
      }),
      db.aiEscalationLog.count({
        where: { tenantId, createdAt: { gte: start, lte: end } },
      }),
    ])
    // Auto-resolved = conversations without escalations
    const autoResolved = Math.max(0, conversations - escalations)
    return { conversations, escalations, autoResolved }
  } catch {
    return { conversations: 0, escalations: 0, autoResolved: 0 }
  }
}

async function loadFestivalData(): Promise<{ name: string; daysUntil: number; historicalSalesMultiplier: number } | null> {
  // Check upcoming Indian festivals within the next 14 days
  const now = new Date()
  const festivals = [
    { name: "Diwali", month: 10, day: 12, multiplier: 3.0 },
    { name: "Holi", month: 3, day: 14, multiplier: 2.0 },
    { name: "Dussehra", month: 10, day: 2, multiplier: 2.5 },
    { name: "Christmas", month: 12, day: 25, multiplier: 1.5 },
    { name: "Eid", month: 4, day: 10, multiplier: 1.8 },
    { name: "Raksha Bandhan", month: 8, day: 19, multiplier: 2.0 },
    { name: "Independence Day", month: 8, day: 15, multiplier: 1.3 },
    { name: "Republic Day", month: 1, day: 26, multiplier: 1.3 },
  ]

  for (const f of festivals) {
    const festivalDate = new Date(now.getFullYear(), f.month - 1, f.day)
    if (festivalDate < now) {
      festivalDate.setFullYear(now.getFullYear() + 1)
    }
    const days = Math.floor((festivalDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    if (days >= 0 && days <= 14) {
      return { name: f.name, daysUntil: days, historicalSalesMultiplier: f.multiplier }
    }
  }
  return null
}

function computeNextGstDueDate(): Date | null {
  // GSTR-3B is due on the 20th of each month
  const now = new Date()
  const dueDate = new Date(now.getFullYear(), now.getMonth(), 20)
  if (dueDate < now) {
    dueDate.setMonth(dueDate.getMonth() + 1)
  }
  return dueDate
}

// ─── Vertical-specific loaders ───────────────────────────────────────────────

async function loadRetailData(tenantId: string, start: Date, end: Date) {
  const [orders, lowStock, topProducts] = await Promise.all([
    db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: start, lte: end }, status: { not: "cancelled" } },
      select: { totalAmount: true, items: true },
    }),
    db.inventoryItem.findMany({
      where: { tenantId, quantityInStock: { lt: 5 } },
      select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true },
      take: 10,
    }),
    db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
      select: { items: true, totalAmount: true },
      take: 50,
    }),
  ])

  const revenue = orders.reduce((sum, o) => sum + o.totalAmount, 0)
  const orderCount = orders.length

  return {
    revenue,
    orderCount,
    appointments: 0,
    reservations: 0,
    serviceBookings: 0,
    batches: 0,
    lowStock: lowStock.map((item) => ({
      name: item.name,
      stock: item.quantityInStock,
      unit: item.unitOfMeasure,
      daysToOut: item.quantityInStock > 0 ? Math.ceil(item.quantityInStock / 5) : 0,
    })),
    expiring: [] as Array<{ name: string; expiryDate: Date; daysToExpiry: number }>,
    staffOnLeave: [] as Array<{ name: string; reason: string }>,
    topProducts: computeTopProducts(topProducts),
  }
}

async function loadRestaurantData(tenantId: string, start: Date, end: Date, todayStart: Date, todayEnd: Date) {
  try {
    const [orders, reservations] = await Promise.all([
      (db as any).restOrder?.findMany({
        where: { tenantId, createdAt: { gte: start, lte: end } },
        select: { totalAmount: true },
      }) ?? [],
      (db as any).restReservation?.findMany({
        where: { tenantId, date: { gte: todayStart, lte: todayEnd } },
        select: { id: true },
      }) ?? [],
    ])
    const revenue = orders.reduce((sum: number, o: any) => sum + (o.totalAmount || 0), 0)
    return {
      revenue,
      orderCount: orders.length,
      appointments: 0,
      reservations: reservations.length,
      serviceBookings: 0,
      batches: 0,
      lowStock: [] as Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>,
      expiring: [] as Array<{ name: string; expiryDate: Date; daysToExpiry: number }>,
      staffOnLeave: [] as Array<{ name: string; reason: string }>,
      topProducts: [] as Array<{ name: string; qty: number; revenue: number }>,
    }
  } catch {
    return emptyVerticalData()
  }
}

async function loadSalonData(tenantId: string, start: Date, end: Date, todayStart: Date, todayEnd: Date) {
  try {
    const [invoices, appointments, staffLeaves] = await Promise.all([
      (db as any).salonInvoice?.findMany({
        where: { tenantId, createdAt: { gte: start, lte: end } },
        select: { totalAmount: true },
      }) ?? [],
      (db as any).salonAppointment?.findMany({
        where: { tenantId, scheduledAt: { gte: todayStart, lte: todayEnd }, status: { in: ["booked", "confirmed"] } },
        select: { id: true },
      }) ?? [],
      (db as any).salonLeave?.findMany({
        where: { tenantId, startDate: { lte: todayEnd }, endDate: { gte: todayStart } },
        select: { stylistId: true, reason: true },
        take: 5,
      }) ?? [],
    ])
    const revenue = invoices.reduce((sum: number, inv: any) => sum + (inv.totalAmount || 0), 0)
    return {
      revenue,
      orderCount: invoices.length,
      appointments: appointments.length,
      reservations: 0,
      serviceBookings: 0,
      batches: 0,
      lowStock: [] as Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>,
      expiring: [] as Array<{ name: string; expiryDate: Date; daysToExpiry: number }>,
      staffOnLeave: staffLeaves.map((l: any) => ({ name: `Stylist ${l.stylistId?.slice(-6) || "Unknown"}`, reason: l.reason || "On leave" })),
      topProducts: [] as Array<{ name: string; qty: number; revenue: number }>,
    }
  } catch {
    return emptyVerticalData()
  }
}

async function loadCoachingData(tenantId: string, start: Date, end: Date, todayStart: Date, todayEnd: Date) {
  try {
    const [fees, batches, leaves] = await Promise.all([
      (db as any).coachingFeeRecord?.findMany({
        where: { tenantId, createdAt: { gte: start, lte: end } },
        select: { amount: true },
      }) ?? [],
      (db as any).coachingBatch?.count({
        where: { tenantId, isActive: true },
      }) ?? 0,
      (db as any).coachLeaveRequest?.findMany({
        where: { tenantId, status: "approved", startDate: { lte: todayEnd }, endDate: { gte: todayStart } },
        select: { facultyId: true, reason: true },
        take: 5,
      }) ?? [],
    ])
    const revenue = fees.reduce((sum: number, f: any) => sum + (f.amount || 0), 0)
    return {
      revenue,
      orderCount: fees.length,
      appointments: 0,
      reservations: 0,
      serviceBookings: 0,
      batches,
      lowStock: [] as Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>,
      expiring: [] as Array<{ name: string; expiryDate: Date; daysToExpiry: number }>,
      staffOnLeave: leaves.map((l: any) => ({ name: `Faculty ${l.facultyId?.slice(-6) || "Unknown"}`, reason: l.reason || "On leave" })),
      topProducts: [] as Array<{ name: string; qty: number; revenue: number }>,
    }
  } catch {
    return emptyVerticalData()
  }
}

async function loadUniversalData(tenantId: string, start: Date, end: Date) {
  try {
    const orders = await db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: start, lte: end }, status: { not: "cancelled" } },
      select: { totalAmount: true, items: true },
    })
    const revenue = orders.reduce((sum, o) => sum + o.totalAmount, 0)
    return {
      revenue,
      orderCount: orders.length,
      appointments: 0,
      reservations: 0,
      serviceBookings: 0,
      batches: 0,
      lowStock: [] as Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>,
      expiring: [] as Array<{ name: string; expiryDate: Date; daysToExpiry: number }>,
      staffOnLeave: [] as Array<{ name: string; reason: string }>,
      topProducts: computeTopProducts(orders),
    }
  } catch {
    return emptyVerticalData()
  }
}

function emptyVerticalData() {
  return {
    revenue: 0,
    orderCount: 0,
    appointments: 0,
    reservations: 0,
    serviceBookings: 0,
    batches: 0,
    lowStock: [] as Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>,
    expiring: [] as Array<{ name: string; expiryDate: Date; daysToExpiry: number }>,
    staffOnLeave: [] as Array<{ name: string; reason: string }>,
    topProducts: [] as Array<{ name: string; qty: number; revenue: number }>,
  }
}

function computeTopProducts(orders: Array<{ items: string; totalAmount: number }>): Array<{ name: string; qty: number; revenue: number }> {
  const productMap = new Map<string, { qty: number; revenue: number }>()
  for (const o of orders) {
    try {
      const items = JSON.parse(o.items || "[]")
      for (const item of items) {
        const name = item.name || item.productName || "Unknown"
        const qty = item.quantity || 1
        const lineTotal = item.lineTotal || item.total || 0
        const existing = productMap.get(name) || { qty: 0, revenue: 0 }
        existing.qty += qty
        existing.revenue += lineTotal
        productMap.set(name, existing)
      }
    } catch {}
  }
  return Array.from(productMap.entries())
    .map(([name, data]) => ({ name, qty: data.qty, revenue: data.revenue }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
}
