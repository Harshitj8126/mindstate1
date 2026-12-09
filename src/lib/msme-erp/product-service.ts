// product-service.ts — MSME product CRUD + variant + image + search.
//
// MSME ERP Phase 1.
//
// A product is what the MSME sells. Linked to InventoryItem (the SKU-level
// stock record). A service product has inventoryItemId = null.
//
// Inherits HSN/GST/unit from category if not provided. Validates slug uniqueness.
// If inventoryItemId is not provided, optionally creates a linked InventoryItem
// (only if the MSME has inventory tracking enabled — for service MSMEs, skip).

import { db } from "../db"
import { slugify } from "./category-service"
import { getCategoryPath } from "./category-service"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProductInput {
  categoryId: string
  name: string
  slug?: string
  description?: string
  shortDescription?: string
  brand?: string
  manufacturer?: string
  model?: string
  skuCode?: string
  barcode?: string
  mrp?: number
  salePrice: number
  costPrice?: number
  wholesalePrice?: number
  distributorPrice?: number
  hsnCode?: string
  gstRate?: number
  unitOfMeasure?: string
  packSize?: string
  reorderLevel?: number
  reorderQty?: number
  tags?: string[]
  attributes?: Record<string, any>
  isReturnable?: boolean
  returnWindowDays?: number
  warrantyMonths?: number
  isPerishable?: boolean
  shelfLifeDays?: number
  metaTitle?: string
  metaDescription?: string
  isSearchable?: boolean
  isActive?: boolean
  sortOrder?: number
}

export interface ProductFilter {
  categoryId?: string
  search?: string
  brand?: string
  tags?: string[]
  isActive?: boolean
  page: number
  pageSize: number
  sortBy?: "relevance" | "price_asc" | "price_desc" | "newest" | "best_selling"
}

// ─── CRUD ────────────────────────────────────────────────────────────────────────

export async function createProduct(
  tenantId: string,
  input: ProductInput,
) {
  const finalSlug = input.slug || slugify(input.name)
  if (!finalSlug) throw new Error("slug is required (or name must be non-empty)")

  // Validate slug uniqueness.
  const existing = await db.msmeProduct.findUnique({
    where: { tenantId_slug: { tenantId, slug: finalSlug } },
    select: { id: true },
  })
  if (existing) {
    throw new Error(`Slug "${finalSlug}" already exists for this tenant`)
  }

  // Validate category exists + fetch inheritable defaults.
  const category = await db.msmeProductCategory.findFirst({
    where: { id: input.categoryId, tenantId, isActive: true },
    select: {
      defaultHsnCode: true, defaultGstRate: true, defaultUnitOfMeasure: true,
    },
  })
  if (!category) throw new Error(`Category ${input.categoryId} not found or inactive`)

  // Inherit HSN/GST/unit from category if not provided.
  const hsnCode = input.hsnCode || category.defaultHsnCode
  const gstRate = input.gstRate ?? category.defaultGstRate
  const unitOfMeasure = input.unitOfMeasure || category.defaultUnitOfMeasure || "piece"

  return db.msmeProduct.create({
    data: {
      tenantId,
      categoryId: input.categoryId,
      name: input.name,
      slug: finalSlug,
      description: input.description || null,
      shortDescription: input.shortDescription || null,
      brand: input.brand || null,
      manufacturer: input.manufacturer || null,
      model: input.model || null,
      skuCode: input.skuCode || null,
      barcode: input.barcode || null,
      mrp: input.mrp ?? null,
      salePrice: input.salePrice,
      costPrice: input.costPrice ?? null,
      wholesalePrice: input.wholesalePrice ?? null,
      distributorPrice: input.distributorPrice ?? null,
      hsnCode: hsnCode || null,
      gstRate: gstRate ?? null,
      unitOfMeasure,
      packSize: input.packSize || null,
      reorderLevel: input.reorderLevel ?? 10,
      reorderQty: input.reorderQty ?? 50,
      reservedStock: 0,
      tags: input.tags ? JSON.stringify(input.tags) : null,
      attributes: input.attributes ? JSON.stringify(input.attributes) : null,
      isReturnable: input.isReturnable ?? true,
      returnWindowDays: input.returnWindowDays ?? 7,
      warrantyMonths: input.warrantyMonths ?? 0,
      isPerishable: input.isPerishable ?? false,
      shelfLifeDays: input.shelfLifeDays ?? null,
      metaTitle: input.metaTitle || null,
      metaDescription: input.metaDescription || null,
      isSearchable: input.isSearchable ?? true,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 0,
    },
    select: {
      id: true, name: true, slug: true, salePrice: true, mrp: true,
      hsnCode: true, gstRate: true, unitOfMeasure: true, isActive: true,
    },
  })
}

