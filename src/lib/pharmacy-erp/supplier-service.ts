// supplier-service.ts — supplier + PO + GRN + returns for pharmacy ERP.
//
// P3 Pharmacy ERP Phase 1: procurement lifecycle.

import { db } from "../db"
import { addBatchStock } from "./inventory-service"

// ─── Suppliers ──────────────────────────────────────────────────────────────

export async function createSupplier(tenantId: string, data: {
  name: string
  contactPerson?: string
  phone?: string
  email?: string
  address?: string
  city?: string
  state?: string
  gstin?: string
  drugLicenseNumber?: string
  paymentTerms?: string
}) {
  return db.medSupplier.create({ data: { tenantId, ...data } })
}

export async function getSuppliers(tenantId: string) {
  return db.medSupplier.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, contactPerson: true, phone: true, email: true,
      city: true, state: true, gstin: true, drugLicenseNumber: true,
      paymentTerms: true, outstandingBalance: true, createdAt: true,
    },
  })
}

export async function updateSupplier(tenantId: string, supplierId: string, data: any) {
  return db.medSupplier.update({ where: { id: supplierId }, data })
}

export async function getSupplierOutstanding(tenantId: string) {
  const suppliers = await db.medSupplier.findMany({
    where: { tenantId, outstandingBalance: { gt: 0 } },
    select: { id: true, name: true, phone: true, outstandingBalance: true, paymentTerms: true },
  })
  return suppliers
}

// ─── Purchase Orders ────────────────────────────────────────────────────────

export async function createPurchaseOrder(
  tenantId: string,
  data: {
    supplierId: string
    items: Array<{ drugId: string; drugName: string; quantity: number; unitPrice: number; scheme?: string; schemeQuantity?: number }>
    expectedDeliveryDate?: string
    notes?: string
  },
) {
  const fy = getFinancialYear()
  const existingPOs = await db.medPurchaseOrder.count({
    where: { tenantId, poNumber: { contains: `PO/${fy}/` } },
  })
  const poNumber = `PO/${fy}/${String(existingPOs + 1).padStart(4, "0")}`

  let totalAmount = 0
  let schemeDiscount = 0
  const itemsData = data.items.map((item) => {
    const lineTotal = item.quantity * item.unitPrice
    totalAmount += lineTotal
    // Parse scheme: "10+1 free" → 1 free unit (schemeQuantity), "5% TCD" → 5% discount
    if (item.scheme && item.scheme.includes("free")) {
      // e.g. "10+1 free" → buy 10, get 1 free → effectively 1 free unit
      const match = item.scheme.match(/(\d+)\+(\d+)\s*free/)
      if (match) {
        const freeQty = Math.floor(item.quantity / parseInt(match[1])) * parseInt(match[2])
        schemeDiscount += freeQty * item.unitPrice
      }
    } else if (item.scheme && item.scheme.includes("%")) {
      const match = item.scheme.match(/([\d.]+)%/)
      if (match) {
        schemeDiscount += (parseFloat(match[1]) / 100) * lineTotal
      }
    }
    return {
      drugId: item.drugId,
      drugName: item.drugName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      scheme: item.scheme || null,
      schemeQuantity: item.schemeQuantity || 0,
      lineTotal,
    }
  })

  const netAmount = totalAmount - schemeDiscount

  const po = await db.medPurchaseOrder.create({
    data: {
      tenantId,
      supplierId: data.supplierId,
      poNumber,
      expectedDeliveryDate: data.expectedDeliveryDate ? new Date(data.expectedDeliveryDate) : null,
      totalAmount,
      schemeDiscount,
      netAmount,
      notes: data.notes || null,
      items: { create: itemsData },
    },
    include: { items: true, supplier: { select: { name: true } } },
  })

  return po
}

export async function getPurchaseOrders(tenantId: string, status?: string) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.medPurchaseOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      supplier: { select: { name: true } },
      _count: { select: { items: true, grns: true } },
    },
  })
}

