// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Menu service (recipe costing + menu CRUD).
// Phase 1 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §5.1 (Menu Engineering & Recipe Costing) + §8.1 (recipe-linked
// stock) + §14.1 (live margin reporting).
//
// Architectural non-negotiables enforced (per build prompt):
//   3. recipe_cost is COMPUTED from recipe_ingredients[] × inventory unit costs.
//      Refreshed whenever ANY ingredient's unit cost changes (see
//      inventory-service.updateInventoryItem). NEVER manually entered.
//      grossMarginPct is also computed: (price - recipeCost) / price × 100,
//      rounded to 2 decimals.
//
// recipeIngredients JSON shape (stored as String per Prisma SQLite — parsed
// and serialized by this service):
//   [{inventoryId: "cuid", quantity: 0.5, unit: "kg"}, ...]
//
// All functions take tenantId as the first argument for tenant isolation.
// All mutations are idempotent where it makes sense (ensureDefaultBrand,
// recomputeRecipeCost*). Soft delete (isAvailable=false) preserves order
// history integrity — never hard-delete a menu item.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface RecipeIngredient {
  inventoryId: string
  quantity: number
  unit?: string
}

export interface MenuItemInput {
  name: string
  category?: string
  description?: string
  price: number
  brandId?: string | null
  channelPricing?: Record<string, number> | null
  recipeIngredients?: RecipeIngredient[] | null
  isVeg?: boolean
  isJain?: boolean
  isVegan?: boolean
  isSpicy?: boolean
  spiceLevel?: string
  allergens?: string[] | null
  dietaryTags?: string[] | null
  modifiers?: Array<{ name: string; priceDelta: number }> | null
  station?: string
  availableChannels?: string[] | null
  prepTime?: number
  isAvailable?: boolean
  isSpecial?: boolean
  imageId?: string | null
  menuQuadrant?: string | null
  popularityRank?: number | null
}

export type MenuItemUpdateInput = Partial<MenuItemInput>

export interface ListMenuItemsFilter {
  brandId?: string
  category?: string
  availableOnly?: boolean
}

// ─── JSON helpers ───────────────────────────────────────────────────────────

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return JSON.stringify(value)
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

// ─── Recipe costing ──────────────────────────────────────────────────────────

/**
 * Recompute recipe_cost + grossMarginPct for a single menu item.
 *
 * Walks the recipeIngredients JSON array, fetches each ingredient's current
 * unitCost from RestInventory (tenant-scoped), sums `quantity × unitCost`,
 * and updates the menu item's recipeCost + grossMarginPct fields.
 *
 * Idempotent: re-running on the same item with no underlying cost changes
 * produces the same recipeCost. Ingredients that no longer exist (deleted
 * inventory) contribute 0 to the total — we don't fail the recompute.
 */
export async function recomputeRecipeCostForMenuItem(
  tenantId: string,
  menuItemId: string
): Promise<{ recipeCost: number; grossMarginPct: number }> {
  const item = await db.restMenuItem.findFirst({
    where: { id: menuItemId, tenantId },
    select: { id: true, price: true, recipeIngredients: true },
  })
  if (!item) {
    throw new Error(`Menu item ${menuItemId} not found for tenant ${tenantId}`)
  }

  const ingredients = safeParseJson<RecipeIngredient[]>(item.recipeIngredients, [])
  let recipeCost = 0

  if (ingredients.length > 0) {
    const inventoryIds = ingredients
      .map((i) => i.inventoryId)
      .filter((id): id is string => Boolean(id))
    const inventoryRows = inventoryIds.length
      ? await db.restInventory.findMany({
          where: { tenantId, id: { in: inventoryIds } },
          select: { id: true, unitCost: true },
        })
      : []
    const costById = new Map(inventoryRows.map((r) => [r.id, r.unitCost]))
    for (const ing of ingredients) {
      const unitCost = costById.get(ing.inventoryId) ?? 0
      recipeCost += (Number(ing.quantity) || 0) * unitCost
    }
  }

  recipeCost = round2(recipeCost)
  const grossMarginPct =
    item.price > 0 ? round2(((item.price - recipeCost) / item.price) * 100) : 0

  await db.restMenuItem.update({
    where: { id: menuItemId },
    data: { recipeCost, grossMarginPct },
  })

  return { recipeCost, grossMarginPct }
}

