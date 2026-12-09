// asset-listing-service.ts — ASSET catalog listing for electronics.
//
// Electronics ERP Phase 3.
//
// ASSET is the consumer-facing mobile marketplace. Each electronics product
// can be listed on ASSET as a storefront item. This service:
//   - Creates an ElecAssetListing (status='listed') + a parallel AssetListing
//     (the existing ASSET catalog model — see prisma/schema.prisma lines 7738+)
//     with sourceType='elec_product' so ASSET can find it via the unified
//     storefront browse API.
//   - Supports pause / unpause / unlist (also flips AssetListing.isPublished).
//   - Syncs analytics (viewCount, inquiryCount, orderCount) from the
//     AssetListing back into the ElecAssetListing so the electronics dashboard
//     can render ASSET performance without joining across models.
//   - Provides a storefront preview for the dashboard.
//
// Mock behaviors:
//   - No real ASSET HTTP push — the AssetListing row IS the storefront record
//     in the same DB (the ASSET API exposes it).
//   - syncAnalytics maps AssetListing.inquiryCount → clickCount, and counts
//     AssetInquiry rows of inquiryType='order' for orderCount.
//   - conversionRate = orderCount / viewCount (rounded to 4 decimals).
//
// Schema (DO NOT MODIFY):
//   ElecAssetListing: id, tenantId, productId @unique, assetListingId?, status,
//     metaTitle?, metaDescription?, displayPrice?, displayMrp?,
//     displayDiscountPct?, isFeatured, isClickCollect, isDelivery,
//     deliveryRadiusKm?, viewCount, clickCount, addToCartCount, orderCount,
//     conversionRate?, lastSyncedAt?, createdAt, updatedAt
//   AssetListing: id, tenantId, storefrontId?, title, description?, category?,
//     price, currency, unit?, images?, sourceType (default 'manual'),
//     sourceId?, isPublished, publishedAt?, viewCount, inquiryCount, tags?,
//     whatsappProductId?, createdAt, updatedAt

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ListProductInput {
  displayPrice?: number
  displayMrp?: number
  displayDiscountPct?: number
  isFeatured?: boolean
  isClickCollect?: boolean
  isDelivery?: boolean
  deliveryRadiusKm?: number
  metaTitle?: string
  metaDescription?: string
}

export interface BulkListResult {
  listed: Array<{ productId: string; listingId: string }>
  errors: Array<{ productId: string; error: string }>
}

export interface ListingFilter {
  status?: string
  isFeatured?: boolean
  page: number
  pageSize: number
}

export interface ListingAnalyticsFilter {
  dateRange?: { from?: Date; to?: Date }
  productId?: string
  isFeatured?: boolean
}

export interface ListingAnalyticsResult {
  totalViewCount: number
  totalClickCount: number
  totalOrderCount: number
  totalConversionRate: number
  byProduct: Array<{
    productId: string
    productName: string
    views: number
    clicks: number
    orders: number
    conversionRate: number
  }>
}

export interface StorefrontPreviewResult {
  categories: Array<{ category: string; count: number }>
  featured: Array<{
    productId: string
    productName: string
    displayPrice: number | null
    displayMrp: number | null
    displayDiscountPct: number | null
  }>
  recent: Array<{
    productId: string
    productName: string
    displayPrice: number | null
    status: string
    isFeatured: boolean
    createdAt: Date
  }>
}

// ─── listProduct ──────────────────────────────────────────────────────────────

export async function listProduct(
  tenantId: string,
  productId: string,
  input: ListProductInput,
) {
  // 1. Load the product.
  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: {
      id: true, name: true, description: true, category: true, price: true,
      mrp: true, imageUrls: true, brand: true, model: true,
    },
  })
  if (!product) throw new Error(`Product ${productId} not found in tenant ${tenantId}`)

  // 2. Guard — ElecAssetListing.productId is @unique per tenant (technically
  // globally unique per schema; we scope the lookup to tenantId for safety).
  const existing = await db.elecAssetListing.findFirst({
    where: { productId, tenantId },
    select: { id: true, status: true },
  })
  if (existing) {
    throw new Error(
      `Product already listed; use pause/unpause. (listingId=${existing.id}, status=${existing.status})`,
    )
  }

  // 3. Compute display values.
  const displayPrice = input.displayPrice ?? product.price
  const displayMrp = input.displayMrp ?? product.mrp ?? null
  const displayDiscountPct =
    input.displayDiscountPct ??
    (displayMrp && displayMrp > displayPrice
      ? Math.round(((displayMrp - displayPrice) / displayMrp) * 1000) / 10
      : null)

  // 4. Create the AssetListing (existing model) with sourceType='elec_product'.
  //    This is the storefront record that the ASSET consumer API will expose.
  const assetListing = await db.assetListing.create({
    data: {
      tenantId,
      title: product.name,
      description: product.description ?? input.metaDescription ?? null,
      category: product.category,
      price: displayPrice,
      currency: "INR",
      unit: "piece",
      images: product.imageUrls ?? null,
      sourceType: "elec_product",
      sourceId: product.id,
      isPublished: true,
      publishedAt: new Date(),
      tags: product.brand ? JSON.stringify([product.brand]) : null,
    },
  })

  // 5. Create the ElecAssetListing that links to it.
  const elecListing = await db.elecAssetListing.create({
    data: {
      tenantId,
      productId: product.id,
      assetListingId: assetListing.id,
      status: "listed",
      metaTitle: input.metaTitle ?? null,
      metaDescription: input.metaDescription ?? null,
      displayPrice,
      displayMrp,
      displayDiscountPct,
      isFeatured: input.isFeatured ?? false,
      isClickCollect: input.isClickCollect ?? true,
      isDelivery: input.isDelivery ?? true,
      deliveryRadiusKm: input.deliveryRadiusKm ?? null,
      viewCount: 0,
      clickCount: 0,
      addToCartCount: 0,
      orderCount: 0,
      conversionRate: 0,
      lastSyncedAt: new Date(),
    },
  })

  return elecListing
}

