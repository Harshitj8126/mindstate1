// reports-service.ts — pharmacy reports: sales, inventory, profit, GST, expiry.
//
// P3 Pharmacy ERP Phase 1.

import { db } from "../db"

export async function getSalesReport(tenantId: string, opts: { startDate?: Date; endDate?: Date; groupBy?: string }) {
  const where: any = { tenantId, footer: "pharmacy_sale", status: "paid" }
  if (opts.startDate || opts.endDate) {
    where.createdAt = {}
    if (opts.startDate) where.createdAt.gte = opts.startDate
    if (opts.endDate) where.createdAt.lte = opts.endDate
  }
  const invoices = await db.universalInvoice.findMany({
    where,
    include: { items: true },
    orderBy: { createdAt: "desc" },
  })
  return invoices.map((inv) => ({
    invoiceNumber: inv.invoiceNumber,
    date: inv.createdAt,
    customerName: inv.customerName,
    subtotal: inv.subtotal,
    gst: inv.totalGst,
    discount: inv.discountAmount,
    grandTotal: inv.grandTotal,
    paymentStatus: inv.paymentStatus,
    itemCount: inv.items.length,
  }))
}

export async function getInventoryValuationReport(tenantId: string) {
  const batches = await db.medBatch.findMany({
    where: { tenantId, currentStock: { gt: 0 } },
    include: { drug: { select: { name: true, schedule: true, category: true } } },
    orderBy: { drug: { name: "asc" } },
  })
  return batches.map((b) => ({
    drugName: b.drug.name,
    batchNumber: b.batchNumber,
    expiryDate: b.expiryDate,
    currentStock: b.currentStock,
    ptr: b.ptr,
    mrp: b.mrp,
    stockValue: b.currentStock * b.ptr,
    retailValue: b.currentStock * b.mrp,
    status: b.status,
  }))
}

export async function getProfitReport(tenantId: string, opts: { startDate?: Date; endDate?: Date }) {
  const where: any = { tenantId, footer: "pharmacy_sale", status: "paid" }
  if (opts.startDate || opts.endDate) {
    where.createdAt = {}
    if (opts.startDate) where.createdAt.gte = opts.startDate
    if (opts.endDate) where.createdAt.lte = opts.endDate
  }
  const invoices = await db.universalInvoice.findMany({
    where,
    include: { items: true },
  })
  let totalRevenue = 0, totalCost = 0, totalProfit = 0
  for (const inv of invoices) {
    for (const item of inv.items) {
      totalRevenue += item.totalAmount
      // Estimate cost from item.gstAmount + a 20% margin assumption (since we don't have per-item PTR on the invoice)
      // Phase 2 will link invoice items back to batches for exact cost.
      const estimatedCost = item.totalAmount / (1 + item.gstRate / 100) * 0.8 // rough: 80% of pre-GST price = cost
      totalCost += estimatedCost
      totalProfit += item.totalAmount - estimatedCost
    }
  }
  return { totalRevenue, totalCost, totalProfit, invoiceCount: invoices.length }
}

export async function getGSTR1Report(tenantId: string, month: number, year: number) {
  const startDate = new Date(year, month - 1, 1)
  const endDate = new Date(year, month, 0, 23, 59, 59)
  const invoices = await db.universalInvoice.findMany({
    where: { tenantId, footer: "pharmacy_sale", status: "paid", createdAt: { gte: startDate, lte: endDate } },
    include: { items: true },
  })
  // HSN-wise summary
  const hsnSummary: Record<string, { taxableValue: number; igst: number; cgst: number; sgst: number; quantity: number }> = {}
  for (const inv of invoices) {
    for (const item of inv.items) {
      const hsn = item.hsnCode || "3004"
      if (!hsnSummary[hsn]) hsnSummary[hsn] = { taxableValue: 0, igst: 0, cgst: 0, sgst: 0, quantity: 0 }
      const taxableValue = item.totalAmount / (1 + item.gstRate / 100)
      hsnSummary[hsn].taxableValue += taxableValue
      hsnSummary[hsn].quantity += item.quantity
      // For simplicity, we show total GST — the actual CGST/SGST vs IGST split
      // depends on whether the sale is intra-state or inter-state.
      const gstAmount = item.gstAmount
      if (gstAmount > 0) {
        hsnSummary[hsn].cgst += gstAmount / 2  // assume intra-state (50/50 split)
        hsnSummary[hsn].sgst += gstAmount / 2
      }
    }
  }
  return { month, year, totalInvoices: invoices.length, hsnSummary }
}

export async function getGSTR3BReport(tenantId: string, month: number, year: number) {
  const r1 = await getGSTR1Report(tenantId, month, year)
  let totalTaxableValue = 0, totalCGST = 0, totalSGST = 0, totalIGST = 0
  for (const hsn of Object.values(r1.hsnSummary)) {
    totalTaxableValue += hsn.taxableValue
    totalCGST += hsn.cgst
    totalSGST += hsn.sgst
    totalIGST += hsn.igst
  }
  return { month, year, totalTaxableValue, totalCGST, totalSGST, totalIGST, totalTax: totalCGST + totalSGST + totalIGST }
}

export async function getExpiryWriteOffReport(tenantId: string, opts: { startDate?: Date; endDate?: Date }) {
  const where: any = { tenantId, status: "returned" }
  if (opts.startDate || opts.endDate) {
    where.updatedAt = {}
    if (opts.startDate) where.updatedAt.gte = opts.startDate
    if (opts.endDate) where.updatedAt.lte = opts.endDate
  }
  const batches = await db.medBatch.findMany({
    where,
    include: { drug: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
  })
  return batches.map((b) => ({
    drugName: b.drug.name,
    batchNumber: b.batchNumber,
    expiryDate: b.expiryDate,
    quantityReturned: b.quantityReturned,
    writeOffValue: b.quantityReturned * b.ptr,
  }))
}
