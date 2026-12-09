// price-list-service.ts — MSME customer-segment-based pricing.
//
// MSME ERP Phase 1.
//
// A trader has 4+ prices for the same SKU:
//   - Retail (default MRP)
//   - Wholesale (10% below MRP)
//   - Distributor (12% below MRP)
//   - Festival special (flat ₹500 off)
//
// Each price list:
//   - Polymorphic — links to either MsmeProduct or MsmeService
//   - Customer segment: retail|wholesale|distributor|b2b_reseller|govt_institution|walker_in|festival
//   - Effective date range (effectiveFrom until effectiveUntil)
//   - 3 discount types: percentage | flat_amount | override_price
//   - Min order qty (e.g. wholesale price valid only for qty ≥ 10)

import { db } from "../db"

export type DiscountType = "percentage" | "flat_amount" | "override_price"

export const DISCOUNT_TYPES: DiscountType[] = [
  "percentage",
  "flat_amount",
  "override_price",
]

export const CUSTOMER_SEGMENTS = [
  "retail",
  "wholesale",
  "distributor",
  "b2b_reseller",
  "govt_institution",
  "walker_in",
  "festival",
] as const

export interface PriceListInput {
  productId?: string
  serviceId?: string
  name: string
  customerSegment: string
  effectiveFrom: Date
  effectiveUntil?: Date
  discountType: DiscountType
  discountValue: number
  minOrderQty?: number
  isActive?: boolean
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

/**
 * Compute the final computed price for a price list, based on the discount
 * type + base price (from product.salePrice or service.defaultPrice).
 */
function computePrice(
  discountType: DiscountType,
  discountValue: number,
  basePrice: number,
): number {
  switch (discountType) {
    case "percentage":
      return basePrice * (1 - discountValue / 100)
    case "flat_amount":
      return basePrice - discountValue
    case "override_price":
      return discountValue
    default:
      return basePrice
  }
}

async function getBasePrice(
  tenantId: string,
  productId?: string,
  serviceId?: string,
): Promise<number> {
  if (productId) {
    const product = await db.msmeProduct.findFirst({
      where: { id: productId, tenantId },
      select: { salePrice: true },
    })
    if (!product) throw new Error(`Product ${productId} not found`)
    return product.salePrice
  }
  if (serviceId) {
    const service = await db.msmeService.findFirst({
      where: { id: serviceId, tenantId },
      select: { defaultPrice: true },
    })
    if (!service) throw new Error(`Service ${serviceId} not found`)
    return service.defaultPrice
  }
  throw new Error("Either productId or serviceId is required")
}

// ─── CRUD ────────────────────────────────────────────────────────────────────────

export async function createPriceList(tenantId: string, input: PriceListInput) {
  // Validate exactly one of productId / serviceId is set.
  if ((input.productId && input.serviceId) || (!input.productId && !input.serviceId)) {
    throw new Error("Exactly one of productId / serviceId is required")
  }

  // Validate discountType.
  if (!DISCOUNT_TYPES.includes(input.discountType)) {
    throw new Error(`Invalid discountType "${input.discountType}". Must be one of: ${DISCOUNT_TYPES.join(", ")}`)
  }

  // Validate customerSegment.
  if (!CUSTOMER_SEGMENTS.includes(input.customerSegment as any)) {
    throw new Error(`Invalid customerSegment "${input.customerSegment}". Must be one of: ${CUSTOMER_SEGMENTS.join(", ")}`)
  }

  const basePrice = await getBasePrice(tenantId, input.productId, input.serviceId)
  const computedPrice = computePrice(input.discountType, input.discountValue, basePrice)

  return db.msmePriceList.create({
    data: {
      tenantId,
      productId: input.productId || null,
      serviceId: input.serviceId || null,
      name: input.name,
      customerSegment: input.customerSegment,
      effectiveFrom: input.effectiveFrom,
      effectiveUntil: input.effectiveUntil || null,
      discountType: input.discountType,
      discountValue: input.discountValue,
      minOrderQty: input.minOrderQty ?? 0,
      computedPrice,
      isActive: input.isActive ?? true,
    },
  })
}

export async function getPriceLists(
  tenantId: string,
  filter: {
    productId?: string
    serviceId?: string
    customerSegment?: string
    isActive?: boolean
  },
) {
  const where: any = { tenantId }
  if (filter.productId) where.productId = filter.productId
  if (filter.serviceId) where.serviceId = filter.serviceId
  if (filter.customerSegment) where.customerSegment = filter.customerSegment
  if (filter.isActive !== undefined) where.isActive = filter.isActive

  return db.msmePriceList.findMany({
    where,
    orderBy: { effectiveFrom: "desc" },
    select: {
      id: true, name: true, customerSegment: true, discountType: true,
      discountValue: true, computedPrice: true, minOrderQty: true,
      effectiveFrom: true, effectiveUntil: true, isActive: true,
      product: { select: { id: true, name: true, salePrice: true } },
      service: { select: { id: true, name: true, defaultPrice: true } },
    },
  })
}

/**
 * Get the active computed price for a (product or service, customerSegment, qty, date).
 *
 * Filters by:
 *   - effectiveFrom <= date < effectiveUntil (or effectiveUntil is null = open-ended)
 *   - minOrderQty <= qty
 *   - isActive = true
 *
 * If multiple price lists match, picks the one with the LOWEST computedPrice.
 * Falls back to product.salePrice / service.defaultPrice if no price list matches.
 */
export async function getActivePriceFor(
  tenantId: string,
  input: { productId?: string; serviceId?: string; customerSegment: string; qty: number; date?: Date },
): Promise<{ price: number; source: "price_list" | "base"; priceListId?: string; priceListName?: string }> {
  const date = input.date || new Date()

  const where: any = {
    tenantId,
    customerSegment: input.customerSegment,
    isActive: true,
    effectiveFrom: { lte: date },
    OR: [
      { effectiveUntil: null },
      { effectiveUntil: { gt: date } },
    ],
    minOrderQty: { lte: input.qty },
  }
  if (input.productId) where.productId = input.productId
  if (input.serviceId) where.serviceId = input.serviceId

  const candidates = await db.msmePriceList.findMany({
    where,
    orderBy: { computedPrice: "asc" },
    select: {
      id: true, name: true, computedPrice: true,
    },
    take: 1,
  })

  if (candidates.length > 0) {
    return {
      price: candidates[0].computedPrice,
      source: "price_list",
      priceListId: candidates[0].id,
      priceListName: candidates[0].name,
    }
  }

  // Fall back to base price.
  const basePrice = await getBasePrice(tenantId, input.productId, input.serviceId)
  return { price: basePrice, source: "base" }
}

export async function updatePriceList(
  tenantId: string,
  priceListId: string,
  patch: Partial<PriceListInput> & { isActive?: boolean },
) {
  const existing = await db.msmePriceList.findFirst({
    where: { id: priceListId, tenantId },
    select: { id: true, productId: true, serviceId: true, discountType: true, discountValue: true },
  })
  if (!existing) throw new Error(`Price list ${priceListId} not found`)

  // If discountType / discountValue changes OR the underlying product/service base
  // price changes (rare — handled separately), recompute computedPrice.
  const newDiscountType = patch.discountType || existing.discountType
  const newDiscountValue = patch.discountValue ?? existing.discountValue
  const basePrice = await getBasePrice(tenantId, existing.productId || undefined, existing.serviceId || undefined)
  const computedPrice = computePrice(newDiscountType, newDiscountValue, basePrice)

  return db.msmePriceList.update({
    where: { id: priceListId },
    data: {
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.customerSegment ? { customerSegment: patch.customerSegment } : {}),
      ...(patch.effectiveFrom ? { effectiveFrom: patch.effectiveFrom } : {}),
      ...(patch.effectiveUntil !== undefined ? { effectiveUntil: patch.effectiveUntil } : {}),
      ...(patch.discountType ? { discountType: patch.discountType } : {}),
      ...(patch.discountValue !== undefined ? { discountValue: patch.discountValue } : {}),
      ...(patch.minOrderQty !== undefined ? { minOrderQty: patch.minOrderQty } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      computedPrice, // always recompute
    },
  })
}

/**
 * Expire a price list immediately (set effectiveUntil = now).
 */
export async function expirePriceList(tenantId: string, priceListId: string): Promise<void> {
  await db.msmePriceList.updateMany({
    where: { id: priceListId, tenantId },
    data: { effectiveUntil: new Date() },
  })
}
