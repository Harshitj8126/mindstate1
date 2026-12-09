// gst-billing-service.ts — Electronics-specific GST routing + e-invoice + e-way bill.
//
// Electronics ERP Phase 1.
//
// Wraps the existing kirana-gst helpers for electronics. Routes CGST/SGST vs
// IGST via place-of-supply (intra-state vs inter-state), creates a
// UniversalInvoice from the ElecSale, and (Phase 2 stub) generates the
// e-invoice IRN/QR + e-way bill via kirana-gst's partner API.
//
// Phase 1 records the invoice + computes tax split. The e-invoice / e-way
// bill functions are stubbed — Phase 2 will wire them to the actual partner.

import { db } from "../db"
import {
  calculateInvoiceGst,
  type InvoiceLineInput,
} from "../kirana-gst"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SaleInvoiceInput {
  customerName: string
  customerPhone?: string
  customerEmail?: string
  customerGstin?: string
  customerAddress?: string
  customerState?: string
  placeOfSupply?: string
  paymentMethod?: string
  splitPayments?: any
  invoiceDate?: Date
  dueDate?: Date
  notes?: string
}

export interface GstReportResult {
  month: number
  fy: string
  gstr1: {
    totalB2bInvoices: number
    totalB2cInvoices: number
    totalTaxableValue: number
    totalCgst: number
    totalSgst: number
    totalIgst: number
    grandTotal: number
  }
  gstr3b: {
    totalTaxableValue: number
    totalOutputTax: number
    totalItcClaimable: number
    netTaxPayable: number
  }
}

// ─── createSaleInvoice ──────────────────────────────────────────────────────────

export async function createSaleInvoice(
  tenantId: string,
  saleId: string,
  input: SaleInvoiceInput,
) {
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    include: {
      product: {
        select: { id: true, name: true, brand: true, model: true, hsnCode: true, gstRate: true, price: true },
      },
      branch: { select: { id: true, state: true, name: true, branchCode: true } },
    },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)
  if (sale.universalInvoiceId) {
    throw new Error(`Sale ${saleId} already has an invoice`)
  }

  // Supplier state from branch (or default to tenant state).
  const supplierState = sale.branch?.state ?? input.customerState ?? null
  const buyerState = input.customerState ?? null
  const placeOfSupply = input.placeOfSupply ?? buyerState ?? supplierState
  const isInterState = !!(supplierState && buyerState && supplierState !== buyerState)

  // Build the invoice line.
  const line: InvoiceLineInput = {
    name: `${sale.product.brand} ${sale.product.name}`.trim(),
    hsnCode: sale.product.hsnCode,
    quantity: 1,
    unitPrice: sale.salePrice,
    gstRate: sale.product.gstRate ?? 18,
  }

  const breakdown = calculateInvoiceGst([line], supplierState, buyerState)

  // Generate a sequential invoice number per tenant: INV/{fy}/{seq:04d}
  const invoiceDate = input.invoiceDate ?? new Date()
  const invoiceNumber = await generateInvoiceNo(tenantId, invoiceDate)

  const invoice = await db.$transaction(async (tx) => {
    const created = await tx.universalInvoice.create({
      data: {
        tenantId,
        kind: "invoice",
        invoiceNumber,
        customerName: input.customerName,
        customerPhone: input.customerPhone ?? null,
        customerEmail: input.customerEmail ?? null,
        customerGstin: input.customerGstin ?? null,
        customerAddress: input.customerAddress ?? null,
        customerState: buyerState,
        status: "sent",
        paymentStatus: "paid",
        paymentMethod: input.paymentMethod ?? null,
        splitPaymentsJson: input.splitPayments ? JSON.stringify(input.splitPayments) : null,
        issuedAt: invoiceDate,
        dueAt: input.dueDate ?? null,
        placeOfSupply: placeOfSupply ?? null,
        isIntraState: !isInterState,
        subtotalProducts: breakdown.subtotal,
        totalTaxable: breakdown.subtotal,
        cgstAmount: breakdown.totalCGST,
        sgstAmount: breakdown.totalSGST,
        igstAmount: breakdown.totalIGST,
        grandTotal: breakdown.grandTotal,
        paidAmount: breakdown.grandTotal,
        balanceDue: 0,
        notes: input.notes ?? null,
        branchId: sale.branch?.id ?? null,
        templateName: "electronics",
        createdAt: invoiceDate,
      },
    })

    await tx.universalInvoiceItem.create({
      data: {
        tenantId,
        invoiceId: created.id,
        itemType: "product",
        referenceId: sale.productId,
        referenceType: "ElecProduct",
        name: line.name,
        hsnOrSac: line.hsnCode ?? null,
        quantity: 1,
        unit: "pcs",
        unitPrice: sale.salePrice,
        gstRate: line.gstRate,
        cgstAmount: breakdown.items[0].cgst,
        sgstAmount: breakdown.items[0].sgst,
        igstAmount: breakdown.items[0].igst,
        taxableAmount: breakdown.items[0].taxableValue,
        totalAmount: breakdown.items[0].total,
        sortOrder: 1,
      },
    })

    await tx.elecSale.update({
      where: { id: saleId },
      data: { universalInvoiceId: created.id },
    })

    return created
  })

  return invoice
}

