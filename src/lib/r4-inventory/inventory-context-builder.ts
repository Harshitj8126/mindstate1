// src/lib/r4-inventory/inventory-context-builder.ts
//
// R4 Inventory Manager — Phase 1A: Inventory Context Builder.
//
// Loads all the data R4 needs to make reorder decisions: stock levels,
// expiring items, slow-moving items, overstock items, recent POs (for
// dedup), festival data, sales velocity per product, suppliers, + R4
// preferences (learning).
//
// Per-vertical dispatch — uses vertical-dispatchers.ts to query the correct
// inventory model for the tenant's businessType.

import { db } from "@/lib/db"
import { FESTIVALS } from "../kirana-festivals"
import {
  getStockLevels,
  getExpiringItems,
  getSlowMovingItems,
  getOverstockItems,
  getSuppliers,
  type StockFact,
  type ExpiryFact,
  type SlowMovingFact,
  type OverstockFact,
} from "./vertical-dispatchers"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface RecentPO {
  id: string
  supplierId: string | null
  status: string
  createdAt: Date
  items: Array<{ productId: string; quantity: number }>
}

export interface SalesVelocity {
  productId: string
  productName: string
  unitsPerDay: number
  weeklyPattern: number[] // [Mon, Tue, Wed, Thu, Fri, Sat, Sun] avg units
}

export interface SupplierFact {
  id: string
  name: string
  leadTimeDays: number
  outstandingBalance: number
  creditPeriod: number
  status: string
}

export interface R4InventoryContext {
  tenantId: string
  businessType: string
  businessName: string
  // Stock snapshot (per-vertical dispatch)
  stockLevels: StockFact[]
  // Expiring items (next 30 days)
  expiringItems: ExpiryFact[]
  // Slow-moving items (no sale in 60 days)
  slowMovingItems: SlowMovingFact[]
  // Overstock items (stock > 3× reorderLevel + no sale in 30 days)
  overstockItems: OverstockFact[]
  // Recent POs (last 90 days — for dedup)
  recentPOs: RecentPO[]
  // Festival data (next festival within 14 days)
  upcomingFestival: {
    name: string
    nameHi: string
    daysUntil: number
    demandSignals: string[]
    multiplier: number
  } | null
  // Sales velocity per product (last 90 days, from OrderEvent items JSON)
  salesVelocity: SalesVelocity[]
  // Supplier list (per-vertical)
  suppliers: SupplierFact[]
  // R4 preferences (learning)
  preferences: any | null
}

// ─── buildInventoryContext ────────────────────────────────────────────────────

export async function buildInventoryContext(
  tenantId: string,
): Promise<R4InventoryContext> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true },
  })
  if (!tenant) throw new Error(`[r4] Tenant ${tenantId} not found`)

  // Run the per-vertical dispatchers in parallel (they don't depend on each other)
  const [stockLevels, expiringItems, slowMovingItems, overstockItems, suppliers] = await Promise.all([
    getStockLevels(tenantId, tenant.businessType),
    getExpiringItems(tenantId, tenant.businessType, 30),
    getSlowMovingItems(tenantId, tenant.businessType, 60),
    getOverstockItems(tenantId, tenant.businessType),
    getSuppliers(tenantId, tenant.businessType),
  ])

  // Load recent POs (per-vertical dispatch — query the right PO table)
  const recentPOs = await loadRecentPOs(tenantId, tenant.businessType)

  // Detect upcoming festival (within 14 days)
  const upcomingFestival = detectUpcomingFestival(14)

  // Compute sales velocity per product from OrderEvent items (last 90 days)
  const salesVelocity = await computeSalesVelocity(tenantId, stockLevels)

  // Load R4InventoryPreferences
  const preferences = await db.r4InventoryPreferences.findUnique({
    where: { tenantId },
  }).catch(() => null)

  return {
    tenantId,
    businessType: tenant.businessType,
    businessName: tenant.name,
    stockLevels,
    expiringItems,
    slowMovingItems,
    overstockItems,
    recentPOs,
    upcomingFestival,
    salesVelocity,
    suppliers,
    preferences,
  }
}

// ─── loadRecentPOs (per-vertical) ────────────────────────────────────────────

