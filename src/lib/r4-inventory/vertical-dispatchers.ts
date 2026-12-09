// src/lib/r4-inventory/vertical-dispatchers.ts
//
// R4 Inventory Manager — Phase 1A: Per-Vertical Inventory Dispatchers.
//
// R4 uses its OWN per-vertical dispatchers (separate from the existing
// ai-employee/vertical-dispatchers.ts which has bugs + lacks the fields R4
// needs — see Step 9 of the Phase 1A prompt for the bug-fix list).
//
// Each dispatcher returns a normalized Fact (StockFact, ExpiryFact,
// SlowMovingFact, OverstockFact) that is vertical-agnostic — R4's detectors
// + context builder work with the normalized Fact, not the per-vertical
// Prisma model directly. This avoids duplicating per-vertical logic in every
// detector.
//
// Supported verticals:
//   - retail (kirana)     → InventoryItem + Supplier + StockMovement
//   - restaurant          → RestInventory + RestVendor
//   - salon               → SalonProduct (free-text supplier)
//   - medical_store       → MedDrug + MedBatch + MedSupplier
//   - electronics         → ElecProduct + Supplier
//   - msme                → MsmeProduct → JOIN InventoryItem + Supplier
//   - services            → InventoryItem (if the owner has spare-parts inventory)
//   - coaching/travel/agency/real_estate → return [] (no inventory)

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type R4ProductType =
  | "inventory_item"
  | "rest_inventory"
  | "salon_product"
  | "med_drug"
  | "elec_product"
  | "msme_product"

export interface StockFact {
  productId: string
  productType: R4ProductType
  productName: string
  quantity: number                  // net stock (quantity - reservedStock)
  reorderLevel: number              // per-vertical field
  lowStockThreshold: number          // per-vertical field (may equal reorderLevel)
  expiryDate: Date | null
  lastSoldAt: Date | null
  batchNumber: string | null         // for MedDrug (per-batch) — soonest-expiring batch
  unitCost: number | null            // costPrice / unitCost / cost (per-vertical)
  unitPrice: number                  // sell price
  supplierId: string | null
  supplierName: string | null
  branchId: string | null            // for restaurant only
  category: string | null
  isLow: boolean                     // quantity <= lowStockThreshold
  isCritical: boolean                 // quantity <= lowStockThreshold * 0.5
  daysToOut: number | null           // null if no sales velocity (no historical data)
}

export interface ExpiryFact {
  productId: string
  productType: R4ProductType
  productName: string
  expiryDate: Date
  daysToExpiry: number
  quantity: number
  batchNumber: string | null
  unitCost: number | null
  unitPrice: number
  supplierId: string | null
  supplierName: string | null
  branchId: string | null
  category: string | null
}

export interface SlowMovingFact {
  productId: string
  productType: R4ProductType
  productName: string
  quantity: number
  unitCost: number | null
  unitPrice: number
  lastSoldAt: Date | null
  daysSinceLastSale: number         // 60+ for slow-moving; null → "never sold"
  category: string | null
  supplierId: string | null
  supplierName: string | null
}

export interface OverstockFact {
  productId: string
  productType: R4ProductType
  productName: string
  quantity: number
  reorderLevel: number
  overstockMultiple: number         // quantity / reorderLevel (e.g., 4.0 = 4× reorderLevel)
  unitCost: number | null
  unitPrice: number
  totalValue: number                // quantity × unitCost (the stuck capital)
  lastSoldAt: Date | null
  daysSinceLastSale: number
  category: string | null
  supplierId: string | null
  supplierName: string | null
}

// ─── Constants ───────────────────────────────────────────────────────────────

const NO_INVENTORY_VERTICALS = new Set(["coaching", "travel", "agency", "real_estate"])

// ─── 2.1 getStockLevels ───────────────────────────────────────────────────────

