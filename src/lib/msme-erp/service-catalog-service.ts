// service-catalog-service.ts — MSME service catalog CRUD.
//
// MSME ERP Phase 1.
//
// A service is what a service-provider MSME sells. NOT linked to InventoryItem
// (services are not stock). Linked to MsmeProductCategory (services can be
// categorized too — e.g. "IT Services > Web Development").
//
// 6 pricing models: fixed | hourly | per_day | per_session | per_project | retainer_monthly

import { db } from "../db"
import { slugify } from "./category-service"

export type PricingModel =
  | "fixed"
  | "hourly"
  | "per_day"
  | "per_session"
  | "per_project"
  | "retainer_monthly"

export const PRICING_MODELS: PricingModel[] = [
  "fixed",
  "hourly",
  "per_day",
  "per_session",
  "per_project",
  "retainer_monthly",
]

export interface ServiceInput {
  categoryId: string
  name: string
  slug?: string
  description?: string
  shortDescription?: string
  sacCode?: string
  gstRate?: number
  pricingModel: PricingModel
  defaultPrice: number
  defaultDurationMinutes?: number
  slaResponseTimeMins?: number
  slaResolutionTimeMins?: number
  isBookable?: boolean
  requiresPrePayment?: boolean
  tags?: string[]
  attributes?: Record<string, any>
  imageUrl?: string
  metaTitle?: string
  metaDescription?: string
  isSearchable?: boolean
  isActive?: boolean
  sortOrder?: number
}

export interface ServiceFilter {
  categoryId?: string
  pricingModel?: string
  isActive?: boolean
  search?: string
  page: number
  pageSize: number
}

// ─── CRUD ────────────────────────────────────────────────────────────────────────

export async function createService(tenantId: string, input: ServiceInput) {
  const finalSlug = input.slug || slugify(input.name)
  if (!finalSlug) throw new Error("slug is required (or name must be non-empty)")

  // Validate slug uniqueness.
  const existing = await db.msmeService.findUnique({
    where: { tenantId_slug: { tenantId, slug: finalSlug } },
    select: { id: true },
  })
  if (existing) {
    throw new Error(`Slug "${finalSlug}" already exists for this tenant`)
  }

  // Validate pricingModel.
  if (!PRICING_MODELS.includes(input.pricingModel)) {
    throw new Error(`Invalid pricingModel "${input.pricingModel}". Must be one of: ${PRICING_MODELS.join(", ")}`)
  }

  // Validate category exists.
  const category = await db.msmeProductCategory.findFirst({
    where: { id: input.categoryId, tenantId, isActive: true },
    select: { id: true },
  })
  if (!category) throw new Error(`Category ${input.categoryId} not found or inactive`)

  return db.msmeService.create({
    data: {
      tenantId,
      categoryId: input.categoryId,
      name: input.name,
      slug: finalSlug,
      description: input.description || null,
      shortDescription: input.shortDescription || null,
      sacCode: input.sacCode || null,
      gstRate: input.gstRate ?? null,
      pricingModel: input.pricingModel,
      defaultPrice: input.defaultPrice,
      defaultDurationMinutes: input.defaultDurationMinutes ?? 60,
      slaResponseTimeMins: input.slaResponseTimeMins ?? 60,
      slaResolutionTimeMins: input.slaResolutionTimeMins ?? 1440,
      isBookable: input.isBookable ?? false,
      requiresPrePayment: input.requiresPrePayment ?? false,
      tags: input.tags ? JSON.stringify(input.tags) : null,
      attributes: input.attributes ? JSON.stringify(input.attributes) : null,
      imageUrl: input.imageUrl || null,
      metaTitle: input.metaTitle || null,
      metaDescription: input.metaDescription || null,
      isSearchable: input.isSearchable ?? true,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 0,
    },
    select: {
      id: true, name: true, slug: true, pricingModel: true, defaultPrice: true,
      sacCode: true, gstRate: true, isBookable: true, isActive: true,
    },
  })
}

