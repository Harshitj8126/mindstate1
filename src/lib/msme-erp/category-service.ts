// category-service.ts — MSME product category tree CRUD.
//
// MSME ERP Phase 1.
//
// Hierarchical category tree (up to 4 levels deep). Per-category HSN + GST +
// unit-of-measure defaults inheritable by products. Single-query tree fetch +
// in-memory assembly (avoid N+1).

import { db } from "../db"

const MAX_CATEGORY_LEVEL = 4

export interface CategoryInput {
  parentId?: string
  name: string
  slug: string
  description?: string
  defaultHsnCode?: string
  defaultGstRate?: number
  defaultUnitOfMeasure?: string
  imageUrl?: string
  icon?: string
  sortOrder?: number
  metaTitle?: string
  metaDescription?: string
}

export interface CategoryTreeNode {
  id: string
  name: string
  slug: string
  description: string | null
  level: number
  defaultHsnCode: string | null
  defaultGstRate: number | null
  defaultUnitOfMeasure: string | null
  imageUrl: string | null
  icon: string | null
  sortOrder: number
  isActive: boolean
  metaTitle: string | null
  metaDescription: string | null
  parentId: string | null
  children: CategoryTreeNode[]
  productCount: number
  serviceCount: number
}

// ─── Slug helper ─────────────────────────────────────────────────────────────────

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
}

// ─── CRUD ────────────────────────────────────────────────────────────────────────

export async function createCategory(
  tenantId: string,
  input: CategoryInput,
) {
  // Auto-slug from name if slug is empty.
  const finalSlug = input.slug || slugify(input.name)
  if (!finalSlug) throw new Error("slug is required (or name must be non-empty)")

  // Validate slug uniqueness per tenant.
  const existing = await db.msmeProductCategory.findUnique({
    where: { tenantId_slug: { tenantId, slug: finalSlug } },
    select: { id: true },
  })
  if (existing) {
    throw new Error(`Slug "${finalSlug}" already exists for this tenant`)
  }

  // Compute level from parentId.
  let level = 1
  if (input.parentId) {
    const parent = await db.msmeProductCategory.findUnique({
      where: { id: input.parentId },
      select: { level: true, isActive: true },
    })
    if (!parent) throw new Error(`Parent category ${input.parentId} not found`)
    if (!parent.isActive) throw new Error(`Parent category is inactive — cannot create subcategory`)
    level = parent.level + 1
    if (level > MAX_CATEGORY_LEVEL) {
      throw new Error(`Cannot create category at level ${level} — max depth is ${MAX_CATEGORY_LEVEL}`)
    }
  }

  return db.msmeProductCategory.create({
    data: {
      tenantId,
      parentId: input.parentId || null,
      name: input.name,
      slug: finalSlug,
      description: input.description || null,
      level,
      defaultHsnCode: input.defaultHsnCode || null,
      defaultGstRate: input.defaultGstRate ?? null,
      defaultUnitOfMeasure: input.defaultUnitOfMeasure || null,
      imageUrl: input.imageUrl || null,
      icon: input.icon || null,
      sortOrder: input.sortOrder ?? 0,
      metaTitle: input.metaTitle || null,
      metaDescription: input.metaDescription || null,
    },
  })
}

/**
 * Get the full category tree as nested JSON. Single query + in-memory assembly.
 * Each node has children[] + productCount + serviceCount.
 */
export async function getCategoryTree(
  tenantId: string,
  includeInactive = false,
): Promise<CategoryTreeNode[]> {
  const where: any = { tenantId }
  if (!includeInactive) where.isActive = true

  // Single query — fetch all categories for this tenant.
  const all = await db.msmeProductCategory.findMany({
    where,
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true, name: true, slug: true, description: true, level: true,
      defaultHsnCode: true, defaultGstRate: true, defaultUnitOfMeasure: true,
      imageUrl: true, icon: true, sortOrder: true, isActive: true,
      metaTitle: true, metaDescription: true, parentId: true,
      _count: { select: { products: true, services: true } },
    },
  })

  // Assemble the tree in memory.
  const byId = new Map<string, CategoryTreeNode>()
  for (const c of all) {
    byId.set(c.id, {
      id: c.id, name: c.name, slug: c.slug, description: c.description,
      level: c.level, defaultHsnCode: c.defaultHsnCode,
      defaultGstRate: c.defaultGstRate,
      defaultUnitOfMeasure: c.defaultUnitOfMeasure,
      imageUrl: c.imageUrl, icon: c.icon, sortOrder: c.sortOrder,
      isActive: c.isActive, metaTitle: c.metaTitle, metaDescription: c.metaDescription,
      parentId: c.parentId,
      children: [],
      productCount: c._count.products,
      serviceCount: c._count.services,
    })
  }

  const roots: CategoryTreeNode[] = []
  for (const c of all) {
    const node = byId.get(c.id)!
    if (c.parentId && byId.has(c.parentId)) {
      byId.get(c.parentId)!.children.push(node)
    } else {
      roots.push(node)
    }
  }
  return roots
}

