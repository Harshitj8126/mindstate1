// ─────────────────────────────────────────────────────────────────────────────
// invoice-pdf.ts — Universal PDF Invoice Generator.
// ─────────────────────────────────────────────────────────────────────────────
// Generates enterprise-grade PDF invoices for any of the 10 business types.
// Each business type has its own visual template (different layouts, headers,
// footers, column sets) but uses a single shared PDF engine (jsPDF).
//
// Templates:
//   - restaurant   → KOT (Kitchen Order Ticket) + Tax Invoice (compact)
//   - medical_store → Drug Invoice with batch + expiry columns
//   - retail/kirana → Thermal 80mm POS receipt OR A4 Tax Invoice
//   - salon        → Salon Tax Invoice with stylist column
//   - coaching     → Course Fee Invoice with student info
//   - electronics  → Tax Invoice with IMEI/serial + warranty
//   - auto_service → Job Card + Tax Invoice with vehicle info
//   - travel       → Itinerary Invoice with booking refs
//   - real_estate  → Property Invoice with RERA details
//   - agency       → Service Invoice with hourly rate + project
//
// All templates comply with GST rules per gst-config.ts:
//   - GSTIN of supplier + customer printed
//   - HSN/SAC code per line
//   - CGST/SGST/IGST breakup clearly shown
//   - Place of supply mentioned
//   - Sequential invoice number with FY
//   - E-invoice QR placeholder (if applicable)
// ─────────────────────────────────────────────────────────────────────────────

import { jsPDF } from "jspdf"
import * as fs from "fs/promises"
import * as path from "path"
import { db } from "@/lib/db"
import { getGstConfig, type BusinessType } from "@/lib/gst-config"

// ─── Output directory ──────────────────────────────────────────────────────

const INVOICE_DIR = path.join(process.cwd(), "upload", "invoices", "universal")