export async function getPurchaseOrderDetail(poId: string) {
  return db.medPurchaseOrder.findUnique({
    where: { id: poId },
    include: {
      supplier: true,
      items: true,
      grns: { include: { items: true } },
      batches: true,
    },
  })
}

export async function sendPurchaseOrder(poId: string) {
  return db.medPurchaseOrder.update({
    where: { id: poId },
    data: { status: "sent" },
  })
}

// ─── Goods Received Note ────────────────────────────────────────────────────

export async function receiveGoods(
  tenantId: string,
  data: {
    poId?: string
    supplierId: string
    invoiceNumber?: string
    invoiceDate?: string
    notes?: string
    items: Array<{
      drugId: string
      drugName: string
      batchNumber: string
      manufacturingDate?: string
      expiryDate: string
      mrp: number
      ptr: number
      quantityReceived: number
      quantityAccepted?: number
      quantityRejected?: number
    }>
  },
) {
  const fy = getFinancialYear()
  const existingGRNs = await db.medGoodsReceivedNote.count({
    where: { tenantId, grnNumber: { contains: `GRN/${fy}/` } },
  })
  const grnNumber = `GRN/${fy}/${String(existingGRNs + 1).padStart(4, "0")}`

  let totalAmount = 0
  const itemsData = data.items.map((item) => {
    const accepted = item.quantityAccepted ?? item.quantityReceived
    const rejected = item.quantityRejected ?? 0
    const lineTotal = accepted * item.ptr
    totalAmount += lineTotal
    return {
      drugId: item.drugId,
      drugName: item.drugName,
      batchNumber: item.batchNumber,
      manufacturingDate: item.manufacturingDate ? new Date(item.manufacturingDate) : null,
      expiryDate: new Date(item.expiryDate),
      mrp: item.mrp,
      ptr: item.ptr,
      quantityReceived: item.quantityReceived,
      quantityAccepted: accepted,
      quantityRejected: rejected,
      lineTotal,
    }
  })

  const grn = await db.medGoodsReceivedNote.create({
    data: {
      tenantId,
      poId: data.poId || null,
      supplierId: data.supplierId,
      grnNumber,
      totalAmount,
      invoiceNumber: data.invoiceNumber || null,
      invoiceDate: data.invoiceDate ? new Date(data.invoiceDate) : null,
      notes: data.notes || null,
      items: { create: itemsData },
    },
    include: { items: true },
  })

  // Create batches for each GRN item + update stock.
  for (const item of grn.items) {
    const batch = await db.medBatch.create({
      data: {
        tenantId,
        drugId: item.drugId,
        batchNumber: item.batchNumber,
        manufacturingDate: item.manufacturingDate,
        expiryDate: item.expiryDate,
        mrp: item.mrp,
        ptr: item.ptr,
        quantityReceived: item.quantityAccepted,
        currentStock: item.quantityAccepted,
        supplierId: data.supplierId,
        purchaseOrderId: data.poId || null,
        grnId: grn.id,
      },
    })
    // Update drug aggregate stock.
    await db.medDrug.update({
      where: { id: item.drugId },
      data: { stockQuantity: { increment: item.quantityAccepted } },
    })
  }

  // Update PO status if linked.
  if (data.poId) {
    await db.medPurchaseOrder.update({
      where: { id: data.poId },
      data: { status: "received" },
    })
  }

  // Update supplier outstanding balance.
  await db.medSupplier.update({
    where: { id: data.supplierId },
    data: { outstandingBalance: { increment: totalAmount } },
  })

  return grn
}

// ─── Purchase Returns ──────────────────────────────────────────────────────

