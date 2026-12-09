// catalog-search-service.ts — cross-catalog search across products + services.
//
// MSME ERP Phase 1.
//
// Unified search across MsmeProduct AND MsmeService matching the filters.
// Returns a unified result set with { type: "product"|"service", id, name, slug,
// price, imageUrl, categoryName }.

import { db } from "../db"

export interface CatalogSearchQuery {
  search?: string
  categoryId?: string  // single category filter
  categoryIds?: string[]  // multi-category filter
  priceMin?: number
  priceMax?: number
  tags?: string[]
  attributes?: Record<string, any>
  unitOfMeasure?: string
  brand?: string
  isActiveOnly?: boolean  // default true
  page: number
  pageSize: number
  sortBy?: "relevance" | "price_asc" | "price_desc" | "newest"
}

export interface CatalogSearchResult {
  type: "product" | "service"
  id: string
  name: string
  slug: string
  price: number
  mrp?: number
  imageUrl: string | null
  categoryName: string | null
  categoryId: string | null
}

// ─── Search ──────────────────────────────────────────────────────────────────────

export async function searchCatalog(
  tenantId: string,
  query: CatalogSearchQuery,
): Promise<{ results: CatalogSearchResult[]; total: number; page: number; pageSize: number }> {
  const isActive = query.isActiveOnly ?? true

  // Build the product where filter.
  const productWhere: any = { tenantId, isActive }
  const serviceWhere: any = { tenantId, isActive }

  // Search filter (LIKE on multiple fields).
  if (query.search) {
    const search = query.search
    productWhere.OR = [
      { name: { contains: search } },
      { description: { contains: search } },
      { shortDescription: { contains: search } },
      { brand: { contains: search } },
      { skuCode: { contains: search } },
      { barcode: { contains: search } },
      { tags: { contains: search } },
    ]
    serviceWhere.OR = [
      { name: { contains: search } },
      { description: { contains: search } },
      { shortDescription: { contains: search } },
      { tags: { contains: search } },
    ]
  }

  // Category filter (single OR multi).
  if (query.categoryId) {
    productWhere.categoryId = query.categoryId
    serviceWhere.categoryId = query.categoryId
  } else if (query.categoryIds && query.categoryIds.length > 0) {
    productWhere.categoryId = { in: query.categoryIds }
    serviceWhere.categoryId = { in: query.categoryIds }
  }

  // Price filter (products + services — both have a price field, just different names).
  if (query.priceMin !== undefined || query.priceMax !== undefined) {
    productWhere.salePrice = {}
    if (query.priceMin !== undefined) productWhere.salePrice.gte = query.priceMin
    if (query.priceMax !== undefined) productWhere.salePrice.lte = query.priceMax
    // Services have defaultPrice (not salePrice) — apply the same filter.
    serviceWhere.defaultPrice = {}
    if (query.priceMin !== undefined) serviceWhere.defaultPrice.gte = query.priceMin
    if (query.priceMax !== undefined) serviceWhere.defaultPrice.lte = query.priceMax
  }

  // Tags filter (AND — each tag must be present in the JSON-encoded tags array).
  if (query.tags && query.tags.length > 0) {
    productWhere.AND = query.tags.map((t) => ({ tags: { contains: `"${t}"` } }))
    serviceWhere.AND = query.tags.map((t) => ({ tags: { contains: `"${t}"` } }))
  }

  // Brand filter (products only).
  if (query.brand) {
    productWhere.brand = { contains: query.brand }
  }

  // Unit of measure filter (products only).
  if (query.unitOfMeasure) {
    productWhere.unitOfMeasure = query.unitOfMeasure
  }

  // Fetch products + services in parallel.
  const [products, services] = await Promise.all([
    db.msmeProduct.findMany({
      where: productWhere,
      select: {
        id: true, name: true, slug: true, salePrice: true, mrp: true,
        sortOrder: true, createdAt: true,
        category: { select: { id: true, name: true } },
        images: { where: { isPrimary: true }, take: 1, select: { imageUrl: true } },
      },
      orderBy: query.sortBy === "price_asc"
        ? { salePrice: "asc" }
        : query.sortBy === "price_desc"
          ? { salePrice: "desc" }
          : query.sortBy === "newest"
            ? { createdAt: "desc" }
            : { name: "asc" }, // relevance fallback
    }),
    db.msmeService.findMany({
      where: serviceWhere,
      select: {
        id: true, name: true, slug: true, defaultPrice: true,
        pricingModel: true, sortOrder: true, createdAt: true,
        imageUrl: true,
        category: { select: { id: true, name: true } },
      },
      orderBy: { name: "asc" },
    }),
  ])

  // Combine into unified result list.
  const results: CatalogSearchResult[] = [
    ...products.map((p) => ({
      type: "product" as const,
      id: p.id, name: p.name, slug: p.slug,
      price: p.salePrice, mrp: p.mrp ?? undefined,
      imageUrl: p.images[0]?.imageUrl || null,
      categoryName: p.category?.name || null,
      categoryId: p.category?.id || null,
    })),
    ...services.map((s) => ({
      type: "service" as const,
      id: s.id, name: s.name, slug: s.slug,
      price: s.defaultPrice, mrp: undefined,
      imageUrl: s.imageUrl || null,
      categoryName: s.category?.name || null,
      categoryId: s.category?.id || null,
    })),
  ]

  // Sort the combined list.
  if (query.sortBy === "price_asc") {
    results.sort((a, b) => a.price - b.price)
  } else if (query.sortBy === "price_desc") {
    results.sort((a, b) => b.price - a.price)
  } else if (query.sortBy === "newest") {
    // Note: we don't have createdAt in the result — just use the order from the queries.
    // (Products come first, then services.)
  } else {
    // relevance: sort by name
    results.sort((a, b) => a.name.localeCompare(b.name))
  }

  // Pagination (after combining — total is the full count).
  const total = results.length
  const start = (query.page - 1) * query.pageSize
  const pagedResults = results.slice(start, start + query.pageSize)

  return { results: pagedResults, total, page: query.page, pageSize: query.pageSize }
}

