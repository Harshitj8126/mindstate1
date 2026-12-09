// src/lib/r4-inventory/restaurant-extensions.ts
//
// R4 Inventory Manager — Phase 3: Restaurant Extensions.
//
// Daily perishable same-day reorder, branch-level inventory filtering,
// par-level red alert, + aggregator-demand-driven reorder stub.

import { db } from "@/lib/db"
import type { R4Opportunity } from "./opportunity-detector"
import type { StockFact } from "./vertical-dispatchers"

// ─── 2.1 Daily Perishable Same-Day Reorder ───────────────────────────────────

export async function detectPerishableSameDayReorder(
  tenantId: string,
  branchId?: string,
): Promise<R4Opportunity[]> {
  try {
    const items = await (db as any).restInventory?.findMany({
      where: { tenantId, category: "perishable", ...(branchId ? { branchId } : {}) },
      select: { id: true, name: true, currentStock: true, reorderPoint: true, reorderQty: true, unitCost: true, branchId: true },
      take: 100,
    }).catch(() => [])

    const opportunities: R4Opportunity[] = []
    for (const item of (items as any[]) || []) {
      if (item.currentStock > item.reorderPoint) continue // not low

      // Check if needed for today's expected orders (day-of-week average)
      // Phase 3 simplification: if below reorder point, it's needed
      const suggestedQty = (item.reorderQty || 10) * 2 // double the default — perishables need same-day

      opportunities.push({
        type: "low_stock",
        severity: "high",
        title: `Same-Day Perishable Reorder: ${item.name}`,
        description: `Perishable item "${item.name}" is at ${item.currentStock} (below reorder point ${item.reorderPoint}). Same-day delivery required. Suggested qty: ${suggestedQty}.`,
        actionType: "reorder",
        actionData: {
          productId: item.id,
          productType: "rest_inventory",
          productName: item.name,
          currentStock: item.currentStock,
          suggestedQty,
          unitCost: item.unitCost,
          branchId: item.branchId,
        },
        estimatedReach: 1,
        estimatedRevenue: suggestedQty * (item.unitCost || 0) * 0.7,
        estimatedCost: suggestedQty * (item.unitCost || 0),
      })
    }

    return opportunities
  } catch (err: any) {
    console.error("[r4-restaurant] detectPerishableSameDayReorder failed:", err?.message || err)
    return []
  }
}

// ─── 2.2 Branch-Level Inventory ───────────────────────────────────────────────

export async function getStockLevelsForBranch(
  tenantId: string,
  branchId: string,
): Promise<StockFact[]> {
  try {
    const { getStockLevels } = await import("./vertical-dispatchers")
    const all = await getStockLevels(tenantId, "restaurant")
    // Filter by branchId (the StockFact has a branchId field for restaurant items)
    return all.filter((f) => f.branchId === branchId)
  } catch {
    return []
  }
}

// ─── 2.3 Par-Level Red Alert ─────────────────────────────────────────────────

export async function detectParLevelRedAlert(tenantId: string): Promise<R4Opportunity[]> {
  try {
    const items = await (db as any).restInventory?.findMany({
      where: { tenantId },
      select: {
        id: true, name: true, currentStock: true,
        parLevelRed: true, parLevelGreen: true,
        reorderPoint: true, reorderQty: true, unitCost: true, branchId: true,
      },
      take: 200,
    }).catch(() => [])

    const opportunities: R4Opportunity[] = []
    for (const item of (items as any[]) || []) {
      if (!item.parLevelRed || item.parLevelRed <= 0) continue // no par-level set
      if (item.currentStock > item.parLevelRed) continue // above red

      const suggestedQty = item.parLevelGreen ? (item.parLevelGreen - item.currentStock) : (item.reorderQty || 10)

      opportunities.push({
        type: "low_stock",
        severity: "high",
        title: `Par-Level Red Alert: ${item.name} — ${item.currentStock} ≤ ${item.parLevelRed}`,
        description: `Restaurant item "${item.name}" is at par-level red (${item.currentStock} ≤ ${item.parLevelRed}). Refill to green level (${item.parLevelGreen || "?"}). Suggested qty: ${suggestedQty}.`,
        actionType: "reorder",
        actionData: {
          productId: item.id,
          productType: "rest_inventory",
          productName: item.name,
          currentStock: item.currentStock,
          suggestedQty,
          unitCost: item.unitCost,
          branchId: item.branchId,
        },
        estimatedReach: 1,
        estimatedRevenue: 0,
        estimatedCost: suggestedQty * (item.unitCost || 0),
      })
    }

    return opportunities
  } catch (err: any) {
    console.error("[r4-restaurant] detectParLevelRedAlert failed:", err?.message || err)
    return []
  }
}

// ─── 2.4 Aggregator-Demand-Driven Reorder (Phase 3 stub) ──────────────────────

export async function detectAggregatorDemandSpike(
  tenantId: string,
  branchId?: string,
): Promise<R4Opportunity[]> {
  // Phase 3 stub — returns []. The full implementation (Phase 4 or later) integrates
  // with Zomato/Swiggy order spikes to predict ingredient demand spikes.
  return []
}