export async function getStockLevels(
  tenantId: string,
  businessType: string,
): Promise<StockFact[]> {
  if (NO_INVENTORY_VERTICALS.has(businessType)) return []

  try {
    switch (businessType) {
      case "retail":
      case "services":
        return await getStockLevelsRetail(tenantId)
      case "restaurant":
        return await getStockLevelsRestaurant(tenantId)
      case "salon":
        return await getStockLevelsSalon(tenantId)
      case "medical_store":
        return await getStockLevelsMedical(tenantId)
      case "electronics":
        return await getStockLevelsElectronics(tenantId)
      case "msme":
        return await getStockLevelsMsme(tenantId)
      default:
        return []
    }
  } catch (err: any) {
    console.error(`[r4-vertical-dispatchers] getStockLevels failed for ${businessType}:`, err?.message || err)
    return []
  }
}

// ─── retail / services (InventoryItem + Supplier + StockMovement) ───────────

async function getStockLevelsRetail(tenantId: string): Promise<StockFact[]> {
  const items = await db.inventoryItem.findMany({
    where: { tenantId, isAvailable: true, isActive: true },
    select: {
      id: true, name: true, quantityInStock: true, reservedStock: true,
      reorderLevel: true, lowStockThreshold: true, expiryDate: true,
      costPrice: true, unitPrice: true, supplierId: true, category: true,
    },
    take: 500,
  }).catch(() => [])

  // Look up supplier names in one query
  const supplierIds = Array.from(new Set(items.map((i) => i.supplierId).filter(Boolean) as string[]))
  const suppliers = supplierIds.length > 0
    ? await db.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, businessName: true },
      }).catch(() => [])
    : []
  const supplierMap = new Map(suppliers.map((s) => [s.id, s.businessName]))

  // Look up lastSoldAt per product (latest POS_SALE StockMovement)
  // We do this in a single query per product to avoid N+1
  const facts: StockFact[] = []
  for (const item of items) {
    const netStock = (item.quantityInStock || 0) - (item.reservedStock || 0)
    const lastSale = await db.stockMovement.findFirst({
      where: { tenantId, productId: item.id, type: "POS_SALE" },
      select: { createdAt: true },
      orderBy: { createdAt: "desc" },
    }).catch(() => null)

    // Compute daysToOut from last 30 days of sales
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const last30DaysSales = await db.stockMovement.aggregate({
      where: { tenantId, productId: item.id, type: "POS_SALE", createdAt: { gte: thirtyDaysAgo } },
      _sum: { quantityChange: true },
    }).catch(() => ({ _sum: { quantityChange: 0 } }))

    const unitsSold30d = Math.abs(last30DaysSales._sum?.quantityChange || 0)
    const velocityPerDay = unitsSold30d / 30
    const daysToOut = velocityPerDay > 0 ? netStock / velocityPerDay : null

    facts.push({
      productId: item.id,
      productType: "inventory_item",
      productName: item.name,
      quantity: netStock,
      reorderLevel: item.reorderLevel || 10,
      lowStockThreshold: item.lowStockThreshold || 5,
      expiryDate: item.expiryDate,
      lastSoldAt: lastSale?.createdAt || null,
      batchNumber: null,
      unitCost: item.costPrice,
      unitPrice: item.unitPrice || 0,
      supplierId: item.supplierId,
      supplierName: item.supplierId ? supplierMap.get(item.supplierId) || null : null,
      branchId: null,
      category: item.category,
      isLow: netStock <= (item.lowStockThreshold || 5),
      isCritical: netStock <= (item.lowStockThreshold || 5) * 0.5,
      daysToOut,
    })
  }
  return facts
}

// ─── restaurant (RestInventory + RestVendor) ──────────────────────────────────

