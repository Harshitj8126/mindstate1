// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Promotion engine (SuperPOS gap #7)
// ─────────────────────────────────────────────────────────────────────────────
// Rule-based promotion application for kirana POS sales. Supports three
// promotion types — same as SuperPOS's Promotion entity + BizzAI discount
// matrix:
//
//   1. buyxgety  → "Buy X Get Y Free" — if quantity >= requiredQty, add freeQty
//                  items at zero effective price.
//   2. percent   → X% off the matching line total.
//   3. fixed     → Flat ₹ off the matching line total.
//
// A promotion can target:
//   - a specific product (by barcode)            → applies to that line only
//   - a specific category                        → applies to all lines in that category
//   - all products (no barcode + no category)    → applies to every line
//
// Active promotions are filtered by:
//   - isActive = true
//   - startDate <= now
//   - endDate IS NULL OR endDate >= now
//
// Multiple promotions can stack on the same line (e.g., a category-wide 5% off
// + a product-specific ₹10 off). They are applied sequentially in order of
// promotion creation (FIFO). A single promotion's `discountAmount` cannot
// exceed the remaining line total after prior promotions (clamped to 0).
//
// Used by:
//   - recordKiranaSale (applied BEFORE stock decrement + total computation)

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────
export type PromotionType = "buyxgety" | "percent" | "fixed"

export interface PromotionInput {
  name: string
  type: PromotionType
  productBarcode?: string | null       // specific product (optional)
  category?: string | null             // specific category (optional)
  requiredQty?: number                 // buy X (for buyxgety)
  freeQty?: number                     // get Y free (for buyxgety)
  discountPercent?: number             // % off (for percent)
  discountAmount?: number              // flat ₹ off (for fixed)
  startDate?: Date
  endDate?: Date | null
  isActive?: boolean
}

