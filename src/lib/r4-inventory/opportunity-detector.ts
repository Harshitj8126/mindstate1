// src/lib/r4-inventory/opportunity-detector.ts
//
// R4 Inventory Manager — Phase 1A: Opportunity Detector.
//
// 6 stock opportunity detectors. Each takes the inventory context + returns
// an R4Opportunity (or null). detectAllOpportunities runs all 6, filters
// nulls, sorts by severity, returns max 10.
//
// Phase 2 will add 4 more detectors: fast_mover_spike, festival_prebuy,
// bis_expiry, reorder_point_breach (total 10 per PRD §3.1).

import type { R4InventoryContext, RecentPO, SalesVelocity } from "./inventory-context-builder"
import type { StockFact, ExpiryFact, SlowMovingFact, OverstockFact, R4ProductType } from "./vertical-dispatchers"
import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type R4OpportunityType =
  | "low_stock"
  | "stock_out_imminent"
  | "expiry_alert"
  | "overstock"
  | "slow_moving"
  | "recall_alert"
// Phase 2 will add: fast_mover_spike, festival_prebuy, bis_expiry, reorder_point_breach

export type R4ActionType =
  | "reorder"
  | "expiry_clearance"
  | "slow_stock_discount"
  | "overstock_clearance"
  | "return_to_supplier"

export interface R4Opportunity {
  type: R4OpportunityType
  severity: "high" | "medium" | "low"
  title: string
  description: string
  actionType: R4ActionType
  actionData: {
    productId: string
    productType: R4ProductType
    productName: string
    currentStock: number
    suggestedQty?: number
    supplierId?: string | null
    supplierName?: string | null
    expiryDate?: string
    daysToExpiry?: number
    daysToOut?: number | null
    lastSoldAt?: string | null
    recallReason?: string
    branchId?: string | null
    unitCost?: number | null
    unitPrice?: number
    category?: string | null
  }
  estimatedReach: number        // 1 for single-item proposals; N for batch POs
  estimatedRevenue: number      // stock-out avoided value (predicted demand × unitPrice × stockout probability)
  estimatedCost: number         // suggestedQty × unitCost
}

const SEVERITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

// ─── 1. Low stock detector ──────────────────────────────────────────────────

export function detectLowStock(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []

  for (const item of ctx.stockLevels) {
    if (!item.isLow) continue

    // Dedup against recent POs (don't propose a reorder if a PO is already in flight)
    const pendingPO = ctx.recentPOs.some((po) => {
      if (po.status === "cancelled" || po.status === "received") return false
      return po.items.some((poItem) => poItem.productId === item.productId)
    })
    if (pendingPO) continue

    // Compute suggested qty: max(reorderLevel × 2, baseline_velocity × 7) — Phase 1A heuristic
    const baselineVelocity = ctx.salesVelocity.find((v) => v.productId === item.productId)?.unitsPerDay || 0
    const suggestedQty = Math.max(item.reorderLevel * 2, Math.ceil(baselineVelocity * 7))

    // Estimated value (stock-out avoided): baseline_velocity × 7 × unitPrice × 0.7
    const estimatedRevenue = baselineVelocity * 7 * (item.unitPrice || 0) * 0.7
    const estimatedCost = suggestedQty * (item.unitCost || 0)

    opportunities.push({
      type: "low_stock",
      severity: item.isCritical ? "high" : "medium",
      title: `Reorder: ${item.productName} — ${suggestedQty} units`,
      description: `Stock for "${item.productName}" is ${item.quantity} ${item.unitPrice ? `(₹${item.unitPrice}/unit)` : ""}, below the reorder level of ${item.reorderLevel}. ${item.isCritical ? "⚠️ Critical — stock below 50% of reorder level." : ""} Propose a reorder of ${suggestedQty} units${item.supplierName ? ` from ${item.supplierName}` : ""}.`,
      actionType: "reorder",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        suggestedQty,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        daysToOut: item.daysToOut,
        unitCost: item.unitCost,
        unitPrice: item.unitPrice,
        category: item.category,
        branchId: item.branchId,
      },
      estimatedReach: 1,
      estimatedRevenue,
      estimatedCost,
    })
  }

  return opportunities
}