/**
 * Get the path from root to this category as an array of names.
 * E.g. ["Textile", "Saree", "Banarasi Silk"]
 */
export async function getCategoryPath(
  tenantId: string,
  categoryId: string,
): Promise<string[]> {
  const path: string[] = []
  let current: any = await db.msmeProductCategory.findFirst({
    where: { id: categoryId, tenantId },
    select: { id: true, name: true, parentId: true },
  })
  if (!current) return path

  while (current) {
    path.unshift(current.name)
    if (!current.parentId) break
    current = await db.msmeProductCategory.findUnique({
      where: { id: current.parentId },
      select: { id: true, name: true, parentId: true },
    })
  }
  return path
}

export async function getCategoryById(tenantId: string, categoryId: string) {
  return db.msmeProductCategory.findFirst({
    where: { id: categoryId, tenantId },
    include: {
      _count: { select: { products: true, services: true, children: true } },
    },
  })
}

export async function getCategoryBySlug(tenantId: string, slug: string) {
  return db.msmeProductCategory.findUnique({
    where: { tenantId_slug: { tenantId, slug } },
  })
}

export async function updateCategory(
  tenantId: string,
  categoryId: string,
  patch: Partial<CategoryInput> & { isActive?: boolean },
) {
  const existing = await db.msmeProductCategory.findFirst({
    where: { id: categoryId, tenantId },
    select: { id: true, parentId: true },
  })
  if (!existing) throw new Error(`Category ${categoryId} not found`)

  // Refuse to change parentId if the category has products.
  if (patch.parentId && patch.parentId !== existing.parentId) {
    const productCount = await db.msmeProduct.count({
      where: { categoryId, tenantId },
    })
    if (productCount > 0) {
      throw new Error("Cannot move a category with products")
    }
  }

  // If slug is changing, validate uniqueness.
  if (patch.slug && patch.slug !== existing.parentId) {
    const slugConflict = await db.msmeProductCategory.findUnique({
      where: { tenantId_slug: { tenantId, slug: patch.slug } },
      select: { id: true },
    })
    if (slugConflict && slugConflict.id !== categoryId) {
      throw new Error(`Slug "${patch.slug}" already exists for this tenant`)
    }
  }

  return db.msmeProductCategory.update({
    where: { id: categoryId },
    data: {
      ...(patch.parentId !== undefined ? { parentId: patch.parentId || null } : {}),
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.slug ? { slug: patch.slug } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.defaultHsnCode !== undefined ? { defaultHsnCode: patch.defaultHsnCode } : {}),
      ...(patch.defaultGstRate !== undefined ? { defaultGstRate: patch.defaultGstRate } : {}),
      ...(patch.defaultUnitOfMeasure !== undefined ? { defaultUnitOfMeasure: patch.defaultUnitOfMeasure } : {}),
      ...(patch.imageUrl !== undefined ? { imageUrl: patch.imageUrl } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      ...(patch.metaTitle !== undefined ? { metaTitle: patch.metaTitle } : {}),
      ...(patch.metaDescription !== undefined ? { metaDescription: patch.metaDescription } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
    },
  })
}

/**
 * Soft-delete a category. Refuses if the category has products OR subcategories.
 */
export async function deleteCategory(
  tenantId: string,
  categoryId: string,
): Promise<void> {
  const productCount = await db.msmeProduct.count({
    where: { categoryId, tenantId },
  })
  if (productCount > 0) {
    throw new Error(`Cannot delete a category with ${productCount} product(s)`)
  }

  const subCategoryCount = await db.msmeProductCategory.count({
    where: { parentId: categoryId, tenantId },
  })
  if (subCategoryCount > 0) {
    throw new Error(`Cannot delete a category with ${subCategoryCount} subcategorie(s)`)
  }

  // Soft-delete (set isActive=false).
  await db.msmeProductCategory.update({
    where: { id: categoryId },
    data: { isActive: false },
  })
}