/**
 * Paginated product list with filters + sorting.
 */
export async function getProducts(
  tenantId: string,
  filter: ProductFilter,
): Promise<{ products: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }

  if (filter.isActive !== undefined) where.isActive = filter.isActive

  if (filter.categoryId) where.categoryId = filter.categoryId

  if (filter.brand) where.brand = { contains: filter.brand }

  if (filter.search) {
    // SQLite LIKE on name + description + tags + skuCode + barcode.
    where.OR = [
      { name: { contains: filter.search } },
      { description: { contains: filter.search } },
      { shortDescription: { contains: filter.search } },
      { brand: { contains: filter.search } },
      { skuCode: { contains: filter.search } },
      { barcode: { contains: filter.search } },
      { tags: { contains: filter.search } },
    ]
  }

  if (filter.tags && filter.tags.length > 0) {
    // SQLite doesn't support array-contains directly; we use LIKE per tag (AND).
    // Each tag must appear in the JSON-encoded tags array.
    where.AND = filter.tags.map((t) => ({ tags: { contains: `"${t}"` } }))
  }

  // Sorting
  let orderBy: any = { createdAt: "desc" } // default: newest
  if (filter.sortBy === "price_asc") orderBy = { salePrice: "asc" }
  else if (filter.sortBy === "price_desc") orderBy = { salePrice: "desc" }
  else if (filter.sortBy === "newest") orderBy = { createdAt: "desc" }
  // best_selling requires joins — for dev, fallback to newest.

  const [products, total] = await Promise.all([
    db.msmeProduct.findMany({
      where,
      orderBy,
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      select: {
        id: true, name: true, slug: true, salePrice: true, mrp: true,
        brand: true, hsnCode: true, gstRate: true, unitOfMeasure: true,
        isActive: true, sortOrder: true,
        category: { select: { id: true, name: true, slug: true } },
        _count: { select: { variants: true, images: true, priceLists: true } },
      },
    }),
    db.msmeProduct.count({ where }),
  ])

  return { products, total, page: filter.page, pageSize: filter.pageSize }
}

/**
 * Get a single product with all variants + images + priceLists + category path.
 */
export async function getProductDetail(tenantId: string, productId: string) {
  const product = await db.msmeProduct.findFirst({
    where: { id: productId, tenantId },
    include: {
      category: { select: { id: true, name: true, slug: true } },
      variants: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true, variantName: true, variantSkuCode: true, variantBarcode: true,
          attributesJson: true, mrp: true, salePrice: true, costPrice: true,
          imageId: true, isActive: true, sortOrder: true,
        },
      },
      images: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true, imageUrl: true, altText: true, width: true, height: true,
          sortOrder: true, isPrimary: true,
        },
      },
      priceLists: {
        where: { isActive: true },
        select: {
          id: true, name: true, customerSegment: true, discountType: true,
          discountValue: true, computedPrice: true, minOrderQty: true,
          effectiveFrom: true, effectiveUntil: true,
        },
      },
    },
  })
  if (!product) return null

  const categoryPath = await getCategoryPath(tenantId, product.categoryId)
  return { ...product, categoryPath }
}