async function getStockLevelsRestaurant(tenantId: string): Promise<StockFact[]> {
  const items = await db.restInventory.findMany({
    where: { tenantId },
    select: {
      id: true, name: true, currentStock: true, reorderPoint: true, reorderQty: true,
      expiryDate: true, batchNumber: true, unitCost: true, vendorId: true,
      branchId: true, category: true,
    },
    take: 500,
  }).catch(() => [])

  const vendorIds = Array.from(new Set(items.map((i) => i.vendorId).filter(Boolean) as string[]))
  const vendors = vendorIds.length > 0
    ? await (db as any).restVendor?.findMany({
        where: { id: { in: vendorIds } },
        select: { id: true, name: true },
      }).catch(() => [])
    : []
  const vendorMap = new Map((vendors as any[]).map((v) => [v.id, v.name || v.businessName || null]))

  const facts: StockFact[] = []
  for (const item of items) {
    // Restaurant uses OrderEvent items JSON for sales velocity (no StockMovement)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const recentOrders = await db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: thirtyDaysAgo }, status: { not: "cancelled" } },
      select: { items: true, createdAt: true },
      take: 200,
    }).catch(() => [])

    let unitsSold30d = 0
    let lastSoldAt: Date | null = null
    for (const order of recentOrders) {
      try {
        const itemsJson = JSON.parse(order.items || "[]")
        for (const it of itemsJson) {
          if ((it.name || it.productName) === item.name) {
            unitsSold30d += Math.abs(it.quantity || it.qty || 1)
            if (!lastSoldAt || order.createdAt > lastSoldAt) lastSoldAt = order.createdAt
          }
        }
      } catch {}
    }

    const velocityPerDay = unitsSold30d / 30
    const daysToOut = velocityPerDay > 0 ? item.currentStock / velocityPerDay : null

    facts.push({
      productId: item.id,
      productType: "rest_inventory",
      productName: item.name,
      quantity: item.currentStock,
      reorderLevel: item.reorderPoint || 5,
      lowStockThreshold: item.reorderPoint || 5,
      expiryDate: item.expiryDate,
      lastSoldAt,
      batchNumber: item.batchNumber,
      unitCost: item.unitCost,
      unitPrice: item.unitCost || 0, // restaurant inventory doesn't have a sell price per item
      supplierId: item.vendorId,
      supplierName: item.vendorId ? vendorMap.get(item.vendorId) : null,
      branchId: item.branchId,
      category: item.category,
      isLow: item.currentStock <= (item.reorderPoint || 5),
      isCritical: item.currentStock <= (item.reorderPoint || 5) * 0.5,
      daysToOut,
    })
  }
  return facts
}

// ─── salon (SalonProduct — free-text supplier) ──────────────────────────────

async function getStockLevelsSalon(tenantId: string): Promise<StockFact[]> {
  const items = await db.salonProduct.findMany({
    where: { tenantId, isActive: true },
    select: {
      id: true, name: true, quantity: true, lowStockThreshold: true, reorderQty: true,
      expiryDate: true, batchNumber: true, lastSoldAt: true,
      costPrice: true, sellPrice: true, supplier: true, category: true,
    },
    take: 500,
  }).catch(() => [])

  const facts: StockFact[] = []
  for (const item of items) {
    // Compute daysToOut from SalonStockMovement (last 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const movements = await (db as any).salonStockMovement?.findMany({
      where: {
        tenantId, productId: item.id,
        type: { in: ["pos_sale", "service_deduct"] },
        createdAt: { gte: thirtyDaysAgo },
      },
      select: { quantity: true },
    }).catch(() => [])
    const unitsSold30d = ((movements as any[]) || []).reduce((sum, m) => sum + Math.abs(m.quantity || 0), 0)
    const velocityPerDay = unitsSold30d / 30
    const daysToOut = velocityPerDay > 0 ? item.quantity / velocityPerDay : null

    facts.push({
      productId: item.id,
      productType: "salon_product",
      productName: item.name,
      quantity: item.quantity,
      reorderLevel: item.lowStockThreshold || 5,
      lowStockThreshold: item.lowStockThreshold || 5,
      expiryDate: item.expiryDate,
      lastSoldAt: item.lastSoldAt,
      batchNumber: item.batchNumber,
      unitCost: item.costPrice,
      unitPrice: item.sellPrice || 0,
      supplierId: null, // salon has no supplier FK
      supplierName: item.supplier, // free-text
      branchId: null,
      category: item.category,
      isLow: item.quantity <= (item.lowStockThreshold || 5),
      isCritical: item.quantity <= (item.lowStockThreshold || 5) * 0.5,
      daysToOut,
    })
  }
  return facts
}