export interface PromotionRecord {
  id: string
  name: string
  type: PromotionType
  productBarcode: string | null
  category: string | null
  requiredQty: number
  freeQty: number
  discountPercent: number
  discountAmount: number
  startDate: Date
  endDate: Date | null
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

export interface CartItemForPromo {
  productId: string
  name: string
  barcode?: string | null
  category?: string | null
  quantity: number
  unitPrice: number
}

export interface AdjustedCartItem extends CartItemForPromo {
  /** Final effective unit price after promotions (≥ 0). */
  effectiveUnitPrice: number
  /** Total ₹ discount applied to this line by promotions. */
  lineDiscount: number
  /** Free units added by buyXgetY promotions (count only — priced at 0). */
  freeQty: number
  /** Original line subtotal (qty × unitPrice), pre-discount. */
  lineSubtotal: number
  /** Final line total after discounts (effectiveUnitPrice × quantity). */
  lineTotal: number
}

export interface AppliedPromotion {
  promotionId: string
  name: string
  type: PromotionType
  amountSaved: number
}

export interface ApplyPromotionsResult {
  adjustedItems: AdjustedCartItem[]
  promotionsApplied: AppliedPromotion[]
  totalSavings: number
}

// ─── applyPromotions ─────────────────────────────────────────────────────────
/**
 * Apply all active promotions for the tenant to the supplied cart items.
 *
 * Algorithm:
 *   1. Fetch all active promotions (isActive + within date window).
 *   2. Sort by createdAt ASC (FIFO stacking).
 *   3. For each promotion, find matching lines (by barcode / category / all).
 *   4. Apply the promotion discount, clamped to the remaining line total.
 *   5. Track each applied promotion + total savings.
 *
 * Returns adjusted items (with effectiveUnitPrice + lineDiscount) + a list of
 * applied promotions + total savings for order-level accounting.
 *
 * If there are no promotions OR no items, returns the items unchanged with
 * empty applied list (idempotent — safe to call on every sale).
 */
export async function applyPromotions(
  tenantId: string,
  items: CartItemForPromo[]
): Promise<ApplyPromotionsResult> {
  if (items.length === 0) {
    return { adjustedItems: [], promotionsApplied: [], totalSavings: 0 }
  }

  const now = new Date()
  const promotions = await db.promotion.findMany({
    where: {
      tenantId,
      isActive: true,
      startDate: { lte: now },
      OR: [{ endDate: null }, { endDate: { gte: now } }],
    },
    orderBy: { createdAt: "asc" },
  })

  if (promotions.length === 0) {
    return {
      adjustedItems: items.map((it) => ({
        ...it,
        effectiveUnitPrice: it.unitPrice,
        lineDiscount: 0,
        freeQty: 0,
        lineSubtotal: round2(it.unitPrice * it.quantity),
        lineTotal: round2(it.unitPrice * it.quantity),
      })),
      promotionsApplied: [],
      totalSavings: 0,
    }
  }

  // Working copy: we mutate effectiveUnitPrice + lineDiscount as we go.
  const adjusted: AdjustedCartItem[] = items.map((it) => {
    const lineSubtotal = round2(it.unitPrice * it.quantity)
    return {
      ...it,
      effectiveUnitPrice: it.unitPrice,
      lineDiscount: 0,
      freeQty: 0,
      lineSubtotal,
      lineTotal: lineSubtotal,
    }
  })

  const appliedList: AppliedPromotion[] = []
  let totalSavings = 0

  for (const promo of promotions) {
    let savedByThisPromo = 0

    for (const line of adjusted) {
      if (!promotionMatches(promo, line)) continue

      // Compute remaining discountable line total (after prior promotions).
      const currentLineTotal = round2(line.effectiveUnitPrice * line.quantity)
      if (currentLineTotal <= 0) continue // already fully discounted

      if (promo.type === "buyxgety") {
        // Buy X Get Y Free: every batch of (requiredQty) → freeQty items at zero.
        const requiredQty = Math.max(1, promo.requiredQty)
        const freeQtyPerBatch = Math.max(0, promo.freeQty)
        if (freeQtyPerBatch === 0) continue

        const batches = Math.floor(line.quantity / requiredQty)
        const totalFreeUnits = batches * freeQtyPerBatch
        if (totalFreeUnits <= 0) continue

        // Discount = free units × current effective unit price.
        const discount = round2(Math.min(
          currentLineTotal,
          totalFreeUnits * line.effectiveUnitPrice
        ))
        if (discount <= 0) continue

        line.lineDiscount = round2(line.lineDiscount + discount)
        line.freeQty += totalFreeUnits
        // Spread discount across the line: lower effective unit price.
        const newLineTotal = round2(Math.max(0, currentLineTotal - discount))
        line.effectiveUnitPrice = line.quantity > 0
          ? round2(newLineTotal / line.quantity)
          : 0
        line.lineTotal = newLineTotal
        savedByThisPromo = round2(savedByThisPromo + discount)
      } else if (promo.type === "percent") {
        const pct = Math.max(0, Math.min(100, promo.discountPercent))
        if (pct <= 0) continue
        const discount = round2(Math.min(currentLineTotal, (currentLineTotal * pct) / 100))
        if (discount <= 0) continue

        line.lineDiscount = round2(line.lineDiscount + discount)
        const newLineTotal = round2(Math.max(0, currentLineTotal - discount))
        line.effectiveUnitPrice = line.quantity > 0
          ? round2(newLineTotal / line.quantity)
          : 0
        line.lineTotal = newLineTotal
        savedByThisPromo = round2(savedByThisPromo + discount)
      } else if (promo.type === "fixed") {
        const flat = Math.max(0, promo.discountAmount)
        if (flat <= 0) continue
        const discount = round2(Math.min(currentLineTotal, flat))
        if (discount <= 0) continue

        line.lineDiscount = round2(line.lineDiscount + discount)
        const newLineTotal = round2(Math.max(0, currentLineTotal - discount))
        line.effectiveUnitPrice = line.quantity > 0
          ? round2(newLineTotal / line.quantity)
          : 0
        line.lineTotal = newLineTotal
        savedByThisPromo = round2(savedByThisPromo + discount)
      }
    }

    if (savedByThisPromo > 0) {
      appliedList.push({
        promotionId: promo.id,
        name: promo.name,
        type: promo.type as PromotionType,
        amountSaved: savedByThisPromo,
      })
      totalSavings = round2(totalSavings + savedByThisPromo)
    }
  }

  return {
    adjustedItems: adjusted,
    promotionsApplied: appliedList,
    totalSavings,
  }
}

// ─── CRUD: createPromotion ───────────────────────────────────────────────────
export async function createPromotion(
  tenantId: string,
  data: PromotionInput
): Promise<PromotionRecord> {
  validatePromotionInput(data)

  const created = await db.promotion.create({
    data: {
      tenantId,
      name: data.name.trim(),
      type: data.type,
      productBarcode: data.productBarcode ?? null,
      category: data.category ?? null,
      requiredQty: data.requiredQty ?? 1,
      freeQty: data.freeQty ?? 0,
      discountPercent: data.discountPercent ?? 0,
      discountAmount: data.discountAmount ?? 0,
      startDate: data.startDate ?? new Date(),
      endDate: data.endDate ?? null,
      isActive: data.isActive ?? true,
    },
  })
  return created as PromotionRecord
}

// ─── CRUD: getPromotions ─────────────────────────────────────────────────────
export interface GetPromotionsFilters {
  activeOnly?: boolean
  type?: PromotionType
  category?: string
  productBarcode?: string
  limit?: number
}

export async function getPromotions(
  tenantId: string,
  filters: GetPromotionsFilters = {}
): Promise<PromotionRecord[]> {
  const now = new Date()
  const where: {
    tenantId: string
    isActive?: boolean
    startDate?: { lte: Date }
    OR?: Array<{ endDate: null | { gte: Date } }>
    type?: PromotionType
    category?: string
    productBarcode?: string
  } = { tenantId }
  if (filters.activeOnly) {
    where.isActive = true
    where.startDate = { lte: now }
    where.OR = [{ endDate: null }, { endDate: { gte: now } }]
  }
  if (filters.type) where.type = filters.type
  if (filters.category) where.category = filters.category
  if (filters.productBarcode) where.productBarcode = filters.productBarcode

  const limit = Math.min(500, Math.max(1, filters.limit ?? 100))
  const rows = await db.promotion.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
  })
  return rows as PromotionRecord[]
}

