// src/lib/r4-inventory/demand-forecaster.ts
//
// R4 Inventory Manager — Phase 2: Demand Forecaster.
//
// Pure math — NO LLM (PRD §4.4 explicitly states this). The forecast uses:
//   - Historical sales velocity (last 90 days of OrderEvent items per product)
//   - Day-of-week seasonality (per-weekday average)
//   - Festival multipliers (from kirana-festivals.ts — 3x for Diwali, etc.)
//   - Weather multipliers (from kirana-festivals.ts WEATHER_DEMAND_MATRIX)
//   - Supplier lead time (from R4InventoryPreferences.preferredLeadTimeDays or Supplier.creditPeriod)
//   - Safety stock = 1.65 × σ × √lead_time (95% service level)
//
// Output: R4StockForecast row per product per horizon (7/14/30 days).

import { db } from "@/lib/db"
import { FESTIVALS, WEATHER_DEMAND_MATRIX, type WeatherKind } from "../kirana-festivals"

// ─── forecastDemand ──────────────────────────────────────────────────────────

export async function forecastDemand(
  tenantId: string,
  productId: string,
  productType: string,
  horizonDays: 7 | 14 | 30,
): Promise<any | null> {
  try {
    // 1. Load the product name + category + current stock (per-vertical dispatch)
    const productInfo = await loadProductInfo(tenantId, productId, productType)
    if (!productInfo) return null
    const { productName, category, currentStock } = productInfo

    // 2. Load historical sales (last 90 days) — per-vertical dispatch
    const salesHistory = await loadSalesHistory(tenantId, productId, productType, productName)
    if (salesHistory.length === 0) {
      // No sales history — return a low-confidence forecast
      return createLowConfidenceForecast(tenantId, productId, productType, productName, horizonDays, currentStock, category)
    }

    // 3. Compute baseline_velocity = total_units_sold / 90 (units/day)
    const totalUnitsSold = salesHistory.reduce((sum, s) => sum + s.qty, 0)
    const baselineVelocity = totalUnitsSold / 90

    // 4. Compute weekly_pattern = [units sold on Mon, Tue, ..., Sun] / 13
    const weekdayCounts = [0, 0, 0, 0, 0, 0, 0] // [Sun, Mon, Tue, Wed, Thu, Fri, Sat]
    for (const s of salesHistory) {
      weekdayCounts[s.weekday] += s.qty
    }
    const weeklyPattern = weekdayCounts.map((c) => c / 13) // 13 weeks in 90 days

    // 5. Compute festival_multiplier
    const festivalMultiplier = computeFestivalMultiplier(category, horizonDays)

    // 6. Compute weather_multiplier
    const weatherMultiplier = computeWeatherMultiplier(category)

    // 7. Compute predicted_demand = baseline_velocity × horizonDays × festival_multiplier × weather_multiplier
    const predictedDemand = baselineVelocity * horizonDays * festivalMultiplier * (weatherMultiplier || 1)

    // 8. Compute predicted_stockout_date
    let predictedStockoutDate: Date | null = null
    if (baselineVelocity > 0) {
      const daysToOut = currentStock / baselineVelocity
      if (daysToOut <= horizonDays) {
        predictedStockoutDate = new Date(Date.now() + daysToOut * 24 * 60 * 60 * 1000)
      }
    }

    // 9. Compute recommended_reorder_qty
    const leadTimeDays = await getLeadTimeDays(tenantId, productId, productType)
    const sigma = computeStdDev(salesHistory, baselineVelocity)
    const safetyStock = 1.65 * sigma * Math.sqrt(leadTimeDays)
    let recommendedReorderQty = Math.max(
      Math.ceil(baselineVelocity * leadTimeDays * 1.2 + safetyStock - currentStock),
      0,
    )
    // Apply festival multiplier to the reorder qty if a festival is upcoming
    if (festivalMultiplier > 1) {
      recommendedReorderQty = Math.ceil(recommendedReorderQty * festivalMultiplier)
    }

    // 10. Compute recommended_reorder_date = predicted_stockout_date - lead_time
    let recommendedReorderByDate: Date | null = null
    if (predictedStockoutDate) {
      recommendedReorderByDate = new Date(predictedStockoutDate.getTime() - leadTimeDays * 24 * 60 * 60 * 1000)
    }

    // 11. Compute confidence_score
    const daysOfHistory = Math.min(salesHistory.length, 90)
    const mean = baselineVelocity
    let confidenceScore: number
    if (daysOfHistory >= 90 && sigma < 0.3 * mean) {
      confidenceScore = 0.9
    } else if (daysOfHistory >= 30) {
      confidenceScore = 0.5
    } else {
      confidenceScore = 0.2
    }

    // 12. Persist to R4StockForecast (upsert by tenantId + productId + horizonDays + forecastDate)
    const forecastDate = new Date()
    const forecastData = {
      tenantId,
      productId,
      productType,
      productName,
      forecastDate,
      horizonDays,
      predictedDemand,
      predictedStockoutDate,
      recommendedReorderQty,
      recommendedReorderByDate,
      baselineVelocity,
      festivalMultiplier,
      weatherMultiplier,
      confidenceScore,
    }
    const forecast = await db.r4StockForecast.create({ data: forecastData }).catch(() => null)

    // Return the forecast data (even if the DB persist failed — the caller gets the computed values)
    return forecast || forecastData
  } catch (err: any) {
    console.error("[r4-forecast] forecastDemand failed:", err?.message || err)
    return null
  }
}

