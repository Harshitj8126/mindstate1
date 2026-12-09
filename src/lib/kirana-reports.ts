// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Reports (Part 6: Super POS + BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// All-aggregation reports module. Pulls real DB data (no caching layer) for:
//  - Sales report (filter by date range, payment mode, payment status)
//  - Profit report (uses costPrice × qty vs sell price × qty)
//  - Inventory report (stock value, low stock, out-of-stock, category breakdown)
//  - Customer report (totals, dues, top spenders)
//  - Dashboard stats (13-section mega aggregation for the POS dashboard)
//
// All date filtering is IST-aware. Presets include the Indian Financial Year
// (April 1 – March 31) since GST + tax reports use that.

import { db } from "@/lib/db"

// ─── Date filter presets ─────────────────────────────────────────────────────
export type DatePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "financial_year"
  | "custom"

export interface DateRange {
  from: Date
  to: Date
}

/**
 * Build a {from, to} date range from a preset (or custom dates).
 * All ranges are computed in IST (UTC+5:30) and returned as UTC Date objects
 * that Prisma can compare against createdAt.
 */
export function buildDateFilter(
  preset: DatePreset,
  customFrom?: Date,
  customTo?: Date
): DateRange {
  const now = new Date()
  const istOffsetMs = 5.5 * 60 * 60 * 1000
  const istNow = new Date(now.getTime() + istOffsetMs)

  const startOfIstDay = (d: Date): Date => {
    const ist = new Date(d.getTime() + istOffsetMs)
    return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()))
  }

  const startOfIstWeek = (d: Date): Date => {
    // Week starts on Monday in India
    const ist = new Date(d.getTime() + istOffsetMs)
    const dayOfWeek = (ist.getUTCDay() + 6) % 7 // Mon=0, Sun=6
    const monday = new Date(ist)
    monday.setUTCDate(ist.getUTCDate() - dayOfWeek)
    return new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate()))
  }

  switch (preset) {
    case "today": {
      const from = startOfIstDay(now)
      const to = new Date(from.getTime() + 24 * 60 * 60 * 1000)
      return { from, to }
    }
    case "yesterday": {
      const todayStart = startOfIstDay(now)
      const from = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000)
      const to = todayStart
      return { from, to }
    }
    case "this_week": {
      const from = startOfIstWeek(now)
      const to = new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000)
      return { from, to }
    }
    case "last_week": {
      const thisWeekStart = startOfIstWeek(now)
      const from = new Date(thisWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000)
      const to = thisWeekStart
      return { from, to }
    }
    case "this_month": {
      const from = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1))
      const to = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() + 1, 1))
      return { from, to }
    }
    case "last_month": {
      const from = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - 1, 1))
      const to = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1))
      return { from, to }
    }
    case "this_quarter": {
      // Indian calendar quarter: Q1 Apr-Jun, Q2 Jul-Sep, Q3 Oct-Dec, Q4 Jan-Mar
      const month = istNow.getUTCMonth()
      const qStartMonth = Math.floor((month + 9) % 12 / 3) * 3 // 0,3,6,9 → Apr/Jul/Oct/Jan
      const from = new Date(Date.UTC(istNow.getUTCFullYear(), qStartMonth, 1))
      const to = new Date(Date.UTC(istNow.getUTCFullYear(), qStartMonth + 3, 1))
      return { from, to }
    }
    case "financial_year": {
      // Indian FY: April 1 – March 31. If we're past April 1, FY started this
      // year; otherwise it started last year.
      const year = istNow.getUTCFullYear()
      const fyStartYear = istNow.getUTCMonth() >= 3 ? year : year - 1 // month index 3 = April
      const from = new Date(Date.UTC(fyStartYear, 3, 1)) // April 1
      const to = new Date(Date.UTC(fyStartYear + 1, 3, 1)) // next April 1
      return { from, to }
    }
    case "custom": {
      if (!customFrom || !customTo) {
        throw new Error("custom preset requires customFrom and customTo")
      }
      return { from: customFrom, to: customTo }
    }
    default:
      throw new Error(`Unknown date preset: ${preset}`)
  }
}