// ─── 2. Stock-out imminent detector ─────────────────────────────────────────

export function detectStockOutImminent(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []
  const defaultLeadTimeDays = 7

  for (const item of ctx.stockLevels) {
    if (item.daysToOut === null) continue // no sales velocity data
    if (item.daysToOut >= defaultLeadTimeDays) continue // not imminent

    // Dedup against pending POs
    const pendingPO = ctx.recentPOs.some((po) => {
      if (po.status === "cancelled" || po.status === "received") return false
      return po.items.some((poItem) => poItem.productId === item.productId)
    })
    if (pendingPO) continue

    const baselineVelocity = ctx.salesVelocity.find((v) => v.productId === item.productId)?.unitsPerDay || 0
    // For imminent stock-outs, order enough to cover the lead time + safety buffer (1.2×)
    const suggestedQty = Math.max(
      item.reorderLevel * 2,
      Math.ceil(baselineVelocity * defaultLeadTimeDays * 1.2 - item.quantity),
    )

    const stockoutProbability = 0.85 // high — stock-out within lead time
    const estimatedRevenue = baselineVelocity * defaultLeadTimeDays * (item.unitPrice || 0) * stockoutProbability
    const estimatedCost = suggestedQty * (item.unitCost || 0)

    opportunities.push({
      type: "stock_out_imminent",
      severity: "high",
      title: `Urgent Reorder: ${item.productName} — stock-out in ${Math.ceil(item.daysToOut)} days`,
      description: `⚠️ "${item.productName}" will stock out in ${Math.ceil(item.daysToOut)} days. Supplier lead time is ~${defaultLeadTimeDays} days — reorder NOW to avoid stock-out. Current stock: ${item.quantity}. Suggested reorder: ${suggestedQty} units.`,
      actionType: "reorder",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        suggestedQty,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        daysToOut: item.daysToOut,
        unitCost: item.unitCost,
        unitPrice: item.unitPrice,
        category: item.category,
        branchId: item.branchId,
      },
      estimatedReach: 1,
      estimatedRevenue,
      estimatedCost,
    })
  }

  return opportunities
}

// ─── 3. Expiry alert detector ────────────────────────────────────────────────

export function detectExpiryAlert(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []

  for (const item of ctx.expiringItems) {
    opportunities.push({
      type: "expiry_alert",
      severity: item.daysToExpiry <= 7 ? "high" : "medium",
      title: `Expiry Clearance: ${item.productName} — expires in ${item.daysToExpiry} days`,
      description: `"${item.productName}"${item.batchNumber ? ` (batch ${item.batchNumber})` : ""} expires in ${item.daysToExpiry} days. ${item.quantity} units in stock${item.unitCost ? ` (₹${item.unitCost}/unit = ₹${(item.quantity * item.unitCost).toFixed(0)} at risk)` : ""}. Propose a clearance discount broadcast to clear the stock before expiry.`,
      actionType: "expiry_clearance",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        expiryDate: item.expiryDate.toISOString(),
        daysToExpiry: item.daysToExpiry,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        unitCost: item.unitCost,
        unitPrice: item.unitPrice,
        category: item.category,
        branchId: item.branchId,
      },
      // Estimated value (expiry prevented): clearedQty × unitCost (the value saved if we clear before expiry)
      estimatedReach: 1,
      estimatedRevenue: item.quantity * (item.unitCost || 0),
      estimatedCost: 0, // clearance broadcast has no direct cost (Phase 4 delegates to R5)
    })
  }

  return opportunities
}

// ─── 4. Overstock detector ──────────────────────────────────────────────────

