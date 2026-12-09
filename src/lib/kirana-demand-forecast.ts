// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Demand Forecasting
// ─────────────────────────────────────────────────────────────────────────────
// R4 Phase 2 replaced this stub with a real implementation. The actual
// forecast logic lives in src/lib/r4-inventory/demand-forecaster.ts.
// This file delegates to R4's forecastDemandForAllProducts so existing
// callers (e.g., the kirana dashboard) still work with the same signature.
//
// The forecast uses:
//   - Historical sales velocity (last 90 days of OrderEvent items per product)
//   - Day-of-week seasonality (per-weekday average)
//   - Festival multipliers (from kirana-festivals.ts — 3x for Diwali, etc.)
//   - Weather multipliers (from kirana-festivals.ts WEATHER_DEMAND_MATRIX)
//   - Supplier lead time (from R4InventoryPreferences or Supplier.creditPeriod)
//   - Safety stock = 1.65 × σ × √lead_time (95% service level)

import { db } from "@/lib/db"

export interface DemandForecastResult {
  status: "active" | "partial"
  message: string
  tenantId: string
  horizonDays: number
  estimatedProductCount: number
  forecastsComputed: number
  forecastsSkipped: number
  roadmap: string
}

/**
 * forecastDemand — delegates to R4's forecastDemandForAllProducts.
 *
 * Returns a summary with the count of products forecasted + skipped.
 * The actual per-product forecasts are persisted in R4StockForecast rows.
 */
export async function forecastDemand(
  tenantId: string,
  horizonDays = 14
): Promise<DemandForecastResult> {
  // Delegate to R4's real implementation
  try {
    const { forecastDemandForAllProducts } = await import("./r4-inventory/demand-forecaster")
    // Validate horizonDays is 7, 14, or 30 (R4's supported horizons)
    const validHorizon = (horizonDays === 7 || horizonDays === 14 || horizonDays === 30) ? horizonDays : 14 as 7 | 14 | 30
    const result = await forecastDemandForAllProducts(tenantId, validHorizon)

    const productCount = await db.inventoryItem.count({
      where: { tenantId, isActive: true },
    })

    return {
      status: result.forecast > 0 ? "active" : "partial",
      message: `R4 Phase 2 demand forecaster computed ${result.forecast} product forecasts (${result.skipped} skipped due to no sales history). Forecasts are persisted in R4StockForecast rows.`,
      tenantId,
      horizonDays: validHorizon,
      estimatedProductCount: productCount,
      forecastsComputed: result.forecast,
      forecastsSkipped: result.skipped,
      roadmap: "R4 Phase 2: simple moving average + festival/weather multipliers. R4 Phase 5 will add forecast accuracy tracking + stock optimization.",
    }
  } catch (err: any) {
    // Fallback to the old stub behavior if R4's forecaster fails
    const productCount = await db.inventoryItem.count({
      where: { tenantId, isActive: true },
    })
    return {
      status: "partial",
      message: `R4 Phase 2 demand forecaster failed: ${err?.message || "unknown error"}. Returning product count only.`,
      tenantId,
      horizonDays,
      estimatedProductCount: productCount,
      forecastsComputed: 0,
      forecastsSkipped: productCount,
      roadmap: "R4 Phase 2 demand forecaster encountered an error. Check the server logs.",
    }
  }
}
