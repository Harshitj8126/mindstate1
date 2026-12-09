// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Inventory service (ingredient-level stock + wastage log).
// Phase 1 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §8 (Inventory & Recipe-Linked Stock) + §8.3 (Wastage log,
// separate from sales-driven deduction).
//
// Architectural non-negotiables enforced (per build prompt):
//   3. When an inventory item's unitCost changes, ALL menu items using this
//      ingredient get their recipeCost + grossMarginPct recomputed. This is
//      the trigger that keeps menu margin reporting live. Implemented in
//      updateInventoryItem below — it sets lastCostChange = now() AND calls
//      menu-service.recomputeRecipeCostsForIngredient.
//
//   Wastage is tracked SEPARATELY from sales-driven deduction (PRD §8.3).
//   adjustStock logs to RestWastageLog when delta < 0 AND reason is one of:
//     spillage | spoilage | over_prep | expired | breakage
//   Other reasons (sale, receipt, transfer, adjustment) adjust stock WITHOUT
//   logging to wastage — wastage is the number that justifies investment in
//   better forecasting (PRD §14.1 food-waste %).
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { recomputeRecipeCostsForIngredient } from "./menu-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface InventoryItemInput {
  name: string
  category?: string // perishable|dry|packaging|beverage
  unitOfMeasure?: string // kg|g|L|ml|piece|pack|box
  currentStock?: number
  reorderPoint?: number
  reorderQty?: number
  unitCost?: number
  expiryDate?: string | Date | null
  batchNumber?: string | null
  vendorId?: string | null
  branchId?: string | null
  parLevelGreen?: number | null
  parLevelYellow?: number | null
  parLevelRed?: number | null
}

export type InventoryItemUpdateInput = Partial<InventoryItemInput>

export interface ListInventoryFilter {
  branchId?: string
  category?: string
  expiringBefore?: Date
}

export type WastageReason =
  | "spillage"
  | "spoilage"
  | "over_prep"
  | "expired"
  | "breakage"

const WASTAGE_REASONS: WastageReason[] = [
  "spillage",
  "spoilage",
  "over_prep",
  "expired",
  "breakage",
]

