// src/lib/r4-inventory/supplier-selector.ts
//
// R4 Inventory Manager — Phase 1B: Supplier Selector.
//
// Per-vertical dispatch for selecting the best supplier for a reorder.
// Returns { supplierId, supplierName, leadTimeDays, unitCost } or null.
//
// Per-vertical source + selection criteria (PRD §3.2):
//   retail/electronics/msme/services: InventoryItem.supplierId → Supplier
//     - Use the linked supplier if set; otherwise pick the Supplier with the
//       lowest unitCost for this product (lookup via InventoryItem rows for
//       the same name across the tenant) + active status.
//   restaurant: RestInventory.vendorId → RestVendor
//     - Use the linked vendor; fallback to the vendor with shortest leadTimeDays.
//   salon: SalonProduct.supplier (free-text)
//     - Return { supplierId: null, supplierName: <free-text>, leadTimeDays: 7,
//       unitCost: costPrice } — no FK; the owner handles the PO externally.
//   medical_store: MedBatch.supplierId (most recent batch) → MedSupplier
//     - Use the most recent batch's supplier; verify drugLicenseNumber is set +
//       status is active.
//
// For all verticals, also check:
//   - Outstanding balance: if Supplier.outstandingBalance > 0.8 × Supplier.creditPeriod ×
//     averageMonthlyPurchase (overdue), skip + try the next-best one.
//   - Lead time: if suggestedQty × leadTimeDays > 14 (reorder arrives too late),
//     escalate severity to "high" + suggest an alternative supplier with shorter
//     lead time (Phase 1B: just include a warning in the proposal description).

import { db } from "@/lib/db"
import type { R4InventoryContext } from "./inventory-context-builder"
import type { R4ProductType } from "./vertical-dispatchers"

export interface SupplierSelection {
  supplierId: string | null
  supplierName: string | null
  leadTimeDays: number
  unitCost: number | null
  warning?: string  // included when the supplier is overdue or has long lead time
}

// ─── selectBestSupplier ─────────────────────────────────────────────────────

export async function selectBestSupplier(
  tenantId: string,
  productId: string,
  productType: R4ProductType,
  suggestedQty: number,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  try {
    switch (productType) {
      case "inventory_item":
        return await selectRetailSupplier(tenantId, productId, suggestedQty, ctx)
      case "rest_inventory":
        return await selectRestaurantSupplier(tenantId, productId, suggestedQty, ctx)
      case "salon_product":
        return await selectSalonSupplier(tenantId, productId, ctx)
      case "med_drug":
        return await selectMedicalSupplier(tenantId, productId, ctx)
      case "elec_product":
        return await selectElectronicsSupplier(tenantId, productId, suggestedQty, ctx)
      case "msme_product":
        return await selectMsmeSupplier(tenantId, productId, suggestedQty, ctx)
      default:
        return null
    }
  } catch (err: any) {
    console.error(`[r4-supplier] selectBestSupplier failed:`, err?.message || err)
    return null
  }
}

// ─── retail / services (InventoryItem.supplierId → Supplier) ────────────────

async function selectRetailSupplier(
  tenantId: string,
  productId: string,
  suggestedQty: number,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  // Load the InventoryItem to get its linked supplierId + costPrice
  const item = await db.inventoryItem.findUnique({
    where: { id: productId },
    select: { id: true, name: true, supplierId: true, costPrice: true, unitPrice: true },
  }).catch(() => null)
  if (!item) return null

  // If the item has a linked supplier, use it
  if (item.supplierId) {
    const supplier = await db.supplier.findUnique({
      where: { id: item.supplierId },
      select: { id: true, businessName: true, creditPeriod: true, outstandingBalance: true, status: true },
    }).catch(() => null)
    if (supplier && supplier.status === "active") {
      return checkOverdueAndReturn({
        supplierId: supplier.id,
        supplierName: supplier.businessName,
        leadTimeDays: supplier.creditPeriod || 7,
        unitCost: item.costPrice,
      }, supplier.outstandingBalance || 0, supplier.creditPeriod || 0)
    }
  }

  // Fallback: find the Supplier with the lowest unitCost for this product
  // (lookup via InventoryItem rows for the same name)
  const sameNameItems = await db.inventoryItem.findMany({
    where: { tenantId, name: item.name, supplierId: { not: null } },
    select: { supplierId: true, costPrice: true },
    take: 20,
  }).catch(() => [])
  const supplierIds = Array.from(new Set(sameNameItems.map((i) => i.supplierId).filter(Boolean) as string[]))
  if (supplierIds.length === 0) {
    return { supplierId: null, supplierName: null, leadTimeDays: 7, unitCost: item.costPrice, warning: "No supplier linked — manual reorder required" }
  }
  const suppliers = await db.supplier.findMany({
    where: { id: { in: supplierIds }, status: "active" },
    select: { id: true, businessName: true, creditPeriod: true, outstandingBalance: true },
  }).catch(() => [])
  if (suppliers.length === 0) {
    return { supplierId: null, supplierName: null, leadTimeDays: 7, unitCost: item.costPrice, warning: "No active supplier found — manual reorder required" }
  }
  // Pick the one with the lowest costPrice (from the sameNameItems)
  let bestSupplier = suppliers[0]
  let bestCost = sameNameItems.find((i) => i.supplierId === bestSupplier.id)?.costPrice || item.costPrice || 0
  for (const s of suppliers) {
    const cost = sameNameItems.find((i) => i.supplierId === s.id)?.costPrice
    if (cost !== undefined && cost < bestCost) {
      bestSupplier = s
      bestCost = cost
    }
  }
  return checkOverdueAndReturn({
    supplierId: bestSupplier.id,
    supplierName: bestSupplier.businessName,
    leadTimeDays: bestSupplier.creditPeriod || 7,
    unitCost: bestCost,
  }, bestSupplier.outstandingBalance || 0, bestSupplier.creditPeriod || 0)
}

