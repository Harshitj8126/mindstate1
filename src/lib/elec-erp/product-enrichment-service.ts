// product-enrichment-service.ts — Enrich ElecProduct catalog with specs + barcode lookup.
//
// Electronics ERP Phase 1.
//
// Three responsibilities:
//   1. enrichProduct — fills in the Phase 1 enrichment columns on ElecProduct
//      (specsJson, hsnCode, gstRate, mrp, barcode, brandCode, subCategory,
//      energyRating, batchNo, bisCertNo, bisCertExpiry) when missing.
//   2. getProductByBarcode — lookup by EAN/UPC barcode (matches the kirana
//      barcode helper for product identification at POS).
//   3. getProductsWithSpecs — paginated list with parsed specs JSON for the
//      catalog UI.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProductEnrichmentInput {
  productId?: string // if provided, update existing; else create new
  name?: string
  brand?: string
  model?: string
  category?: string
  subCategory?: string
  description?: string
  price?: number
  mrp?: number
  costPrice?: number
  stockQuantity?: number
  reorderLevel?: number
  isAvailable?: boolean
  warrantyMonths?: number
  specs?: Record<string, any>
  specsJson?: string
  hsnCode?: string
  gstRate?: number
  barcode?: string
  brandCode?: string
  energyRating?: number
  batchNo?: string
  supplierId?: string
  imageUrls?: string[]
  metaTitle?: string
  metaDescription?: string
  extendedWarrantyOptionJson?: string
  bisCertNo?: string
  bisCertExpiry?: Date
  isReturnable?: boolean
  returnWindowDays?: number
  isActive?: boolean
}

export interface ProductListFilter {
  categoryId?: string
  category?: string
  brand?: string
  search?: string
  energyRating?: number
  isAvailable?: boolean
  isActive?: boolean
  page: number
  pageSize: number
}

// ─── enrichProduct ─────────────────────────────────────────────────────────────

export async function enrichProduct(
  tenantId: string,
  input: ProductEnrichmentInput,
) {
  // If productId is provided → update. Otherwise → create.
  if (input.productId) {
    const existing = await db.elecProduct.findFirst({
      where: { id: input.productId, tenantId },
      select: { id: true, name: true, brand: true },
    })
    if (!existing) throw new Error(`Product ${input.productId} not found`)

    const patch: any = {}
    if (input.name !== undefined) patch.name = input.name
    if (input.brand !== undefined) patch.brand = input.brand
    if (input.model !== undefined) patch.model = input.model
    if (input.category !== undefined) patch.category = input.category
    if (input.subCategory !== undefined) patch.subCategory = input.subCategory
    if (input.description !== undefined) patch.description = input.description
    if (input.price !== undefined) patch.price = input.price
    if (input.mrp !== undefined) patch.mrp = input.mrp
    if (input.costPrice !== undefined) patch.costPrice = input.costPrice
    if (input.stockQuantity !== undefined) patch.stockQuantity = input.stockQuantity
    if (input.reorderLevel !== undefined) patch.reorderLevel = input.reorderLevel
    if (input.isAvailable !== undefined) patch.isAvailable = input.isAvailable
    if (input.warrantyMonths !== undefined) patch.warrantyMonths = input.warrantyMonths
    if (input.specs !== undefined) patch.specsJson = JSON.stringify(input.specs)
    if (input.specsJson !== undefined) patch.specsJson = input.specsJson
    if (input.hsnCode !== undefined) patch.hsnCode = input.hsnCode
    if (input.gstRate !== undefined) patch.gstRate = input.gstRate
    if (input.barcode !== undefined) patch.barcode = input.barcode
    if (input.brandCode !== undefined) patch.brandCode = input.brandCode
    if (input.energyRating !== undefined) patch.energyRating = input.energyRating
    if (input.batchNo !== undefined) patch.batchNo = input.batchNo
    if (input.supplierId !== undefined) patch.supplierId = input.supplierId
    if (input.imageUrls !== undefined) patch.imageUrls = JSON.stringify(input.imageUrls)
    if (input.metaTitle !== undefined) patch.metaTitle = input.metaTitle
    if (input.metaDescription !== undefined) patch.metaDescription = input.metaDescription
    if (input.extendedWarrantyOptionJson !== undefined) {
      patch.extendedWarrantyOptionJson = input.extendedWarrantyOptionJson
    }
    if (input.bisCertNo !== undefined) patch.bisCertNo = input.bisCertNo
    if (input.bisCertExpiry !== undefined) patch.bisCertExpiry = input.bisCertExpiry
    if (input.isReturnable !== undefined) patch.isReturnable = input.isReturnable
    if (input.returnWindowDays !== undefined) patch.returnWindowDays = input.returnWindowDays
    if (input.isActive !== undefined) patch.isActive = input.isActive

    return db.elecProduct.update({
      where: { id: input.productId },
      data: patch,
    })
  }

  // Validate required fields for create.
  if (!input.name || !input.brand) {
    throw new Error("name and brand are required to create a product")
  }
  if (input.price === undefined) {
    throw new Error("price is required to create a product")
  }

  return db.elecProduct.create({
    data: {
      tenantId,
      name: input.name,
      brand: input.brand,
      model: input.model ?? null,
      category: input.category || "General",
      description: input.description ?? null,
      price: input.price,
      mrp: input.mrp ?? null,
      costPrice: input.costPrice ?? null,
      stockQuantity: input.stockQuantity ?? 0,
      reorderLevel: input.reorderLevel ?? 5,
      isAvailable: input.isAvailable ?? true,
      warrantyMonths: input.warrantyMonths ?? 12,
      specs: null,
      specsJson: input.specs ? JSON.stringify(input.specs) : (input.specsJson ?? null),
      hsnCode: input.hsnCode ?? null,
      gstRate: input.gstRate ?? 18,
      barcode: input.barcode ?? null,
      brandCode: input.brandCode ?? null,
      subCategory: input.subCategory ?? null,
      energyRating: input.energyRating ?? null,
      batchNo: input.batchNo ?? null,
      supplierId: input.supplierId ?? null,
      imageUrls: input.imageUrls ? JSON.stringify(input.imageUrls) : null,
      metaTitle: input.metaTitle ?? null,
      metaDescription: input.metaDescription ?? null,
      extendedWarrantyOptionJson: input.extendedWarrantyOptionJson ?? null,
      bisCertNo: input.bisCertNo ?? null,
      bisCertExpiry: input.bisCertExpiry ?? null,
      isReturnable: input.isReturnable ?? true,
      returnWindowDays: input.returnWindowDays ?? 7,
      isActive: input.isActive ?? true,
    },
  })
}