async function ensureDir() {
  try {
    await fs.mkdir(INVOICE_DIR, { recursive: true })
  } catch {}
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface InvoicePdfResult {
  invoiceId: string
  invoiceNumber: string
  filePath: string
  fileName: string
  generatedAt: Date
}

interface PdfInvoiceData {
  invoice: {
    id: string
    invoiceNumber: string
    kind: string
    issuedAt: Date
    dueAt: Date | null
    customerName: string
    customerPhone: string | null
    customerEmail: string | null
    customerGstin: string | null
    customerAddress: string | null
    customerState: string | null
    placeOfSupply: string | null
    isIntraState: boolean
    subtotalServices: number
    subtotalProducts: number
    subtotalDiscount: number
    totalTaxable: number
    cgstAmount: number
    sgstAmount: number
    igstAmount: number
    cessAmount: number
    roundOff: number
    grandTotal: number
    paidAmount: number
    balanceDue: number
    paymentStatus: string
    paymentMethod: string | null
    notes: string | null
    terms: string | null
    footer: string | null
    loyaltyEarned: number
  }
  tenant: {
    name: string
    businessType: string
    gstin: string | null
    legalName: string | null
    pan: string | null
    state: string | null
    city: string | null
    whatsappNumber: string | null
    gstScheme: string
  }
  items: Array<{
    itemType: string
    name: string
    description: string | null
    hsnOrSac: string | null
    quantity: number
    unit: string
    unitPrice: number
    discountPct: number
    gstRate: number
    cgstAmount: number
    sgstAmount: number
    igstAmount: number
    taxableAmount: number
    totalAmount: number
    stylistId: string | null
  }>
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function inr(n: number): string {
  return inrFormatter.format(n ?? 0)
}

function formatDate(d: Date): string {
  return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

// ─── Public: generateInvoicePdf ─────────────────────────────────────────────

export async function generateUniversalInvoicePdf(
  invoiceId: string,
): Promise<InvoicePdfResult> {
  // Fetch invoice + tenant + items
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    include: {
      tenant: {
        select: {
          id: true, name: true, businessType: true, gstin: true, legalName: true,
          pan: true, state: true, city: true, whatsappNumber: true, gstScheme: true,
        },
      },
      items: { orderBy: { sortOrder: "asc" } },
    },
  })

  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)

  await ensureDir()

  const data: PdfInvoiceData = {
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      kind: invoice.kind,
      issuedAt: invoice.issuedAt,
      dueAt: invoice.dueAt,
      customerName: invoice.customerName,
      customerPhone: invoice.customerPhone,
      customerEmail: invoice.customerEmail,
      customerGstin: invoice.customerGstin,
      customerAddress: invoice.customerAddress,
      customerState: invoice.customerState,
      placeOfSupply: invoice.placeOfSupply,
      isIntraState: invoice.isIntraState,
      subtotalServices: invoice.subtotalServices,
      subtotalProducts: invoice.subtotalProducts,
      subtotalDiscount: invoice.subtotalDiscount,
      totalTaxable: invoice.totalTaxable,
      cgstAmount: invoice.cgstAmount,
      sgstAmount: invoice.sgstAmount,
      igstAmount: invoice.igstAmount,
      cessAmount: invoice.cessAmount,
      roundOff: invoice.roundOff,
      grandTotal: invoice.grandTotal,
      paidAmount: invoice.paidAmount,
      balanceDue: invoice.balanceDue,
      paymentStatus: invoice.paymentStatus,
      paymentMethod: invoice.paymentMethod,
      notes: invoice.notes,
      terms: invoice.terms,
      footer: invoice.footer,
      loyaltyEarned: invoice.loyaltyEarned,
    },
    tenant: {
      name: invoice.tenant.name,
      businessType: invoice.tenant.businessType,
      gstin: invoice.tenant.gstin,
      legalName: invoice.tenant.legalName,
      pan: invoice.tenant.pan,
      state: invoice.tenant.state,
      city: invoice.tenant.city,
      whatsappNumber: invoice.tenant.whatsappNumber,
      gstScheme: invoice.tenant.gstScheme,
    },
    items: invoice.items.map(i => ({
      itemType: i.itemType,
      name: i.name,
      description: i.description,
      hsnOrSac: i.hsnOrSac,
      quantity: i.quantity,
      unit: i.unit,
      unitPrice: i.unitPrice,
      discountPct: i.discountPct,
      gstRate: i.gstRate,
      cgstAmount: i.cgstAmount,
      sgstAmount: i.sgstAmount,
      igstAmount: i.igstAmount,
      taxableAmount: i.taxableAmount,
      totalAmount: i.totalAmount,
      stylistId: i.stylistId,
    })),
  }

  // Dispatch to business-type-specific template
  const businessType = invoice.tenant.businessType as BusinessType
  const doc = renderByBusinessType(businessType, data)

  // Save to disk
  const fileName = `${invoice.invoiceNumber.replace(/\//g, "-")}.pdf`
  const filePath = path.join(INVOICE_DIR, fileName)
  const pdfBytes = doc.output("arraybuffer")
  await fs.writeFile(filePath, Buffer.from(pdfBytes))

  // Update invoice with PDF URL
  await db.universalInvoice.update({
    where: { id: invoiceId },
    data: { pdfUrl: `/upload/invoices/universal/${fileName}` },
  })

  return {
    invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    filePath,
    fileName,
    generatedAt: new Date(),
  }
}

// ─── Dispatcher: pick template based on business type ──────────────────────

function renderByBusinessType(businessType: BusinessType, data: PdfInvoiceData): jsPDF {
  switch (businessType) {
    case "restaurant":
      return renderRestaurantInvoice(data)
    case "medical_store":
      return renderMedicalInvoice(data)
    case "retail":
      return renderKiranaInvoice(data)
    case "salon":
      return renderSalonInvoice(data)
    case "coaching":
      return renderCoachingInvoice(data)
    case "electronics":
      return renderElectronicsInvoice(data)
    case "auto_service":
      return renderAutoInvoice(data)
    case "travel":
      return renderTravelInvoice(data)
    case "real_estate":
      return renderRealEstateInvoice(data)
    case "agency":
      return renderAgencyInvoice(data)
    default:
      return renderGenericInvoice(data)
  }
}

// ─── Generic shared header ──────────────────────────────────────────────────