// ─── restaurant (RestInventory.vendorId → RestVendor) ───────────────────────

async function selectRestaurantSupplier(
  tenantId: string,
  productId: string,
  suggestedQty: number,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  const item = await (db as any).restInventory?.findUnique({
    where: { id: productId },
    select: { id: true, name: true, vendorId: true, unitCost: true, branchId: true },
  }).catch(() => null)
  if (!item) return null

  if (item.vendorId) {
    const vendor = await (db as any).restVendor?.findUnique({
      where: { id: item.vendorId },
      select: { id: true, name: true, leadTimeDays: true, isActive: true },
    }).catch(() => null)
    if (vendor && (vendor.isActive === true || vendor.isActive === undefined)) {
      return {
        supplierId: vendor.id,
        supplierName: vendor.name || "Unknown Vendor",
        leadTimeDays: vendor.leadTimeDays || 3,
        unitCost: item.unitCost || 0,
      }
    }
  }

  // Fallback: find the vendor with the shortest leadTimeDays
  const vendors = await (db as any).restVendor?.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, leadTimeDays: true },
    take: 20,
  }).catch(() => [])
  if (!vendors || vendors.length === 0) {
    return { supplierId: null, supplierName: null, leadTimeDays: 3, unitCost: item.unitCost || 0, warning: "No vendor linked — manual reorder required" }
  }
  const shortestLead = (vendors as any[]).reduce((min, v) => (v.leadTimeDays < min.leadTimeDays ? v : min), vendors[0])
  return {
    supplierId: shortestLead.id,
    supplierName: shortestLead.name || "Unknown Vendor",
    leadTimeDays: shortestLead.leadTimeDays || 3,
    unitCost: item.unitCost || 0,
    warning: `Primary vendor not linked — using fallback vendor with ${shortestLead.leadTimeDays}d lead time`,
  }
}

// ─── salon (free-text supplier — no FK) ─────────────────────────────────────

async function selectSalonSupplier(
  tenantId: string,
  productId: string,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  const item = await db.salonProduct.findUnique({
    where: { id: productId },
    select: { id: true, name: true, supplier: true, costPrice: true },
  }).catch(() => null)
  if (!item) return null

  return {
    supplierId: null, // no FK — salon has no supplier model
    supplierName: item.supplier || "Unknown supplier (manual)",
    leadTimeDays: 7, // salon products typically have 7-14 day lead time
    unitCost: item.costPrice,
    warning: "Salon has no supplier model — owner handles PO externally",
  }
}

// ─── medical_store (MedBatch.supplierId → MedSupplier) ───────────────────────

async function selectMedicalSupplier(
  tenantId: string,
  productId: string,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  // Find the most recent batch's supplier
  const recentBatch = await (db as any).medBatch?.findFirst({
    where: { tenantId, drugId: productId },
    orderBy: { createdAt: "desc" },
    select: { id: true, supplierId: true },
  }).catch(() => null)

  if (recentBatch?.supplierId) {
    const supplier = await (db as any).medSupplier?.findUnique({
      where: { id: recentBatch.supplierId },
      select: { id: true, name: true, drugLicenseNumber: true, outstandingBalance: true },
    }).catch(() => null)
    if (supplier) {
      // Verify drugLicenseNumber is set (pharmacy compliance)
      if (!supplier.drugLicenseNumber) {
        // Still use it but add a warning
        return {
          supplierId: supplier.id,
          supplierName: supplier.name,
          leadTimeDays: 3, // pharma distributors are typically fast (1-3 days)
          unitCost: null, // pharmacy cost is per-batch (MedBatch.ptr)
          warning: "Supplier has no drug license number on file — verify before ordering",
        }
      }
      return {
        supplierId: supplier.id,
        supplierName: supplier.name,
        leadTimeDays: 3,
        unitCost: null, // pharmacy cost is per-batch (MedBatch.ptr)
      }
    }
  }

  // Fallback: find any MedSupplier with a drug license
  const suppliers = await (db as any).medSupplier?.findMany({
    where: { tenantId, drugLicenseNumber: { not: null } },
    select: { id: true, name: true, drugLicenseNumber: true },
    take: 10,
  }).catch(() => [])
  if (!suppliers || suppliers.length === 0) {
    return { supplierId: null, supplierName: null, leadTimeDays: 3, unitCost: null, warning: "No licensed pharmacy supplier found — manual reorder required" }
  }
  return {
    supplierId: suppliers[0].id,
    supplierName: suppliers[0].name,
    leadTimeDays: 3,
    unitCost: null,
    warning: "Using fallback licensed supplier (no recent batch supplier found)",
  }
}