// ─── bulkListProducts ──────────────────────────────────────────────────────────

export async function bulkListProducts(
  tenantId: string,
  productIds: string[],
  defaultConfig: ListProductInput,
): Promise<BulkListResult> {
  const listed: Array<{ productId: string; listingId: string }> = []
  const errors: Array<{ productId: string; error: string }> = []

  for (const productId of productIds) {
    try {
      const listing = await listProduct(tenantId, productId, defaultConfig)
      listed.push({ productId, listingId: listing.id })
    } catch (err: any) {
      errors.push({ productId, error: err?.message || String(err) })
    }
  }

  return { listed, errors }
}

// ─── pauseListing ─────────────────────────────────────────────────────────────

export async function pauseListing(tenantId: string, listingId: string) {
  const listing = await db.elecAssetListing.findFirst({
    where: { id: listingId, tenantId },
    select: { id: true, assetListingId: true, status: true },
  })
  if (!listing) throw new Error(`Listing ${listingId} not found`)

  const updated = await db.elecAssetListing.update({
    where: { id: listingId },
    data: { status: "paused" },
  })

  if (listing.assetListingId) {
    await db.assetListing.update({
      where: { id: listing.assetListingId },
      data: { isPublished: false },
    }).catch(() => {
      // AssetListing may have been deleted out-of-band; best-effort.
    })
  }

  return updated
}

// ─── unpauseListing ───────────────────────────────────────────────────────────

export async function unpauseListing(tenantId: string, listingId: string) {
  const listing = await db.elecAssetListing.findFirst({
    where: { id: listingId, tenantId },
    select: { id: true, assetListingId: true, status: true },
  })
  if (!listing) throw new Error(`Listing ${listingId} not found`)

  const updated = await db.elecAssetListing.update({
    where: { id: listingId },
    data: { status: "listed" },
  })

  if (listing.assetListingId) {
    await db.assetListing.update({
      where: { id: listing.assetListingId },
      data: { isPublished: true },
    }).catch(() => {})
  }

  return updated
}

// ─── unlistProduct ─────────────────────────────────────────────────────────────

export async function unlistProduct(tenantId: string, listingId: string) {
  const listing = await db.elecAssetListing.findFirst({
    where: { id: listingId, tenantId },
    select: { id: true, assetListingId: true, status: true },
  })
  if (!listing) throw new Error(`Listing ${listingId} not found`)

  const updated = await db.elecAssetListing.update({
    where: { id: listingId },
    data: { status: "unlisted" },
  })

  if (listing.assetListingId) {
    await db.assetListing.update({
      where: { id: listing.assetListingId },
      data: { isPublished: false },
    }).catch(() => {})
  }

  return updated
}

// ─── syncAnalytics ─────────────────────────────────────────────────────────────

export async function syncAnalytics(tenantId: string, listingId: string) {
  const listing = await db.elecAssetListing.findFirst({
    where: { id: listingId, tenantId },
    select: { id: true, assetListingId: true },
  })
  if (!listing) throw new Error(`Listing ${listingId} not found`)

  let viewCount = 0
  let clickCount = 0
  let orderCount = 0

  if (listing.assetListingId) {
    const assetListing = await db.assetListing.findUnique({
      where: { id: listing.assetListingId },
      select: { id: true, viewCount: true, inquiryCount: true },
    })
    if (assetListing) {
      viewCount = assetListing.viewCount
      clickCount = assetListing.inquiryCount // inquiryCount → clickCount
      orderCount = await db.assetInquiry.count({
        where: { listingId: assetListing.id, inquiryType: "order" },
      })
    }
  }

  const conversionRate = viewCount > 0 ? orderCount / viewCount : 0

  const updated = await db.elecAssetListing.update({
    where: { id: listingId },
    data: {
      viewCount,
      clickCount,
      orderCount,
      conversionRate: Math.round(conversionRate * 10000) / 10000,
      lastSyncedAt: new Date(),
    },
  })

  return updated
}