// ─── getProductByBarcode ──────────────────────────────────────────────────────

export async function getProductByBarcode(tenantId: string, barcode: string) {
  if (!barcode) return null
  // EAN-13 / UPC-A / store-specific SKU — we just substring-match the barcode column.
  return db.elecProduct.findFirst({
    where: { tenantId, barcode },
    select: {
      id: true, name: true, brand: true, model: true, category: true,
      price: true, mrp: true, costPrice: true, stockQuantity: true,
      reorderLevel: true, isAvailable: true, warrantyMonths: true,
      specsJson: true, hsnCode: true, gstRate: true, barcode: true,
      energyRating: true, batchNo: true, recallAlert: true,
    },
  })
}

// ─── getProductsWithSpecs ─────────────────────────────────────────────────────

export async function getProductsWithSpecs(
  tenantId: string,
  filter: ProductListFilter,
): Promise<{
  products: Array<Record<string, any> & { specs: Record<string, any> | null }>
  total: number
  page: number
  pageSize: number
}> {
  const where: any = { tenantId }
  if (filter.category) where.category = filter.category
  if (filter.brand) where.brand = { contains: filter.brand }
  if (filter.energyRating !== undefined) where.energyRating = filter.energyRating
  if (filter.isAvailable !== undefined) where.isAvailable = filter.isAvailable
  if (filter.isActive !== undefined) where.isActive = filter.isActive
  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { brand: { contains: filter.search } },
      { model: { contains: filter.search } },
      { subCategory: { contains: filter.search } },
      { barcode: { contains: filter.search } },
      { specsJson: { contains: filter.search } },
    ]
  }

  const [rows, total] = await Promise.all([
    db.elecProduct.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      select: {
        id: true, name: true, brand: true, model: true, category: true,
        subCategory: true, description: true, price: true, mrp: true,
        costPrice: true, stockQuantity: true, reorderLevel: true,
        isAvailable: true, warrantyMonths: true, specsJson: true,
        hsnCode: true, gstRate: true, barcode: true, brandCode: true,
        energyRating: true, batchNo: true, imageUrls: true,
        isReturnable: true, returnWindowDays: true, isActive: true,
        recallAlert: true, bisCertNo: true, bisCertExpiry: true,
        metaTitle: true, metaDescription: true,
      },
    }),
    db.elecProduct.count({ where }),
  ])

  const products = rows.map((p) => {
    const specs = parseSpecs(p.specsJson)
    const imageUrls = parseStrList(p.imageUrls)
    return {
      ...p,
      specs,
      imageUrls,
    }
  })

  return { products, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseSpecs(raw: string | null): Record<string, any> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed === "object" && parsed !== null) return parsed
    return null
  } catch {
    return null
  }
}

function parseStrList(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string")
    return []
  } catch {
    return []
  }
}