/**
 * Recompute recipe_cost for every menu item that uses the given inventory item.
 *
 * Used when an ingredient's unit cost changes — see
 * inventory-service.updateInventoryItem. Walks all of the tenant's menu items
 * (in-memory JSON filter, since SQLite JSON filtering is unreliable) and
 * recomputes each affected item.
 */
export async function recomputeRecipeCostsForIngredient(
  tenantId: string,
  inventoryId: string
): Promise<{ recomputed: string[] }> {
  const menuItems = await db.restMenuItem.findMany({
    where: { tenantId },
    select: { id: true, recipeIngredients: true },
  })

  const affected: string[] = []
  for (const mi of menuItems) {
    const ingredients = safeParseJson<RecipeIngredient[]>(mi.recipeIngredients, [])
    if (ingredients.some((i) => i.inventoryId === inventoryId)) {
      affected.push(mi.id)
    }
  }

  for (const id of affected) {
    await recomputeRecipeCostForMenuItem(tenantId, id)
  }

  return { recomputed: affected }
}

/**
 * Recompute recipe_cost for all of the tenant's menu items.
 *
 * Used during onboarding ("reindex all") or after a bulk inventory import.
 * Sane upper-bound: processes items sequentially so we don't blow up SQLite
 * write locks.
 */
export async function recomputeAllRecipeCosts(
  tenantId: string
): Promise<{ recomputed: number }> {
  const items = await db.restMenuItem.findMany({
    where: { tenantId },
    select: { id: true },
  })
  for (const item of items) {
    await recomputeRecipeCostForMenuItem(tenantId, item.id)
  }
  return { recomputed: items.length }
}

// ─── Brand resolution ───────────────────────────────────────────────────────

/**
 * Idempotent: creates a "Main Brand" for the tenant if none exists.
 * Used during onboarding so every menu item can have a brandId from day 1
 * (PRD §10.1 — brand as first-class entity from the first migration).
 *
 * Returns the active brand (existing or newly created).
 */
export async function ensureDefaultBrand(
  tenantId: string
): Promise<{ id: string; name: string; created: boolean }> {
  const existing = await db.restBrand.findFirst({
    where: { tenantId, isActive: true },
    select: { id: true, name: true },
  })
  if (existing) {
    return { id: existing.id, name: existing.name, created: false }
  }

  // Look for any inactive brand first (revive it instead of creating a new one)
  const inactive = await db.restBrand.findFirst({
    where: { tenantId, isActive: false },
    select: { id: true, name: true },
  })
  if (inactive) {
    await db.restBrand.update({
      where: { id: inactive.id },
      data: { isActive: true },
    })
    return { id: inactive.id, name: inactive.name, created: false }
  }

  const created = await db.restBrand.create({
    data: { tenantId, name: "Main Brand", isActive: true },
  })
  return { id: created.id, name: created.name, created: true }
}

/**
 * Resolve the brandId for a new menu item:
 *   - If the caller passed a brandId, use it (after verifying it belongs to
 *     the tenant and is active).
 *   - Otherwise default to the tenant's first active brand, creating a
 *     "Main Brand" if the tenant has zero brands.
 *
 * Returns null only if the caller passed an explicit null AND we should
 * allow null brand (we currently never allow null — brandId is required for
 * menu items).
 */
async function resolveBrandId(
  tenantId: string,
  brandId?: string | null
): Promise<string> {
  if (brandId) {
    const brand = await db.restBrand.findFirst({
      where: { id: brandId, tenantId, isActive: true },
      select: { id: true },
    })
    if (brand) return brand.id
    // fall through to default resolution if the provided brand doesn't exist
  }
  const def = await ensureDefaultBrand(tenantId)
  return def.id
}

// ─── Menu item CRUD ──────────────────────────────────────────────────────────

