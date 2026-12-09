// src/lib/r6-backoffice/gst-manager.ts
//
// R6 Back-Office Assistant — Phase 4: Cross-Vertical GST Manager.
//
// The actual GST filing is per-GSTIN (one return per business, regardless of how
// many verticals the business has). This file aggregates all UniversalInvoice
// rows across all verticals into a single cross-vertical GSTR-1 + GSTR-3B report.
//
// Phase 4 replaces the kirana-gst-report.ts stub (which only handled kirana).
//
// Phase 4 Do Not #1: Do NOT file GST directly to the government portal.
// Phase 4 Do Not #3: Do NOT skip the nil return case (zero outward supplies).

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6Gstr1Report {
  tenantId: string
  gstin: string
  taxPeriod: string
  filingDate: Date
  b2bInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerGstin: string
    customerName: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
    total: number
    placeOfSupply: string
  }>
  b2cInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerName: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
    total: number
    placeOfSupply: string
  }>
  creditDebitNotes: Array<{
    noteNumber: string
    noteDate: string
    noteType: "C" | "D"
    originalInvoiceNumber: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
  }>
  hsnSummary: Array<{
    hsnCode: string
    description: string
    quantity: number
    totalValue: number
    taxRate: number
    igst: number
    cgst: number
    sgst: number
  }>
  totalB2bTaxableValue: number
  totalB2cTaxableValue: number
  totalIgst: number
  totalCgst: number
  totalSgst: number
  totalTaxableValue: number
  totalTax: number
  totalInvoiceValue: number
  sources: Array<{ vertical: string; invoiceCount: number; taxableValue: number }>
}

export interface R6Gstr3bReport {
  tenantId: string
  gstin: string
  taxPeriod: string
  filingDate: Date
  // Table 3.1: Outward supplies
  outwardSupplies: {
    totalTaxableValue: number
    totalOutputTax: number
    igst: number
    cgst: number
    sgst: number
  }
  // Table 4: Input Tax Credit
  itc: {
    totalIgcAvailable: number
    igst: number
    cgst: number
    sgst: number
  }
  // Net tax payable
  netTaxPayable: {
    igst: number
    cgst: number
    sgst: number
    total: number
  }
  totalInvoiceCount: number
  sources: Array<{ vertical: string; invoiceCount: number; taxableValue: number }>
}

// ─── 1.1 composeCrossVerticalGstr1 ─────────────────────────────────────────────

export async function composeCrossVerticalGstr1(
  tenantId: string,
  month: number,
  year: number,
): Promise<R6Gstr1Report> {
  const monthStart = new Date(year, month - 1, 1)
  const monthEnd = new Date(year, month, 1)

  // Load all invoices for the month
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      kind: { in: ["invoice", "credit_note"] },
      issuedAt: { gte: monthStart, lt: monthEnd },
      status: { notIn: ["void", "cancelled"] },
    },
    select: {
      id: true,
      invoiceNumber: true,
      kind: true,
      customerGstin: true,
      customerName: true,
      customerState: true,
      placeOfSupply: true,
      isIntraState: true,
      subtotalProducts: true,
      subtotalServices: true,
      subtotalDiscount: true,
      totalTaxable: true,
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true,
      cessAmount: true,
      grandTotal: true,
      issuedAt: true,
      parentId: true,
    },
  }).catch(() => [])

  // Get GSTIN from tenant
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { gstin: true, businessType: true, name: true, state: true },
  }).catch(() => null)

  const gstin = tenant?.gstin || ""

  // Separate B2B (has customerGstin) vs B2C (no customerGstin)
  const b2bInvoices: R6Gstr1Report["b2bInvoices"] = []
  const b2cInvoices: R6Gstr1Report["b2cInvoices"] = []
  const creditDebitNotes: R6Gstr1Report["creditDebitNotes"] = []

  for (const inv of invoices) {
    if (inv.kind === "credit_note") {
      creditDebitNotes.push({
        noteNumber: inv.invoiceNumber,
        noteDate: inv.issuedAt.toISOString().slice(0, 10),
        noteType: "C" as const,
        originalInvoiceNumber: inv.parentId || "",
        taxableValue: inv.totalTaxable,
        igst: inv.igstAmount,
        cgst: inv.cgstAmount,
        sgst: inv.sgstAmount,
      })
      continue
    }

    const placeOfSupply = inv.placeOfSupply || inv.customerState || tenant?.state || ""
    const taxableValue = inv.totalTaxable
    const total = inv.grandTotal

    if (inv.customerGstin) {
      // B2B
      b2bInvoices.push({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.issuedAt.toISOString().slice(0, 10),
        customerGstin: inv.customerGstin,
        customerName: inv.customerName || "Unknown",
        taxableValue,
        igst: inv.igstAmount,
        cgst: inv.cgstAmount,
        sgst: inv.sgstAmount,
        total,
        placeOfSupply,
      })
    } else {
      // B2C
      b2cInvoices.push({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.issuedAt.toISOString().slice(0, 10),
        customerName: inv.customerName || "Unknown",
        taxableValue,
        igst: inv.igstAmount,
        cgst: inv.cgstAmount,
        sgst: inv.sgstAmount,
        total,
        placeOfSupply,
      })
    }
  }

  // HSN summary — aggregate by HSN code from invoice items
  const hsnMap = new Map<string, { hsnCode: string; description: string; quantity: number; totalValue: number; taxRate: number; igst: number; cgst: number; sgst: number }>()

  const invoiceIds = invoices.filter((i) => i.kind === "invoice").map((i) => i.id)
  if (invoiceIds.length > 0) {
    const items = await db.universalInvoiceItem.findMany({
      where: { tenantId, invoiceId: { in: invoiceIds } },
      select: { hsnOrSac: true, name: true, quantity: true, taxableAmount: true, gstRate: true, igstAmount: true, cgstAmount: true, sgstAmount: true },
    }).catch(() => [])

    for (const item of items) {
      const hsnCode = item.hsnOrSac || "9999"
      if (!hsnMap.has(hsnCode)) {
        hsnMap.set(hsnCode, { hsnCode, description: item.name || "Unknown", quantity: 0, totalValue: 0, taxRate: item.gstRate || 0, igst: 0, cgst: 0, sgst: 0 })
      }
      const entry = hsnMap.get(hsnCode)!
      entry.quantity += item.quantity || 0
      entry.totalValue += item.taxableAmount || 0
      entry.igst += item.igstAmount || 0
      entry.cgst += item.cgstAmount || 0
      entry.sgst += item.sgstAmount || 0
    }
  }

  const hsnSummary = Array.from(hsnMap.values())

  // Compute totals
  const totalB2bTaxableValue = b2bInvoices.reduce((s, i) => s + i.taxableValue, 0)
  const totalB2cTaxableValue = b2cInvoices.reduce((s, i) => s + i.taxableValue, 0)
  const totalIgst = [...b2bInvoices, ...b2cInvoices].reduce((s, i) => s + i.igst, 0)
  const totalCgst = [...b2bInvoices, ...b2cInvoices].reduce((s, i) => s + i.cgst, 0)
  const totalSgst = [...b2bInvoices, ...b2cInvoices].reduce((s, i) => s + i.sgst, 0)
  const totalTaxableValue = totalB2bTaxableValue + totalB2cTaxableValue
  const totalTax = totalIgst + totalCgst + totalSgst
  const totalInvoiceValue = [...b2bInvoices, ...b2cInvoices].reduce((s, i) => s + i.total, 0)

  // Source breakdown
  const sources = [{ vertical: tenant?.businessType || "unknown", invoiceCount: invoices.length, taxableValue: totalTaxableValue }]

  const monthName = new Date(year, month - 1).toLocaleString("en-IN", { month: "long" })

  return {
    tenantId,
    gstin,
    taxPeriod: `${monthName} ${year}`,
    filingDate: new Date(),
    b2bInvoices,
    b2cInvoices,
    creditDebitNotes,
    hsnSummary,
    totalB2bTaxableValue,
    totalB2cTaxableValue,
    totalIgst,
    totalCgst,
    totalSgst,
    totalTaxableValue,
    totalTax,
    totalInvoiceValue,
    sources,
  }
}