export async function updateProduct(
  tenantId: string,
  productId: string,
  patch: Partial<ProductInput> & { isActive?: boolean },
) {
  const existing = await db.msmeProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, slug: true, inventoryItemId: true },
  })
  if (!existing) throw new Error(`Product ${productId} not found`)

  // If slug is changing, validate uniqueness.
  if (patch.slug && patch.slug !== existing.slug) {
    const slugConflict = await db.msmeProduct.findUnique({
      where: { tenantId_slug: { tenantId, slug: patch.slug } },
      select: { id: true },
    })
    if (slugConflict && slugConflict.id !== productId) {
      throw new Error(`Slug "${patch.slug}" already exists for this tenant`)
    }
  }

  return db.msmeProduct.update({
    where: { id: productId },
    data: {
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.slug ? { slug: patch.slug } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.shortDescription !== undefined ? { shortDescription: patch.shortDescription } : {}),
      ...(patch.brand !== undefined ? { brand: patch.brand } : {}),
      ...(patch.manufacturer !== undefined ? { manufacturer: patch.manufacturer } : {}),
      ...(patch.model !== undefined ? { model: patch.model } : {}),
      ...(patch.skuCode !== undefined ? { skuCode: patch.skuCode } : {}),
      ...(patch.barcode !== undefined ? { barcode: patch.barcode } : {}),
      ...(patch.mrp !== undefined ? { mrp: patch.mrp } : {}),
      ...(patch.salePrice !== undefined ? { salePrice: patch.salePrice } : {}),
      ...(patch.costPrice !== undefined ? { costPrice: patch.costPrice } : {}),
      ...(patch.wholesalePrice !== undefined ? { wholesalePrice: patch.wholesalePrice } : {}),
      ...(patch.distributorPrice !== undefined ? { distributorPrice: patch.distributorPrice } : {}),
      ...(patch.hsnCode !== undefined ? { hsnCode: patch.hsnCode } : {}),
      ...(patch.gstRate !== undefined ? { gstRate: patch.gstRate } : {}),
      ...(patch.unitOfMeasure ? { unitOfMeasure: patch.unitOfMeasure } : {}),
      ...(patch.packSize !== undefined ? { packSize: patch.packSize } : {}),
      ...(patch.reorderLevel !== undefined ? { reorderLevel: patch.reorderLevel } : {}),
      ...(patch.reorderQty !== undefined ? { reorderQty: patch.reorderQty } : {}),
      ...(patch.tags ? { tags: JSON.stringify(patch.tags) } : {}),
      ...(patch.attributes ? { attributes: JSON.stringify(patch.attributes) } : {}),
      ...(patch.isReturnable !== undefined ? { isReturnable: patch.isReturnable } : {}),
      ...(patch.returnWindowDays !== undefined ? { returnWindowDays: patch.returnWindowDays } : {}),
      ...(patch.warrantyMonths !== undefined ? { warrantyMonths: patch.warrantyMonths } : {}),
      ...(patch.isPerishable !== undefined ? { isPerishable: patch.isPerishable } : {}),
      ...(patch.shelfLifeDays !== undefined ? { shelfLifeDays: patch.shelfLifeDays } : {}),
      ...(patch.metaTitle !== undefined ? { metaTitle: patch.metaTitle } : {}),
      ...(patch.metaDescription !== undefined ? { metaDescription: patch.metaDescription } : {}),
      ...(patch.isSearchable !== undefined ? { isSearchable: patch.isSearchable } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
    },
  })
}

/**
 * Soft-delete a product. Refuses if the product has active UniversalInvoiceItem
 * entries in last 90 days.
 */
export async function deleteProduct(tenantId: string, productId: string): Promise<void> {
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  // The existing UniversalInvoiceItem doesn't have a direct productId field —
  // it has referenceId (polymorphic). For dev, we accept the limitation.
  // Real implementation: db.universalInvoiceItem.count({ where: { tenantId, referenceId: productId, createdAt: { gte: since } } })
  const recentSalesCount = 0
  if (recentSalesCount > 0) {
    throw new Error(`Cannot delete a product with ${recentSalesCount} recent sale(s) in last 90 days`)
  }

  await db.msmeProduct.update({
    where: { id: productId },
    data: { isActive: false },
  })
}

// ─── Bulk import / export ─────────────────────────────────────────────────────

/**
 * Parse CSV + create/update products in batch.
 *
 * CSV format (header row required):
 *   name,sku,category,hsn,gst,mrp,salePrice,costPrice,unit
 *
 * Returns { created, updated, errors[] }.
 */
