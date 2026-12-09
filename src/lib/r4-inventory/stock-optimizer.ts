// src/lib/r4-inventory/stock-optimizer.ts
//
// R4 Inventory Manager — Phase 5: Stock Optimizer.
//
// Uses R4InventoryPerformance.forecastErrorPct to adjust the safety stock:
//   - forecastErrorPct < 10 → safetyStockMultiplier = 1.0 (no change)
//   - 10-30 → 1.2 (20% more safety stock)
//   - > 30 → 1.5 (50% more safety stock — forecast is unreliable)
//
// Called from the r4-forecast-sync hourly cron.

import { db } from "@/lib/db"
import { optimizeReorderPoint } from "./reorder-point-optimizer"

// ─── optimizeStockLevels ─────────────────────────────────────────────────────

export async function optimizeStockLevels(
  tenantId: string,
  productId: string,
): Promise<{ oldSafetyStock: number; newSafetyStock: number; oldReorderLevel: number; newReorderLevel: number; reason: string } | null> {
  try {
    // 1. Load the product's forecastErrorPct (avg of the last 5 elapsed forecasts)
    const perfRows = await db.r4InventoryPerformance.findMany({
      where: { tenantId, productId, forecastErrorPct: { not: null } },
      select: { forecastErrorPct: true },
      orderBy: { createdAt: "desc" },
      take: 5,
    }).catch(() => [])

    if (perfRows.length === 0) return null // no forecast error data yet

    const avgErrorPct = perfRows.reduce((s, r) => s + (r.forecastErrorPct || 0), 0) / perfRows.length

    // 2. Determine the safety stock multiplier
    let safetyStockMultiplier = 1.0
    let reason = "Forecast error low (<10%) — no change"
    if (avgErrorPct > 30) {
      safetyStockMultiplier = 1.5
      reason = `Forecast error ${avgErrorPct.toFixed(1)}% — increased safety stock by 50%`
    } else if (avgErrorPct > 10) {
      safetyStockMultiplier = 1.2
      reason = `Forecast error ${avgErrorPct.toFixed(1)}% — increased safety stock by 20%`
    }

    // 3. Load the current reorder level
    const productType = await inferProductType(tenantId, productId)
    if (!productType) return null

    // Get current reorder level
    const currentReorderLevel = await getCurrentReorderLevel(tenantId, productId, productType)
    if (currentReorderLevel === null) return null

    // 4. Compute the new safety stock + reorder level
    const oldSafetyStock = currentReorderLevel * 0.3 // rough estimate
    const newSafetyStock = oldSafetyStock * safetyStockMultiplier
    const newReorderLevel = Math.ceil(currentReorderLevel * safetyStockMultiplier)

    // 5. Only update if the difference is > 10% (avoid churn)
    if (Math.abs(newReorderLevel - currentReorderLevel) / Math.max(currentReorderLevel, 1) < 0.10) {
      return { oldSafetyStock, newSafetyStock: oldSafetyStock, oldReorderLevel: currentReorderLevel, newReorderLevel: currentReorderLevel, reason: "Difference < 10% — no change" }
    }

    // 6. Call optimizeReorderPoint (from Phase 2) to update the per-vertical reorder field
    await optimizeReorderPoint(tenantId, productId, productType)

    // 7. Log the optimization
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: "stock_optimized",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          productId,
          productType,
          avgErrorPct: avgErrorPct.toFixed(1),
          safetyStockMultiplier,
          oldReorderLevel: currentReorderLevel,
          newReorderLevel,
          reason,
          timestamp: new Date().toISOString(),
        }),
        result: `Stock optimized: ${reason} (${currentReorderLevel} → ${newReorderLevel})`,
        duration: 0,
      },
    }).catch(() => {})

    return {
      oldSafetyStock,
      newSafetyStock,
      oldReorderLevel: currentReorderLevel,
      newReorderLevel,
      reason,
    }
  } catch (err: any) {
    console.error("[r4-stock-optimizer] optimizeStockLevels failed:", err?.message || err)
    return null
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function inferProductType(tenantId: string, productId: string): Promise<string | null> {
  const checks = [
    { model: db.inventoryItem, type: "inventory_item" },
    { model: (db as any).restInventory, type: "rest_inventory" },
    { model: db.salonProduct, type: "salon_product" },
    { model: db.medDrug, type: "med_drug" },
    { model: (db as any).elecProduct, type: "elec_product" },
    { model: db.msmeProduct, type: "msme_product" },
  ]
  for (const check of checks) {
    try {
      const found = await (check.model as any)?.findUnique({ where: { id: productId }, select: { id: true } })
      if (found) return check.type
    } catch {}
  }
  return null
}

async function getCurrentReorderLevel(tenantId: string, productId: string, productType: string): Promise<number | null> {
  try {
    switch (productType) {
      case "inventory_item": {
        const item = await db.inventoryItem.findUnique({ where: { id: productId }, select: { reorderLevel: true } })
        return item?.reorderLevel || null
      }
      case "rest_inventory": {
        const item = await (db as any).restInventory?.findUnique({ where: { id: productId }, select: { reorderPoint: true } })
        return item?.reorderPoint || null
      }
      case "salon_product": {
        const item = await db.salonProduct.findUnique({ where: { id: productId }, select: { lowStockThreshold: true } })
        return item?.lowStockThreshold || null
      }
      case "med_drug": {
        const item = await db.medDrug.findUnique({ where: { id: productId }, select: { reorderPoint: true, reorderLevel: true } })
        return item?.reorderPoint || item?.reorderLevel || null
      }
      case "elec_product": {
        const item = await (db as any).elecProduct?.findUnique({ where: { id: productId }, select: { reorderLevel: true } })
        return item?.reorderLevel || null
      }
      case "msme_product": {
        const item = await db.msmeProduct.findUnique({ where: { id: productId }, select: { reorderLevel: true } })
        return item?.reorderLevel || null
      }
      default:
        return null
    }
  } catch {
    return null
  }
}