export async function createPurchaseReturn(
  tenantId: string,
  data: {
    supplierId: string
    reason: string
    items: Array<{
      batchId?: string
      drugName: string
      batchNumber: string
      expiryDate?: string
      quantity: number
      unitPrice: number
    }>
    notes?: string
  },
) {
  const fy = getFinancialYear()
  const existingReturns = await db.medPurchaseReturn.count({
    where: { tenantId, returnNumber: { contains: `RET/${fy}/` } },
  })
  const returnNumber = `RET/${fy}/${String(existingReturns + 1).padStart(4, "0")}`

  let totalAmount = 0
  const itemsData = data.items.map((item) => {
    const lineTotal = item.quantity * item.unitPrice
    totalAmount += lineTotal
    return {
      batchId: item.batchId || null,
      drugName: item.drugName,
      batchNumber: item.batchNumber,
      expiryDate: item.expiryDate ? new Date(item.expiryDate) : null,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal,
    }
  })

  const returnRecord = await db.medPurchaseReturn.create({
    data: {
      tenantId,
      supplierId: data.supplierId,
      returnNumber,
      reason: data.reason,
      totalAmount,
      notes: data.notes || null,
      items: { create: itemsData },
    },
    include: { items: true },
  })

  // Deduct batch stock for each item.
  for (const item of data.items) {
    if (item.batchId) {
      const batch = await db.medBatch.findUnique({
        where: { id: item.batchId },
        select: { currentStock: true, quantityReturned: true, drugId: true },
      })
      if (batch) {
        await db.$transaction([
          db.medBatch.update({
            where: { id: item.batchId },
            data: {
              currentStock: { decrement: item.quantity },
              quantityReturned: { increment: item.quantity },
              status: "returned",
            },
          }),
          db.medDrug.update({
            where: { id: batch.drugId },
            data: { stockQuantity: { decrement: item.quantity } },
          }),
        ])
      }
    }
  }

  // Update supplier outstanding (credit the amount).
  await db.medSupplier.update({
    where: { id: data.supplierId },
    data: { outstandingBalance: { decrement: totalAmount } },
  })

  return returnRecord
}

export async function getPurchaseReturns(tenantId: string, status?: string) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.medPurchaseReturn.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      supplier: { select: { name: true } },
      _count: { select: { items: true } },
    },
  })
}

// ─── Auto PO generation ────────────────────────────────────────────────────

export async function autoGeneratePO(tenantId: string): Promise<{ generated: number; pos: any[] }> {
  const { checkReorderLevels } = await import("./inventory-service")
  const reorderList = await checkReorderLevels(tenantId)
  if (reorderList.length === 0) return { generated: 0, pos: [] }

  // Group by supplier (use the supplier from the most recent batch for each drug).
  const drugSupplierMap = new Map<string, string>()
  for (const item of reorderList) {
    const latestBatch = await db.medBatch.findFirst({
      where: { tenantId, drugId: item.drugId, supplierId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { supplierId: true },
    })
    if (latestBatch?.supplierId) {
      drugSupplierMap.set(item.drugId, latestBatch.supplierId)
    }
  }

  // Group drugs by supplier.
  const bySupplier = new Map<string, Array<{ drugId: string; drugName: string; quantity: number; unitPrice: number }>>()
  for (const item of reorderList) {
    const supplierId = drugSupplierMap.get(item.drugId)
    if (!supplierId) continue // skip if no supplier known
    const list = bySupplier.get(supplierId) || []
    list.push({
      drugId: item.drugId,
      drugName: item.drugName,
      quantity: item.suggestedOrderQty,
      unitPrice: 0, // will be filled in by the pharmacist
    })
    bySupplier.set(supplierId, list)
  }

  const pos: any[] = []
  for (const [supplierId, items] of bySupplier) {
    const po = await createPurchaseOrder(tenantId, { supplierId, items })
    pos.push(po)
  }

  return { generated: pos.length, pos }
}

// ─── Helper: financial year ─────────────────────────────────────────────────
function getFinancialYear(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth()
  if (month >= 3) return `${year}-${String(year + 1).slice(-2)}`
  return `${year - 1}-${String(year).slice(-2)}`
}
