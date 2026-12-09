// ecom-listing-service.ts — ASSET catalog listing for MSME products + services.
// MSME ERP Phase 3.

import { db } from "../db"
import { getCategoryPath } from "./category-service"

export async function publishListing(tenantId: string, input: {
  productId?: string; serviceId?: string; assetCategoryId?: string; isB2c?: boolean; isB2b?: boolean; minOrderQty?: number; maxOrderQty?: number; status?: string
}) {
  let title = "", slug = "", description = "", imageUrl: string | null = null, price = 0, mrp: number | null = null, categoryPath: string | null = null

  if (input.productId) {
    const product = await db.msmeProduct.findFirst({ where: { id: input.productId, tenantId }, include: { images: { where: { isPrimary: true }, take: 1 }, category: true } })
    if (!product) throw new Error("Product not found")
    title = product.name; slug = product.slug; description = product.description || ""; price = product.salePrice; mrp = product.mrp || null
    imageUrl = product.images[0]?.imageUrl || null
    categoryPath = (await getCategoryPath(tenantId, product.categoryId)).join(" > ")
  } else if (input.serviceId) {
    const service = await db.msmeService.findFirst({ where: { id: input.serviceId, tenantId }, include: { category: true } })
    if (!service) throw new Error("Service not found")
    title = service.name; slug = service.slug; description = service.description || ""; price = service.defaultPrice; mrp = null
    imageUrl = service.imageUrl || null
    categoryPath = (await getCategoryPath(tenantId, service.categoryId)).join(" > ")
  } else {
    throw new Error("Either productId or serviceId is required")
  }

  const discountPct = mrp && mrp > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0

  return db.msmeEcomListing.create({
    data: {
      tenantId, productId: input.productId || null, serviceId: input.serviceId || null,
      title, slug, description, imageUrl, price, mrp, discountPct, categoryPath,
      assetCategoryId: input.assetCategoryId || null,
      isB2c: input.isB2c ?? true, isB2b: input.isB2b ?? false,
      minOrderQty: input.minOrderQty ?? 1, maxOrderQty: input.maxOrderQty ?? 100,
      status: input.status || "draft",
    },
  })
}

export async function activateListing(tenantId: string, listingId: string) {
  return db.msmeEcomListing.update({ where: { id: listingId }, data: { status: "active", publishedAt: new Date() } })
}

export async function pauseListing(tenantId: string, listingId: string) {
  return db.msmeEcomListing.update({ where: { id: listingId }, data: { status: "paused" } })
}

export async function archiveListing(tenantId: string, listingId: string) {
  return db.msmeEcomListing.update({ where: { id: listingId }, data: { status: "archived" } })
}

export async function syncListingFromCatalog(tenantId: string, listingId: string) {
  const listing = await db.msmeEcomListing.findFirst({ where: { id: listingId, tenantId } })
  if (!listing) throw new Error("Listing not found")

  if (listing.productId) {
    const product = await db.msmeProduct.findFirst({ where: { id: listing.productId, tenantId }, include: { images: { where: { isPrimary: true }, take: 1 } } })
    if (product) {
      const categoryPath = (await getCategoryPath(tenantId, product.categoryId)).join(" > ")
      return db.msmeEcomListing.update({ where: { id: listingId }, data: { title: product.name, slug: product.slug, price: product.salePrice, mrp: product.mrp, imageUrl: product.images[0]?.imageUrl || null, categoryPath } })
    }
  }
  if (listing.serviceId) {
    const service = await db.msmeService.findFirst({ where: { id: listing.serviceId, tenantId } })
    if (service) {
      const categoryPath = (await getCategoryPath(tenantId, service.categoryId)).join(" > ")
      return db.msmeEcomListing.update({ where: { id: listingId }, data: { title: service.name, slug: service.slug, price: service.defaultPrice, imageUrl: service.imageUrl, categoryPath } })
    }
  }
  return listing
}

export async function getListings(tenantId: string, filter: { status?: string; isB2c?: boolean; isB2b?: boolean; page?: number; pageSize?: number } = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.isB2c !== undefined) where.isB2c = filter.isB2c
  if (filter.isB2b !== undefined) where.isB2b = filter.isB2b
  const page = filter.page || 1, pageSize = filter.pageSize || 24
  const [listings, total] = await Promise.all([
    db.msmeEcomListing.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: { createdAt: "desc" }, select: { id: true, title: true, slug: true, price: true, mrp: true, imageUrl: true, status: true, isB2c: true, isB2b: true, categoryPath: true, stockQty: true, isAvailable: true } }),
    db.msmeEcomListing.count({ where }),
  ])
  return { listings, total, page, pageSize }
}
