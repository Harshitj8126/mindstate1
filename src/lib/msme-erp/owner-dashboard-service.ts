// owner-dashboard-service.ts — owner mobile dashboard.
//
// MSME ERP Phase 1.
//
// Returns today's sales / collections / expenses + pending approvals + debtor
// aging summary + top 5 SKUs sold today + low-stock alerts + festivals in next
// 30 days. Designed for the owner's mobile-first view (top-of-page on the
// MSME dashboard tab).

import { db } from "../db"

export interface OwnerDashboard {
  todaySales: number
  todayCollections: number
  todayExpenses: number
  pendingApprovals: Array<{ type: string; id: string; label: string }>
  debtorAgingSummary: {
    "0-30": number
    "31-60": number
    "61-90": number
    "90+": number
  }
  top5SkusSoldToday: Array<{ productId: string; name: string; qty: number; revenue: number }>
  lowStockAlerts: Array<{ productId: string; name: string; currentStock: number; reorderLevel: number }>
  festivalsInNext30Days: Array<{ name: string; daysLeft: number; recommendedStockupProducts: string[] }>
}

// ─── Festivals (Indian major festivals — minimal list for dev) ─────────────

const MAJOR_FESTIVALS_2026 = [
  { name: "Diwali", date: "2026-11-10", categories: ["saree", "gift", "sweets", "decor"] },
  { name: "Christmas", date: "2026-12-25", categories: ["gift", "cake", "decor"] },
  { name: "Holi", date: "2026-03-13", categories: ["color", "sweets"] },
  { name: "Eid al-Fitr", date: "2026-04-09", categories: ["garment", "sweets", "dry-fruit"] },
  { name: "Raksha Bandhan", date: "2026-08-08", categories: ["rakhi", "sweets", "gift"] },
  { name: "Independence Day", date: "2026-08-15", categories: ["flag", "tricolor"] },
  { name: "Republic Day", date: "2026-01-26", categories: ["flag", "tricolor"] },
  { name: "Ganesh Chaturthi", date: "2026-09-04", categories: ["decor", "sweets"] },
]

export async function getOwnerDashboard(
  tenantId: string,
  date: Date = new Date(),
): Promise<OwnerDashboard> {
  // Today's sales + collections + expenses.
  const dayStart = new Date(date)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(date)
  dayEnd.setHours(23, 59, 59, 999)

  const [salesAgg, paymentsAgg, expensesAgg] = await Promise.all([
    db.universalInvoice.aggregate({
      where: { tenantId, kind: "invoice", issuedAt: { gte: dayStart, lte: dayEnd } },
      _sum: { grandTotal: true },
    }),
    db.universalPayment.aggregate({
      where: { tenantId, paymentDate: { gte: dayStart, lte: dayEnd } },
      _sum: { amount: true },
    }),
    db.expense.aggregate({
      where: { tenantId, expenseDate: { gte: dayStart, lte: dayEnd }, status: "paid" },
      _sum: { amount: true },
    }),
  ])

  // Debtor aging summary (unpaid invoices, grouped by days past dueAt).
  const unpaidInvoices = await db.universalInvoice.findMany({
    where: { tenantId, kind: "invoice", paymentStatus: { not: "paid" }, dueAt: { not: null } },
    select: { grandTotal: true, dueAt: true },
  })

  const now = new Date()
  const agingSummary = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
  for (const inv of unpaidInvoices) {
    if (!inv.dueAt) continue
    const daysPast = Math.floor((now.getTime() - inv.dueAt.getTime()) / (24 * 60 * 60 * 1000))
    if (daysPast < 0) continue  // not yet due
    if (daysPast <= 30) agingSummary["0-30"] += inv.grandTotal
    else if (daysPast <= 60) agingSummary["31-60"] += inv.grandTotal
    else if (daysPast <= 90) agingSummary["61-90"] += inv.grandTotal
    else agingSummary["90+"] += inv.grandTotal
  }

  // Top 5 SKUs sold today — using UniversalInvoiceItem.
  const todayInvoiceItems = await db.universalInvoiceItem.findMany({
    where: { tenantId, createdAt: { gte: dayStart, lte: dayEnd } },
    select: { name: true, referenceId: true, quantity: true, totalAmount: true },
  })

  // Group by referenceId (the polymorphic product ID) + aggregate qty + revenue.
  const byProductId = new Map<string, { name: string; qty: number; revenue: number }>()
  for (const it of todayInvoiceItems) {
    const key = it.referenceId || it.name
    const existing = byProductId.get(key)
    if (existing) {
      existing.qty += Number(it.quantity)
      existing.revenue += it.totalAmount
    } else {
      byProductId.set(key, { name: it.name, qty: Number(it.quantity), revenue: it.totalAmount })
    }
  }
  const top5Skus = Array.from(byProductId.entries())
    .map(([productId, data]) => ({ productId, ...data }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)

  // Low-stock alerts (InventoryItems below their lowStockThreshold).
  const lowStockItems = await db.inventoryItem.findMany({
    where: {
      tenantId,
      isActive: true,
      quantityInStock: { lte: db.inventoryItem.fields.lowStockThreshold },
    },
    select: { id: true, name: true, quantityInStock: true, lowStockThreshold: true },
    take: 10,
  })

  const lowStockAlerts = lowStockItems.map((i) => ({
    productId: i.id,
    name: i.name,
    currentStock: i.quantityInStock,
    reorderLevel: i.lowStockThreshold,
  }))

  // Pending approvals (universal — we surface pending approval bills + pending OCR).
  // For Phase 1, no pending approvals are wired up yet — return empty array.
  const pendingApprovals: Array<{ type: string; id: string; label: string }> = []

  // Festivals in next 30 days.
  const today = new Date(date)
  today.setHours(0, 0, 0, 0)
  const in30Days = new Date(today)
  in30Days.setDate(today.getDate() + 30)

  const festivalsInNext30Days = MAJOR_FESTIVALS_2026
    .filter((f) => {
      const d = new Date(f.date)
      return d >= today && d <= in30Days
    })
    .map((f) => ({
      name: f.name,
      daysLeft: Math.floor((new Date(f.date).getTime() - today.getTime()) / (24 * 60 * 60 * 1000)),
      recommendedStockupProducts: f.categories,
    }))

  return {
    todaySales: salesAgg._sum.grandTotal || 0,
    todayCollections: paymentsAgg._sum.amount || 0,
    todayExpenses: expensesAgg._sum.amount || 0,
    pendingApprovals,
    debtorAgingSummary: agingSummary,
    top5SkusSoldToday: top5Skus,
    lowStockAlerts,
    festivalsInNext30Days,
  }
}