// ─── medical_store (MedDrug + MedBatch + MedSupplier — FEFO picking) ─────────

async function getStockLevelsMedical(tenantId: string): Promise<StockFact[]> {
  const drugs = await db.medDrug.findMany({
    where: { tenantId, isAvailable: true },
    select: {
      id: true, name: true, stockQuantity: true, reorderLevel: true, reorderPoint: true,
      maxStockLevel: true, expiryDate: true, batchNumber: true, manufacturingDate: true,
      ptr: true, mrp: true, price: true, scheduleC: true, dpcoScheduled: true,
      ceilingPrice: true, category: true,
    },
    take: 500,
  }).catch(() => [])

  const facts: StockFact[] = []
  for (const drug of drugs) {
    // Find the soonest-expiring batch (FEFO) — query MedBatch
    const soonestBatch = await (db as any).medBatch?.findFirst({
      where: { tenantId, drugId: drug.id, expiryDate: { not: null } },
      orderBy: { expiryDate: "asc" },
      select: { id: true, batchNumber: true, expiryDate: true, quantity: true, supplierId: true },
    }).catch(() => null)

    // Look up the supplier for the soonest batch
    let supplierId: string | null = soonestBatch?.supplierId || null
    let supplierName: string | null = null
    if (supplierId) {
      const supplier = await (db as any).medSupplier?.findUnique({
        where: { id: supplierId },
        select: { businessName: true, drugLicenseNumber: true, status: true },
      }).catch(() => null)
      supplierName = supplier?.businessName || null
    }

    // Compute daysToOut from MedBatch consumption (last 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const recentBatches = await (db as any).medBatch?.findMany({
      where: { tenantId, drugId: drug.id, createdAt: { gte: thirtyDaysAgo } },
      select: { quantity: true, currentQuantity: true },
    }).catch(() => [])
    let unitsSold30d = 0
    for (const b of (recentBatches as any[]) || []) {
      // consumption = initial quantity - current quantity
      const consumed = (b.quantity || 0) - (b.currentQuantity || b.quantity || 0)
      if (consumed > 0) unitsSold30d += consumed
    }
    const velocityPerDay = unitsSold30d / 30
    const daysToOut = velocityPerDay > 0 ? drug.stockQuantity / velocityPerDay : null

    facts.push({
      productId: drug.id,
      productType: "med_drug",
      productName: drug.name,
      quantity: drug.stockQuantity,
      reorderLevel: drug.reorderPoint || drug.reorderLevel || 10, // hard trigger (reorderPoint) preferred
      lowStockThreshold: drug.reorderLevel || 10, // soft alert
      expiryDate: soonestBatch?.expiryDate || drug.expiryDate,
      lastSoldAt: null, // pharmacy doesn't track lastSoldAt directly — use batch consumption
      batchNumber: soonestBatch?.batchNumber || drug.batchNumber,
      unitCost: drug.ptr || drug.mrp, // Price to Retailer is the cost
      unitPrice: drug.mrp || drug.price,
      supplierId,
      supplierName,
      branchId: null,
      category: drug.category,
      isLow: drug.stockQuantity <= (drug.reorderPoint || drug.reorderLevel || 10),
      isCritical: drug.stockQuantity <= (drug.reorderPoint || drug.reorderLevel || 10) * 0.5,
      daysToOut,
    })
  }
  return facts
}

// ─── electronics (ElecProduct + Supplier) ────────────────────────────────────