/**
 * Create a menu item. Auto-resolves brandId (defaults to the tenant's first
 * active brand, creating one if none). If recipeIngredients is provided,
 * computes recipeCost + grossMarginPct immediately.
 */
export async function createMenuItem(tenantId: string, data: MenuItemInput) {
  const brandId = await resolveBrandId(tenantId, data.brandId)

  const item = await db.restMenuItem.create({
    data: {
      tenantId,
      brandId,
      name: data.name,
      category: data.category ?? "Main Course",
      description: data.description ?? null,
      price: data.price,
      channelPricing: data.channelPricing
        ? serializeJson(data.channelPricing)
        : null,
      recipeIngredients: data.recipeIngredients
        ? serializeJson(data.recipeIngredients)
        : null,
      recipeCost: 0,
      grossMarginPct: 0,
      isVeg: data.isVeg ?? true,
      isJain: data.isJain ?? false,
      isVegan: data.isVegan ?? false,
      isSpicy: data.isSpicy ?? false,
      spiceLevel: data.spiceLevel ?? "mild",
      allergens: data.allergens ? serializeJson(data.allergens) : null,
      dietaryTags: data.dietaryTags ? serializeJson(data.dietaryTags) : null,
      modifiers: data.modifiers ? serializeJson(data.modifiers) : null,
      station: data.station ?? "main",
      availableChannels: data.availableChannels
        ? serializeJson(data.availableChannels)
        : null,
      prepTime: data.prepTime ?? 15,
      isAvailable: data.isAvailable ?? true,
      isSpecial: data.isSpecial ?? false,
      imageId: data.imageId ?? null,
      menuQuadrant: data.menuQuadrant ?? null,
      popularityRank: data.popularityRank ?? null,
    },
  })

  if (data.recipeIngredients && data.recipeIngredients.length > 0) {
    await recomputeRecipeCostForMenuItem(tenantId, item.id)
  }

  // Re-fetch so we return the post-recompute recipeCost + grossMarginPct
  return db.restMenuItem.findUnique({ where: { id: item.id } })
}

/**
 * Update a menu item. If recipeIngredients OR price changes, recomputes
 * recipeCost + grossMarginPct.
 */
export async function updateMenuItem(
  tenantId: string,
  menuItemId: string,
  data: MenuItemUpdateInput
) {
  const existing = await db.restMenuItem.findFirst({
    where: { id: menuItemId, tenantId },
    select: { id: true, price: true, recipeIngredients: true },
  })
  if (!existing) {
    throw new Error(`Menu item ${menuItemId} not found for tenant ${tenantId}`)
  }

  const updateData: any = {}
  if (data.name !== undefined) updateData.name = data.name
  if (data.category !== undefined) updateData.category = data.category
  if (data.description !== undefined) updateData.description = data.description
  if (data.price !== undefined) updateData.price = data.price
  if (data.brandId !== undefined) {
    // If brandId provided, validate it belongs to tenant; otherwise leave as-is
    if (data.brandId) {
      const brand = await db.restBrand.findFirst({
        where: { id: data.brandId, tenantId, isActive: true },
        select: { id: true },
      })
      if (brand) updateData.brandId = brand.id
    } else {
      updateData.brandId = null
    }
  }
  if (data.channelPricing !== undefined) {
    updateData.channelPricing = data.channelPricing
      ? serializeJson(data.channelPricing)
      : null
  }
  if (data.recipeIngredients !== undefined) {
    updateData.recipeIngredients = data.recipeIngredients
      ? serializeJson(data.recipeIngredients)
      : null
  }
  if (data.isVeg !== undefined) updateData.isVeg = data.isVeg
  if (data.isJain !== undefined) updateData.isJain = data.isJain
  if (data.isVegan !== undefined) updateData.isVegan = data.isVegan
  if (data.isSpicy !== undefined) updateData.isSpicy = data.isSpicy
  if (data.spiceLevel !== undefined) updateData.spiceLevel = data.spiceLevel
  if (data.allergens !== undefined) {
    updateData.allergens = data.allergens ? serializeJson(data.allergens) : null
  }
  if (data.dietaryTags !== undefined) {
    updateData.dietaryTags = data.dietaryTags
      ? serializeJson(data.dietaryTags)
      : null
  }
  if (data.modifiers !== undefined) {
    updateData.modifiers = data.modifiers ? serializeJson(data.modifiers) : null
  }
  if (data.station !== undefined) updateData.station = data.station
  if (data.availableChannels !== undefined) {
    updateData.availableChannels = data.availableChannels
      ? serializeJson(data.availableChannels)
      : null
  }
  if (data.prepTime !== undefined) updateData.prepTime = data.prepTime
  if (data.isAvailable !== undefined) updateData.isAvailable = data.isAvailable
  if (data.isSpecial !== undefined) updateData.isSpecial = data.isSpecial
  if (data.imageId !== undefined) updateData.imageId = data.imageId
  if (data.menuQuadrant !== undefined) updateData.menuQuadrant = data.menuQuadrant
  if (data.popularityRank !== undefined)
    updateData.popularityRank = data.popularityRank

  await db.restMenuItem.update({
    where: { id: menuItemId },
    data: updateData,
  })

  // Recompute recipeCost + grossMarginPct if recipe OR price changed
  const needsRecompute =
    data.recipeIngredients !== undefined || data.price !== undefined
  if (needsRecompute) {
    await recomputeRecipeCostForMenuItem(tenantId, menuItemId)
  }

  return db.restMenuItem.findUnique({ where: { id: menuItemId } })
}

