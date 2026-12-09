// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 3 — Inventory Deduction Service (recipe-linked).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §8.1 — the recipe-linked auto-deduction that closes the
// recipe_cost → inventory → margin loop.
//
//   When an order is marked complete (paid at POS checkout), for each item in
//   the order's items JSON, walk that menu item's recipeIngredients JSON,
//   multiply each ingredient's quantity by the line item quantity, and call
//   inventory-service.adjustStock(tenantId, inventoryId, -delta, "sale").
//
// We use reason="sale" (not "spillage"/"spoilage") because sales-driven
// deductions are NOT wastage — they're the legitimate consumption that drives
// COGS. Wastage is separately tracked in the wastage log (PRD §8.3 + §14.1).
//
// Stock can go NEGATIVE — the manager sees the shortage in the inventory
// dashboard and the day-end wastage/shortage report. This is deliberate: the
// alternative (blocking the sale at the POS) is hostile to the floor staff
// during a rush, and the real fix is better receiving + reorder, not blocking
// the customer's order.
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { adjustStock } from "./inventory-service"
import type { OrderItem } from "./order-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface RecipeIngredient {
  inventoryId: string
  quantity: number
  unit?: string
}

export interface DeductionImpact {
  inventoryId: string
  inventoryName: string
  unitOfMeasure: string
  /** Total quantity that will be deducted for this order (item.qty × recipe qty). */
  totalDeductQty: number
  /** Which line items contributed to this deduction (for traceability). */
  contributions: Array<{ menuItemId: string; menuItemName: string; lineQty: number; recipeQty: number }>
  /** Current stock on hand (before deduction). */
  currentStock: number
  /** Projected stock after deduction (may go negative — flagged in the report). */
  projectedStock: number
  /** True if projected stock < 0 — surfaces a shortage warning. */
  isShortage: boolean
}

export interface DeductionResult {
  orderId: string
  /** Number of line items processed. */
  lineItemsProcessed: number
  /** Number of inventory items adjusted. */
  inventoryItemsAdjusted: number
  /** Detailed breakdown — one entry per inventory item touched. */
  impacts: DeductionImpact[]
  /** Ingredients that couldn't be resolved (e.g. orphaned inventoryId after a
   *  recipe change). Logged but do NOT block the deduction. */
  unresolved: Array<{ menuItemId: string; menuItemName: string; inventoryId: string; recipeQty: number }>
  /** Ingredients that went negative after deduction. The manager reviews these
   *  in the day-end shortage report. */
  shortages: Array<{ inventoryId: string; inventoryName: string; projectedStock: number }>
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── getInventoryImpactPreview ────────────────────────────────────────────────
/** Dry-run — returns the list of inventory items + the quantity that would be
 *  deducted if the order is completed. Useful for the frontend to show
 *  "This order will use: 2 kg rice, 0.5 L oil, etc." before checkout.
 *
 *  Does NOT modify any rows. The `impacts` array is ordered by inventory name
 *  for display consistency. */
export async function getInventoryImpactPreview(
  tenantId: string,
  orderId: string,
): Promise<DeductionResult | null> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: { id: true, items: true },
  })
  if (!order) return null

  const items = safeParseJson<OrderItem[]>(order.items, [])
  if (items.length === 0) {
    return {
      orderId: order.id,
      lineItemsProcessed: 0,
      inventoryItemsAdjusted: 0,
      impacts: [],
      unresolved: [],
      shortages: [],
    }
  }

  // Fetch all menu items referenced by the order (single round-trip).
  const menuItemIds = [...new Set(items.map((i) => i.menuItemId))]
  const menuItems = await db.restMenuItem.findMany({
    where: { id: { in: menuItemIds }, tenantId },
    select: { id: true, name: true, recipeIngredients: true },
  })
  const menuById = new Map(menuItems.map((m) => [m.id, m]))

  // Aggregate: for each inventoryId, sum across all line items that use it.
  // contributionsByInventory: inventoryId → array of { menuItemId, name, lineQty, recipeQty }
  const inventoryAgg = new Map<
    string,
    { contributions: Array<{ menuItemId: string; menuItemName: string; lineQty: number; recipeQty: number }> }
  >()
  const unresolved: DeductionResult["unresolved"] = []

  for (const item of items) {
    const menu = menuById.get(item.menuItemId)
    if (!menu) {
      // Menu item deleted mid-flight — log + skip (don't block checkout).
      unresolved.push({
        menuItemId: item.menuItemId,
        menuItemName: item.name,
        inventoryId: "(menu-item-deleted)",
        recipeQty: 0,
      })
      continue
    }
    const recipe = safeParseJson<RecipeIngredient[]>(menu.recipeIngredients, [])
    if (recipe.length === 0) continue // no recipe → no deduction (e.g. a beverage)
    for (const ing of recipe) {
      if (!ing.inventoryId) {
        unresolved.push({
          menuItemId: menu.id,
          menuItemName: menu.name,
          inventoryId: "(missing-inventoryId)",
          recipeQty: Number(ing.quantity) || 0,
        })
        continue
      }
      const recipeQty = Number(ing.quantity) || 0
      const agg = inventoryAgg.get(ing.inventoryId) || { contributions: [] }
      agg.contributions.push({
        menuItemId: menu.id,
        menuItemName: menu.name,
        lineQty: Number(item.quantity) || 0,
        recipeQty,
      })
      inventoryAgg.set(ing.inventoryId, agg)
    }
  }

  // Fetch inventory rows for current stock + name + unit.
  const inventoryIds = [...inventoryAgg.keys()]
  const inventoryRows = inventoryIds.length
    ? await db.restInventory.findMany({
        where: { id: { in: inventoryIds }, tenantId },
        select: { id: true, name: true, currentStock: true, unitOfMeasure: true },
      })
    : []
  const inventoryById = new Map(inventoryRows.map((r) => [r.id, r]))

  // Resolve any inventoryIds that aren't in the tenant's inventory (deleted).
  for (const invId of inventoryIds) {
    if (!inventoryById.has(invId)) {
      unresolved.push({
        menuItemId: "(aggregated)",
        menuItemName: "(aggregated)",
        inventoryId: invId,
        recipeQty: 0,
      })
    }
  }

  // Build the impact list — sum contributions per inventory item.
  const impacts: DeductionImpact[] = []
  const shortages: DeductionResult["shortages"] = []
  for (const [invId, agg] of inventoryAgg.entries()) {
    const inv = inventoryById.get(invId)
    if (!inv) continue
    const totalDeductQty = round2(
      agg.contributions.reduce((s, c) => s + c.lineQty * c.recipeQty, 0),
    )
    const currentStock = Number(inv.currentStock) || 0
    const projectedStock = round2(currentStock - totalDeductQty)
    const isShortage = projectedStock < 0
    if (isShortage) {
      shortages.push({
        inventoryId: inv.id,
        inventoryName: inv.name,
        projectedStock,
      })
    }
    impacts.push({
      inventoryId: inv.id,
      inventoryName: inv.name,
      unitOfMeasure: inv.unitOfMeasure,
      totalDeductQty,
      contributions: agg.contributions,
      currentStock,
      projectedStock,
      isShortage,
    })
  }

  impacts.sort((a, b) => a.inventoryName.localeCompare(b.inventoryName))

  return {
    orderId: order.id,
    lineItemsProcessed: items.length,
    inventoryItemsAdjusted: impacts.length,
    impacts,
    unresolved,
    shortages,
  }
}