// ─── Suggestions (auto-complete) ─────────────────────────────────────────────

export async function searchSuggestions(
  tenantId: string,
  query: string,
  limit = 10,
): Promise<Array<{ type: "product" | "service"; id: string; name: string; slug: string }>> {
  if (!query || query.trim().length < 1) return []

  const [products, services] = await Promise.all([
    db.msmeProduct.findMany({
      where: { tenantId, isActive: true, name: { contains: query } },
      select: { id: true, name: true, slug: true },
      take: limit,
      orderBy: { name: "asc" },
    }),
    db.msmeService.findMany({
      where: { tenantId, isActive: true, name: { contains: query } },
      select: { id: true, name: true, slug: true },
      take: limit,
      orderBy: { name: "asc" },
    }),
  ])

  return [
    ...products.map((p) => ({ type: "product" as const, id: p.id, name: p.name, slug: p.slug })),
    ...services.map((s) => ({ type: "service" as const, id: s.id, name: s.name, slug: s.slug })),
  ].slice(0, limit)
}

// ─── Category facets (for faceted search UI) ────────────────────────────────────

export async function getCategoryFacets(
  tenantId: string,
  search?: string,
): Promise<Array<{ id: string; name: string; slug: string; level: number; productCount: number; serviceCount: number }>> {
  // Get all active categories for the tenant.
  const categories = await db.msmeProductCategory.findMany({
    where: { tenantId, isActive: true },
    select: {
      id: true, name: true, slug: true, level: true,
      _count: { select: { products: { where: { isActive: true } }, services: { where: { isActive: true } } } },
    },
    orderBy: [{ level: "asc" }, { name: "asc" }],
  })

  // If search query is provided, filter to only categories with at least one
  // matching product or service.
  if (search) {
    const matchingProductCategoryIds = await db.msmeProduct.findMany({
      where: { tenantId, isActive: true, name: { contains: search } },
      select: { categoryId: true },
      distinct: ["categoryId"],
    })
    const matchingServiceCategoryIds = await db.msmeService.findMany({
      where: { tenantId, isActive: true, name: { contains: search } },
      select: { categoryId: true },
      distinct: ["categoryId"],
    })
    const matchingIds = new Set([
      ...matchingProductCategoryIds.map((p) => p.categoryId),
      ...matchingServiceCategoryIds.map((s) => s.categoryId),
    ])
    return categories.filter((c) => matchingIds.has(c.id) || c._count.products > 0 || c._count.services > 0)
  }

  return categories.map((c) => ({
    id: c.id, name: c.name, slug: c.slug, level: c.level,
    productCount: c._count.products, serviceCount: c._count.services,
  }))
}
