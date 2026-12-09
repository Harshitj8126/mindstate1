// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Brand service (multi-brand cloud kitchen management).
// Phase 1 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §10 (Cloud Kitchen / Multi-Brand Management).
//
// Architectural non-negotiables enforced (per build prompt):
//   2. brand is a FIRST-CLASS ENTITY independent of physical kitchen location.
//      Every menu item, order, and KDS ticket carries brandId. For single-
//      brand restaurants, the default brand is auto-created on signup (see
//      signup route + menu-service.ensureDefaultBrand).
//
//   Deletion policy (PRD §10.2): brands are never hard-deleted if any menu
//   items or orders reference them. The caller should set isActive=false
//   (soft delete) to hide the brand from active listings while preserving
//   history. deleteBrand returns an error describing why deletion was blocked
//   if menu items or orders still reference it.
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface BrandInput {
  name: string
  description?: string | null
  storefrontConfig?: Record<string, unknown> | null
  isActive?: boolean
}

export type BrandUpdateInput = Partial<BrandInput>

function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return JSON.stringify(value)
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Create a brand. The caller is responsible for validating that the tenant
 * is a restaurant (the API route gates on businessType === "restaurant").
 */
export async function createBrand(tenantId: string, data: BrandInput) {
  return db.restBrand.create({
    data: {
      tenantId,
      name: data.name,
      description: data.description ?? null,
      storefrontConfig: data.storefrontConfig
        ? serializeJson(data.storefrontConfig)
        : null,
      isActive: data.isActive ?? true,
    },
  })
}

/**
 * List all brands for the tenant. Optionally filter by isActive.
 */
export async function listBrands(
  tenantId: string,
  opts: { includeInactive?: boolean } = {}
) {
  const where: any = { tenantId }
  if (!opts.includeInactive) where.isActive = true
  return db.restBrand.findMany({
    where,
    orderBy: { createdAt: "asc" },
  })
}

/**
 * Update a brand. Partial update — only the provided fields are written.
 */
export async function updateBrand(
  tenantId: string,
  brandId: string,
  data: BrandUpdateInput
) {
  const existing = await db.restBrand.findFirst({
    where: { id: brandId, tenantId },
    select: { id: true },
  })
  if (!existing) {
    throw new Error(`Brand ${brandId} not found for tenant ${tenantId}`)
  }

  const updateData: any = {}
  if (data.name !== undefined) updateData.name = data.name
  if (data.description !== undefined) updateData.description = data.description
  if (data.storefrontConfig !== undefined) {
    updateData.storefrontConfig = data.storefrontConfig
      ? serializeJson(data.storefrontConfig)
      : null
  }
  if (data.isActive !== undefined) updateData.isActive = data.isActive

  return db.restBrand.update({
    where: { id: brandId },
    data: updateData,
  })
}

/**
 * Delete a brand. Prevents deletion if any menu items or orders reference it;
 * returns the blocking reason so the caller can surface it to the user.
 *
 * Per PRD §10.2: prefer setting isActive=false (soft delete) — never hard
 * delete brands that have history.
 */
export async function deleteBrand(
  tenantId: string,
  brandId: string
): Promise<{ deleted: boolean; reason?: string }> {
  const existing = await db.restBrand.findFirst({
    where: { id: brandId, tenantId },
    select: { id: true, name: true },
  })
  if (!existing) {
    return { deleted: false, reason: "Brand not found" }
  }

  const [menuItemCount, orderCount] = await Promise.all([
    db.restMenuItem.count({ where: { tenantId, brandId } }),
    db.restOrder.count({ where: { tenantId, brandId } }),
  ])

  if (menuItemCount > 0 || orderCount > 0) {
    const blockers: string[] = []
    if (menuItemCount > 0) {
      blockers.push(`${menuItemCount} menu item(s)`)
    }
    if (orderCount > 0) {
      blockers.push(`${orderCount} order(s)`)
    }
    return {
      deleted: false,
      reason: `Cannot delete brand "${existing.name}": ${blockers.join(" + ")} reference it. Set isActive=false to hide it instead.`,
    }
  }

  await db.restBrand.delete({ where: { id: brandId } })
  return { deleted: true }
}

/**
 * Get a brand with operational stats: count of active menu items, count of
 * orders in the last 30 days, total revenue from those orders.
 *
 * Used by the brand management UI to show which brands are performing.
 */
export async function getBrandWithStats(tenantId: string, brandId: string) {
  const brand = await db.restBrand.findFirst({
    where: { id: brandId, tenantId },
  })
  if (!brand) return null

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  const [menuItemTotal, menuItemsAvailable, recentOrders, revenueAgg] =
    await Promise.all([
      db.restMenuItem.count({ where: { tenantId, brandId } }),
      db.restMenuItem.count({
        where: { tenantId, brandId, isAvailable: true },
      }),
      db.restOrder.count({
        where: {
          tenantId,
          brandId,
          placedAt: { gte: since },
          status: { not: "cancelled" },
        },
      }),
      db.restOrder.aggregate({
        where: {
          tenantId,
          brandId,
          placedAt: { gte: since },
          status: { not: "cancelled" },
        },
        _sum: { totalAmount: true },
      }),
    ])

  return {
    ...brand,
    storefrontConfig: safeParseJson(brand.storefrontConfig, null),
    stats: {
      menuItemTotal,
      menuItemsAvailable,
      recentOrders,
      revenueLast30Days: revenueAgg._sum.totalAmount ?? 0,
    },
  }
}