function isWastageReason(reason: string): reason is WastageReason {
  return (WASTAGE_REASONS as string[]).includes(reason)
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value
  const d = new Date(value)
  if (isNaN(d.getTime())) return null
  return d
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Create an inventory item.
 */
export async function createInventoryItem(tenantId: string, data: InventoryItemInput) {
  return db.restInventory.create({
    data: {
      tenantId,
      branchId: data.branchId ?? null,
      name: data.name,
      category: data.category ?? "dry",
      unitOfMeasure: data.unitOfMeasure ?? "kg",
      currentStock: data.currentStock ?? 0,
      reorderPoint: data.reorderPoint ?? 5,
      reorderQty: data.reorderQty ?? 10,
      unitCost: data.unitCost ?? 0,
      expiryDate: toDate(data.expiryDate),
      batchNumber: data.batchNumber ?? null,
      vendorId: data.vendorId ?? null,
      parLevelGreen: data.parLevelGreen ?? null,
      parLevelYellow: data.parLevelYellow ?? null,
      parLevelRed: data.parLevelRed ?? null,
      lastCostChange: data.unitCost ? new Date() : null,
    },
  })
}

/**
 * Update an inventory item.
 *
 * CRITICAL: if unitCost changes, sets lastCostChange = now() AND triggers
 * recomputeRecipeCostsForIngredient(tenantId, inventoryId) to update all
 * menu items using this ingredient. This is build prompt non-negotiable #3
 * (recipe_cost is computed/derived, refreshed on ingredient-cost change).
 */
export async function updateInventoryItem(
  tenantId: string,
  inventoryId: string,
  data: InventoryItemUpdateInput
) {
  const existing = await db.restInventory.findFirst({
    where: { id: inventoryId, tenantId },
    select: { id: true, unitCost: true, unitOfMeasure: true },
  })
  if (!existing) {
    throw new Error(`Inventory item ${inventoryId} not found for tenant ${tenantId}`)
  }

  const updateData: any = {}
  if (data.name !== undefined) updateData.name = data.name
  if (data.category !== undefined) updateData.category = data.category
  if (data.unitOfMeasure !== undefined)
    updateData.unitOfMeasure = data.unitOfMeasure
  if (data.currentStock !== undefined) updateData.currentStock = data.currentStock
  if (data.reorderPoint !== undefined) updateData.reorderPoint = data.reorderPoint
  if (data.reorderQty !== undefined) updateData.reorderQty = data.reorderQty
  if (data.unitCost !== undefined) {
    updateData.unitCost = data.unitCost
    // Mark cost change timestamp so the menu-cost recompute trigger fires
    updateData.lastCostChange = new Date()
  }
  if (data.expiryDate !== undefined) {
    updateData.expiryDate = toDate(data.expiryDate)
  }
  if (data.batchNumber !== undefined) updateData.batchNumber = data.batchNumber
  if (data.vendorId !== undefined) updateData.vendorId = data.vendorId
  if (data.branchId !== undefined) updateData.branchId = data.branchId
  if (data.parLevelGreen !== undefined) updateData.parLevelGreen = data.parLevelGreen
  if (data.parLevelYellow !== undefined)
    updateData.parLevelYellow = data.parLevelYellow
  if (data.parLevelRed !== undefined) updateData.parLevelRed = data.parLevelRed

  const updated = await db.restInventory.update({
    where: { id: inventoryId },
    data: updateData,
  })

  // Build prompt non-negotiable #3: cost change triggers menu recipe_cost recompute
  const costChanged =
    data.unitCost !== undefined &&
    Number(data.unitCost) !== Number(existing.unitCost)
  if (costChanged) {
    await recomputeRecipeCostsForIngredient(tenantId, inventoryId)
  }

  // Re-fetch to return post-recompute state (recipeCost is on menu items, not
  // inventory — but we return the updated inventory row anyway)
  return updated
}

/**
 * Stock adjustment. Positive delta for receipts/transfers, negative for
 * wastage/deductions. For audit purposes, logs to RestWastageLog when delta < 0
 * AND reason is one of: spillage|spoilage|over_prep|expired|breakage.
 *
 * Other reasons (sale, receipt, transfer, adjustment) adjust stock WITHOUT
 * logging to wastage — wastage is the number that justifies investment in
 * better forecasting.
 *
 * Returns the updated inventory row + the wastage log row (if any).
 */
export async function adjustStock(
  tenantId: string,
  inventoryId: string,
  delta: number,
  reason: string,
  options: { branchId?: string | null; notes?: string | null; loggedBy?: string | null } = {}
) {
  // ── Wave 5 (REST-GAP-W5) — branch-scoped lookup ──────────────────────────
  // If `options.branchId` is provided, the lookup must match BOTH tenantId +
  // branchId. This is used by the inter-branch transfer service to guarantee
  // we're adjusting the source branch's inventory row (not just any row with
  // the given inventoryId — which is already unique per row, but the branch
  // check is a defensive validation that the inventory row actually belongs
  // to the requested branch). If the row's branchId doesn't match, throw.
  const lookupWhere: any = { id: inventoryId, tenantId }
  if (options.branchId !== undefined && options.branchId !== null) {
    lookupWhere.branchId = options.branchId
  }
  const existing = await db.restInventory.findFirst({
    where: lookupWhere,
    select: {
      id: true,
      name: true,
      currentStock: true,
      unitCost: true,
      unitOfMeasure: true,
      branchId: true,
    },
  })
  if (!existing) {
    // If branchId was specified, give a more useful error message.
    if (options.branchId) {
      throw new Error(
        `Inventory item ${inventoryId} not found for tenant ${tenantId} on branch ${options.branchId}`,
      )
    }
    throw new Error(`Inventory item ${inventoryId} not found for tenant ${tenantId}`)
  }

  const newStock = round2(Number(existing.currentStock) + Number(delta))

  let wastageLog: any = null
  const shouldLogWastage =
    Number(delta) < 0 && isWastageReason(reason)

  if (shouldLogWastage) {
    const wastedQty = Math.abs(Number(delta))
    const value = round2(wastedQty * Number(existing.unitCost))
    wastageLog = await db.restWastageLog.create({
      data: {
        tenantId,
        branchId: options.branchId ?? existing.branchId ?? null,
        inventoryId: existing.id,
        itemName: existing.name,
        quantity: round2(wastedQty),
        unitOfMeasure: existing.unitOfMeasure,
        value,
        reason,
        notes: options.notes ?? null,
        loggedBy: options.loggedBy ?? null,
      },
    })
  }

  const updated = await db.restInventory.update({
    where: { id: inventoryId },
    data: { currentStock: newStock },
  })

  return { inventory: updated, wastageLog }
}

/**
 * List inventory with filters. Always tenant-scoped.
 */
export async function listInventory(
  tenantId: string,
  filter: ListInventoryFilter = {}
) {
  const where: any = { tenantId }
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.category) where.category = filter.category
  if (filter.expiringBefore) {
    where.expiryDate = { lte: filter.expiringBefore }
  }
  return db.restInventory.findMany({
    where,
    orderBy: [{ category: "asc" }, { name: "asc" }],
  })
}

/**
 * Get items expiring within the next N days — for the expiry-aware reorder
 * (PRD §8.2). Perishables (vegetables, dairy, meat, seafood) get daily stock
 * counts because of short shelf-life.
 *
 * Returns items with expiryDate between now and now + daysAhead, ordered by
 * earliest expiry first.
 */
export async function getExpiringSoon(tenantId: string, daysAhead = 3) {
  const now = new Date()
  const cutoff = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000)

  return db.restInventory.findMany({
    where: {
      tenantId,
      expiryDate: { gte: now, lte: cutoff },
    },
    orderBy: { expiryDate: "asc" },
  })
}

/**
 * Hard delete an inventory item IF no menu items reference it (no recipeIngredients
 * JSON contains its id). Returns success if deleted, or an error describing
 * why deletion was blocked. Used by the inventory [id] DELETE route.
 */
export async function safeDeleteInventoryItem(
  tenantId: string,
  inventoryId: string
): Promise<{ deleted: boolean; reason?: string }> {
  // Check if any menu item references this inventory item in its recipe
  const menuItems = await db.restMenuItem.findMany({
    where: { tenantId },
    select: { id: true, recipeIngredients: true },
  })
  const referencing = menuItems.filter((mi) => {
    if (!mi.recipeIngredients) return false
    try {
      const arr = JSON.parse(mi.recipeIngredients) as Array<{ inventoryId?: string }>
      return arr.some((i) => i.inventoryId === inventoryId)
    } catch {
      return false
    }
  })

  if (referencing.length > 0) {
    return {
      deleted: false,
      reason: `Cannot delete: ${referencing.length} menu item(s) reference this ingredient. Remove it from their recipes first.`,
    }
  }

  // Also check if any wastage log references it — we keep wastage history even
  // after the inventory item is deleted (itemName is denormalized), so this is
  // safe to hard-delete. Same for purchase orders / GRN — those are Phase 3
  // and reference inventoryId via vendorId-style pointers; we just delete.
  await db.restInventory.delete({ where: { id: inventoryId } })
  return { deleted: true }
}