async function loadRecentPOs(tenantId: string, businessType: string): Promise<RecentPO[]> {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)

  try {
    switch (businessType) {
      case "retail":
      case "services":
      case "electronics":
      case "msme": {
        // Use the general PurchaseOrder table
        const pos = await (db as any).purchaseOrder?.findMany({
          where: { tenantId, orderDate: { gte: ninetyDaysAgo } },
          select: { id: true, supplierId: true, status: true, orderDate: true, items: true },
          take: 50,
          orderBy: { orderDate: "desc" },
        }).catch(() => [])
        return ((pos as any[]) || []).map((p) => ({
          id: p.id,
          supplierId: p.supplierId,
          status: p.status,
          createdAt: p.orderDate,
          items: parsePOItems(p.items),
        }))
      }
      case "restaurant": {
        const pos = await (db as any).restPurchaseOrder?.findMany({
          where: { tenantId, orderDate: { gte: ninetyDaysAgo } },
          select: { id: true, vendorId: true, status: true, orderDate: true, items: true },
          take: 50,
          orderBy: { orderDate: "desc" },
        }).catch(() => [])
        return ((pos as any[]) || []).map((p) => ({
          id: p.id,
          supplierId: p.vendorId,
          status: p.status,
          createdAt: p.orderDate,
          items: parsePOItems(p.items),
        }))
      }
      case "medical_store": {
        const pos = await (db as any).medPurchaseOrder?.findMany({
          where: { tenantId, orderDate: { gte: ninetyDaysAgo } },
          select: { id: true, supplierId: true, status: true, orderDate: true },
          take: 50,
          orderBy: { orderDate: "desc" },
        }).catch(() => [])
        // For MedPurchaseOrder, the items are in a separate MedPurchaseOrderItem table
        const poIds = ((pos as any[]) || []).map((p) => p.id)
        const poItems = poIds.length > 0
          ? await (db as any).medPurchaseOrderItem?.findMany({
              where: { purchaseOrderId: { in: poIds } },
              select: { purchaseOrderId: true, drugId: true, name: true, quantity: true },
            }).catch(() => [])
          : []
        const itemsByPO = new Map<string, Array<{ productId: string; quantity: number }>>()
        for (const it of (poItems as any[]) || []) {
          if (!it.purchaseOrderId) continue
          if (!itemsByPO.has(it.purchaseOrderId)) itemsByPO.set(it.purchaseOrderId, [])
          itemsByPO.get(it.purchaseOrderId)!.push({ productId: it.drugId, quantity: it.quantity })
        }
        return ((pos as any[]) || []).map((p) => ({
          id: p.id,
          supplierId: p.supplierId,
          status: p.status,
          createdAt: p.orderDate,
          items: itemsByPO.get(p.id) || [],
        }))
      }
      case "salon": {
        return [] // salon has no PO model — manual reorder only
      }
      default:
        return []
    }
  } catch (err: any) {
    console.warn(`[r4-context] loadRecentPOs failed:`, err?.message || err)
    return []
  }
}

function parsePOItems(itemsJson: string | null): Array<{ productId: string; quantity: number }> {
  if (!itemsJson) return []
  try {
    const arr = JSON.parse(itemsJson)
    if (!Array.isArray(arr)) return []
    return arr
      .filter((it: any) => it && (it.itemId || it.productId || it.id))
      .map((it: any) => ({
        productId: it.itemId || it.productId || it.id,
        quantity: Number(it.quantity || it.qty || 0),
      }))
  } catch {
    return []
  }
}

// ─── detectUpcomingFestival ──────────────────────────────────────────────────

function detectUpcomingFestival(withinDays: number = 14): {
  name: string
  nameHi: string
  daysUntil: number
  demandSignals: string[]
  multiplier: number
} | null {
  const now = new Date()
  const cutoff = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000)

  for (const festival of FESTIVALS) {
    const [month, day] = festival.date.split("-").map(Number)
    const festivalDate = new Date(now.getFullYear(), month - 1, day)
    if (festivalDate < now) festivalDate.setFullYear(festivalDate.getFullYear() + 1)

    if (festivalDate >= now && festivalDate <= cutoff) {
      const daysUntil = Math.ceil((festivalDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
      return {
        name: festival.name,
        nameHi: festival.nameHi,
        daysUntil,
        demandSignals: festival.demandSignals,
        multiplier: 2.5, // default festival multiplier (Phase 2 may compute per-festival)
      }
    }
  }
  return null
}

// ─── computeSalesVelocity ─────────────────────────────────────────────────────
//
// Computes the per-product sales velocity (units/day) from OrderEvent items
// JSON over the last 90 days. Used by the detectors for `daysToOut` + the
// Phase 2 demand forecaster for `baselineVelocity`.

async function computeSalesVelocity(
  tenantId: string,
  stockLevels: StockFact[],
): Promise<SalesVelocity[]> {
  if (stockLevels.length === 0) return []

  try {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    const orders = await db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: ninetyDaysAgo }, status: { not: "cancelled" } },
      select: { items: true, createdAt: true },
      take: 1000,
    }).catch(() => [])

    // Build a per-product total + per-weekday buckets
    const productTotals = new Map<string, { total: number; productName: string; weekdayCounts: number[] }>()
    for (const order of orders) {
      try {
        const items = JSON.parse(order.items || "[]")
        const weekday = order.createdAt.getDay() // 0=Sun, 1=Mon, ..., 6=Sat
        for (const it of items) {
          const name = it.name || it.productName || "Unknown"
          if (!productTotals.has(name)) {
            productTotals.set(name, { total: 0, productName: name, weekdayCounts: [0, 0, 0, 0, 0, 0, 0] })
          }
          const entry = productTotals.get(name)!
          const qty = Math.abs(Number(it.quantity || it.qty || 1))
          entry.total += qty
          // weekdayCounts[0] = Sunday, [1] = Monday, etc.
          entry.weekdayCounts[weekday] += qty
        }
      } catch {}
    }

    // Map to SalesVelocity (units/day = total / 90)
    // Only include products that match the stockLevels names (avoid unused entries)
    const stockLevelNames = new Set(stockLevels.map((s) => s.productName))
    const result: SalesVelocity[] = []
    for (const [name, entry] of productTotals) {
      if (!stockLevelNames.has(name)) continue
      const avgPerWeekday = entry.weekdayCounts.map((c) => c / 13) // 13 weeks in 90 days
      result.push({
        productId: stockLevels.find((s) => s.productName === name)?.productId || name,
        productName: name,
        unitsPerDay: entry.total / 90,
        weeklyPattern: avgPerWeekday,
      })
    }
    return result
  } catch (err: any) {
    console.warn(`[r4-context] computeSalesVelocity failed:`, err?.message || err)
    return []
  }
}
