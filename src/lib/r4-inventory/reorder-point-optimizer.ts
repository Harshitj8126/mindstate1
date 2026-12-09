// src/lib/r4-inventory/reorder-point-optimizer.ts
//
// R4 Inventory Manager — Phase 2: Reorder Point Optimizer.
//
// Adjusts the per-vertical reorder point based on actual demand + supplier
// lead time. Uses the Phase 2 demand-forecaster's baselineVelocity + σ +
// the safety stock formula: new_reorder_level = baseline_velocity × lead_time
// + safety_stock (where safety_stock = 1.65 × σ × √lead_time).
//
// Called from the r4-forecast-sync hourly cron (for products where confidence
// > 0.5 AND the current reorder level differs from the computed value by > 20%
// — avoid churn from small fluctuations).

import { db } from "@/lib/db"
import { forecastDemand } from "./demand-forecaster"

// ─── optimizeReorderPoint ────────────────────────────────────────────────────

export async function optimizeReorderPoint(
  tenantId: string,
  productId: string,
  productType: string,
): Promise<{ oldReorderLevel: number; newReorderLevel: number; reason: string } | null> {
  try {
    // 1. Compute the forecast (which gives us baselineVelocity + σ + lead time)
    const forecast = await forecastDemand(tenantId, productId, productType, 14)
    if (!forecast || forecast.confidenceScore < 0.5) {
      return null // need ≥ 30 days of history (confidence > 0.5) to optimize
    }

    // 2. Load the supplier lead time
    const leadTimeDays = await getLeadTimeDays(tenantId, productId, productType)
    const baselineVelocity = forecast.baselineVelocity || 0

    // 3. Compute the new reorder level: baseline_velocity × lead_time + safety_stock
    // where safety_stock = 1.65 × σ × √lead_time
    // We approximate σ from the forecast: if predictedDemand = baseline × horizon,
    // then σ = (predictedDemand - baseline × horizon) / (horizon × √horizon) (rough)
    // For Phase 2, use a simpler approximation: σ = baseline × 0.3 (30% of mean)
    const sigma = baselineVelocity * 0.3 // Phase 2 simplification — Phase 5 will compute the real σ
    const safetyStock = 1.65 * sigma * Math.sqrt(leadTimeDays)
    let newReorderLevel = Math.ceil(baselineVelocity * leadTimeDays + safetyStock)
    if (newReorderLevel < 1) newReorderLevel = 1

    // 4. Apply the preferredReorderBuffer if set (e.g., 1.2 = 20% above computed)
    const prefs = await db.r4InventoryPreferences.findUnique({
      where: { tenantId },
      select: { preferredReorderBuffer: true },
    }).catch(() => null)
    if (prefs?.preferredReorderBuffer && prefs.preferredReorderBuffer > 1) {
      newReorderLevel = Math.ceil(newReorderLevel * prefs.preferredReorderBuffer)
    }

    // 5. Load the current reorder level (per-vertical field)
    const currentReorderLevel = await getCurrentReorderLevel(tenantId, productId, productType)
    if (currentReorderLevel === null) return null

    // Check if the difference is > 20% (avoid churn from small fluctuations)
    const difference = Math.abs(newReorderLevel - currentReorderLevel) / Math.max(currentReorderLevel, 1)
    if (difference < 0.2) {
      return { oldReorderLevel: currentReorderLevel, newReorderLevel: currentReorderLevel, reason: `Difference < 20% — no change (old: ${currentReorderLevel}, computed: ${newReorderLevel})` }
    }

    // 6. Update the per-vertical reorder field
    await updateReorderLevel(tenantId, productId, productType, newReorderLevel)

    // 7. Log the change in AiActionLog
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: "reorder_point_optimized",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          itemType: "reorder_point",
          actionId: "optimize",
          productId,
          productType,
          oldReorderLevel: currentReorderLevel,
          newReorderLevel,
          baselineVelocity,
          leadTimeDays,
          safetyStock,
          differencePct: (difference * 100).toFixed(1),
          timestamp: new Date().toISOString(),
        }),
        result: `Reorder point optimized: ${currentReorderLevel} → ${newReorderLevel} (baseline ${baselineVelocity.toFixed(2)}/day, lead time ${leadTimeDays}d)`,
        duration: 0,
      },
    }).catch(() => {})

    return {
      oldReorderLevel: currentReorderLevel,
      newReorderLevel,
      reason: `Optimized: baseline ${baselineVelocity.toFixed(2)}/day × lead time ${leadTimeDays}d + safety stock ${safetyStock.toFixed(1)} = ${newReorderLevel} (was ${currentReorderLevel})`,
    }
  } catch (err: any) {
    console.error("[r4-optimizer] optimizeReorderPoint failed:", err?.message || err)
    return null
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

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
        // Use reorderPoint (hard trigger) — not reorderLevel (soft alert)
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

async function updateReorderLevel(tenantId: string, productId: string, productType: string, newLevel: number): Promise<void> {
  try {
    switch (productType) {
      case "inventory_item":
        await db.inventoryItem.update({ where: { id: productId }, data: { reorderLevel: newLevel } })
        break
      case "rest_inventory":
        await (db as any).restInventory?.update({ where: { id: productId }, data: { reorderPoint: newLevel } })
        break
      case "salon_product":
        await db.salonProduct.update({ where: { id: productId }, data: { lowStockThreshold: newLevel } })
        break
      case "med_drug":
        // Update reorderPoint (hard trigger) — not reorderLevel (soft alert)
        await db.medDrug.update({ where: { id: productId }, data: { reorderPoint: newLevel } })
        break
      case "elec_product":
        await (db as any).elecProduct?.update({ where: { id: productId }, data: { reorderLevel: newLevel } })
        break
      case "msme_product":
        await db.msmeProduct.update({ where: { id: productId }, data: { reorderLevel: newLevel } })
        break
    }
  } catch (err: any) {
    console.warn("[r4-optimizer] updateReorderLevel failed:", err?.message || err)
  }
}

async function getLeadTimeDays(tenantId: string, productId: string, productType: string): Promise<number> {
  const prefs = await db.r4InventoryPreferences.findUnique({
    where: { tenantId },
    select: { preferredLeadTimeDays: true },
  }).catch(() => null)
  if (prefs?.preferredLeadTimeDays) return prefs.preferredLeadTimeDays
  return 7 // default
}
