// asset-storefront-service.ts — MSME public storefront on ASSET.
// MSME ERP Phase 3.

import { db } from "../db"

export async function getStorefront(tenantSlug: string) {
  const tenant = await db.tenant.findFirst({ where: { name: { contains: tenantSlug } }, select: { id: true, name: true, city: true, state: true, whatsappNumber: true } })
  if (!tenant) throw new Error("Storefront not found")

  const [listings, reviews] = await Promise.all([
    db.msmeEcomListing.findMany({ where: { tenantId: tenant.id, status: "active" }, take: 10, orderBy: { publishedAt: "desc" }, select: { id: true, title: true, slug: true, price: true, imageUrl: true, categoryPath: true } }),
    db.msmeEcomReview.findMany({ where: { tenantId: tenant.id, status: "published" }, take: 5, orderBy: { createdAt: "desc" }, select: { id: true, reviewerName: true, rating: true, body: true, title: true } }),
  ])
  return { business: tenant, listings, reviews }
}

export async function getStorefrontCategories(tenantId: string) {
  const categories = await db.msmeProductCategory.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, slug: true, level: true } })
  return categories
}

export async function getStorefrontListings(tenantId: string, filter: { search?: string; page?: number; pageSize?: number } = {}) {
  const where: any = { tenantId, status: "active" }
  if (filter.search) where.OR = [{ title: { contains: filter.search } }, { description: { contains: filter.search } }]
  const page = filter.page || 1, pageSize = filter.pageSize || 24
  return db.msmeEcomListing.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: { publishedAt: "desc" } })
}