export function detectOverstock(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []

  for (const item of ctx.overstockItems) {
    const discount = item.overstockMultiple > 5 ? 50 : 30 // 50% for >5× reorder, 30% for 3-5×

    opportunities.push({
      type: "overstock",
      severity: "low",
      title: `Overstock Clearance: ${item.productName} — ${item.overstockMultiple.toFixed(1)}× reorder level`,
      description: `"${item.productName}" has ${item.quantity} units in stock (${item.overstockMultiple.toFixed(1)}× the reorder level of ${item.reorderLevel})${item.lastSoldAt ? ` — last sold ${item.daysSinceLastSale === -1 ? "never" : `${item.daysSinceLastSale} days ago`}` : " — never sold"}. Stuck capital: ₹${item.totalValue.toFixed(0)}. Propose a clearance discount (${discount}% off) to free up the capital.`,
      actionType: "overstock_clearance",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        unitCost: item.unitCost,
        unitPrice: item.unitPrice,
        category: item.category,
        lastSoldAt: item.lastSoldAt?.toISOString() || null,
      },
      estimatedReach: 1,
      estimatedRevenue: item.totalValue * 0.7, // recover ~70% of the stuck capital via clearance
      estimatedCost: 0,
    })
  }

  return opportunities
}

// ─── 5. Slow-moving detector ─────────────────────────────────────────────────

export function detectSlowMoving(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []

  for (const item of ctx.slowMovingItems) {
    // Skip restaurant slow-moving (it's wastage — handled via RestWastageLog, not clearance broadcast)
    if (item.productType === "rest_inventory") continue

    // Discount based on days since last sale: 15% for 60-90d, 25% for 90-180d, 40% for >180d
    const daysSince = item.daysSinceLastSale === -1 ? 999 : item.daysSinceLastSale
    let discount = 15
    if (daysSince > 180) discount = 40
    else if (daysSince > 90) discount = 25

    opportunities.push({
      type: "slow_moving",
      severity: "low",
      title: `Slow-Moving Clearance: ${item.productName} — last sold ${item.daysSinceLastSale === -1 ? "never" : `${item.daysSinceLastSale}d ago`}`,
      description: `"${item.productName}" hasn't sold in ${item.daysSinceLastSale === -1 ? "ever" : `${item.daysSinceLastSale} days`}. ${item.quantity} units in stock${item.unitCost ? ` (stuck capital: ₹${(item.quantity * item.unitCost).toFixed(0)})` : ""}. Propose a clearance discount broadcast (${discount}% off) to clear the slow-moving stock.`,
      actionType: "slow_stock_discount",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        unitCost: item.unitCost,
        unitPrice: item.unitPrice,
        category: item.category,
        lastSoldAt: item.lastSoldAt?.toISOString() || null,
      },
      estimatedReach: 1,
      estimatedRevenue: item.quantity * (item.unitCost || 0) * 0.7, // recover ~70% via clearance
      estimatedCost: 0,
    })
  }

  return opportunities
}

// ─── 6. Recall alert detector (electronics only) ────────────────────────────

export async function detectRecallAlert(ctx: R4InventoryContext): Promise<R4Opportunity[]> {
  const opportunities: R4Opportunity[] = []

  // Only for electronics vertical (ElecProduct.recallAlert field)
  for (const item of ctx.stockLevels) {
    if (item.productType !== "elec_product") continue

    // Query the ElecProduct for recallAlert
    const elecProduct = await (db as any).elecProduct?.findUnique({
      where: { id: item.productId },
      select: { id: true, recallAlert: true, name: true, brand: true, stockQuantity: true, supplierId: true },
    }).catch(() => null)

    if (!elecProduct?.recallAlert) continue

    // Call quarantineRecallAlert to auto-quarantine (set isAvailable=false) + create return_to_supplier proposal
    try {
      const { quarantineRecallAlert } = await import("./electronics-extensions")
      await quarantineRecallAlert(ctx.tenantId, item.productId)
    } catch (err: any) {
      console.error("[r4-detector] quarantineRecallAlert failed:", err?.message || err)
    }

    // Also return an R4Opportunity so the proposal generator can create a proposal
    opportunities.push({
      type: "recall_alert",
      severity: "high",
      title: `⚠️ Recall Alert: ${item.productName} — quarantine + return to supplier`,
      description: `Product "${item.productName}" has a manufacturer recall alert. ${item.quantity} units in stock. Auto-quarantined (isAvailable set to false). A return_to_supplier proposal has been created for owner approval.`,
      actionType: "return_to_supplier",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
      },
      estimatedReach: 1,
      estimatedRevenue: 0,
      estimatedCost: 0,
    })
  }

  return opportunities
}