// ─── 1.2 generateGstr1Report ────────────────────────────────────────────────────
//
// Generates a JSON report from composeCrossVerticalGstr1. Returns a JSON string
// that can be downloaded or sent to the GSTN portal (the portal accepts JSON).

export async function generateGstr1Report(
  tenantId: string,
  month: number,
  year: number,
): Promise<{ json: string; report: R6Gstr1Report }> {
  const report = await composeCrossVerticalGstr1(tenantId, month, year)
  return {
    json: JSON.stringify(report, null, 2),
    report,
  }
}

// ─── 1.3 generateGstr3bReport ───────────────────────────────────────────────────
//
// Generates the GSTR-3B summary return. GSTR-3B is a single-page form that
// summarizes outward supplies (from GSTR-1) + ITC + net tax payable.

export async function generateGstr3bReport(
  tenantId: string,
  month: number,
  year: number,
): Promise<{ json: string; report: R6Gstr3bReport }> {
  // Use GSTR-1 as the base
  const gstr1 = await composeCrossVerticalGstr1(tenantId, month, year)

  // Load ITC from bills (input tax credit = GST paid on purchases)
  const monthStart = new Date(year, month - 1, 1)
  const monthEnd = new Date(year, month, 1)
  const bills = await db.bill.findMany({
    where: { tenantId, billDate: { gte: monthStart, lt: monthEnd } },
    select: { totalCGST: true, totalSGST: true, totalIGST: true },
  }).catch(() => [])

  const itcCgst = bills.reduce((s, b) => s + (b.totalCGST || 0), 0)
  const itcSgst = bills.reduce((s, b) => s + (b.totalSGST || 0), 0)
  const itcIgst = bills.reduce((s, b) => s + (b.totalIGST || 0), 0)
  const totalItc = itcCgst + itcSgst + itcIgst

  // Net tax payable = output tax - ITC
  const netIgst = Math.max(0, gstr1.totalIgst - itcIgst)
  const netCgst = Math.max(0, gstr1.totalCgst - itcCgst)
  const netSgst = Math.max(0, gstr1.totalSgst - itcSgst)
  const netTaxPayableTotal = netIgst + netCgst + netSgst

  const monthName = new Date(year, month - 1).toLocaleString("en-IN", { month: "long" })

  const report: R6Gstr3bReport = {
    tenantId,
    gstin: gstr1.gstin,
    taxPeriod: `${monthName} ${year}`,
    filingDate: new Date(),
    outwardSupplies: {
      totalTaxableValue: gstr1.totalTaxableValue,
      totalOutputTax: gstr1.totalTax,
      igst: gstr1.totalIgst,
      cgst: gstr1.totalCgst,
      sgst: gstr1.totalSgst,
    },
    itc: {
      totalIgcAvailable: totalItc,
      igst: itcIgst,
      cgst: itcCgst,
      sgst: itcSgst,
    },
    netTaxPayable: {
      igst: netIgst,
      cgst: netCgst,
      sgst: netSgst,
      total: netTaxPayableTotal,
    },
    totalInvoiceCount: gstr1.b2bInvoices.length + gstr1.b2cInvoices.length,
    sources: gstr1.sources,
  }

  return {
    json: JSON.stringify(report, null, 2),
    report,
  }
}