// ─── getListing ────────────────────────────────────────────────────────────────

export async function getListing(tenantId: string, productId: string) {
  const listing = await db.elecAssetListing.findFirst({
    where: { productId, tenantId },
    include: { product: true },
  })
  if (!listing) return null

  let assetListing: Awaited<ReturnType<typeof db.assetListing.findUnique>> = null
  if (listing.assetListingId) {
    assetListing = await db.assetListing.findUnique({
      where: { id: listing.assetListingId },
    })
  }
  return { listing, assetListing }
}

// ─── getListingById ────────────────────────────────────────────────────────────

export async function getListingById(tenantId: string, id: string) {
  return db.elecAssetListing.findFirst({
    where: { id, tenantId },
    include: { product: true },
  })
}

// ─── getListings ───────────────────────────────────────────────────────────────

export async function getListings(tenantId: string, filter: ListingFilter) {
  const where: {
    tenantId: string
    status?: string
    isFeatured?: boolean
  } = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.isFeatured !== undefined) where.isFeatured = filter.isFeatured

  const [listings, total] = await Promise.all([
    db.elecAssetListing.findMany({
      where,
      include: { product: { select: { name: true, brand: true, category: true } } },
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
    db.elecAssetListing.count({ where }),
  ])

  return { listings, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── getListingAnalytics ───────────────────────────────────────────────────────

export async function getListingAnalytics(
  tenantId: string,
  filter: ListingAnalyticsFilter,
): Promise<ListingAnalyticsResult> {
  const where: {
    tenantId: string
    productId?: string
    isFeatured?: boolean
    createdAt?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (filter.productId) where.productId = filter.productId
  if (filter.isFeatured !== undefined) where.isFeatured = filter.isFeatured
  if (filter.dateRange?.from || filter.dateRange?.to) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const listings = await db.elecAssetListing.findMany({
    where,
    select: {
      id: true, productId: true, viewCount: true, clickCount: true,
      orderCount: true, product: { select: { name: true } },
    },
  })

  let totalViewCount = 0
  let totalClickCount = 0
  let totalOrderCount = 0

  const byProductMap = new Map<string, {
    productId: string
    productName: string
    views: number
    clicks: number
    orders: number
  }>()

  for (const l of listings) {
    totalViewCount += l.viewCount
    totalClickCount += l.clickCount
    totalOrderCount += l.orderCount

    const existing = byProductMap.get(l.productId)
    if (existing) {
      existing.views += l.viewCount
      existing.clicks += l.clickCount
      existing.orders += l.orderCount
    } else {
      byProductMap.set(l.productId, {
        productId: l.productId,
        productName: l.product.name,
        views: l.viewCount,
        clicks: l.clickCount,
        orders: l.orderCount,
      })
    }
  }

  const byProduct = Array.from(byProductMap.values()).map((p) => ({
    ...p,
    conversionRate: p.views > 0 ? Math.round((p.orders / p.views) * 10000) / 10000 : 0,
  }))

  return {
    totalViewCount,
    totalClickCount,
    totalOrderCount,
    totalConversionRate:
      totalViewCount > 0 ? Math.round((totalOrderCount / totalViewCount) * 10000) / 10000 : 0,
    byProduct,
  }
}

// ─── getStorefrontPreview ──────────────────────────────────────────────────────

export async function getStorefrontPreview(
  tenantId: string,
): Promise<StorefrontPreviewResult> {
  // Only `listed` listings are shown on the storefront.
  const listings = await db.elecAssetListing.findMany({
    where: { tenantId, status: "listed" },
    select: {
      id: true, productId: true, status: true, isFeatured: true,
      displayPrice: true, displayMrp: true, displayDiscountPct: true,
      createdAt: true,
      product: { select: { name: true, category: true } },
    },
    orderBy: { createdAt: "desc" },
  })

  // Category counts.
  const categoryMap = new Map<string, number>()
  for (const l of listings) {
    const cat = l.product.category || "General"
    categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + 1)
  }
  const categories = Array.from(categoryMap.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count)

  // Featured.
  const featured = listings
    .filter((l) => l.isFeatured)
    .slice(0, 12)
    .map((l) => ({
      productId: l.productId,
      productName: l.product.name,
      displayPrice: l.displayPrice,
      displayMrp: l.displayMrp,
      displayDiscountPct: l.displayDiscountPct,
    }))

  // Recent (most recently created first 12).
  const recent = listings.slice(0, 12).map((l) => ({
    productId: l.productId,
    productName: l.product.name,
    displayPrice: l.displayPrice,
    status: l.status,
    isFeatured: l.isFeatured,
    createdAt: l.createdAt,
  }))

  return { categories, featured, recent }
}
