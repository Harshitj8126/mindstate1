// reports-service.ts — Electronics-specific owner reports + dashboard.
//
// Electronics ERP Phase 1.
//
// Aggregates across sales, service requests, technicians, AMCs, exchanges,
// EMI schemes, and inventory to power the owner dashboard and the daily
// WhatsApp morning briefing. Most queries are read-only aggregate counts;
// performance is acceptable for Phase 1 (tenant data volumes are small).

import { db } from "../db"
import { FESTIVALS } from "../kirana-festivals"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DateRange {
  from?: Date
  to?: Date
}

export interface OwnerDashboard {
  date: string
  todaySales: number
  todayRevenue: number
  todayGrossMargin: number
  todayEmiCount: number
  todayExchangeCount: number
  todayInstallCount: number
  todayServiceRequestsOpen: number
  todayServiceRequestsResolved: number
  todayTechniciansActive: number
  stockValue: number
  lowStockAlerts: any[]
  festivalInNext30Days: any[]
  amcExpiring7Days: number
}

// ─── getOwnerDashboard ─────────────────────────────────────────────────────────

export async function getOwnerDashboard(
  tenantId: string,
  date: Date = new Date(),
): Promise<OwnerDashboard> {
  const dayStart = new Date(date)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(date)
  dayEnd.setHours(23, 59, 59, 999)

  const [
    todaySalesAgg,
    todaySales,
    todayEmiCount,
    todayExchangeCount,
    todayInstallCount,
    todayServiceRequestsOpen,
    todayServiceRequestsResolved,
    todayTechniciansActive,
    stockValueAgg,
    lowStockAlerts,
    amcExpiring7Days,
  ] = await Promise.all([
    // Today's revenue + gross margin from sales.
    db.elecSale.aggregate({
      where: {
        tenantId,
        saleDate: { gte: dayStart, lte: dayEnd },
        status: { in: ["sold", "exchanged"] },
      },
      _count: { _all: true },
      _sum: { salePrice: true },
    }),
    // Fetch each sale + its product's costPrice to compute margin.
    db.elecSale.findMany({
      where: {
        tenantId,
        saleDate: { gte: dayStart, lte: dayEnd },
        status: { in: ["sold", "exchanged"] },
      },
      select: { salePrice: true, product: { select: { costPrice: true } } },
    }),
    db.elecSale.count({
      where: {
        tenantId,
        saleDate: { gte: dayStart, lte: dayEnd },
        emiSchemeId: { not: null },
      },
    }),
    db.elecExchange.count({
      where: {
        tenantId,
        createdAt: { gte: dayStart, lte: dayEnd },
        status: "exchanged",
      },
    }),
    db.elecInstallBooking.count({
      where: {
        tenantId,
        status: "completed",
        completedAt: { gte: dayStart, lte: dayEnd },
      },
    }),
    db.elecServiceRequest.count({
      where: {
        tenantId,
        status: { in: ["pending", "assigned", "diagnosed", "in_progress"] },
      },
    }),
    db.elecServiceRequest.count({
      where: {
        tenantId,
        status: "completed",
        completedDate: { gte: dayStart, lte: dayEnd },
      },
    }),
    db.elecTechnician.count({ where: { tenantId, isActive: true } }),
    db.elecProduct.aggregate({
      where: { tenantId },
      _sum: { stockQuantity: true, costPrice: true },
    }),
    db.elecProduct.findMany({
      where: {
        tenantId,
        isActive: true,
        stockQuantity: { lte: db.elecProduct.fields.reorderLevel },
      },
      take: 10,
      orderBy: { stockQuantity: "asc" },
      select: {
        id: true, name: true, brand: true, stockQuantity: true,
        reorderLevel: true, category: true,
      },
    }),
    db.elecAmcContract.count({
      where: {
        tenantId,
        status: "active",
        contractEndDate: {
          gte: date,
          lte: new Date(date.getTime() + 7 * 24 * 60 * 60 * 1000),
        },
      },
    }),
  ])

  const todayRevenue = todaySalesAgg._sum.salePrice ?? 0
  const todayGrossMargin = todaySales.reduce((s, sale) => {
    const cost = sale.product?.costPrice ?? 0
    return s + (sale.salePrice - cost)
  }, 0)

  // Stock value: sum(costPrice × stockQuantity). The aggregate above only
  // computes the sum of costPrice (one row per product, not multiplied). So
  // we recompute from the products list — for very large catalogs Phase 2
  // will use a SQL aggregate via $queryRaw.
  const allProducts = await db.elecProduct.findMany({
    where: { tenantId, isActive: true },
    select: { costPrice: true, stockQuantity: true },
  })
  const stockValue = allProducts.reduce(
    (s, p) => s + (p.costPrice ?? 0) * (p.stockQuantity || 0),
    0,
  )

  // Festival next 30 days.
  const now = new Date(date)
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  const festivalInNext30Days = FESTIVALS.filter((f) => {
    const [mm, dd] = f.date.split("-").map(Number)
    const festivalDate = new Date(now.getFullYear(), mm - 1, dd)
    if (festivalDate < now) festivalDate.setFullYear(festivalDate.getFullYear() + 1)
    return festivalDate >= now && festivalDate <= in30Days
  }).map((f) => ({
    name: f.name,
    nameHi: f.nameHi,
    date: f.date,
    demandSignals: f.demandSignals.slice(0, 5),
    stockAlert: f.stockAlert,
  }))

  return {
    date: dayStart.toISOString().slice(0, 10),
    todaySales: todaySalesAgg._count._all ?? 0,
    todayRevenue,
    todayGrossMargin,
    todayEmiCount,
    todayExchangeCount,
    todayInstallCount,
    todayServiceRequestsOpen,
    todayServiceRequestsResolved,
    todayTechniciansActive,
    stockValue,
    lowStockAlerts,
    festivalInNext30Days,
    amcExpiring7Days,
  }
}