// ─── Sales report ────────────────────────────────────────────────────────────
export interface SalesReportFilters {
  from: Date
  to: Date
  paymentMode?: string
  paymentStatus?: string
}

export interface SalesReport {
  totalInvoices: number
  totalRevenue: number
  totalCollected: number
  totalDiscount: number
  totalTax: number
  averageBillValue: number
  topSellingItems: Array<{ name: string; qtySold: number; revenue: number }>
  paymentMethodBreakdown: Record<string, { count: number; revenue: number }>
}

export async function getSalesReport(
  tenantId: string,
  filters: SalesReportFilters
): Promise<SalesReport> {
  const where: any = {
    tenantId,
    createdAt: { gte: filters.from, lt: filters.to },
    status: { not: "cancelled" },
  }
  if (filters.paymentMode) where.paymentMode = filters.paymentMode
  if (filters.paymentStatus) where.paymentStatus = filters.paymentStatus

  const orders = await db.orderEvent.findMany({
    where,
    select: {
      totalAmount: true,
      subtotal: true,
      taxAmount: true,
      discountAmount: true,
      paidAmount: true,
      paymentMode: true,
      items: true,
    },
  })

  const totalInvoices = orders.length
  const totalRevenue = sum(orders.map((o) => o.totalAmount))
  const totalCollected = sum(orders.map((o) => o.paidAmount))
  const totalDiscount = sum(orders.map((o) => o.discountAmount))
  const totalTax = sum(orders.map((o) => o.taxAmount))
  const averageBillValue = totalInvoices > 0 ? totalRevenue / totalInvoices : 0

  // Top-selling items + payment breakdown — both computed from the same loop
  const itemAgg = new Map<string, { qtySold: number; revenue: number }>()
  const paymentAgg: Record<string, { count: number; revenue: number }> = {}
  for (const o of orders) {
    // Items
    const items: Array<{ name: string; qty: number; lineTotal: number }> = JSON.parse(o.items || "[]")
    for (const it of items) {
      const existing = itemAgg.get(it.name) ?? { qtySold: 0, revenue: 0 }
      existing.qtySold += it.qty
      existing.revenue += it.lineTotal
      itemAgg.set(it.name, existing)
    }
    // Payment method
    const pm = o.paymentMode
    paymentAgg[pm] = paymentAgg[pm] ?? { count: 0, revenue: 0 }
    paymentAgg[pm].count++
    paymentAgg[pm].revenue += o.totalAmount
  }

  const topSellingItems = Array.from(itemAgg.entries())
    .map(([name, agg]) => ({ name, qtySold: agg.qtySold, revenue: round2(agg.revenue) }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10)

  return {
    totalInvoices,
    totalRevenue: round2(totalRevenue),
    totalCollected: round2(totalCollected),
    totalDiscount: round2(totalDiscount),
    totalTax: round2(totalTax),
    averageBillValue: round2(averageBillValue),
    topSellingItems,
    paymentMethodBreakdown: paymentAgg,
  }
}

// ─── Profit report ───────────────────────────────────────────────────────────
export interface ProfitReport {
  totalRevenue: number
  totalCost: number
  grossProfit: number
  profitMargin: number                   // %
  topProfitItems: Array<{ name: string; qtySold: number; profit: number; margin: number }>
}

export async function getProfitReport(
  tenantId: string,
  filters: { from: Date; to: Date }
): Promise<ProfitReport> {
  const orders = await db.orderEvent.findMany({
    where: {
      tenantId,
      createdAt: { gte: filters.from, lt: filters.to },
      status: { not: "cancelled" },
    },
    select: { items: true, totalAmount: true },
  })

  // Collect every productId sold so we can fetch their costPrice in one query
  const itemsByOrder: Array<Array<{
    productId: string
    name: string
    qty: number
    price: number
    lineTotal: number
  }>> = []
  const productIds = new Set<string>()
  for (const o of orders) {
    const items: any[] = JSON.parse(o.items || "[]")
    itemsByOrder.push(items)
    for (const it of items) productIds.add(it.productId)
  }

  const products = await db.inventoryItem.findMany({
    where: { id: { in: Array.from(productIds) } },
    select: { id: true, name: true, costPrice: true },
  })
  const costByProduct = new Map<string, number>()
  for (const p of products) costByProduct.set(p.id, p.costPrice ?? 0)

  const itemProfitAgg = new Map<string, { name: string; qtySold: number; revenue: number; cost: number }>()
  let totalRevenue = 0
  let totalCost = 0

  for (const items of itemsByOrder) {
    for (const it of items) {
      const cost = (costByProduct.get(it.productId) ?? 0) * it.qty
      const revenue = it.lineTotal
      totalRevenue += revenue
      totalCost += cost
      const existing = itemProfitAgg.get(it.productId) ?? { name: it.name, qtySold: 0, revenue: 0, cost: 0 }
      existing.qtySold += it.qty
      existing.revenue += revenue
      existing.cost += cost
      itemProfitAgg.set(it.productId, existing)
    }
  }

  const grossProfit = totalRevenue - totalCost
  const profitMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0

  const topProfitItems = Array.from(itemProfitAgg.values())
    .map((agg) => ({
      name: agg.name,
      qtySold: agg.qtySold,
      profit: round2(agg.revenue - agg.cost),
      margin: agg.revenue > 0 ? round2(((agg.revenue - agg.cost) / agg.revenue) * 100) : 0,
    }))
    .sort((a, b) => b.profit - a.profit)
    .slice(0, 10)

  return {
    totalRevenue: round2(totalRevenue),
    totalCost: round2(totalCost),
    grossProfit: round2(grossProfit),
    profitMargin: round2(profitMargin),
    topProfitItems,
  }
}

// ─── Inventory report ────────────────────────────────────────────────────────
export interface InventoryReport {
  totalProducts: number
  totalStockValue: number                 // sum(costPrice * qty)
  lowStockItems: Array<{ id: string; name: string; quantityInStock: number; reorderLevel: number }>
  outOfStockItems: Array<{ id: string; name: string }>
  categoryBreakdown: Array<{ category: string; count: number; stockValue: number }>
}

export async function getInventoryReport(tenantId: string): Promise<InventoryReport> {
  const items = await db.inventoryItem.findMany({
    where: { tenantId, isActive: true },
    select: {
      id: true, name: true, category: true, quantityInStock: true,
      costPrice: true, reorderLevel: true, lowStockThreshold: true,
    },
  })

  const totalProducts = items.length
  let totalStockValue = 0
  const lowStock: any[] = []
  const outOfStock: any[] = []
  const catMap = new Map<string, { count: number; stockValue: number }>()

  for (const it of items) {
    const stockValue = (it.costPrice ?? 0) * it.quantityInStock
    totalStockValue += stockValue
    if (it.quantityInStock <= 0) {
      outOfStock.push({ id: it.id, name: it.name })
    } else if (it.quantityInStock <= it.reorderLevel) {
      lowStock.push({
        id: it.id,
        name: it.name,
        quantityInStock: it.quantityInStock,
        reorderLevel: it.reorderLevel,
      })
    }
    const cat = it.category || "Uncategorised"
    const c = catMap.get(cat) ?? { count: 0, stockValue: 0 }
    c.count++
    c.stockValue += stockValue
    catMap.set(cat, c)
  }

  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, agg]) => ({
      category,
      count: agg.count,
      stockValue: round2(agg.stockValue),
    }))
    .sort((a, b) => b.stockValue - a.stockValue)

  return {
    totalProducts,
    totalStockValue: round2(totalStockValue),
    lowStockItems: lowStock.sort((a: any, b: any) => a.quantityInStock - b.quantityInStock),
    outOfStockItems: outOfStock,
    categoryBreakdown,
  }
}

