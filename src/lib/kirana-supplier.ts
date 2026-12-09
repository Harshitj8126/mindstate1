// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Supplier + Purchase management (Part 6: Super POS + BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// CRUD for suppliers (wholesalers / distributors) + purchase record creation.
// Each purchase increments stock on InventoryItem rows (creating them if they
// don't exist) + logs StockMovements (type=PURCHASE) + updates
// Supplier.outstandingBalance.

import { db } from "@/lib/db"
import { logStockMovement } from "./kirana-stock-ledger"

// ─── Supplier CRUD ───────────────────────────────────────────────────────────
export interface SupplierInput {
  businessName: string
  contactPersonName?: string
  contactNo?: string
  email?: string
  physicalAddress?: string
  city?: string
  state?: string
  gstNo?: string
  supplierType?: string                  // wholesaler|distributor|manufacturer|farmer
  creditPeriod?: number                  // days
  notes?: string
  supplierCode?: string
}

export async function createSupplier(tenantId: string, input: SupplierInput) {
  return db.supplier.create({
    data: {
      tenantId,
      businessName: input.businessName,
      contactPersonName: input.contactPersonName,
      contactNo: input.contactNo,
      email: input.email,
      physicalAddress: input.physicalAddress,
      city: input.city,
      state: input.state,
      gstNo: input.gstNo,
      supplierType: input.supplierType ?? "wholesaler",
      creditPeriod: input.creditPeriod ?? 0,
      notes: input.notes,
      supplierCode: input.supplierCode,
      status: "active",
    },
  })
}

export async function getSuppliers(
  tenantId: string,
  filters: { search?: string; status?: string } = {}
) {
  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  if (filters.search) {
    where.OR = [
      { businessName: { contains: filters.search } },
      { contactPersonName: { contains: filters.search } },
      { gstNo: { contains: filters.search } },
      { contactNo: { contains: filters.search } },
    ]
  }
  return db.supplier.findMany({
    where,
    orderBy: { businessName: "asc" },
  })
}

export async function updateSupplier(tenantId: string, supplierId: string, input: Partial<SupplierInput>) {
  return db.supplier.update({
    where: { id: supplierId },
    data: input,
  })
}

/**
 * Delete a supplier. BLOCKED if the supplier has an outstanding balance > 0
 * (i.e. the store owes them money) — that would lose financial history.
 * Otherwise performs a soft-delete (status = "deleted") so historical
 * PurchaseRecords remain intact.
 */
export async function deleteSupplier(tenantId: string, supplierId: string): Promise<{ deleted: boolean; reason?: string }> {
  const supplier = await db.supplier.findFirst({ where: { tenantId, id: supplierId } })
  if (!supplier) {
    throw new Error(`Supplier ${supplierId} not found`)
  }
  if (supplier.outstandingBalance > 0.001) {
    return {
      deleted: false,
      reason: `Cannot delete supplier with outstanding balance ₹${supplier.outstandingBalance.toFixed(2)}. Settle dues first.`,
    }
  }
  await db.supplier.update({
    where: { id: supplierId },
    data: { status: "deleted" },
  })
  return { deleted: true }
}

// ─── Purchase record creation ────────────────────────────────────────────────
export interface PurchaseItemInput {
  productId?: string                     // existing product (if known)
  name: string                           // for new products
  brand?: string
  quantity: number
  unit: string
  unitCost: number                       // cost price per unit
  gstRate?: number
  hsnCode?: string
  mrp?: number
  packSize?: string
  barcode?: string
}

export interface CreatePurchaseInput {
  tenantId: string
  supplierId?: string
  items: PurchaseItemInput[]
  paymentMode: "cash" | "upi" | "card" | "bank_transfer" | "credit"
  paidAmount?: number                    // if < total → outstanding increases
  billScanId?: string
  notes?: string
  createdBy?: string
}

export interface CreatePurchaseResult {
  purchaseId: string
  purchaseCode: string
  subtotal: number
  taxAmount: number
  totalAmount: number
  paidAmount: number
  outstandingAfter: number               // supplier's new outstanding balance
  stockMovements: Array<{ productId: string; qtyAdded: number }>
}