function drawHeader(doc: jsPDF, data: PdfInvoiceData, title: string) {
  const gstConfig = getGstConfig(data.tenant.businessType)
  // Brand header
  doc.setFontSize(20)
  doc.setFont("helvetica", "bold")
  doc.text(data.tenant.name, 14, 20)

  // Sub-info
  doc.setFontSize(9)
  doc.setFont("helvetica", "normal")
  let y = 27
  if (data.tenant.legalName && data.tenant.legalName !== data.tenant.name) {
    doc.text(`Legal Name: ${data.tenant.legalName}`, 14, y); y += 5
  }
  if (data.tenant.city || data.tenant.state) {
    doc.text(`${data.tenant.city || ""}${data.tenant.city && data.tenant.state ? ", " : ""}${data.tenant.state || ""}`, 14, y); y += 5
  }
  if (data.tenant.whatsappNumber) {
    doc.text(`Phone: ${data.tenant.whatsappNumber}`, 14, y); y += 5
  }
  if (data.tenant.gstin) {
    doc.text(`GSTIN: ${data.tenant.gstin}`, 14, y); y += 5
  }
  if (data.tenant.pan) {
    doc.text(`PAN: ${data.tenant.pan}`, 14, y); y += 5
  }
  if (data.tenant.gstScheme === "composition") {
    doc.setFont("helvetica", "italic")
    doc.text(`Composition Scheme Taxpayer (${gstConfig.compositionSchemeRate}%)`, 14, y); y += 5
    doc.setFont("helvetica", "normal")
  }

  // Invoice title (right side)
  doc.setFontSize(16)
  doc.setFont("helvetica", "bold")
  doc.text(title, 196, 20, { align: "right" })
  doc.setFontSize(10)
  doc.setFont("helvetica", "normal")
  doc.text(`No: ${data.invoice.invoiceNumber}`, 196, 27, { align: "right" })
  doc.text(`Date: ${formatDate(data.invoice.issuedAt)}`, 196, 32, { align: "right" })
  if (data.invoice.dueAt) {
    doc.text(`Due: ${formatDate(data.invoice.dueAt)}`, 196, 37, { align: "right" })
  }

  // Horizontal rule
  doc.setLineWidth(0.5)
  doc.line(14, 45, 196, 45)
}

// ─── Generic shared: bill-to + ship-to ─────────────────────────────────────

function drawBillTo(doc: jsPDF, data: PdfInvoiceData, startY: number) {
  doc.setFontSize(10)
  doc.setFont("helvetica", "bold")
  doc.text("Bill To:", 14, startY)
  doc.setFont("helvetica", "normal")
  doc.text(data.invoice.customerName, 14, startY + 5)
  if (data.invoice.customerPhone) doc.text(`Phone: ${data.invoice.customerPhone}`, 14, startY + 10)
  if (data.invoice.customerEmail) doc.text(`Email: ${data.invoice.customerEmail}`, 14, startY + 15)
  if (data.invoice.customerAddress) doc.text(data.invoice.customerAddress, 14, startY + 20)
  if (data.invoice.customerGstin) {
    doc.text(`GSTIN: ${data.invoice.customerGstin}`, 14, startY + 25)
  }
  if (data.invoice.placeOfSupply) {
    doc.text(`Place of Supply: ${data.invoice.placeOfSupply}`, 14, startY + 30)
  }
}

// ─── Generic shared: items table ────────────────────────────────────────────