export async function getServices(
  tenantId: string,
  filter: ServiceFilter,
): Promise<{ services: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }

  if (filter.isActive !== undefined) where.isActive = filter.isActive
  if (filter.categoryId) where.categoryId = filter.categoryId
  if (filter.pricingModel) where.pricingModel = filter.pricingModel

  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { description: { contains: filter.search } },
      { shortDescription: { contains: filter.search } },
      { tags: { contains: filter.search } },
    ]
  }

  const [services, total] = await Promise.all([
    db.msmeService.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      select: {
        id: true, name: true, slug: true, pricingModel: true, defaultPrice: true,
        defaultDurationMinutes: true, sacCode: true, gstRate: true,
        isBookable: true, isActive: true, sortOrder: true,
        category: { select: { id: true, name: true, slug: true } },
        _count: { select: { priceLists: true } },
      },
    }),
    db.msmeService.count({ where }),
  ])

  return { services, total, page: filter.page, pageSize: filter.pageSize }
}

export async function getServiceDetail(tenantId: string, serviceId: string) {
  const service = await db.msmeService.findFirst({
    where: { id: serviceId, tenantId },
    include: {
      category: { select: { id: true, name: true, slug: true } },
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
  if (!service) return null
  return service
}

export async function updateService(
  tenantId: string,
  serviceId: string,
  patch: Partial<ServiceInput> & { isActive?: boolean },
) {
  const existing = await db.msmeService.findFirst({
    where: { id: serviceId, tenantId },
    select: { id: true, slug: true },
  })
  if (!existing) throw new Error(`Service ${serviceId} not found`)

  // Validate pricingModel if changing.
  if (patch.pricingModel && !PRICING_MODELS.includes(patch.pricingModel)) {
    throw new Error(`Invalid pricingModel "${patch.pricingModel}". Must be one of: ${PRICING_MODELS.join(", ")}`)
  }

  // If slug is changing, validate uniqueness.
  if (patch.slug && patch.slug !== existing.slug) {
    const slugConflict = await db.msmeService.findUnique({
      where: { tenantId_slug: { tenantId, slug: patch.slug } },
      select: { id: true },
    })
    if (slugConflict && slugConflict.id !== serviceId) {
      throw new Error(`Slug "${patch.slug}" already exists for this tenant`)
    }
  }

  return db.msmeService.update({
    where: { id: serviceId },
    data: {
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.slug ? { slug: patch.slug } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.shortDescription !== undefined ? { shortDescription: patch.shortDescription } : {}),
      ...(patch.sacCode !== undefined ? { sacCode: patch.sacCode } : {}),
      ...(patch.gstRate !== undefined ? { gstRate: patch.gstRate } : {}),
      ...(patch.pricingModel ? { pricingModel: patch.pricingModel } : {}),
      ...(patch.defaultPrice !== undefined ? { defaultPrice: patch.defaultPrice } : {}),
      ...(patch.defaultDurationMinutes !== undefined ? { defaultDurationMinutes: patch.defaultDurationMinutes } : {}),
      ...(patch.slaResponseTimeMins !== undefined ? { slaResponseTimeMins: patch.slaResponseTimeMins } : {}),
      ...(patch.slaResolutionTimeMins !== undefined ? { slaResolutionTimeMins: patch.slaResolutionTimeMins } : {}),
      ...(patch.isBookable !== undefined ? { isBookable: patch.isBookable } : {}),
      ...(patch.requiresPrePayment !== undefined ? { requiresPrePayment: patch.requiresPrePayment } : {}),
      ...(patch.tags ? { tags: JSON.stringify(patch.tags) } : {}),
      ...(patch.attributes ? { attributes: JSON.stringify(patch.attributes) } : {}),
      ...(patch.imageUrl !== undefined ? { imageUrl: patch.imageUrl } : {}),
      ...(patch.metaTitle !== undefined ? { metaTitle: patch.metaTitle } : {}),
      ...(patch.metaDescription !== undefined ? { metaDescription: patch.metaDescription } : {}),
      ...(patch.isSearchable !== undefined ? { isSearchable: patch.isSearchable } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
    },
  })
}

/**
 * Soft-delete a service. Refuses if the service has active MsmeServiceRequest
 * entries in last 90 days. (Phase 2 will add the MsmeServiceRequest model — for
 * Phase 1, we accept the limitation that no MsmeServiceRequest rows exist yet.)
 */
export async function deleteService(tenantId: string, serviceId: string): Promise<void> {
  // Phase 2: db.msmeServiceRequest.count({ where: { serviceId, tenantId, createdAt: { gte: since } } })
  await db.msmeService.update({
    where: { id: serviceId },
    data: { isActive: false },
  })
}