// ─── getSalesByBrand ──────────────────────────────────────────────────────────

export async function getSalesByBrand(tenantId: string, dateRange: DateRange) {
  const where: any = {
    tenantId,
    status: { in: ["sold", "exchanged"] },
    ...(dateRangeFromTo(dateRange)),
  }
  const sales = await db.elecSale.findMany({
    where,
    select: {
      salePrice: true,
      product: { select: { brand: true, costPrice: true } },
    },
  })

  const byBrand = new Map<string, { brand: string; revenue: number; units: number; grossMargin: number }>()
  for (const sale of sales) {
    const brand = sale.product?.brand || "Unknown"
    const entry = byBrand.get(brand) ?? { brand, revenue: 0, units: 0, grossMargin: 0 }
    entry.revenue += sale.salePrice
    entry.units += 1
    entry.grossMargin += sale.salePrice - (sale.product?.costPrice ?? 0)
    byBrand.set(brand, entry)
  }
  return Array.from(byBrand.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((e) => ({ ...e, revenue: round2(e.revenue), grossMargin: round2(e.grossMargin) }))
}

// ─── getSalesByCategory ──────────────────────────────────────────────────────

export async function getSalesByCategory(tenantId: string, dateRange: DateRange) {
  const where: any = {
    tenantId,
    status: { in: ["sold", "exchanged"] },
    ...dateRangeFromTo(dateRange),
  }
  const sales = await db.elecSale.findMany({
    where,
    select: {
      salePrice: true,
      product: { select: { category: true, costPrice: true } },
    },
  })

  const byCategory = new Map<string, { category: string; revenue: number; units: number; grossMargin: number }>()
  for (const sale of sales) {
    const category = sale.product?.category || "General"
    const entry = byCategory.get(category) ?? { category, revenue: 0, units: 0, grossMargin: 0 }
    entry.revenue += sale.salePrice
    entry.units += 1
    entry.grossMargin += sale.salePrice - (sale.product?.costPrice ?? 0)
    byCategory.set(category, entry)
  }
  return Array.from(byCategory.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((e) => ({ ...e, revenue: round2(e.revenue), grossMargin: round2(e.grossMargin) }))
}

// ─── getStockValuation ─────────────────────────────────────────────────────────

export async function getStockValuation(tenantId: string) {
  const products = await db.elecProduct.findMany({
    where: { tenantId, isActive: true },
    select: { costPrice: true, stockQuantity: true, price: true },
  })

  const totalCostValue = products.reduce((s, p) => s + (p.costPrice ?? 0) * p.stockQuantity, 0)
  const totalRetailValue = products.reduce((s, p) => s + (p.price ?? 0) * p.stockQuantity, 0)
  const totalUnits = products.reduce((s, p) => s + p.stockQuantity, 0)

  return {
    totalUnits,
    totalCostValue: round2(totalCostValue),
    totalRetailValue: round2(totalRetailValue),
    potentialGrossMargin: round2(totalRetailValue - totalCostValue),
  }
}

// ─── getLowStockAlerts ────────────────────────────────────────────────────────

export async function getLowStockAlerts(tenantId: string) {
  return db.elecProduct.findMany({
    where: {
      tenantId,
      isActive: true,
      stockQuantity: { lte: db.elecProduct.fields.reorderLevel },
    },
    orderBy: { stockQuantity: "asc" },
    select: {
      id: true, name: true, brand: true, category: true,
      stockQuantity: true, reorderLevel: true, price: true,
    },
  })
}

// ─── getFestivalSuggestions ──────────────────────────────────────────────────

export async function getFestivalSuggestions(tenantId: string, _date: Date = new Date()) {
  const now = new Date(_date)
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const upcoming = FESTIVALS.filter((f) => {
    const [mm, dd] = f.date.split("-").map(Number)
    const festivalDate = new Date(now.getFullYear(), mm - 1, dd)
    if (festivalDate < now) festivalDate.setFullYear(festivalDate.getFullYear() + 1)
    return festivalDate >= now && festivalDate <= in30Days
  })

  // For each festival, suggest products from the tenant catalog whose
  // category matches one of the festival's demand signals. Electronics
  // demand signals (e.g. Diwali → "Sweets/Dry fruits/Diyas") don't usually
  // overlap with electronics categories — but Dhanteras/Diwali push
  // mobiles/laptops/TVs/Appliances big-time in India. We map a known
  // festival → electronics-category hint here.
  const FESTIVAL_ELEC_HINTS: Record<string, string[]> = {
    "Dhanteras": ["Mobile", "Laptop", "TV", "Appliance", "Camera"],
    "Diwali": ["Mobile", "Laptop", "TV", "Appliance", "Audio"],
    "Akshaya Tritiya": ["Mobile", "Laptop"],
    "Ganesh Chaturthi": ["TV", "Audio", "Appliance"],
    "Raksha Bandhan": ["Mobile", "Camera", "Accessories"],
    "Christmas": ["Mobile", "Laptop", "Audio", "Camera", "Gaming"],
    "New Year's Eve": ["Mobile", "Audio", "Camera"],
  }

  const suggestions: Array<{
    festival: string
    nameHi: string
    date: string
    demandSignals: string[]
    suggestedCategories: string[]
    suggestedProductCount: number
  }> = []

  for (const festival of upcoming) {
    const suggestedCategories = FESTIVAL_ELEC_HINTS[festival.name] ?? []
    let suggestedProductCount = 0
    if (suggestedCategories.length > 0) {
      suggestedProductCount = await db.elecProduct.count({
        where: {
          tenantId,
          isActive: true,
          category: { in: suggestedCategories },
        },
      })
    }
    suggestions.push({
      festival: festival.name,
      nameHi: festival.nameHi,
      date: festival.date,
      demandSignals: festival.demandSignals.slice(0, 5),
      suggestedCategories,
      suggestedProductCount,
    })
  }

  return suggestions
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function dateRangeFromTo(dateRange: DateRange) {
  if (!dateRange.from && !dateRange.to) return {}
  const out: any = {}
  if (dateRange.from) out.saleDate = { ...(out.saleDate || {}), gte: dateRange.from }
  if (dateRange.to) out.saleDate = { ...(out.saleDate || {}), lte: dateRange.to }
  return out
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