async function getStockLevelsElectronics(tenantId: string): Promise<StockFact[]> {
  const items = await (db as any).elecProduct?.findMany({
    where: { tenantId, isAvailable: true, isActive: true },
    select: {
      id: true, name: true, brand: true, stockQuantity: true, reorderLevel: true,
      reservedStock: true, costPrice: true, price: true, mrp: true, supplierId: true,
      recallAlert: true, bisCertExpiry: true, category: true,
    },
    take: 500,
  }).catch(() => [])

  const supplierIds = Array.from(new Set((items as any[]).map((i) => i.supplierId).filter(Boolean) as string[]))
  const suppliers = supplierIds.length > 0
    ? await db.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, businessName: true },
      }).catch(() => [])
    : []
  const supplierMap = new Map(suppliers.map((s) => [s.id, s.businessName]))

  const facts: StockFact[] = []
  for (const item of (items as any[]) || []) {
    const netStock = (item.stockQuantity || 0) - (item.reservedStock || 0)
    // Electronics sales are tracked via ElecSale — query for the product
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const recentSales = await (db as any).elecSale?.findMany({
      where: { tenantId, productId: item.id, createdAt: { gte: thirtyDaysAgo } },
      select: { quantity: true, createdAt: true },
    }).catch(() => [])
    const unitsSold30d = ((recentSales as any[]) || []).reduce((sum, s) => sum + (s.quantity || 0), 0)
    const velocityPerDay = unitsSold30d / 30
    const daysToOut = velocityPerDay > 0 ? netStock / velocityPerDay : null
    const lastSoldAt = ((recentSales as any[]) || []).length > 0
      ? (recentSales as any[]).reduce((max: Date | null, s) => (!max || (s.createdAt > max)) ? s.createdAt : max, null as Date | null)
      : null

    facts.push({
      productId: item.id,
      productType: "elec_product",
      productName: item.name,
      quantity: netStock,
      reorderLevel: item.reorderLevel || 5,
      lowStockThreshold: item.reorderLevel || 5,
      expiryDate: null, // electronics don't expire (only BIS cert does — tracked separately)
      lastSoldAt,
      batchNumber: null,
      unitCost: item.costPrice,
      unitPrice: item.price || item.mrp || 0,
      supplierId: item.supplierId,
      supplierName: item.supplierId ? supplierMap.get(item.supplierId) || null : null,
      branchId: null,
      category: item.category,
      isLow: netStock <= (item.reorderLevel || 5),
      isCritical: netStock <= (item.reorderLevel || 5) * 0.5,
      daysToOut,
    })
  }
  return facts
}

// ─── msme (MsmeProduct → JOIN InventoryItem + Supplier) ──────────────────────

async function getStockLevelsMsme(tenantId: string): Promise<StockFact[]> {
  // MsmeProduct has no quantityInStock field — must JOIN through inventoryItem.
  // Skip MsmeProducts with null inventoryItemId (service products have no stock).
  const products = await db.msmeProduct.findMany({
    where: { tenantId, isActive: true, inventoryItemId: { not: null } },
    select: {
      id: true, name: true, reorderLevel: true, reorderQty: true,
      salePrice: true, costPrice: true, category: true,
      inventoryItem: {
        select: {
          id: true, quantityInStock: true, reservedStock: true,
          expiryDate: true, costPrice: true, unitPrice: true, supplierId: true, category: true,
        },
      },
    },
    take: 500,
  }).catch(() => [])

  const supplierIds = Array.from(new Set(
    products.map((p) => p.inventoryItem?.supplierId).filter(Boolean) as string[],
  ))
  const suppliers = supplierIds.length > 0
    ? await db.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, businessName: true },
      }).catch(() => [])
    : []
  const supplierMap = new Map(suppliers.map((s) => [s.id, s.businessName]))

  const facts: StockFact[] = []
  for (const p of products) {
    if (!p.inventoryItem) continue // defensive — skip if the JOIN returned null
    const netStock = (p.inventoryItem.quantityInStock || 0) - (p.inventoryItem.reservedStock || 0)

    // Compute daysToOut from StockMovement for the underlying InventoryItem
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const last30DaysSales = await db.stockMovement.aggregate({
      where: {
        tenantId, productId: p.inventoryItem.id, type: "POS_SALE",
        createdAt: { gte: thirtyDaysAgo },
      },
      _sum: { quantityChange: true },
    }).catch(() => ({ _sum: { quantityChange: 0 } }))
    const unitsSold30d = Math.abs(last30DaysSales._sum?.quantityChange || 0)
    const velocityPerDay = unitsSold30d / 30
    const daysToOut = velocityPerDay > 0 ? netStock / velocityPerDay : null

    const lastSale = await db.stockMovement.findFirst({
      where: { tenantId, productId: p.inventoryItem.id, type: "POS_SALE" },
      select: { createdAt: true },
      orderBy: { createdAt: "desc" },
    }).catch(() => null)

    facts.push({
      productId: p.id, // MsmeProduct ID (the parent) — used in proposals
      productType: "msme_product",
      productName: p.name,
      quantity: netStock,
      reorderLevel: p.reorderLevel || 10,
      lowStockThreshold: p.reorderLevel || 10,
      expiryDate: p.inventoryItem.expiryDate,
      lastSoldAt: lastSale?.createdAt || null,
      batchNumber: null,
      unitCost: p.inventoryItem.costPrice || p.costPrice,
      unitPrice: p.salePrice || p.inventoryItem.unitPrice || 0,
      supplierId: p.inventoryItem.supplierId,
      supplierName: p.inventoryItem.supplierId ? supplierMap.get(p.inventoryItem.supplierId) || null : null,
      branchId: null,
      category: p.category || p.inventoryItem.category,
      isLow: netStock <= (p.reorderLevel || 10),
      isCritical: netStock <= (p.reorderLevel || 10) * 0.5,
      daysToOut,
    })
  }
  return facts
}

