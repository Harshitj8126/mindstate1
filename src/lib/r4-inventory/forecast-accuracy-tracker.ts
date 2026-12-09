// src/lib/r4-inventory/forecast-accuracy-tracker.ts
//
// R4 Inventory Manager — Phase 5: Forecast Accuracy Tracker.
//
// Compares R4StockForecast.predictedDemand vs actual demand after the 7-day
// horizon elapses → updates R4InventoryPerformance.forecastErrorPct.
// Called from the r4-forecast-sync hourly cron.

import { db } from "@/lib/db"

// ─── trackForecastAccuracy ──────────────────────────────────────────────────

export async function trackForecastAccuracy(
  tenantId: string,
  productId: string,
): Promise<{ forecastedDemand: number; actualDemand: number; forecastErrorPct: number } | null> {
  try {
    // 1. Load the most recent 7-day forecast for this product
    const forecast = await db.r4StockForecast.findFirst({
      where: { tenantId, productId, horizonDays: 7 },
      orderBy: { forecastDate: "desc" },
      select: { id: true, forecastDate: true, predictedDemand: true, baselineVelocity: true },
    }).catch(() => null)

    if (!forecast) return null

    // 2. Check if the 7-day horizon has elapsed
    const sevenDaysAfterForecast = new Date(forecast.forecastDate.getTime() + 7 * 24 * 60 * 60 * 1000)
    if (sevenDaysAfterForecast > new Date()) {
      // The horizon hasn't elapsed yet
      return null
    }

    // 3. Compute actualDemand from OrderEvent items JSON (7 days since the forecast)
    const sevenDaysSinceForecast = new Date(forecast.forecastDate.getTime() + 7 * 24 * 60 * 60 * 1000)
    const orders = await db.orderEvent.findMany({
      where: {
        tenantId,
        createdAt: { gte: forecast.forecastDate, lte: sevenDaysSinceForecast },
        status: { not: "cancelled" },
      },
      select: { items: true },
    }).catch(() => [])

    // Load the product name to match against order items
    const productInfo = await loadProductName(tenantId, productId)
    if (!productInfo) return null

    let actualDemand = 0
    for (const order of orders) {
      try {
        const items = JSON.parse(order.items || "[]")
        for (const item of items) {
          if ((item.name || item.productName) === productInfo.productName) {
            actualDemand += Math.abs(Number(item.quantity || item.qty || 1))
          }
        }
      } catch {}
    }

    // Also check StockMovement for retail/msme
    const movements = await db.stockMovement.findMany({
      where: {
        tenantId, productId,
        type: "POS_SALE",
        createdAt: { gte: forecast.forecastDate, lte: sevenDaysSinceForecast },
      },
      select: { quantityChange: true },
    }).catch(() => [])
    const movementDemand = movements.reduce((s, m) => s + Math.abs(m.quantityChange), 0)
    actualDemand = Math.max(actualDemand, movementDemand)

    // 4. Compute forecastErrorPct
    const forecastedDemand = forecast.predictedDemand
    let forecastErrorPct = 0
    if (forecastedDemand > 0) {
      forecastErrorPct = Math.abs(actualDemand - forecastedDemand) / forecastedDemand * 100
    }

    // 5. Update the linked R4InventoryPerformance row (if a PO was created based on this forecast)
    const perfRows = await db.r4InventoryPerformance.findMany({
      where: { tenantId, productId },
      select: { id: true },
    }).catch(() => [])

    for (const perf of perfRows) {
      await db.r4InventoryPerformance.update({
        where: { id: perf.id },
        data: { forecastedDemand, actualDemand, forecastErrorPct },
      }).catch(() => {})
    }

    return { forecastedDemand, actualDemand, forecastErrorPct }
  } catch (err: any) {
    console.error("[r4-forecast-accuracy] trackForecastAccuracy failed:", err?.message || err)
    return null
  }
}

// ─── trackForecastAccuracyForAllProducts ────────────────────────────────────

export async function trackForecastAccuracyForAllProducts(
  tenantId: string,
): Promise<{ tracked: number; skipped: number }> {
  try {
    // Load all R4StockForecast rows for the tenant where horizonDays=7
    const forecasts = await db.r4StockForecast.findMany({
      where: { tenantId, horizonDays: 7 },
      select: { productId: true, forecastDate: true },
      orderBy: { forecastDate: "desc" },
    }).catch(() => [])

    let tracked = 0
    let skipped = 0
    const seen = new Set<string>()

    for (const f of forecasts) {
      if (seen.has(f.productId)) continue // only track the most recent forecast per product
      seen.add(f.productId)

      const sevenDaysAfter = new Date(f.forecastDate.getTime() + 7 * 24 * 60 * 60 * 1000)
      if (sevenDaysAfter > new Date()) {
        skipped++ // horizon hasn't elapsed
        continue
      }

      const result = await trackForecastAccuracy(tenantId, f.productId)
      if (result) tracked++
      else skipped++
    }

    return { tracked, skipped }
  } catch (err: any) {
    console.error("[r4-forecast-accuracy] trackForecastAccuracyForAllProducts failed:", err?.message || err)
    return { tracked: 0, skipped: 0 }
  }
}

// ─── Helper: load product name ────────────────────────────────────────────────

async function loadProductName(tenantId: string, productId: string): Promise<{ productName: string; productType: string } | null> {
  try {
    // Try InventoryItem first
    const item = await db.inventoryItem.findUnique({
      where: { id: productId },
      select: { name: true },
    }).catch(() => null)
    if (item) return { productName: item.name, productType: "inventory_item" }

    // Try RestInventory
    const restItem = await (db as any).restInventory?.findUnique({
      where: { id: productId },
      select: { name: true },
    }).catch(() => null)
    if (restItem) return { productName: restItem.name, productType: "rest_inventory" }

    // Try SalonProduct
    const salonItem = await db.salonProduct.findUnique({
      where: { id: productId },
      select: { name: true },
    }).catch(() => null)
    if (salonItem) return { productName: salonItem.name, productType: "salon_product" }

    // Try MedDrug
    const drug = await db.medDrug.findUnique({
      where: { id: productId },
      select: { name: true },
    }).catch(() => null)
    if (drug) return { productName: drug.name, productType: "med_drug" }

    // Try ElecProduct
    const elec = await (db as any).elecProduct?.findUnique({
      where: { id: productId },
      select: { name: true },
    }).catch(() => null)
    if (elec) return { productName: elec.name, productType: "elec_product" }

    // Try MsmeProduct
    const msme = await db.msmeProduct.findUnique({
      where: { id: productId },
      select: { name: true },
    }).catch(() => null)
    if (msme) return { productName: msme.name, productType: "msme_product" }

    return null
  } catch {
    return null
  }
}