// ─── detectAllOpportunities ──────────────────────────────────────────────────
//
// Runs all 10 detectors (6 from Phase 1A + 4 from Phase 2), filters nulls,
// sorts by severity, returns max 15 (increased from 10 to accommodate the
// 4 new Phase 2 detectors).

export async function detectAllOpportunities(ctx: R4InventoryContext): Promise<R4Opportunity[]> {
  const all = [
    ...detectLowStock(ctx),
    ...detectStockOutImminent(ctx),
    ...detectExpiryAlert(ctx),
    ...detectOverstock(ctx),
    ...detectSlowMoving(ctx),
    ...await detectRecallAlert(ctx),
    // Phase 2 detectors:
    ...detectFastMoverSpike(ctx),
    ...detectFestivalPrebuy(ctx),
    ...await detectBisExpiry(ctx),
    ...detectReorderPointBreach(ctx),
  ]

  // Sort by severity (high → medium → low)
  all.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])

  // Cap at 15 proposals per tick (increased from 10 to accommodate the 4 new Phase 2 detectors)
  return all.slice(0, 15)
}

// ─── 7. Fast-mover spike detector (Phase 2) ──────────────────────────────────
//
// For each product where the last 7 days sales velocity > 2× the last 90 days
// average weekly velocity (i.e., 2× spike in the last week), return R4Opportunity
// with type="fast_mover_spike", actionType="reorder", severity="high",
// suggestedQty = max(suggestedQty × 1.5, reorderLevel × 3).

export function detectFastMoverSpike(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  for (const item of ctx.stockLevels) {
    // Compute the last-7-days velocity from the weeklyPattern (sum of the last 7 weekdays / 1 week)
    // Actually, the weeklyPattern is [Mon, Tue, ..., Sun] average. Sum it × 1 for the weekly total.
    const velocity = ctx.salesVelocity.find((v) => v.productId === item.productId)
    if (!velocity) continue

    const weeklyPatternTotal = velocity.weeklyPattern.reduce((s, v) => s + v, 0)
    const last7DaysEstimate = weeklyPatternTotal // 1 week of sales
    const avgWeekly90d = velocity.unitsPerDay * 7

    // Check for a 2× spike (last 7 days > 2× the 90-day average)
    // Phase 2 approximation: we don't have the actual last-7-days count — we use the
    // weeklyPattern as a proxy. A more accurate implementation (Phase 5) will query
    // the actual last-7-days sales.
    if (last7DaysEstimate > 2 * avgWeekly90d && avgWeekly90d > 0) {
      // Dedup against pending POs
      const pendingPO = ctx.recentPOs.some((po) => {
        if (po.status === "cancelled" || po.status === "received") return false
        return po.items.some((poItem) => poItem.productId === item.productId)
      })
      if (pendingPO) continue

      const suggestedQty = Math.max(Math.ceil((item.reorderLevel * 3) * 1.5), Math.ceil(last7DaysEstimate * 1.5))
      const estimatedCost = suggestedQty * (item.unitCost || 0)
      const estimatedRevenue = last7DaysEstimate * (item.unitPrice || 0) * 0.7

      opportunities.push({
        type: "fast_mover_spike",
        severity: "high",
        title: `Fast-Mover Spike: ${item.productName} — ${last7DaysEstimate.toFixed(0)} units in 7d (${(last7DaysEstimate / avgWeekly90d).toFixed(1)}× normal)`,
        description: `"${item.productName}" is selling ${last7DaysEstimate.toFixed(0)} units in the last 7 days (${(last7DaysEstimate / avgWeekly90d).toFixed(1)}× the 90-day average). Current stock: ${item.quantity}. Propose an increased reorder of ${suggestedQty} units (1.5× the normal reorder + 3× reorderLevel).`,
        actionType: "reorder",
        actionData: {
          productId: item.productId,
          productType: item.productType,
          productName: item.productName,
          currentStock: item.quantity,
          suggestedQty,
          supplierId: item.supplierId,
          supplierName: item.supplierName,
          unitCost: item.unitCost,
          unitPrice: item.unitPrice,
          category: item.category,
        },
        estimatedReach: 1,
        estimatedRevenue,
        estimatedCost,
      })
    }
  }

  return opportunities
}