// ─── 2.2 getExpiringItems ─────────────────────────────────────────────────────

export async function getExpiringItems(
  tenantId: string,
  businessType: string,
  days: number = 30,
): Promise<ExpiryFact[]> {
  if (NO_INVENTORY_VERTICALS.has(businessType)) return []
  if (businessType === "electronics") return [] // electronics don't expire (only BIS cert)

  try {
    const facts = await getStockLevels(tenantId, businessType)
    const cutoff = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    const now = new Date()

    return facts
      .filter((f) => f.expiryDate !== null && f.expiryDate! <= cutoff)
      .map((f) => ({
        productId: f.productId,
        productType: f.productType,
        productName: f.productName,
        expiryDate: f.expiryDate!,
        daysToExpiry: Math.ceil((f.expiryDate!.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)),
        quantity: f.quantity,
        batchNumber: f.batchNumber,
        unitCost: f.unitCost,
        unitPrice: f.unitPrice,
        supplierId: f.supplierId,
        supplierName: f.supplierName,
        branchId: f.branchId,
        category: f.category,
      }))
      .sort((a, b) => a.daysToExpiry - b.daysToExpiry)
  } catch (err: any) {
    console.error(`[r4-vertical-dispatchers] getExpiringItems failed:`, err?.message || err)
    return []
  }
}

// ─── 2.3 getSlowMovingItems ───────────────────────────────────────────────────

export async function getSlowMovingItems(
  tenantId: string,
  businessType: string,
  days: number = 60,
): Promise<SlowMovingFact[]> {
  if (NO_INVENTORY_VERTICALS.has(businessType)) return []

  try {
    const facts = await getStockLevels(tenantId, businessType)
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const now = new Date()

    return facts
      .filter((f) => {
        if (f.lastSoldAt === null) return true // never sold → slow-moving
        return f.lastSoldAt < cutoff
      })
      .map((f) => ({
        productId: f.productId,
        productType: f.productType,
        productName: f.productName,
        quantity: f.quantity,
        unitCost: f.unitCost,
        unitPrice: f.unitPrice,
        lastSoldAt: f.lastSoldAt,
        daysSinceLastSale: f.lastSoldAt
          ? Math.floor((now.getTime() - f.lastSoldAt.getTime()) / (24 * 60 * 60 * 1000))
          : -1, // -1 = "never sold"
        category: f.category,
        supplierId: f.supplierId,
        supplierName: f.supplierName,
      }))
      .sort((a, b) => b.daysSinceLastSale - a.daysSinceLastSale) // slowest first
  } catch (err: any) {
    console.error(`[r4-vertical-dispatchers] getSlowMovingItems failed:`, err?.message || err)
    return []
  }
}

// ─── 2.4 getOverstockItems ────────────────────────────────────────────────────