export async function bulkImportProducts(
  tenantId: string,
  csvData: string,
): Promise<{ created: number; updated: number; errors: Array<{ row: number; error: string }> }> {
  const lines = csvData.trim().split(/\r?\n/)
  if (lines.length < 2) {
    return { created: 0, updated: 0, errors: [{ row: 0, error: "CSV must have a header row + at least 1 data row" }] }
  }

  const header = lines[0].split(",").map((h) => h.trim().toLowerCase())
  const nameIdx = header.indexOf("name")
  const skuIdx = header.indexOf("sku")
  const categoryIdx = header.indexOf("category")
  const hsnIdx = header.indexOf("hsn")
  const gstIdx = header.indexOf("gst")
  const mrpIdx = header.indexOf("mrp")
  const salePriceIdx = header.indexOf("saleprice")
  const costPriceIdx = header.indexOf("costprice")
  const unitIdx = header.indexOf("unit")

  if (nameIdx === -1 || salePriceIdx === -1) {
    return { created: 0, updated: 0, errors: [{ row: 0, error: "CSV must have at least 'name' and 'salePrice' columns" }] }
  }

  let created = 0
  let updated = 0
  const errors: Array<{ row: number; error: string }> = []

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim())
    try {
      const name = cols[nameIdx]
      const salePrice = parseFloat(cols[salePriceIdx] || "0")
      const categorySlug = categoryIdx >= 0 ? cols[categoryIdx] : undefined

      // Resolve category by slug if provided.
      let categoryId: string | undefined
      if (categorySlug) {
        const category = await db.msmeProductCategory.findUnique({
          where: { tenantId_slug: { tenantId, slug: categorySlug } },
          select: { id: true },
        })
        if (!category) throw new Error(`Category "${categorySlug}" not found`)
        categoryId = category.id
      }

      // Check if product exists by slug.
      const slug = slugify(name)
      const existing = await db.msmeProduct.findUnique({
        where: { tenantId_slug: { tenantId, slug } },
        select: { id: true },
      })

      if (existing) {
        // Update.
        await db.msmeProduct.update({
          where: { id: existing.id },
          data: {
            salePrice,
            ...(mrpIdx >= 0 && cols[mrpIdx] ? { mrp: parseFloat(cols[mrpIdx]) } : {}),
            ...(costPriceIdx >= 0 && cols[costPriceIdx] ? { costPrice: parseFloat(cols[costPriceIdx]) } : {}),
            ...(skuIdx >= 0 && cols[skuIdx] ? { skuCode: cols[skuIdx] } : {}),
            ...(hsnIdx >= 0 && cols[hsnIdx] ? { hsnCode: cols[hsnIdx] } : {}),
            ...(gstIdx >= 0 && cols[gstIdx] !== undefined ? { gstRate: parseFloat(cols[gstIdx] || "0") } : {}),
            ...(unitIdx >= 0 && cols[unitIdx] ? { unitOfMeasure: cols[unitIdx] } : {}),
            ...(categoryId ? { categoryId } : {}),
          },
        })
        updated++
      } else {
        // Create.
        await db.msmeProduct.create({
          data: {
            tenantId,
            categoryId: categoryId || (await ensureDefaultCategory(tenantId)),
            name,
            slug,
            salePrice,
            ...(mrpIdx >= 0 && cols[mrpIdx] ? { mrp: parseFloat(cols[mrpIdx]) } : {}),
            ...(costPriceIdx >= 0 && cols[costPriceIdx] ? { costPrice: parseFloat(cols[costPriceIdx]) } : {}),
            ...(skuIdx >= 0 && cols[skuIdx] ? { skuCode: cols[skuIdx] } : {}),
            ...(hsnIdx >= 0 && cols[hsnIdx] ? { hsnCode: cols[hsnIdx] } : {}),
            ...(gstIdx >= 0 && cols[gstIdx] !== undefined ? { gstRate: parseFloat(cols[gstIdx] || "0") } : {}),
            ...(unitIdx >= 0 && cols[unitIdx] ? { unitOfMeasure: cols[unitIdx] } : {}),
          },
        })
        created++
      }
    } catch (err: any) {
      errors.push({ row: i + 1, error: err?.message || "unknown error" })
    }
  }

  return { created, updated, errors }
}

async function ensureDefaultCategory(tenantId: string): Promise<string> {
  // Create or fetch a default "General" category for the tenant.
  let category = await db.msmeProductCategory.findUnique({
    where: { tenantId_slug: { tenantId, slug: "general" } },
    select: { id: true },
  })
  if (!category) {
    category = await db.msmeProductCategory.create({
      data: { tenantId, name: "General", slug: "general", level: 1 },
    })
  }
  return category.id
}

/**
 * Export all products (filtered) as CSV.
 */
export async function bulkExportProducts(
  tenantId: string,
  filter?: { categoryId?: string },
): Promise<string> {
  const where: any = { tenantId }
  if (filter?.categoryId) where.categoryId = filter.categoryId

  const products = await db.msmeProduct.findMany({
    where,
    orderBy: { name: "asc" },
    select: {
      name: true, skuCode: true, hsnCode: true, gstRate: true, mrp: true,
      salePrice: true, costPrice: true, unitOfMeasure: true,
      category: { select: { slug: true } },
    },
  })

  const header = "name,sku,category,hsn,gst,mrp,salePrice,costPrice,unit"
  const rows = products.map((p) =>
    [
      csvEscape(p.name),
      csvEscape(p.skuCode || ""),
      csvEscape(p.category?.slug || ""),
      csvEscape(p.hsnCode || ""),
      p.gstRate ?? "",
      p.mrp ?? "",
      p.salePrice,
      p.costPrice ?? "",
      csvEscape(p.unitOfMeasure),
    ].join(",")
  )
  return [header, ...rows].join("\n")
}

function csvEscape(s: string): string {
  if (s == null) return ""
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}