// ─── electronics (ElecProduct.supplierId → Supplier) ─────────────────────────

async function selectElectronicsSupplier(
  tenantId: string,
  productId: string,
  suggestedQty: number,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  const item = await (db as any).elecProduct?.findUnique({
    where: { id: productId },
    select: { id: true, name: true, supplierId: true, costPrice: true },
  }).catch(() => null)
  if (!item) return null

  if (item.supplierId) {
    const supplier = await db.supplier.findUnique({
      where: { id: item.supplierId },
      select: { id: true, businessName: true, creditPeriod: true, outstandingBalance: true, status: true },
    }).catch(() => null)
    if (supplier && supplier.status === "active") {
      return checkOverdueAndReturn({
        supplierId: supplier.id,
        supplierName: supplier.businessName,
        leadTimeDays: supplier.creditPeriod || 14, // electronics distributors are slower (7-30 days)
        unitCost: item.costPrice,
      }, supplier.outstandingBalance || 0, supplier.creditPeriod || 14)
    }
  }

  return {
    supplierId: null,
    supplierName: null,
    leadTimeDays: 14,
    unitCost: item.costPrice,
    warning: "No supplier linked — manual reorder required",
  }
}

// ─── msme (MsmeProduct.inventoryItem.supplierId → Supplier) ──────────────────

async function selectMsmeSupplier(
  tenantId: string,
  productId: string,
  suggestedQty: number,
  ctx: R4InventoryContext,
): Promise<SupplierSelection | null> {
  // JOIN through MsmeProduct → InventoryItem.supplierId
  const product = await db.msmeProduct.findUnique({
    where: { id: productId },
    select: {
      id: true, name: true, costPrice: true,
      inventoryItem: { select: { id: true, supplierId: true, costPrice: true } },
    },
  }).catch(() => null)
  if (!product || !product.inventoryItem) return null

  const supplierId = product.inventoryItem.supplierId
  if (supplierId) {
    const supplier = await db.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true, businessName: true, creditPeriod: true, outstandingBalance: true, status: true },
    }).catch(() => null)
    if (supplier && supplier.status === "active") {
      return checkOverdueAndReturn({
        supplierId: supplier.id,
        supplierName: supplier.businessName,
        leadTimeDays: supplier.creditPeriod || 14,
        unitCost: product.inventoryItem.costPrice || product.costPrice,
      }, supplier.outstandingBalance || 0, supplier.creditPeriod || 14)
    }
  }

  return {
    supplierId: null,
    supplierName: null,
    leadTimeDays: 14,
    unitCost: product.inventoryItem.costPrice || product.costPrice,
    warning: "No supplier linked to the underlying InventoryItem — manual reorder required",
  }
}

// ─── Helper: check overdue + return ──────────────────────────────────────────
//
// If the supplier's outstandingBalance > 0.8 × creditPeriod × avgMonthlyPurchase,
// the supplier is "overdue" — add a warning but still return the supplier (the
// owner decides whether to proceed). Phase 1B doesn't auto-skip — that would
// leave the owner with no supplier at all. Phase 2 will add the alternative-
// supplier fallback when the demand forecast confidence is high enough.

function checkOverdueAndReturn(
  selection: SupplierSelection,
  outstandingBalance: number,
  creditPeriod: number,
): SupplierSelection {
  // Rough heuristic: if outstandingBalance > 0 + creditPeriod > 0, flag as overdue
  // (the actual averageMonthlyPurchase computation would require querying
  // PurchaseRecord rows — Phase 1B uses a simpler check).
  if (outstandingBalance > 0 && creditPeriod > 0) {
    return {
      ...selection,
      warning: `Supplier has ₹${outstandingBalance.toFixed(0)} outstanding (credit period ${creditPeriod}d) — verify before ordering`,
    }
  }
  return selection
}