export async function getOverstockItems(
  tenantId: string,
  businessType: string,
): Promise<OverstockFact[]> {
  if (NO_INVENTORY_VERTICALS.has(businessType)) return []

  try {
    const facts = await getStockLevels(tenantId, businessType)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const now = new Date()

    return facts
      .filter((f) => {
        if (!f.reorderLevel || f.reorderLevel <= 0) return false
        const overstockMultiple = f.quantity / f.reorderLevel
        // Overstock = stock > 3× reorderLevel AND no sale in 30 days
        return overstockMultiple > 3 && (f.lastSoldAt === null || f.lastSoldAt < thirtyDaysAgo)
      })
      .map((f) => {
        const overstockMultiple = f.reorderLevel > 0 ? f.quantity / f.reorderLevel : 0
        return {
          productId: f.productId,
          productType: f.productType,
          productName: f.productName,
          quantity: f.quantity,
          reorderLevel: f.reorderLevel,
          overstockMultiple,
          unitCost: f.unitCost,
          unitPrice: f.unitPrice,
          totalValue: f.quantity * (f.unitCost || 0),
          lastSoldAt: f.lastSoldAt,
          daysSinceLastSale: f.lastSoldAt
            ? Math.floor((now.getTime() - f.lastSoldAt.getTime()) / (24 * 60 * 60 * 1000))
            : -1,
          category: f.category,
          supplierId: f.supplierId,
          supplierName: f.supplierName,
        }
      })
      .sort((a, b) => b.totalValue - a.totalValue) // biggest stuck capital first
  } catch (err: any) {
    console.error(`[r4-vertical-dispatchers] getOverstockItems failed:`, err?.message || err)
    return []
  }
}

// ─── Helper: getSuppliers (per-vertical) ─────────────────────────────────────

export async function getSuppliers(
  tenantId: string,
  businessType: string,
): Promise<Array<{ id: string; name: string; leadTimeDays: number; outstandingBalance: number; creditPeriod: number; status: string }>> {
  if (NO_INVENTORY_VERTICALS.has(businessType)) return []

  try {
    switch (businessType) {
      case "retail":
      case "services":
      case "electronics":
      case "msme": {
        const suppliers = await db.supplier.findMany({
          where: { tenantId, status: "active" },
          select: {
            id: true, businessName: true, creditPeriod: true,
            outstandingBalance: true, status: true,
          },
        }).catch(() => [])
        return suppliers.map((s) => ({
          id: s.id,
          name: s.businessName,
          leadTimeDays: s.creditPeriod || 7,
          outstandingBalance: s.outstandingBalance || 0,
          creditPeriod: s.creditPeriod || 0,
          status: s.status,
        }))
      }
      case "restaurant": {
        const vendors = await (db as any).restVendor?.findMany({
          where: { tenantId, status: "active" },
          select: { id: true, name: true, leadTimeDays: true, outstandingBalance: true, status: true },
        }).catch(() => [])
        return ((vendors as any[]) || []).map((v) => ({
          id: v.id,
          name: v.name || v.businessName || "Unknown Vendor",
          leadTimeDays: v.leadTimeDays || 3,
          outstandingBalance: v.outstandingBalance || 0,
          creditPeriod: v.leadTimeDays || 3,
          status: v.status || "active",
        }))
      }
      case "medical_store": {
        const suppliers = await (db as any).medSupplier?.findMany({
          where: { tenantId, status: "active" },
          select: {
            id: true, businessName: true, drugLicenseNumber: true,
            outstandingBalance: true, status: true,
          },
        }).catch(() => [])
        return ((suppliers as any[]) || []).map((s) => ({
          id: s.id,
          name: s.businessName || "Unknown Supplier",
          leadTimeDays: 3, // pharma distributors are typically fast (1-3 days)
          outstandingBalance: s.outstandingBalance || 0,
          creditPeriod: 3,
          status: s.status || "active",
        }))
      }
      case "salon": {
        return [] // salon has no supplier model — free-text only
      }
      default:
        return []
    }
  } catch (err: any) {
    console.error(`[r4-vertical-dispatchers] getSuppliers failed:`, err?.message || err)
    return []
  }
}
