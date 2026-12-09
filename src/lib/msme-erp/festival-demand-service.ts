// festival-demand-service.ts — Festival season demand forecast.
// MSME ERP Phase 3.

import { db } from "../db"

const FESTIVALS = [
  { name: "Diwali", date: "2026-11-10", categories: ["saree", "gift", "sweets", "decor", "electronics"] },
  { name: "Christmas", date: "2026-12-25", categories: ["gift", "cake", "decor"] },
  { name: "Holi", date: "2026-03-13", categories: ["color", "sweets"] },
  { name: "Eid al-Fitr", date: "2026-04-09", categories: ["garment", "sweets", "dry-fruit"] },
  { name: "Raksha Bandhan", date: "2026-08-08", categories: ["rakhi", "sweets", "gift"] },
  { name: "Independence Day", date: "2026-08-15", categories: ["flag", "tricolor"] },
  { name: "Republic Day", date: "2026-01-26", categories: ["flag", "tricolor"] },
  { name: "Ganesh Chaturthi", date: "2026-09-04", categories: ["decor", "sweets"] },
]

export async function getFestivalsInNextDays(tenantId: string, days = 60) {
  const now = new Date()
  const future = new Date(now.getTime() + days * 86400000)
  return FESTIVALS
    .filter(f => { const d = new Date(f.date); return d >= now && d <= future })
    .map(f => ({ ...f, daysLeft: Math.floor((new Date(f.date).getTime() - now.getTime()) / 86400000) }))
}

export async function computeFestivalForecast(tenantId: string, festivalName: string) {
  const festival = FESTIVALS.find(f => f.name === festivalName)
  if (!festival) throw new Error(`Festival "${festivalName}" not found`)

  const festivalDate = new Date(festival.date)
  const daysUntil = Math.floor((festivalDate.getTime() - Date.now()) / 86400000)

  // Get last year's sales during the same festival period (±7 days).
  const lastYearStart = new Date(festivalDate.getTime() - 365 * 86400000 - 7 * 86400000)
  const lastYearEnd = new Date(festivalDate.getTime() - 365 * 86400000 + 7 * 86400000)

  const invoices = await db.universalInvoice.findMany({
    where: { tenantId, kind: "invoice", issuedAt: { gte: lastYearStart, lte: lastYearEnd } },
    select: { subtotalProducts: true },
  })
  const lastYearSoldQty = invoices.length

  // Get current stock.
  const inventory = await db.inventoryItem.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, quantityInStock: true, unitPrice: true },
  })

  const productForecasts = inventory.slice(0, 20).map(inv => ({
    productId: inv.id,
    productName: inv.name,
    lastYearSoldQty: Math.ceil(lastYearSoldQty / Math.max(1, inventory.length)),
    currentStock: inv.quantityInStock,
    suggestedReorderQty: Math.max(0, Math.ceil((lastYearSoldQty * 1.15) / Math.max(1, inventory.length)) - inv.quantityInStock),
    expectedLiftPct: 15,
  }))

  const totalReorderQty = productForecasts.reduce((s, p) => s + p.suggestedReorderQty, 0)
  const totalReorderValue = productForecasts.reduce((s, p) => s + p.suggestedReorderQty * (inventory.find(i => i.id === p.productId)?.unitPrice || 0), 0)

  return db.msmeFestivalDemandForecast.create({
    data: {
      tenantId, festivalName, festivalDate,
      daysUntilFestival: daysUntil,
      productForecastsJson: JSON.stringify(productForecasts),
      totalReorderQty, totalReorderValue,
    },
  })
}

export async function getActiveFestivalAlerts(tenantId: string) {
  const festivals = await getFestivalsInNextDays(tenantId, 30)
  return festivals.slice(0, 5)
}