/**
 * Soft delete a menu item — sets isAvailable=false but never hard-deletes
 * (preserves order history integrity).
 */
export async function deleteMenuItem(
  tenantId: string,
  menuItemId: string
): Promise<{ id: string; isAvailable: boolean }> {
  const existing = await db.restMenuItem.findFirst({
    where: { id: menuItemId, tenantId },
    select: { id: true },
  })
  if (!existing) {
    throw new Error(`Menu item ${menuItemId} not found for tenant ${tenantId}`)
  }

  await db.restMenuItem.update({
    where: { id: menuItemId },
    data: { isAvailable: false },
  })

  return { id: menuItemId, isAvailable: false }
}

/**
 * Get a menu item with its current recipeCost + grossMarginPct + raw
 * menuQuadrant numbers. Phase 4 will formalize the menu-engineering matrix;
 * Phase 1 just returns the raw numbers so the dashboard can show margin.
 *
 * Returns parsed JSON fields (recipeIngredients, modifiers, channelPricing,
 * availableChannels, allergens, dietaryTags) for ease of consumption by the
 * frontend / chatbot RAG.
 */
export async function getMenuItemWithMargin(tenantId: string, menuItemId: string) {
  const item = await db.restMenuItem.findFirst({
    where: { id: menuItemId, tenantId },
  })
  if (!item) return null

  return {
    ...item,
    recipeIngredients: safeParseJson<RecipeIngredient[]>(
      item.recipeIngredients,
      []
    ),
    channelPricing: safeParseJson<Record<string, number> | null>(
      item.channelPricing,
      null
    ),
    modifiers: safeParseJson<Array<{ name: string; priceDelta: number }>>(
      item.modifiers,
      []
    ),
    availableChannels: safeParseJson<string[]>(item.availableChannels, []),
    allergens: safeParseJson<string[]>(item.allergens, []),
    dietaryTags: safeParseJson<string[]>(item.dietaryTags, []),
    // grossMarginPct is stored, computed on every cost/price change.
    grossMarginPct: item.grossMarginPct,
    // menuQuadrant + popularityRank are computed in Phase 4 — return raw values
    menuQuadrant: item.menuQuadrant,
    popularityRank: item.popularityRank,
  }
}

/**
 * List menu items with optional filters. Always tenant-scoped.
 */
export async function listMenuItems(
  tenantId: string,
  filter: ListMenuItemsFilter = {}
) {
  const where: any = { tenantId }
  if (filter.brandId) where.brandId = filter.brandId
  if (filter.category) where.category = filter.category
  if (filter.availableOnly) where.isAvailable = true

  return db.restMenuItem.findMany({
    where,
    orderBy: [{ category: "asc" }, { name: "asc" }],
  })
}