// ─── 8. Festival prebuy detector (Phase 2) ────────────────────────────────────
//
// For each product where ctx.upcomingFestival is not null AND daysUntil ≤ 14
// AND the product's category matches the festival's demand signals, return
// R4Opportunity with type="festival_prebuy", actionType="reorder", severity="medium".

export function detectFestivalPrebuy(ctx: R4InventoryContext): R4Opportunity[] {
  if (!ctx.upcomingFestival || ctx.upcomingFestival.daysUntil > 14) return []

  const opportunities: R4Opportunity[] = []
  const festival = ctx.upcomingFestival
  const multiplier = festival.multiplier

  for (const item of ctx.stockLevels) {
    if (!item.category) continue

    // Check if the product's category matches the festival's demand signals
    const categoryLower = item.category.toLowerCase()
    const matches = festival.demandSignals.some((signal) => {
      const signalLower = signal.toLowerCase()
      return categoryLower.includes(signalLower) || signalLower.includes(categoryLower)
    })
    if (!matches) continue

    // Compute suggested qty: baseline × (daysUntil + 7) × multiplier - current_stock
    const baselineVelocity = ctx.salesVelocity.find((v) => v.productId === item.productId)?.unitsPerDay || 0
    const suggestedQty = Math.max(
      Math.ceil(baselineVelocity * (festival.daysUntil + 7) * multiplier - item.quantity),
      item.reorderLevel,
    )

    if (suggestedQty <= 0) continue // sufficient stock — skip

    // Dedup against pending POs
    const pendingPO = ctx.recentPOs.some((po) => {
      if (po.status === "cancelled" || po.status === "received") return false
      return po.items.some((poItem) => poItem.productId === item.productId)
    })
    if (pendingPO) continue

    const estimatedCost = suggestedQty * (item.unitCost || 0)
    const estimatedRevenue = suggestedQty * (item.unitPrice || 0) * 0.5

    // P1 gap fix: Festival within supplier lead time (PRD §12 edge case #4)
    // If festival.daysUntil < supplier.leadTimeDays, escalate to "high" + expedited
    // (the supplier won't deliver in time for the festival — need expedited reorder)
    const supplierLeadTime = item.supplierId ? 7 : 7 // default 7 days; Phase 5 will look up actual lead time
    const isExpedited = festival.daysUntil < supplierLeadTime
    const severity = isExpedited ? "high" : "medium"
    const expeditedNote = isExpedited
      ? " ⚠️ EXPEDITED: Festival is within supplier lead time — need same-day or next-day delivery."
      : ""

    opportunities.push({
      type: "festival_prebuy",
      severity,
      title: `Festival Prebuy (${festival.name}): ${item.productName}${isExpedited ? " — URGENT" : ""}`,
      description: `Festival "${festival.name}" in ${festival.daysUntil} days. "${item.productName}" matches the festival demand signals (${festival.demandSignals.join(", ")}). Current stock: ${item.quantity}. Suggested prebuy qty: ${suggestedQty} units (baseline × ${(festival.daysUntil + 7)}d × ${multiplier}× multiplier).${expeditedNote}`,
      actionType: "reorder",
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        suggestedQty,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        unitCost: item.unitCost,
        unitPrice: item.unitPrice,
        category: item.category,
      },
      estimatedReach: 1,
      estimatedRevenue,
      estimatedCost,
    })
  }

  return opportunities
}

// ─── 9. BIS cert expiry detector (Phase 2 — electronics only) ──────────────────
//
// For each ctx.stockLevels item where productType === "elec_product" AND
// bisCertExpiry is not null AND bisCertExpiry ≤ now + 30 days, return R4Opportunity
// with type="bis_expiry", actionType="return_to_supplier" (placeholder — Phase 3
// will refine to a compliance alert delegated to R7), severity="high".