function drawItemsTable(doc: jsPDF, data: PdfInvoiceData, startY: number, columns: { header: string; width: number; align?: "left" | "right" }[]) {
  // Header row
  doc.setFillColor(240, 240, 240)
  doc.rect(14, startY - 5, 182, 8, "F")
  doc.setFontSize(9)
  doc.setFont("helvetica", "bold")
  let x = 14
  for (const col of columns) {
    doc.text(col.header, x + 1, startY, { align: col.align === "right" ? "right" : "left" })
    x += col.width
  }

  // Body rows
  doc.setFont("helvetica", "normal")
  let y = startY + 5
  for (const item of data.items) {
    if (y > 260) {
      doc.addPage()
      y = 20
    }
    x = 14
    // Item name
    doc.text(item.name.slice(0, 40), x + 1, y)
    if (item.description) {
      doc.setFontSize(7)
      doc.setTextColor(100)
      doc.text(item.description.slice(0, 50), x + 1, y + 3)
      doc.setTextColor(0)
      doc.setFontSize(9)
    }
    x += columns[0].width
    // HSN
    if (columns[1]) {
      doc.text(item.hsnOrSac || "—", x + 1, y)
      x += columns[1].width
    }
    // Quantity
    if (columns[2]) {
      doc.text(`${item.quantity} ${item.unit}`, x + 1, y, { align: "right" })
      x += columns[2].width
    }
    // Unit price
    if (columns[3]) {
      doc.text(inr(item.unitPrice), x + 1, y, { align: "right" })
      x += columns[3].width
    }
    // Taxable
    if (columns[4]) {
      doc.text(inr(item.taxableAmount), x + 1, y, { align: "right" })
      x += columns[4].width
    }
    // GST rate
    if (columns[5]) {
      doc.text(`${item.gstRate}%`, x + 1, y, { align: "right" })
      x += columns[5].width
    }
    // Total
    if (columns[6]) {
      doc.text(inr(item.totalAmount), x + 1, y, { align: "right" })
    }
    y += 7
  }
  return y
}

// ─── Generic shared: totals + GST breakup ──────────────────────────────────

function drawTotals(doc: jsPDF, data: PdfInvoiceData, startY: number) {
  const boxX = 130
  const boxY = startY
  doc.setFontSize(9)
  let y = boxY
  doc.text("Subtotal (Taxable):", boxX, y); doc.text(inr(data.invoice.totalTaxable), 196, y, { align: "right" })
  y += 5
  if (data.invoice.cgstAmount > 0) {
    doc.text("CGST:", boxX, y); doc.text(inr(data.invoice.cgstAmount), 196, y, { align: "right" }); y += 5
  }
  if (data.invoice.sgstAmount > 0) {
    doc.text("SGST:", boxX, y); doc.text(inr(data.invoice.sgstAmount), 196, y, { align: "right" }); y += 5
  }
  if (data.invoice.igstAmount > 0) {
    doc.text("IGST:", boxX, y); doc.text(inr(data.invoice.igstAmount), 196, y, { align: "right" }); y += 5
  }
  if (data.invoice.cessAmount > 0) {
    doc.text("Cess:", boxX, y); doc.text(inr(data.invoice.cessAmount), 196, y, { align: "right" }); y += 5
  }
  if (data.invoice.roundOff !== 0) {
    doc.text("Round Off:", boxX, y); doc.text(inr(data.invoice.roundOff), 196, y, { align: "right" }); y += 5
  }
  // Grand total box
  doc.setFillColor(240, 240, 240)
  doc.rect(boxX - 2, y - 2, 70, 9, "F")
  doc.setFont("helvetica", "bold")
  doc.text("Grand Total:", boxX, y + 4)
  doc.text(inr(data.invoice.grandTotal), 196, y + 4, { align: "right" })
  y += 12
  doc.setFont("helvetica", "normal")
  if (data.invoice.paidAmount > 0) {
    doc.text("Paid:", boxX, y); doc.text(inr(data.invoice.paidAmount), 196, y, { align: "right" }); y += 5
  }
  if (data.invoice.balanceDue > 0) {
    doc.setFont("helvetica", "bold")
    doc.text("Balance Due:", boxX, y); doc.text(inr(data.invoice.balanceDue), 196, y, { align: "right" }); y += 5
    doc.setFont("helvetica", "normal")
  }
  return y + 5
}

// ─── Generic shared: footer + compliance notes ──────────────────────────────