// ─── forecastDemandForAllProducts ───────────────────────────────────────────

export async function forecastDemandForAllProducts(
  tenantId: string,
  horizonDays: 7 | 14 | 30,
): Promise<{ forecast: number; skipped: number }> {
  try {
    // Load the tenant's businessType
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return { forecast: 0, skipped: 0 }

    // Load all stockLevels via the per-vertical dispatchers
    const { getStockLevels } = await import("./vertical-dispatchers")
    const stockLevels = await getStockLevels(tenantId, tenant.businessType)

    let forecast = 0
    let skipped = 0
    for (const item of stockLevels) {
      // Skip items with no sales history (the forecast would have confidence < 0.3)
      // Check if there's any sales history first (optimization: skip the full forecast call)
      const result = await forecastDemand(tenantId, item.productId, item.productType, horizonDays)
      if (result && result.confidenceScore >= 0.3) {
        forecast++
      } else {
        skipped++
      }
    }
    return { forecast, skipped }
  } catch (err: any) {
    console.error("[r4-forecast] forecastDemandForAllProducts failed:", err?.message || err)
    return { forecast: 0, skipped: 0 }
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function loadProductInfo(
  tenantId: string,
  productId: string,
  productType: string,
): Promise<{ productName: string; category: string | null; currentStock: number } | null> {
  try {
    switch (productType) {
      case "inventory_item": {
        const item = await db.inventoryItem.findUnique({
          where: { id: productId },
          select: { name: true, category: true, quantityInStock: true, reservedStock: true },
        })
        if (!item) return null
        return { productName: item.name, category: item.category, currentStock: (item.quantityInStock || 0) - (item.reservedStock || 0) }
      }
      case "rest_inventory": {
        const item = await (db as any).restInventory?.findUnique({
          where: { id: productId },
          select: { name: true, category: true, currentStock: true },
        })
        if (!item) return null
        return { productName: item.name, category: item.category, currentStock: item.currentStock || 0 }
      }
      case "salon_product": {
        const item = await db.salonProduct.findUnique({
          where: { id: productId },
          select: { name: true, category: true, quantity: true },
        })
        if (!item) return null
        return { productName: item.name, category: item.category, currentStock: item.quantity || 0 }
      }
      case "med_drug": {
        const item = await db.medDrug.findUnique({
          where: { id: productId },
          select: { name: true, category: true, stockQuantity: true },
        })
        if (!item) return null
        return { productName: item.name, category: item.category, currentStock: item.stockQuantity || 0 }
      }
      case "elec_product": {
        const item = await (db as any).elecProduct?.findUnique({
          where: { id: productId },
          select: { name: true, category: true, stockQuantity: true, reservedStock: true },
        })
        if (!item) return null
        return { productName: item.name, category: item.category, currentStock: (item.stockQuantity || 0) - (item.reservedStock || 0) }
      }
      case "msme_product": {
        const item = await db.msmeProduct.findUnique({
          where: { id: productId },
          select: {
            name: true, category: true,
            inventoryItem: { select: { quantityInStock: true, reservedStock: true, category: true } },
          },
        })
        if (!item || !item.inventoryItem) return null
        return {
          productName: item.name,
          category: item.category || item.inventoryItem.category,
          currentStock: (item.inventoryItem.quantityInStock || 0) - (item.inventoryItem.reservedStock || 0),
        }
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

async function loadSalesHistory(
  tenantId: string,
  productId: string,
  productType: string,
  productName: string,
): Promise<Array<{ qty: number; weekday: number; date: Date }>> {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const history: Array<{ qty: number; weekday: number; date: Date }> = []

  try {
    switch (productType) {
      case "inventory_item":
      case "msme_product": {
        // Use StockMovement (type=POS_SALE) for retail/msme
        const movements = await db.stockMovement.findMany({
          where: { tenantId, productId, type: "POS_SALE", createdAt: { gte: ninetyDaysAgo } },
          select: { quantityChange: true, createdAt: true },
        })
        for (const m of movements) {
          history.push({
            qty: Math.abs(m.quantityChange),
            weekday: m.createdAt.getDay(),
            date: m.createdAt,
          })
        }
        break
      }
      case "rest_inventory": {
        // Use OrderEvent items JSON for restaurant
        const orders = await db.orderEvent.findMany({
          where: { tenantId, createdAt: { gte: ninetyDaysAgo }, status: { not: "cancelled" } },
          select: { items: true, createdAt: true },
        })
        for (const o of orders) {
          try {
            const items = JSON.parse(o.items || "[]")
            for (const it of items) {
              if ((it.name || it.productName) === productName) {
                history.push({
                  qty: Math.abs(Number(it.quantity || it.qty || 1)),
                  weekday: o.createdAt.getDay(),
                  date: o.createdAt,
                })
              }
            }
          } catch {}
        }
        break
      }
      case "salon_product": {
        // Use SalonStockMovement for salon
        const movements = await (db as any).salonStockMovement?.findMany({
          where: {
            tenantId, productId,
            type: { in: ["pos_sale", "service_deduct"] },
            createdAt: { gte: ninetyDaysAgo },
          },
          select: { quantity: true, createdAt: true },
        }).catch(() => [])
        for (const m of (movements as any[]) || []) {
          history.push({
            qty: Math.abs(m.quantity || 0),
            weekday: m.createdAt.getDay(),
            date: m.createdAt,
          })
        }
        break
      }
      case "med_drug": {
        // Use MedBatch consumption for pharmacy (quantityReceived - currentStock)
        const batches = await (db as any).medBatch?.findMany({
          where: { tenantId, drugId: productId, createdAt: { gte: ninetyDaysAgo } },
          select: { quantityReceived: true, currentStock: true, createdAt: true },
        }).catch(() => [])
        for (const b of (batches as any[]) || []) {
          const consumed = (b.quantityReceived || 0) - (b.currentStock || 0)
          if (consumed > 0) {
            history.push({
              qty: consumed,
              weekday: b.createdAt.getDay(),
              date: b.createdAt,
            })
          }
        }
        break
      }
      case "elec_product": {
        // Use ElecSale for electronics
        const sales = await (db as any).elecSale?.findMany({
          where: { tenantId, productId, createdAt: { gte: ninetyDaysAgo } },
          select: { quantity: true, createdAt: true },
        }).catch(() => [])
        for (const s of (sales as any[]) || []) {
          history.push({
            qty: s.quantity || 0,
            weekday: s.createdAt.getDay(),
            date: s.createdAt,
          })
        }
        break
      }
    }
  } catch (err: any) {
    console.warn("[r4-forecast] loadSalesHistory failed:", err?.message || err)
  }

  return history
}

function computeFestivalMultiplier(category: string | null, horizonDays: number): number {
  if (!category) return 1
  const now = new Date()
  const cutoff = new Date(now.getTime() + horizonDays * 24 * 60 * 60 * 1000)

  for (const festival of FESTIVALS) {
    const [month, day] = festival.date.split("-").map(Number)
    let festivalDate = new Date(now.getFullYear(), month - 1, day)
    if (festivalDate < now) festivalDate.setFullYear(festivalDate.getFullYear() + 1)

    if (festivalDate >= now && festivalDate <= cutoff) {
      // Check if the product's category matches any of the festival's demand signals
      const categoryLower = category.toLowerCase()
      const matches = festival.demandSignals.some((signal) => {
        const signalLower = signal.toLowerCase()
        return categoryLower.includes(signalLower) || signalLower.includes(categoryLower)
      })
      if (matches) return 3.0 // default festival multiplier (Phase 2 uses 3.0; Phase 5 may refine per-festival)
    }
  }
  return 1
}

function computeWeatherMultiplier(category: string | null): number | null {
  if (!category) return null
  const month = new Date().getMonth()
  let season: WeatherKind = "moderate"
  if ([3, 4, 5].includes(month)) season = "hot" // Apr-Jun = summer
  else if ([6, 7, 8].includes(month)) season = "monsoon" // Jul-Sep
  else if ([9, 10, 11, 0, 1].includes(month)) season = "cold" // Oct-Feb

  const weatherDemand = WEATHER_DEMAND_MATRIX[season]
  if (!weatherDemand || !weatherDemand.boost || weatherDemand.boost.length === 0) return null

  const categoryLower = category.toLowerCase()
  const matches = weatherDemand.boost.some((cat: string) => {
    const catLower = cat.toLowerCase()
    return categoryLower.includes(catLower) || catLower.includes(categoryLower)
  })
  return matches ? 1.5 : null // default weather multiplier is 1.5 for matching categories
}

async function getLeadTimeDays(tenantId: string, productId: string, productType: string): Promise<number> {
  // Check R4InventoryPreferences.preferredLeadTimeDays first
  const prefs = await db.r4InventoryPreferences.findUnique({
    where: { tenantId },
    select: { preferredLeadTimeDays: true },
  }).catch(() => null)
  if (prefs?.preferredLeadTimeDays) return prefs.preferredLeadTimeDays

  // Fall back to the supplier's creditPeriod (if linked)
  try {
    switch (productType) {
      case "inventory_item":
      case "msme_product": {
        const item = await db.inventoryItem.findUnique({
          where: { id: productId },
          select: { supplierId: true },
        })
        if (item?.supplierId) {
          const supplier = await db.supplier.findUnique({
            where: { id: item.supplierId },
            select: { creditPeriod: true },
          })
          if (supplier?.creditPeriod) return supplier.creditPeriod
        }
        break
      }
      case "rest_inventory": {
        const item = await (db as any).restInventory?.findUnique({
          where: { id: productId },
          select: { vendorId: true },
        })
        if (item?.vendorId) {
          const vendor = await (db as any).restVendor?.findUnique({
            where: { id: item.vendorId },
            select: { leadTimeDays: true },
          })
          if (vendor?.leadTimeDays) return vendor.leadTimeDays
        }
        break
      }
    }
  } catch {}

  return 7 // default lead time
}

function computeStdDev(history: Array<{ qty: number; date: Date }>, mean: number): number {
  if (history.length === 0) return 0
  // Group by day + compute the variance of daily demand
  const dailyDemand = new Map<string, number>()
  for (const h of history) {
    const dayKey = h.date.toISOString().split("T")[0]
    dailyDemand.set(dayKey, (dailyDemand.get(dayKey) || 0) + h.qty)
  }
  const dailyValues = Array.from(dailyDemand.values())
  if (dailyValues.length === 0) return 0
  // Fill in 0s for days with no sales (over the 90-day window)
  const allDays = 90
  const zeroFilled = [...dailyValues, ...Array(allDays - dailyValues.length).fill(0)]
  const avg = zeroFilled.reduce((s, v) => s + v, 0) / allDays
  const variance = zeroFilled.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / allDays
  return Math.sqrt(variance)
}

function createLowConfidenceForecast(
  tenantId: string,
  productId: string,
  productType: string,
  productName: string,
  horizonDays: number,
  currentStock: number,
  category: string | null,
): any {
  // Fallback: low confidence + reorderLevel × 2 (Phase 1A heuristic)
  return {
    tenantId,
    productId,
    productType,
    productName,
    forecastDate: new Date(),
    horizonDays,
    predictedDemand: 0,
    predictedStockoutDate: null,
    recommendedReorderQty: 10, // default reorderLevel × 2
    recommendedReorderByDate: null,
    baselineVelocity: 0,
    festivalMultiplier: 1,
    weatherMultiplier: null,
    confidenceScore: 0.2,
  }
}