// ─── Customer report ─────────────────────────────────────────────────────────
export interface CustomerReport {
  totalCustomers: number
  customersWithDues: number
  totalOutstanding: number
  topCustomersBySpend: Array<{
    id: string
    name: string | null
    phone: string | null
    totalSpent: number
    totalOrders: number
    khaataBalance: number
  }>
}

export async function getCustomerReport(tenantId: string): Promise<CustomerReport> {
  const [totalCustomers, duesAgg, topCustomers] = await Promise.all([
    db.customer.count({ where: { tenantId } }),
    db.customer.aggregate({
      where: { tenantId, khaataBalance: { gt: 0 } },
      _count: true,
      _sum: { khaataBalance: true },
    }),
    db.customer.findMany({
      where: { tenantId },
      orderBy: { totalSpent: "desc" },
      take: 10,
      select: { id: true, name: true, phone: true, totalSpent: true, totalOrders: true, khaataBalance: true },
    }),
  ])

  return {
    totalCustomers,
    customersWithDues: duesAgg._count,
    totalOutstanding: round2(duesAgg._sum.khaataBalance ?? 0),
    topCustomersBySpend: topCustomers,
  }
}

// ─── Dashboard stats (mega aggregation) ──────────────────────────────────────
export interface DashboardStats {
  todaySales: { count: number; revenue: number }
  todayRevenue: number
  todayOrders: number
  todayProfit: number
  averageBillValue: number
  lowStockCount: number
  outOfStockCount: number
  pendingCustomerDues: number
  totalInventoryValue: number
  totalCustomers: number
  totalProducts: number
  recentSales: Array<{
    id: string
    invoiceNumber: string | null
    customerName: string | null
    totalAmount: number
    paymentMode: string
    paymentStatus: string
    createdAt: Date
  }>
  topSellingProducts: Array<{ name: string; qtySold: number; revenue: number }>
  paymentMethodBreakdown: Record<string, { count: number; revenue: number }>
  dailySales: Array<{ date: string; revenue: number; orders: number }>   // last 7 days
}