// ─── deductInventoryForOrder ─────────────────────────────────────────────────
/** For each item in the order's items JSON, walks the menuItem's
 *  recipeIngredients JSON, multiplies each ingredient's quantity by the line
 *  item quantity, and calls `inventory-service.adjustStock(tenantId,
 *  inventoryId, -delta, "sale")`. Logs any ingredient with insufficient stock
 *  (continues with negative stock — the manager sees the shortage in the
 *  day-end wastage/shortage report).
 *
 *  Returns the same DeductionResult shape as getInventoryImpactPreview so the
 *  POS checkout flow can return it in one shot to the frontend.
 *
 *  Idempotency: the caller is expected to gate on paymentStatus === "paid" so
 *  the deduction runs exactly once per order. Calling this twice on the same
 *  order WILL deduct twice (no internal idempotency key — kept simple because
 *  the POS checkout flow is the only caller). */
export async function deductInventoryForOrder(
  tenantId: string,
  orderId: string,
): Promise<DeductionResult | null> {
  // Re-use the preview logic to compute the deltas (single source of truth).
  const preview = await getInventoryImpactPreview(tenantId, orderId)
  if (!preview) return null

  const shortages: DeductionResult["shortages"] = []
  for (const impact of preview.impacts) {
    try {
      await adjustStock(tenantId, impact.inventoryId, -impact.totalDeductQty, "sale")
      if (impact.isShortage) {
        shortages.push({
          inventoryId: impact.inventoryId,
          inventoryName: impact.inventoryName,
          projectedStock: impact.projectedStock,
        })
      }
    } catch (e: any) {
      // adjustStock throws when the inventoryId doesn't exist in the tenant's
      // inventory — already flagged in preview.unresolved. Log + continue.
      console.warn(
        `[inventory-deduction] adjustStock failed for ${impact.inventoryId} on order ${orderId}: ${e?.message || e}`,
      )
    }
  }

  return {
    ...preview,
    shortages,
  }
}