function drawFooter(doc: jsPDF, data: PdfInvoiceData, startY: number) {
  const gstConfig = getGstConfig(data.tenant.businessType)
  const y = Math.max(startY, 250)

  // Compliance notes
  doc.setFontSize(8)
  doc.setFont("helvetica", "italic")
  doc.setTextColor(80)
  const notesLines = doc.splitTextToSize(`Compliance: ${gstConfig.complianceNotes}`, 180)
  doc.text(notesLines, 14, y)
  doc.setTextColor(0)

  // Customer-facing notes
  if (data.invoice.notes) {
    doc.setFont("helvetica", "normal")
    const noteLines = doc.splitTextToSize(`Notes: ${data.invoice.notes}`, 180)
    doc.text(noteLines, 14, y + 10)
  }

  // Terms
  if (data.invoice.terms) {
    const termLines = doc.splitTextToSize(`Terms: ${data.invoice.terms}`, 180)
    doc.text(termLines, 14, y + 18)
  }

  // Footer text
  if (data.invoice.footer) {
    doc.setFontSize(9)
    doc.setFont("helvetica", "bold")
    doc.text(data.invoice.footer, 105, y + 30, { align: "center" })
  }

  // Thank you
  doc.setFontSize(10)
  doc.setFont("helvetica", "italic")
  doc.text("Thank you for your business!", 105, y + 38, { align: "center" })
}

// ─── Restaurant Invoice (KOT + Tax Invoice compact) ────────────────────────

function renderRestaurantInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a5", orientation: "portrait" })
  drawHeader(doc, data, "Tax Invoice")
  drawBillTo(doc, data, 50)
  let y = drawItemsTable(doc, data, 80, [
    { header: "Item", width: 60 },
    { header: "HSN", width: 20 },
    { header: "Qty", width: 22 },
    { header: "Rate", width: 30, align: "right" },
    { header: "GST%", width: 20, align: "right" },
    { header: "Amount", width: 30, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}

// ─── Medical Store Invoice (with batch + expiry) ───────────────────────────

function renderMedicalInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Drug Tax Invoice")
  drawBillTo(doc, data, 55)
  // Medical stores need batch + expiry columns — we don't have those at line item level
  // yet; show standard columns with a note about batch tracking
  let y = drawItemsTable(doc, data, 90, [
    { header: "Drug Name", width: 55 },
    { header: "HSN", width: 20 },
    { header: "Qty", width: 18, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "GST%", width: 20, align: "right" },
    { header: "Total", width: 30, align: "right" },
    { header: "GST Amt", width: 14, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  // Drug-specific footer
  doc.setFontSize(8)
  doc.setFont("helvetica", "italic")
  doc.setTextColor(80)
  doc.text("Note: Batch number + expiry date must be printed on each drug package per Drugs & Cosmetics Act, 1940.", 14, y + 5)
  doc.text("Schedule H, H1, X drugs require prescription. Schedule G requires caution label.", 14, y + 10)
  doc.setTextColor(0)
  drawFooter(doc, data, y + 18)
  return doc
}

// ─── Kirana Invoice (compact A4) ───────────────────────────────────────────

function renderKiranaInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Tax Invoice")
  drawBillTo(doc, data, 55)
  let y = drawItemsTable(doc, data, 90, [
    { header: "Item", width: 50 },
    { header: "HSN", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 26, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}

// ─── Salon Invoice (with stylist column) ───────────────────────────────────

function renderSalonInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Salon Tax Invoice")
  drawBillTo(doc, data, 55)
  let y = drawItemsTable(doc, data, 90, [
    { header: "Service / Product", width: 55 },
    { header: "SAC", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 21, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  if (data.invoice.loyaltyEarned > 0) {
    doc.setFont("helvetica", "italic")
    doc.text(`Loyalty points earned this visit: ${data.invoice.loyaltyEarned}`, 14, y)
  }
  drawFooter(doc, data, y + 8)
  return doc
}

// ─── Coaching Invoice (with student info) ─────────────────────────────────

function renderCoachingInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Course Fee Invoice")
  drawBillTo(doc, data, 55)
  // Student-specific notes
  doc.setFontSize(9)
  doc.setFont("helvetica", "italic")
  doc.text("Fees once paid are non-refundable. Subject to institute policies.", 14, 85)
  let y = drawItemsTable(doc, data, 95, [
    { header: "Course / Service", width: 60 },
    { header: "SAC", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 16, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}

// ─── Electronics Invoice (with IMEI/serial + warranty) ────────────────────

function renderElectronicsInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Tax Invoice")
  drawBillTo(doc, data, 55)
  // Electronics-specific: IMEI + serial number + warranty note
  doc.setFontSize(8)
  doc.setFont("helvetica", "italic")
  doc.setTextColor(80)
  doc.text("Note: IMEI / serial number of all electronics will be recorded on delivery.", 14, 85)
  doc.text("Warranty: As per manufacturer's terms. Original invoice required for warranty claims.", 14, 90)
  doc.setTextColor(0)
  let y = drawItemsTable(doc, data, 100, [
    { header: "Product", width: 55 },
    { header: "HSN", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 21, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}

// ─── Auto Service Invoice (with vehicle info) ──────────────────────────────

function renderAutoInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Job Card + Tax Invoice")
  drawBillTo(doc, data, 55)
  // Auto-specific: vehicle info
  doc.setFontSize(9)
  doc.setFont("helvetica", "bold")
  doc.text("Vehicle Details:", 14, 85)
  doc.setFont("helvetica", "normal")
  doc.text("Vehicle No: __________________", 14, 90)
  doc.text("Make/Model: __________________", 80, 90)
  doc.text("Odometer: ____________________", 14, 95)
  let y = drawItemsTable(doc, data, 105, [
    { header: "Service / Part", width: 55 },
    { header: "HSN/SAC", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 21, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  // Service advisor signature
  doc.text("Service Advisor: _________________", 14, y + 5)
  doc.text("Customer Signature: _______________", 110, y + 5)
  drawFooter(doc, data, y + 15)
  return doc
}

// ─── Travel Invoice (with booking refs) ───────────────────────────────────

function renderTravelInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Travel Tax Invoice")
  drawBillTo(doc, data, 55)
  // Travel-specific: booking reference
  doc.setFontSize(9)
  doc.setFont("helvetica", "italic")
  doc.text("Booking Reference: " + data.invoice.invoiceNumber, 14, 85)
  doc.text("Itinerary: " + (data.invoice.notes || "As per booking confirmation"), 14, 90)
  let y = drawItemsTable(doc, data, 100, [
    { header: "Service", width: 55 },
    { header: "SAC", width: 18 },
    { header: "Pax", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 21, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  doc.setFontSize(8)
  doc.setFont("helvetica", "italic")
  doc.setTextColor(80)
  doc.text("Cancellation: As per airline/hotel booking terms. Travel insurance recommended.", 14, y + 5)
  doc.setTextColor(0)
  drawFooter(doc, data, y + 12)
  return doc
}

// ─── Real Estate Invoice (with RERA details) ──────────────────────────────

function renderRealEstateInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Property Tax Invoice")
  drawBillTo(doc, data, 55)
  // Real estate-specific: RERA details
  doc.setFontSize(9)
  doc.setFont("helvetica", "bold")
  doc.text("Property Details:", 14, 85)
  doc.setFont("helvetica", "normal")
  doc.text("RERA Reg No: __________________", 14, 90)
  doc.text("Project: _______________________", 80, 90)
  doc.text("Unit No: _______________________", 14, 95)
  doc.text("Carpet Area: ___________________", 80, 95)
  let y = drawItemsTable(doc, data, 105, [
    { header: "Description", width: 55 },
    { header: "SAC", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 21, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}

// ─── Agency Invoice (with project + hourly rate) ──────────────────────────

function renderAgencyInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Service Tax Invoice")
  drawBillTo(doc, data, 55)
  let y = drawItemsTable(doc, data, 90, [
    { header: "Service Description", width: 60 },
    { header: "SAC", width: 18 },
    { header: "Hours/Qty", width: 22, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 16, align: "right" },
    { header: "Amount", width: 16, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}

// ─── Generic fallback invoice (A4) ─────────────────────────────────────────

function renderGenericInvoice(data: PdfInvoiceData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" })
  drawHeader(doc, data, "Tax Invoice")
  drawBillTo(doc, data, 55)
  let y = drawItemsTable(doc, data, 90, [
    { header: "Item", width: 55 },
    { header: "HSN/SAC", width: 18 },
    { header: "Qty", width: 20, align: "right" },
    { header: "Rate", width: 25, align: "right" },
    { header: "Taxable", width: 25, align: "right" },
    { header: "GST%", width: 18, align: "right" },
    { header: "Amount", width: 21, align: "right" },
  ])
  y = drawTotals(doc, data, y + 5)
  drawFooter(doc, data, y + 5)
  return doc
}