export async function getDashboardStats(tenantId: string): Promise<DashboardStats> {
  const { from: todayStart, to: todayEnd } = buildDateFilter("today")
  const { from: weekStart } = buildDateFilter("this_week")

  // Parallel: today's orders + week's orders + inventory + customers + products
  const [
    todayOrdersAgg,
    todayOrders,
    weekOrders,
    lowStockCount,
    outOfStockCount,
    duesAgg,
    itemsWithValue,
    totalProducts,
    totalCustomers,
    recentSales,
  ] = await Promise.all([
    db.orderEvent.aggregate({
      where: {
        tenantId,
        createdAt: { gte: todayStart, lt: todayEnd },
        status: { not: "cancelled" },
      },
      _sum: { totalAmount: true },
      _count: true,
    }),
    db.orderEvent.findMany({
      where: {
        tenantId,
        createdAt: { gte: todayStart, lt: todayEnd },
        status: { not: "cancelled" },
      },
      select: { items: true, totalAmount: true },
    }),
    db.orderEvent.findMany({
      where: {
        tenantId,
        createdAt: { gte: weekStart, lt: todayEnd },
        status: { not: "cancelled" },
      },
      select: { items: true, totalAmount: true, paymentMode: true, createdAt: true },
    }),
    db.inventoryItem.count({
      where: { tenantId, isActive: true, quantityInStock: { gt: 0, lte: db.inventoryItem.fields.reorderLevel } },
    }),
    db.inventoryItem.count({
      where: { tenantId, isActive: true, quantityInStock: { lte: 0 } },
    }),
    db.customer.aggregate({
      where: { tenantId, khaataBalance: { gt: 0 } },
      _sum: { khaataBalance: true },
    }),
    db.inventoryItem.findMany({
      where: { tenantId, isActive: true },
      select: { costPrice: true, quantityInStock: true },
    }),
    db.inventoryItem.count({ where: { tenantId, isActive: true } }),
    db.customer.count({ where: { tenantId } }),
    db.orderEvent.findMany({
      where: { tenantId, status: { not: "cancelled" } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true, invoiceNumber: true, customerName: true,
        totalAmount: true, paymentMode: true, paymentStatus: true, createdAt: true,
      },
    }),
  ])

  const todayRevenue = todayOrdersAgg._sum.totalAmount ?? 0
  const todayOrderCount = todayOrdersAgg._count
  const averageBillValue = todayOrderCount > 0 ? todayRevenue / todayOrderCount : 0

  // Compute today's profit (need costPrice per product)
  const todayProductIds = new Set<string>()
  for (const o of todayOrders) {
    const items: any[] = JSON.parse(o.items || "[]")
    for (const it of items) todayProductIds.add(it.productId)
  }
  const todayProducts = await db.inventoryItem.findMany({
    where: { id: { in: Array.from(todayProductIds) } },
    select: { id: true, costPrice: true },
  })
  const costByProduct = new Map<string, number>()
  for (const p of todayProducts) costByProduct.set(p.id, p.costPrice ?? 0)

  let todayProfit = 0
  for (const o of todayOrders) {
    const items: any[] = JSON.parse(o.items || "[]")
    for (const it of items) {
      todayProfit += it.lineTotal - (costByProduct.get(it.productId) ?? 0) * it.qty
    }
  }

  const totalInventoryValue = itemsWithValue.reduce(
    (s, i) => s + (i.costPrice ?? 0) * i.quantityInStock,
    0
  )

  // Top-selling products + payment breakdown from week's orders
  const itemAgg = new Map<string, { name: string; qtySold: number; revenue: number }>()
  const paymentAgg: Record<string, { count: number; revenue: number }> = {}
  const dailyMap = new Map<string, { revenue: number; orders: number }>()

  for (const o of weekOrders) {
    const items: any[] = JSON.parse(o.items || "[]")
    for (const it of items) {
      const existing = itemAgg.get(it.productId) ?? { name: it.name, qtySold: 0, revenue: 0 }
      existing.qtySold += it.qty
      existing.revenue += it.lineTotal
      itemAgg.set(it.productId, existing)
    }
    const pm = o.paymentMode
    paymentAgg[pm] = paymentAgg[pm] ?? { count: 0, revenue: 0 }
    paymentAgg[pm].count++
    paymentAgg[pm].revenue += o.totalAmount

    // Daily aggregation (IST date)
    const istOffsetMs = 5.5 * 60 * 60 * 1000
    const ist = new Date(o.createdAt.getTime() + istOffsetMs)
    const dayKey = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`
    const d = dailyMap.get(dayKey) ?? { revenue: 0, orders: 0 }
    d.revenue += o.totalAmount
    d.orders++
    dailyMap.set(dayKey, d)
  }

  const topSellingProducts = Array.from(itemAgg.values())
    .map((agg) => ({ name: agg.name, qtySold: agg.qtySold, revenue: round2(agg.revenue) }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)

  const dailySales = Array.from(dailyMap.entries())
    .map(([date, agg]) => ({ date, revenue: round2(agg.revenue), orders: agg.orders }))
    .sort((a, b) => a.date.localeCompare(b.date))

  return {
    todaySales: { count: todayOrderCount, revenue: round2(todayRevenue) },
    todayRevenue: round2(todayRevenue),
    todayOrders: todayOrderCount,
    todayProfit: round2(todayProfit),
    averageBillValue: round2(averageBillValue),
    lowStockCount,
    outOfStockCount,
    pendingCustomerDues: round2(duesAgg._sum.khaataBalance ?? 0),
    totalInventoryValue: round2(totalInventoryValue),
    totalCustomers,
    totalProducts,
    recentSales,
    topSellingProducts,
    paymentMethodBreakdown: paymentAgg,
    dailySales,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function sum(nums: number[]): number {
  return nums.reduce((s, n) => s + (n || 0), 0)
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