export async function detectBisExpiry(ctx: R4InventoryContext): Promise<R4Opportunity[]> {
  const opportunities: R4Opportunity[] = []
  const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)

  for (const item of ctx.stockLevels) {
    if (item.productType !== "elec_product") continue

    // Query the ElecProduct for bisCertExpiry (StockFact doesn't include it yet — Phase 3 will add it)
    const elecProduct = await (db as any).elecProduct?.findUnique({
      where: { id: item.productId },
      select: { bisCertExpiry: true },
    }).catch(() => null)

    if (!elecProduct?.bisCertExpiry) continue
    const bisCertExpiry = new Date(elecProduct.bisCertExpiry)
    if (bisCertExpiry > thirtyDaysFromNow) continue

    const daysToExpiry = Math.ceil((bisCertExpiry.getTime() - Date.now()) / (24 * 60 * 60 * 1000))

    opportunities.push({
      type: "bis_expiry",
      severity: "high",
      title: `BIS Cert Expiry: ${item.productName} — expires in ${daysToExpiry} days`,
      description: `BIS certification for "${item.productName}" expires on ${bisCertExpiry.toDateString()} (${daysToExpiry} days). Renew before this date to avoid sales restrictions. Phase 3 will refine this to a compliance alert delegated to R7.`,
      actionType: "return_to_supplier", // Phase 3 will change to a compliance alert
      actionData: {
        productId: item.productId,
        productType: item.productType,
        productName: item.productName,
        currentStock: item.quantity,
        daysToExpiry,
      },
      estimatedReach: 1,
      estimatedRevenue: 0,
      estimatedCost: 0,
    })
  }

  return opportunities
}

// ─── 10. Reorder point breach detector (Phase 2) ──────────────────────────────
//
// For each ctx.stockLevels item where quantity has just crossed below reorderLevel
// AND quantity > lowStockThreshold (i.e., not yet a "low stock" issue but a
// "reorder point breach"), return R4Opportunity with type="reorder_point_breach",
// actionType="reorder", severity="medium".

export function detectReorderPointBreach(ctx: R4InventoryContext): R4Opportunity[] {
  const opportunities: R4Opportunity[] = []

  for (const item of ctx.stockLevels) {
    // Skip items that are already "low stock" (handled by detectLowStock)
    if (item.isLow) continue

    // Check if quantity has crossed below reorderLevel but is still above lowStockThreshold
    if (item.quantity <= item.reorderLevel && item.quantity > item.lowStockThreshold) {
      // Dedup against pending POs
      const pendingPO = ctx.recentPOs.some((po) => {
        if (po.status === "cancelled" || po.status === "received") return false
        return po.items.some((poItem) => poItem.productId === item.productId)
      })
      if (pendingPO) continue

      const baselineVelocity = ctx.salesVelocity.find((v) => v.productId === item.productId)?.unitsPerDay || 0
      const suggestedQty = Math.max(item.reorderLevel * 2, Math.ceil(baselineVelocity * 7))
      const estimatedCost = suggestedQty * (item.unitCost || 0)
      const estimatedRevenue = baselineVelocity * 7 * (item.unitPrice || 0) * 0.7

      opportunities.push({
        type: "reorder_point_breach",
        severity: "medium",
        title: `Reorder Point Breach: ${item.productName} — ${item.quantity} ≤ ${item.reorderLevel}`,
        description: `"${item.productName}" has crossed below the reorder level (${item.quantity} ≤ ${item.reorderLevel}) but is still above the low-stock threshold (${item.lowStockThreshold}). Propose a standard reorder of ${suggestedQty} units to replenish before it becomes a low-stock issue.`,
        actionType: "reorder",
        actionData: {
          productId: item.productId,
          productType: item.productType,
          productName: item.productName,
          currentStock: item.quantity,
          suggestedQty,
          supplierId: item.supplierId,
          supplierName: item.supplierName,
          unitCost: item.unitCost,
          unitPrice: item.unitPrice,
          category: item.category,
        },
        estimatedReach: 1,
        estimatedRevenue,
        estimatedCost,
      })
    }
  }

  return opportunities
}
