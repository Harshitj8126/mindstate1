// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — PDF Invoice generator (Part 6: Super POS + BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// Generates a printable PDF invoice for a kirana POS sale. Uses jsPDF (A4
// portrait, mm units). Header has shop name + invoice number + date. Body has
// customer info + items table (#, Item, Qty, Price, Total). Footer has totals
// breakdown (subtotal, discount, tax, grand total) + payment breakdown +
// customer khaata balance + "Thank you & Please Visit Again".

import { db } from "@/lib/db"
import { jsPDF } from "jspdf"
import * as fs from "fs/promises"
import * as path from "path"

const INVOICE_DIR = path.join(process.cwd(), "upload", "invoices")

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function inr(n: number): string {
  return inrFormatter.format(n ?? 0)
}

export interface InvoicePdfResult {
  invoiceId: string
  invoiceNumber: string
  filePath: string
  fileName: string
  generatedAt: Date
}

/**
 * Generate a PDF invoice for an OrderEvent. Saves the file to
 * upload/invoices/{invoiceNumber}.pdf and returns the absolute path.
 */
export async function generateInvoicePdf(
  tenantId: string,
  invoiceId: string
): Promise<InvoicePdfResult> {
  const order = await db.orderEvent.findFirst({
    where: { tenantId, id: invoiceId },
    include: {
      customer: {
        select: { id: true, name: true, phone: true, address: true, khaataBalance: true },
      },
      tenant: {
        select: { id: true, name: true, city: true, whatsappNumber: true },
      },
    },
  })

  if (!order) {
    throw new Error(`Invoice ${invoiceId} not found for tenant ${tenantId}`)
  }

  const storeDirectory = await db.storeDirectory.findUnique({
    where: { tenantId },
    select: { name: true, phone: true, address: true, city: true, upiVpa: true, upiName: true },
  })

  const shopName = storeDirectory?.name || order.tenant.name
  const shopAddress = [storeDirectory?.address, storeDirectory?.city || order.tenant.city]
    .filter(Boolean)
    .join(", ")
  const shopPhone = storeDirectory?.phone || order.tenant.whatsappNumber || ""

  const items: Array<{
    productId: string
    name: string
    qty: number
    price: number
    mrp?: number | null
    gstRate?: number
    category?: string
    lineTotal: number
    lineTax?: number
  }> = JSON.parse(order.items || "[]")

  // ─── Build the PDF (A4 portrait, mm) ──────────────────────────────────────
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  const pageWidth = 210
  const margin = 14
  const contentWidth = pageWidth - margin * 2

  let y = 16

  // ─── Header ────────────────────────────────────────────────────────────────
  doc.setFont("helvetica", "bold")
  doc.setFontSize(20)
  doc.text(shopName, margin, y)

  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  if (shopAddress) {
    y += 6
    doc.text(shopAddress, margin, y)
  }
  if (shopPhone) {
    y += 4
    doc.text(`Phone: ${shopPhone}`, margin, y)
  }
  if (storeDirectory?.upiVpa) {
    y += 4
    doc.text(`UPI: ${storeDirectory.upiVpa}`, margin, y)
  }

  // Right-aligned: invoice meta
  y = 16
  doc.setFont("helvetica", "bold")
  doc.setFontSize(14)
  doc.text("TAX INVOICE", pageWidth - margin, y, { align: "right" })

  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  y += 6
  doc.text(`Invoice No: ${order.invoiceNumber ?? order.id}`, pageWidth - margin, y, { align: "right" })
  y += 4
  doc.text(`Date: ${formatDate(order.createdAt)}`, pageWidth - margin, y, { align: "right" })
  y += 4
  doc.text(`Time: ${formatTime(order.createdAt)}`, pageWidth - margin, y, { align: "right" })
  if (order.upiReference) {
    y += 4
    doc.text(`UPI Ref: ${order.upiReference}`, pageWidth - margin, y, { align: "right" })
  }

  // ─── Divider ───────────────────────────────────────────────────────────────
  y = Math.max(y, 50) + 4
  doc.setDrawColor(0)
  doc.setLineWidth(0.3)
  doc.line(margin, y, pageWidth - margin, y)
  y += 6

  // ─── Customer section ──────────────────────────────────────────────────────
  doc.setFont("helvetica", "bold")
  doc.setFontSize(10)
  doc.text("Bill To:", margin, y)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  if (order.customerName) {
    y += 5
    doc.text(order.customerName, margin, y)
  }
  if (order.customerPhone) {
    y += 4
    doc.text(`Phone: ${order.customerPhone}`, margin, y)
  }
  if (order.customer?.address) {
    y += 4
    doc.text(order.customer.address, margin, y)
  }
  if (order.customer && order.customer.khaataBalance > 0.001) {
    y += 4
    doc.text(
      `Previous outstanding: ${inr(order.customer.khaataBalance)}`,
      margin,
      y
    )
  }

  y += 8

  // ─── Items table ───────────────────────────────────────────────────────────
  // Columns: # | Item | Qty | Price | Total
  const colX = {
    no: margin,
    item: margin + 8,
    qty: margin + 110,
    price: margin + 140,
    total: pageWidth - margin,
  }
  const rowHeight = 6

  // Table header
  doc.setFillColor(240, 240, 240)
  doc.rect(margin, y - 4, contentWidth, rowHeight, "F")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(9)
  doc.text("#", colX.no, y, { baseline: "middle" })
  doc.text("Item", colX.item, y, { baseline: "middle" })
  doc.text("Qty", colX.qty, y, { align: "center", baseline: "middle" })
  doc.text("Price", colX.price, y, { align: "right", baseline: "middle" })
  doc.text("Total", colX.total, y, { align: "right", baseline: "middle" })
  y += rowHeight

  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)

  let idx = 1
  for (const item of items) {
    if (y > 270) {
      // Add page break
      doc.addPage()
      y = 20
      doc.setFont("helvetica", "bold")
      doc.text("#", colX.no, y, { baseline: "middle" })
      doc.text("Item", colX.item, y, { baseline: "middle" })
      doc.text("Qty", colX.qty, y, { align: "center", baseline: "middle" })
      doc.text("Price", colX.price, y, { align: "right", baseline: "middle" })
      doc.text("Total", colX.total, y, { align: "right", baseline: "middle" })
      y += rowHeight
      doc.setFont("helvetica", "normal")
    }
    doc.text(String(idx), colX.no, y, { baseline: "middle" })
    const itemName = item.name.length > 55 ? item.name.slice(0, 53) + "…" : item.name
    doc.text(itemName, colX.item, y, { baseline: "middle" })
    doc.text(`${item.qty} ${item.gstRate !== undefined ? `(${item.gstRate}% GST)` : ""}`.trim(), colX.qty, y, { align: "center", baseline: "middle" })
    doc.text(inr(item.price), colX.price, y, { align: "right", baseline: "middle" })
    doc.text(inr(item.lineTotal), colX.total, y, { align: "right", baseline: "middle" })
    y += rowHeight
    idx++
  }

  // ─── Totals ────────────────────────────────────────────────────────────────
  y += 4
  doc.setDrawColor(0)
  doc.setLineWidth(0.3)
  doc.line(margin, y, pageWidth - margin, y)
  y += 6

  const totalsXLabel = pageWidth - margin - 50
  const totalsXValue = pageWidth - margin

  doc.setFontSize(10)
  doc.text("Subtotal:", totalsXLabel, y)
  doc.text(inr(order.subtotal), totalsXValue, y, { align: "right" })
  y += 5

  if (order.discountAmount > 0) {
    doc.text("Discount:", totalsXLabel, y)
    doc.text(`- ${inr(order.discountAmount)}`, totalsXValue, y, { align: "right" })
    y += 5
  }

  doc.text("Tax (GST):", totalsXLabel, y)
  doc.text(inr(order.taxAmount), totalsXValue, y, { align: "right" })
  y += 5

  if (order.previousDueAmount > 0) {
    doc.text("Previous Due:", totalsXLabel, y)
    doc.text(inr(order.previousDueAmount), totalsXValue, y, { align: "right" })
    y += 5
  }

  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.text("Grand Total:", totalsXLabel, y)
  doc.text(inr(order.totalAmount), totalsXValue, y, { align: "right" })
  y += 8

  // ─── Payment breakdown ─────────────────────────────────────────────────────
  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  doc.text(`Payment Mode: ${order.paymentMode.toUpperCase()}`, margin, y)
  y += 5
  doc.text(`Paid: ${inr(order.paidAmount)}`, margin, y)
  if (order.creditApplied > 0) {
    doc.text(`Credit Applied: ${inr(order.creditApplied)}`, margin + 50, y)
  }
  y += 5
  if (order.changeReturned > 0) {
    doc.text(`Change Returned: ${inr(order.changeReturned)}`, margin, y)
    y += 5
  }
  doc.text(`Payment Status: ${order.paymentStatus.toUpperCase()}`, margin, y)
  y += 5

  if (order.customer && order.customer.khaataBalance > 0.001) {
    y += 2
    doc.setFont("helvetica", "bold")
    doc.text(`Outstanding Khaata Balance: ${inr(order.customer.khaataBalance)}`, margin, y)
    doc.setFont("helvetica", "normal")
    y += 6
  }

  // ─── Footer ────────────────────────────────────────────────────────────────
  y = 270
  doc.setDrawColor(0)
  doc.setLineWidth(0.3)
  doc.line(margin, y, pageWidth - margin, y)
  y += 6
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text("Thank you & Please Visit Again!", pageWidth / 2, y, { align: "center" })
  y += 5
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.text(
    "This is a computer-generated invoice and does not require a signature.",
    pageWidth / 2,
    y,
    { align: "center" }
  )

  // ─── Save ──────────────────────────────────────────────────────────────────
  await fs.mkdir(INVOICE_DIR, { recursive: true })
  const fileName = `${order.invoiceNumber ?? order.id}.pdf`
  const filePath = path.join(INVOICE_DIR, fileName)
  const bytes = doc.output("arraybuffer")
  await fs.writeFile(filePath, Buffer.from(bytes))

  return {
    invoiceId: order.id,
    invoiceNumber: order.invoiceNumber ?? order.id,
    filePath,
    fileName,
    generatedAt: new Date(),
  }
}

// ─── Date formatters ─────────────────────────────────────────────────────────
function formatDate(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(d)
}

function formatTime(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(d)
}