// ─── generateEInvoice (Phase 2 stub) ─────────────────────────────────────────

export async function generateEInvoice(tenantId: string, invoiceId: string) {
  const invoice = await db.universalInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    select: { id: true, grandTotal: true, customerGstin: true, eInvoiceData: true },
  })
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)
  if (invoice.eInvoiceData) {
    return { alreadyGenerated: true, eInvoiceData: JSON.parse(invoice.eInvoiceData) }
  }

  // Phase 2: call the actual e-invoice partner API. For Phase 1, we record
  // a placeholder IRN + QR (so the schema column has data + the audit trail
  // can demonstrate the flow end-to-end without external dependency).
  const eInvoiceData = {
    irn: `IRN-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ackNo: `ACK${Date.now()}`,
    ackDate: new Date().toISOString(),
    signedQrCode: null,
    placeholder: true,
  }

  await db.universalInvoice.update({
    where: { id: invoiceId },
    data: { eInvoiceData: JSON.stringify(eInvoiceData) },
  })

  return { generated: true, eInvoiceData }
}

// ─── generateEWayBill (Phase 2 stub) ─────────────────────────────────────────

export async function generateEWayBill(
  tenantId: string,
  invoiceId: string,
  input: { transporterId: string; vehicleNo?: string; transportMode?: string },
) {
  const invoice = await db.universalInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    select: { id: true },
  })
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)

  // Phase 2: call the actual e-way bill partner API. For Phase 1, we
  // generate a placeholder 12-digit e-way bill number + record metadata.
  const eWayBillNo = `38${Date.now().toString().slice(-10)}`

  // Find the linked sale to record eWayBillNo on it.
  const sale = await db.elecSale.findFirst({
    where: { universalInvoiceId: invoiceId, tenantId },
    select: { id: true },
  })
  if (sale) {
    await db.elecSale.update({
      where: { id: sale.id },
      data: {
        eWayBillNo,
        splitPaymentsJson: JSON.stringify({
          transporterId: input.transporterId,
          vehicleNo: input.vehicleNo ?? null,
          transportMode: input.transportMode ?? "road",
        }),
      },
    })
  }

  return {
    eWayBillNo,
    transporterId: input.transporterId,
    vehicleNo: input.vehicleNo ?? null,
    transportMode: input.transportMode ?? "road",
    placeholder: true,
  }
}

// ─── getGstForProduct ──────────────────────────────────────────────────────────

export async function getGstForProduct(tenantId: string, productId: string) {
  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, name: true, hsnCode: true, gstRate: true, price: true },
  })
  if (!product) throw new Error(`Product ${productId} not found`)

  return {
    productId: product.id,
    productName: product.name,
    hsnCode: product.hsnCode,
    gstRate: product.gstRate,
    intraStateSplit: {
      cgst: (product.gstRate ?? 0) / 2,
      sgst: (product.gstRate ?? 0) / 2,
      igst: 0,
    },
    interStateSplit: {
      cgst: 0,
      sgst: 0,
      igst: product.gstRate ?? 0,
    },
  }
}

// ─── getGstReport ────────────────────────────────────────────────────────────────

export async function getGstReport(
  tenantId: string,
  month: number, // 1-12
  fy: string, // "2026-27"
): Promise<GstReportResult> {
  // Parse FY into start/end years. "2026-27" → 2026 (start year).
  const startYear = parseInt(fy.split("-")[0], 10)
  // Indian FY: April of start year → March of next year.
  const startDate = new Date(startYear, 3, 1) // April 1
  const endDate = new Date(startYear + 1, 3, 1) // April 1 next year
  // Filter to the given month within the FY.
  const monthStart = new Date(startYear, month - 1, 1)
  if (month < 4) monthStart.setFullYear(startYear + 1)
  const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1)

  // Sanity-check the month falls within the FY.
  if (monthStart < startDate || monthStart >= endDate) {
    throw new Error(`Month ${month} is not within FY ${fy}`)
  }

  // Pull electronics invoices for this month.
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      kind: "invoice",
      issuedAt: { gte: monthStart, lt: monthEnd },
    },
    select: {
      id: true,
      customerGstin: true,
      isIntraState: true,
      totalTaxable: true,
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true,
      grandTotal: true,
      items: {
        where: { referenceType: "ElecProduct" },
        select: { taxableAmount: true },
      },
    },
  })

  // Filter to invoices that have at least one electronics line item.
  const elecInvoices = invoices.filter((inv) => inv.items.length > 0)
  const elecTaxable = elecInvoices.reduce((s, inv) => {
    return s + inv.items.reduce((si, it) => si + it.taxableAmount, 0)
  }, 0)
  const elecCgst = elecInvoices.reduce((s, inv) => s + inv.cgstAmount, 0)
  const elecSgst = elecInvoices.reduce((s, inv) => s + inv.sgstAmount, 0)
  const elecIgst = elecInvoices.reduce((s, inv) => s + inv.igstAmount, 0)
  const elecGrandTotal = elecInvoices.reduce((s, inv) => s + inv.grandTotal, 0)

  const b2bCount = elecInvoices.filter((i) => !!i.customerGstin).length
  const b2cCount = elecInvoices.length - b2bCount

  const totalOutputTax = elecCgst + elecSgst + elecIgst

  return {
    month,
    fy,
    gstr1: {
      totalB2bInvoices: b2bCount,
      totalB2cInvoices: b2cCount,
      totalTaxableValue: elecTaxable,
      totalCgst: elecCgst,
      totalSgst: elecSgst,
      totalIgst: elecIgst,
      grandTotal: elecGrandTotal,
    },
    gstr3b: {
      totalTaxableValue: elecTaxable,
      totalOutputTax,
      totalItcClaimable: 0, // Phase 1: ITC requires supplier-side purchase bills — placeholder.
      netTaxPayable: totalOutputTax,
    },
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function generateInvoiceNo(tenantId: string, date: Date): Promise<string> {
  const fy = fiscalYear(date)
  const prefix = `INV/${fy}/`
  const count = await db.universalInvoice.count({
    where: { tenantId, invoiceNumber: { startsWith: prefix } },
  })
  return `${prefix}${String(count + 1).padStart(4, "0")}`
}

function fiscalYear(date: Date): string {
  const year = date.getFullYear()
  const month = date.getMonth()
  if (month >= 3) return `${year}-${String(year + 1).slice(-2)}`
  return `${year - 1}-${String(year).slice(-2)}`
}