export async function createPurchase(input: CreatePurchaseInput): Promise<CreatePurchaseResult> {
  if (input.items.length === 0) {
    throw new Error("Cannot create purchase with 0 items")
  }

  // ─── 1. Generate purchaseCode via Counter ─────────────────────────────────
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId: input.tenantId, name: "purchase" } },
    create: { tenantId: input.tenantId, name: "purchase", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const purchaseCode = `PUR-${String(counter.seq).padStart(5, "0")}`

  // ─── 2. Fetch supplier (if provided) ──────────────────────────────────────
  let supplier: { id: string; businessName: string; outstandingBalance: number; advanceBalance: number } | null = null
  if (input.supplierId) {
    supplier = await db.supplier.findFirst({
      where: { tenantId: input.tenantId, id: input.supplierId },
      select: { id: true, businessName: true, outstandingBalance: true, advanceBalance: true },
    })
    if (!supplier) throw new Error(`Supplier ${input.supplierId} not found`)
  }

  // ─── 3. db.$transaction: create PurchaseRecord + upsert items + stock ─────
  const stockSnapshots: Array<{ productId: string; productName: string; qtyAdded: number; stockBefore: number; stockAfter: number }> = []

  const txResult = await db.$transaction(async (tx) => {
    // 3a. Resolve each line item to a productId (existing or newly created)
    const lineItems: Array<{
      productId: string
      name: string
      brand?: string
      quantity: number
      unit: string
      unitCost: number
      gstRate: number
      hsnCode?: string
      mrp?: number
      packSize?: string
      barcode?: string
      lineTotal: number                   // unitCost * quantity
      lineTax: number                     // lineTotal * gstRate / 100
    }> = []

    for (const item of input.items) {
      let productId = item.productId
      let stockBefore = 0
      let productName = item.name

      if (productId) {
        // Existing product — fetch current stock for snapshot
        const existing = await tx.inventoryItem.findUnique({
          where: { id: productId },
          select: { id: true, name: true, quantityInStock: true, costPrice: true },
        })
        if (!existing) {
          throw new Error(`Product ${productId} not found`)
        }
        stockBefore = existing.quantityInStock
        productName = existing.name
      } else {
        // Try to find by barcode (if provided)
        if (item.barcode) {
          const byBarcode = await tx.inventoryItem.findFirst({
            where: { tenantId: input.tenantId, barcode: item.barcode },
            select: { id: true, name: true, quantityInStock: true },
          })
          if (byBarcode) {
            productId = byBarcode.id
            stockBefore = byBarcode.quantityInStock
            productName = byBarcode.name
          }
        }
      }

      if (!productId) {
        // Create new InventoryItem
        const costPrice = item.unitCost
        const sellPrice = round2(costPrice * 1.2)
        const skuId = await generateSkuId(item.name)
        const created = await tx.inventoryItem.create({
          data: {
            tenantId: input.tenantId,
            skuId,
            name: item.name,
            brand: item.brand,
            category: "General",
            unitPrice: sellPrice,
            mrp: item.mrp ?? sellPrice,
            costPrice,
            quantityInStock: 0, // will increment below
            unitOfMeasure: normaliseUnit(item.unit),
            packSize: item.packSize,
            hsnCode: item.hsnCode,
            gstRate: item.gstRate ?? 0,
            barcode: item.barcode,
            source: "bill_scan",
            linkedBillScanId: input.billScanId,
            supplierId: input.supplierId,
            isAvailable: true,
            isActive: true,
          },
          select: { id: true, quantityInStock: true, name: true },
        })
        productId = created.id
        stockBefore = 0
        productName = created.name
      }

      // Increment stock + refresh costPrice/mrp/supplier
      const updated = await tx.inventoryItem.update({
        where: { id: productId },
        data: {
          quantityInStock: { increment: item.quantity },
          costPrice: item.unitCost,
          ...(item.mrp ? { mrp: item.mrp } : {}),
          ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
          ...(item.gstRate !== undefined ? { gstRate: item.gstRate } : {}),
          ...(item.packSize ? { packSize: item.packSize } : {}),
          ...(item.barcode ? { barcode: item.barcode } : {}),
          ...(input.supplierId ? { supplierId: input.supplierId } : {}),
        },
        select: { quantityInStock: true, name: true },
      })

      stockSnapshots.push({
        productId,
        productName: updated.name,
        qtyAdded: item.quantity,
        stockBefore,
        stockAfter: updated.quantityInStock,
      })

      const lineTotal = round2(item.unitCost * item.quantity)
      const lineTax = round2((lineTotal * (item.gstRate ?? 0)) / 100)

      lineItems.push({
        productId,
        name: productName,
        brand: item.brand,
        quantity: item.quantity,
        unit: item.unit,
        unitCost: item.unitCost,
        gstRate: item.gstRate ?? 0,
        hsnCode: item.hsnCode,
        mrp: item.mrp,
        packSize: item.packSize,
        barcode: item.barcode,
        lineTotal,
        lineTax,
      })
    }

    // 3b. Compute totals
    const subtotal = round2(lineItems.reduce((s, li) => s + li.lineTotal, 0))
    const taxAmount = round2(lineItems.reduce((s, li) => s + li.lineTax, 0))
    const totalAmount = round2(subtotal + taxAmount)
    const paidAmount = round2(input.paidAmount ?? totalAmount)
    const outstanding = round2(Math.max(0, totalAmount - paidAmount))
    const paymentStatus = paidAmount >= totalAmount - 0.001 ? "paid" : paidAmount > 0 ? "partial" : "unpaid"

    // 3c. Create PurchaseRecord
    const purchase = await tx.purchaseRecord.create({
      data: {
        tenantId: input.tenantId,
        supplierId: input.supplierId,
        supplierName: supplier?.businessName,
        billScanId: input.billScanId,
        purchaseCode,
        purchaseDate: new Date(),
        items: JSON.stringify(lineItems),
        subtotal,
        taxAmount,
        totalAmount,
        paidAmount,
        paymentMode: input.paymentMode,
        paymentStatus,
        status: "finalized",
        notes: input.notes,
        createdBy: input.createdBy,
      },
      select: { id: true, purchaseCode: true },
    })

    // 3d. Update supplier outstanding balance
    let outstandingAfter = 0
    if (supplier) {
      const newOutstanding = round2(supplier.outstandingBalance + outstanding)
      const newAdvance = round2(
        Math.max(0, supplier.advanceBalance - Math.max(0, paidAmount - totalAmount))
      )
      await tx.supplier.update({
        where: { id: supplier.id },
        data: {
          outstandingBalance: newOutstanding,
          advanceBalance: newAdvance,
          totalPurchases: { increment: totalAmount },
        },
      })
      outstandingAfter = newOutstanding
    }

    return {
      purchaseId: purchase.id,
      purchaseCode: purchase.purchaseCode!,
      subtotal,
      taxAmount,
      totalAmount,
      paidAmount,
      outstandingAfter,
    }
  })

  // ─── 4. Post-tx: log StockMovements for each item ──────────────────────────
  try {
    await Promise.all(
      stockSnapshots.map((s) =>
        logStockMovement({
          tenantId: input.tenantId,
          productId: s.productId,
          productName: s.productName,
          type: "PURCHASE",
          quantityChange: s.qtyAdded,
          previousStock: s.stockBefore,
          newStock: s.stockAfter,
          reason: `Purchase ${txResult.purchaseCode}`,
          referenceType: "PurchaseRecord",
          referenceId: txResult.purchaseId,
          createdBy: input.createdBy,
        })
      )
    )
  } catch (err) {
    console.error("[kirana-supplier] StockMovement logging failed (purchase still recorded):", err)
  }

  return {
    purchaseId: txResult.purchaseId,
    purchaseCode: txResult.purchaseCode,
    subtotal: txResult.subtotal,
    taxAmount: txResult.taxAmount,
    totalAmount: txResult.totalAmount,
    paidAmount: txResult.paidAmount,
    outstandingAfter: txResult.outstandingAfter,
    stockMovements: stockSnapshots.map((s) => ({ productId: s.productId, qtyAdded: s.qtyAdded })),
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function normaliseUnit(u: string): string {
  const unit = (u ?? "piece").toLowerCase().trim()
  const allowed = ["piece", "kg", "litre", "dozen", "carton", "box", "pack", "gram", "ml", "metre", "roll", "set", "bottle", "bar", "sachet", "bag", "can", "loose", "unit"]
  return allowed.includes(unit) ? unit : "piece"
}

async function generateSkuId(name: string): Promise<string> {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20)
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `${slug || "item"}-${suffix}`
}