// ─── CRUD: updatePromotion ───────────────────────────────────────────────────
export interface PromotionPatch {
  name?: string
  type?: PromotionType
  productBarcode?: string | null
  category?: string | null
  requiredQty?: number
  freeQty?: number
  discountPercent?: number
  discountAmount?: number
  startDate?: Date
  endDate?: Date | null
  isActive?: boolean
}

export async function updatePromotion(
  tenantId: string,
  id: string,
  patch: PromotionPatch
): Promise<PromotionRecord> {
  // Fetch + verify ownership before patching.
  const existing = await db.promotion.findFirst({
    where: { id, tenantId },
  })
  if (!existing) {
    throw new Error(`Promotion ${id} not found for tenant`)
  }

  // Validate the patch if it changes structural fields.
  validatePromotionInput({
    name: patch.name ?? existing.name,
    type: (patch.type ?? existing.type) as PromotionType,
    requiredQty: patch.requiredQty ?? existing.requiredQty,
    freeQty: patch.freeQty ?? existing.freeQty,
    discountPercent: patch.discountPercent ?? existing.discountPercent,
    discountAmount: patch.discountAmount ?? existing.discountAmount,
  })

  const updated = await db.promotion.update({
    where: { id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.type !== undefined ? { type: patch.type } : {}),
      ...(patch.productBarcode !== undefined ? { productBarcode: patch.productBarcode } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.requiredQty !== undefined ? { requiredQty: patch.requiredQty } : {}),
      ...(patch.freeQty !== undefined ? { freeQty: patch.freeQty } : {}),
      ...(patch.discountPercent !== undefined ? { discountPercent: patch.discountPercent } : {}),
      ...(patch.discountAmount !== undefined ? { discountAmount: patch.discountAmount } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
    },
  })
  return updated as PromotionRecord
}

// ─── CRUD: deletePromotion ───────────────────────────────────────────────────
export async function deletePromotion(
  tenantId: string,
  id: string
): Promise<{ deleted: boolean }> {
  const existing = await db.promotion.findFirst({
    where: { id, tenantId },
    select: { id: true },
  })
  if (!existing) {
    return { deleted: false }
  }
  await db.promotion.delete({ where: { id } })
  return { deleted: true }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function promotionMatches(
  promo: { productBarcode: string | null; category: string | null },
  line: { barcode?: string | null; category?: string | null }
): boolean {
  // Specific product match takes precedence.
  if (promo.productBarcode) {
    return !!line.barcode && line.barcode === promo.productBarcode
  }
  // Specific category match.
  if (promo.category) {
    return !!line.category && line.category.toLowerCase() === promo.category.toLowerCase()
  }
  // No filter = applies to all products.
  return true
}

function validatePromotionInput(data: PromotionInput): void {
  if (!data.name || data.name.trim().length === 0) {
    throw new Error("Promotion name is required")
  }
  if (!["buyxgety", "percent", "fixed"].includes(data.type)) {
    throw new Error(`Invalid promotion type: ${data.type}`)
  }
  if (data.type === "buyxgety") {
    if ((data.requiredQty ?? 1) < 1) {
      throw new Error("buyxgety: requiredQty must be >= 1")
    }
    if ((data.freeQty ?? 0) < 0) {
      throw new Error("buyxgety: freeQty must be >= 0")
    }
  }
  if (data.type === "percent") {
    const pct = data.discountPercent ?? 0
    if (pct < 0 || pct > 100) {
      throw new Error("percent: discountPercent must be 0-100")
    }
  }
  if (data.type === "fixed") {
    if ((data.discountAmount ?? 0) < 0) {
      throw new Error("fixed: discountAmount must be >= 0")
    }
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
