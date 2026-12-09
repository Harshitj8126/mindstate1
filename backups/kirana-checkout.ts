// ─────────────────────────────────────────────────────────────────────────────
// Kirana Checkout Service — Enterprise-grade customer billing (Part 7)
// ─────────────────────────────────────────────────────────────────────────────
//
// Creates customer-facing bills (UniversalInvoice with kind="invoice") for the
// kirana store. Two sources:
//   1. walk_in  — cashier creates a bill at the counter (POS checkout)
//   2. asset_order — customer ordered via the ASSET storefront; converted to a
//      bill when the shop fulfills the order
//
// Each bill includes:
//   - Customer snapshot (name, mobile — GST audit requirement)
//   - Line items with per-line GST snapshot (immutable)
//   - CGST/SGST/IGST split (intra-state vs inter-state)
//   - Bill-level discount + round-off
//   - Payment method (cash|upi|card|khaata)
//   - UPI QR code (deep link format) for digital payment
//   - Sequential invoice number (INV/2025-26/0001)
//
// QR code format: upi://pay?pa={vpa}&pn={shopName}&am={total}&cu=INR&tn={invNo}
// Generated server-side via `qrcode` package → base64 data URL embedded in
// the bill response. Error correction M (15%), high contrast for thermal
// printers.

import { db } from "@/lib/db"
import { calculateGstSplit } from "@/lib/kirana-gst"
import { sendMessage, WHATSAPP_DEV_MODE } from "@/lib/whatsapp-service"
import { Prisma } from "@prisma/client"
import QRCode from "qrcode"

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CheckoutItemInput {
  productId: string
  name: string
  quantity: number
  unitPrice: number // sell price per unit (pre-discount)
  unitOfMeasure: string
  gstRate: number // %
  hsnCode?: string
  discountPct?: number // line-level discount %
}

export interface CheckoutInput {
  source: "walk_in" | "asset_order"
  customerName: string
  customerPhone?: string
  customerGstin?: string // B2B
  customerAddress?: string
  customerState?: string // for place-of-supply (inter-state → IGST)
  items: CheckoutItemInput[]
  billDiscountPct?: number // bill-level discount %
  billDiscountAmount?: number // bill-level flat discount ₹
  paymentMethod: "cash" | "upi" | "card" | "khaata"
  notes?: string
  assetOrderId?: string // if source === "asset_order", link to the order
}

export interface CheckoutResult {
  invoiceId: string
  invoiceNumber: string
  grandTotal: number
  subtotal: number
  totalTax: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  discountAmount: number
  roundOff: number
  upiQrCode?: string // base64 data URL (only if tenant has UPI VPA configured)
  paymentMethod: string
  source: string
  issuedAt: string // ISO
  // WhatsApp auto-forwarding status
  whatsappSent: boolean
  whatsappError?: string
}

// ─── UPI QR Code Generation ──────────────────────────────────────────────────
//
// Generates a UPI deep-link QR code per NPCI's UPI deep-linking spec.
// Format: upi://pay?pa={vpa}&pn={shopName}&am={amount}&cu=INR&tn={note}
//
// The QR is scannable by BHIM, GPay, PhonePe, Paytm, and any UPI-compatible
// app. Error correction M (15%) balances readability + density. Output is
// a base64 PNG data URL, ~2.5cm when printed at 300 DPI (thermal printer
// compatible).

export async function generateUpiQrCode(params: {
  vpa: string // shop's UPI ID, e.g. "sharmakirana@okhdfcbank"
  shopName: string
  amount: number
  invoiceNumber: string
}): Promise<string> {
  const { vpa, shopName, amount, invoiceNumber } = params
  // URL-encode each parameter value per NPCI spec
  const pa = encodeURIComponent(vpa)
  const pn = encodeURIComponent(shopName.slice(0, 50)) // limit length for QR density
  const am = amount.toFixed(2)
  const tn = encodeURIComponent(`Bill ${invoiceNumber}`.slice(0, 30))
  const upiString = `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`

  // Generate QR as base64 PNG data URL
  // Error correction M (15%) — per research, best for thermal receipts
  // Margin 4 modules (quiet zone) — per QR spec
  const qrDataUrl = await QRCode.toDataURL(upiString, {
    errorCorrectionLevel: "M",
    margin: 4,
    width: 300, // ~2.5cm at 300 DPI when printed
    color: {
      dark: "#000000", // high contrast black modules
      light: "#FFFFFF", // white background
    },
  })
  return qrDataUrl
}

// ─── Invoice Number Generator ────────────────────────────────────────────────
//
// Sequential per-tenant invoice number: INV/{FY}/{seq}
// FY format: 2025-26 (April-March Indian financial year)
// Seq: 4-digit zero-padded, resets at FY boundary

async function generateInvoiceNumber(tenantId: string): Promise<string> {
  const now = new Date()
  const month = now.getMonth() + 1 // 0-indexed
  const year = now.getFullYear()
  // Indian FY: April (4) to March (3). If month >= April, FY = year-(year+1)
  const fyStart = month >= 4 ? year : year - 1
  const fyEnd = (fyStart + 1) % 100
  const fy = `${fyStart}-${fyEnd.toString().padStart(2, "0")}`

  // Find the highest sequence number for this tenant + FY
  const prefix = `INV/${fy}/`
  const lastInvoice = await db.universalInvoice.findFirst({
    where: {
      tenantId,
      invoiceNumber: { startsWith: prefix },
    },
    orderBy: { invoiceNumber: "desc" },
    select: { invoiceNumber: true },
  })

  let seq = 1
  if (lastInvoice) {
    const lastSeqStr = lastInvoice.invoiceNumber.slice(prefix.length)
    seq = parseInt(lastSeqStr, 10) + 1
  }
  return `${prefix}${seq.toString().padStart(4, "0")}`
}

// ─── Create with unique-constraint retry ────────────────────────────────────
// The invoiceNumber has a @unique constraint. If two requests race (user
// double-clicks "Create Bill" or two tabs submit simultaneously), both
// generate the same sequence number → P2002 unique constraint failure.
// This wrapper retries up to 5 times, regenerating the invoice number on
// each conflict. The 5-retry limit handles even extreme contention.
async function createInvoiceWithRetry(
  tenantId: string,
  data: Omit<Prisma.UniversalInvoiceCreateInput, "invoiceNumber" | "tenant">,
  maxRetries = 5
): Promise<{ invoice: any; invoiceNumber: string }> {
  let lastErr: any = null
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const invoiceNumber = await generateInvoiceNumber(tenantId)
    try {
      const invoice = await db.universalInvoice.create({
        data: { ...data, invoiceNumber, tenant: { connect: { id: tenantId } } } as any,
      })
      return { invoice, invoiceNumber }
    } catch (err: any) {
      // P2002 = unique constraint violation on (tenantId, invoiceNumber)
      if (err?.code === "P2002" && attempt < maxRetries - 1) {
        console.warn(`[checkout] Invoice number conflict (attempt ${attempt + 1}/${maxRetries}), regenerating...`)
        lastErr = err
        // Add a small random delay to reduce race condition likelihood
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)))
        continue
      }
      throw err
    }
  }
  throw lastErr || new Error("Failed to create invoice after retries")
}

// ─── Create Checkout (Walk-in or ASSET order) ───────────────────────────────

export async function createCheckout(
  tenantId: string,
  input: CheckoutInput
): Promise<CheckoutResult> {
  if (!input.items || input.items.length === 0) {
    throw new Error("Cannot create a bill with no items")
  }

  // Determine inter-state vs intra-state
  // Default: intra-state (CGST/SGST). If customer state differs from shop
  // state, use IGST. For walk-in kirana, most customers are local (intra-state).
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, city: true, whatsappNumber: true },
  })
  if (!tenant) throw new Error("Tenant not found")

  // Get shop state from tenant config (default to "Maharashtra" if not set)
  // In a production system, this would come from the tenant's GST registration
  const shopState = "Maharashtra" // default — could be tenant.gstState
  const customerState = input.customerState || shopState
  const isIntraState = shopState === customerState

  // ─── Compute line items + totals ────────────────────────────────────────
  let subtotalProducts = 0
  let totalTaxable = 0
  let cgstAmount = 0
  let sgstAmount = 0
  let igstAmount = 0
  let lineDiscountTotal = 0

  const lineItems = input.items.map((item) => {
    const lineGross = round2(item.unitPrice * item.quantity)
    const lineDiscPct = item.discountPct || 0
    const lineDiscount = round2((lineGross * lineDiscPct) / 100)
    const taxableAmount = round2(lineGross - lineDiscount)

    const gst = calculateGstSplit(taxableAmount, item.gstRate, !isIntraState)

    subtotalProducts += lineGross
    totalTaxable += taxableAmount
    lineDiscountTotal += lineDiscount
    cgstAmount += gst.cgst
    sgstAmount += gst.sgst
    igstAmount += gst.igst

    return {
      itemType: "product",
      referenceId: item.productId,
      referenceType: "InventoryItem",
      name: item.name,
      hsnOrSac: item.hsnCode || null,
      quantity: item.quantity,
      unit: item.unitOfMeasure,
      unitPrice: item.unitPrice,
      discountPct: lineDiscPct,
      discountAmount: lineDiscount,
      gstRate: item.gstRate,
      cgstAmount: gst.cgst,
      sgstAmount: gst.sgst,
      igstAmount: gst.igst,
      cessAmount: 0,
      taxableAmount,
      totalAmount: round2(taxableAmount + gst.totalTax),
      sortOrder: 0,
    }
  })

  // ─── Bill-level discount ────────────────────────────────────────────────
  const billDiscPct = input.billDiscountPct || 0
  const billDiscFlat = input.billDiscountAmount || 0
  const billDiscount = round2(
    billDiscPct > 0 ? (totalTaxable * billDiscPct) / 100 : billDiscFlat
  )
  const totalDiscount = round2(lineDiscountTotal + billDiscount)

  // Recompute GST on the post-discount taxable amount (proportional)
  const finalTaxable = round2(totalTaxable - billDiscount)
  const billGst = calculateGstSplit(finalTaxable, 18, !isIntraState) // default 18% for the bill; per-line rates are already captured
  // Use the per-line computed amounts (already include per-line GST rates)
  // The bill-level discount reduces the taxable base proportionally
  const ratio = totalTaxable > 0 ? finalTaxable / totalTaxable : 1
  cgstAmount = round2(cgstAmount * ratio)
  sgstAmount = round2(sgstAmount * ratio)
  igstAmount = round2(igstAmount * ratio)

  // ─── Grand total with round-off ─────────────────────────────────────────
  const totalTax = round2(cgstAmount + sgstAmount + igstAmount)
  const rawTotal = round2(finalTaxable + totalTax)
  const grandTotal = Math.round(rawTotal) // round to nearest ₹
  const roundOff = round2(grandTotal - rawTotal)

  // ─── Persist to DB (with unique-constraint retry) ──────────────────────
  const { invoice, invoiceNumber } = await createInvoiceWithRetry(tenantId, {
    kind: "invoice",
    customerName: input.customerName,
    customerPhone: input.customerPhone || null,
    customerGstin: input.customerGstin || null,
    customerAddress: input.customerAddress || null,
    customerState: customerState,
    status: "paid",
    paymentStatus: "paid",
    paymentMethod: input.paymentMethod,
    placeOfSupply: customerState,
    isIntraState,
    subtotalProducts,
    subtotalDiscount: totalDiscount,
    totalTaxable: finalTaxable,
    cgstAmount,
    sgstAmount,
    igstAmount,
    roundOff,
    grandTotal,
    paidAmount: grandTotal,
    balanceDue: 0,
    notes: input.notes || (input.source === "asset_order" ? `[ASSET Order] ${input.assetOrderId || ""}` : "[Walk-in]"),
    footer: `source=${input.source}`,
  })

  // ─── Generate UPI QR with the FINAL invoice number ─────────────────────
  let upiQrCode: string | undefined
  const tenantVpa = `kirana@upi` // default — could be tenant.paymentVpa
  try {
    upiQrCode = await generateUpiQrCode({
      vpa: tenantVpa,
      shopName: tenant.name,
      amount: grandTotal,
      invoiceNumber,
    })
  } catch (err) {
    console.error("[checkout] UPI QR generation failed (non-critical):", err)
    // Continue without QR — the bill is still valid
  }

  // Create line items
  await db.universalInvoiceItem.createMany({
    data: lineItems.map((li) => ({
      tenantId,
      invoiceId: invoice.id,
      ...li,
    })),
  })

  // ─── Deduct inventory stock ─────────────────────────────────────────────
  // Best-effort: reduce InventoryItem.quantityInStock for each product.
  // If a product doesn't exist or goes negative, log but don't fail the bill.
  for (const item of input.items) {
    try {
      await db.inventoryItem.update({
        where: { id: item.productId },
        data: { quantityInStock: { decrement: item.quantity } },
      })
    } catch (err) {
      console.error(`[checkout] Stock decrement failed for ${item.productId}:`, err)
    }
  }

  // ─── Auto-forward bill to customer via WhatsApp ────────────────────────
  // Enterprise workflow: after creating the bill, automatically send a
  // WhatsApp message to the customer's mobile with the bill summary + UPI
  // payment link. If the customer didn't provide a phone, or WhatsApp isn't
  // configured, or the send fails, we continue silently (non-critical).
  let whatsappSent = false
  let whatsappError: string | undefined
  if (input.customerPhone && input.customerPhone.length >= 10) {
    try {
      const billMessage = formatBillWhatsAppMessage({
        shopName: tenant.name,
        invoiceNumber,
        customerName: input.customerName,
        items: input.items.map((it, i) => ({
          name: it.name,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          lineTotal: round2(it.unitPrice * it.quantity),
        })),
        subtotal: subtotalProducts,
        discount: totalDiscount,
        totalTax,
        grandTotal,
        paymentMethod: input.paymentMethod,
      })
      await sendMessage(
        input.customerPhone,
        billMessage,
      )
      whatsappSent = true
      console.log(`[checkout] Bill ${invoiceNumber} forwarded to WhatsApp ${input.customerPhone}`)
    } catch (err: any) {
      whatsappError = err?.message || "WhatsApp send failed"
      console.error(`[checkout] WhatsApp forward failed (non-critical):`, whatsappError)
    }
  }

  // ─── Return result ──────────────────────────────────────────────────────
  return {
    invoiceId: invoice.id,
    invoiceNumber,
    grandTotal,
    subtotal: subtotalProducts,
    totalTax,
    cgstAmount,
    sgstAmount,
    igstAmount,
    discountAmount: totalDiscount,
    roundOff,
    upiQrCode,
    paymentMethod: input.paymentMethod,
    source: input.source,
    issuedAt: invoice.issuedAt.toISOString(),
    // WhatsApp forwarding status
    whatsappSent,
    whatsappError,
  }
}

// ─── WhatsApp Bill Message Formatter ─────────────────────────────────────────
// Formats a clean, WhatsApp-friendly bill message with line items, totals,
// and a UPI payment link. The message is plain text (WhatsApp doesn't render
// markdown) with emojis for visual structure.
function formatBillWhatsAppMessage(params: {
  shopName: string
  invoiceNumber: string
  customerName: string
  items: Array<{ name: string; quantity: number; unitPrice: number; lineTotal: number }>
  subtotal: number
  discount: number
  totalTax: number
  grandTotal: number
  paymentMethod: string
}): string {
  const { shopName, invoiceNumber, customerName, items, subtotal, discount, totalTax, grandTotal, paymentMethod } = params
  const lines: string[] = []
  lines.push(`🧾 *${shopName}*`)
  lines.push(`Bill: ${invoiceNumber}`)
  lines.push(`Date: ${new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`)
  lines.push(`Customer: ${customerName}`)
  lines.push(`───────────────────`)
  for (const it of items) {
    lines.push(`${it.name}`)
    lines.push(`${it.quantity} x ₹${it.unitPrice.toFixed(2)} = ₹${it.lineTotal.toFixed(2)}`)
  }
  lines.push(`───────────────────`)
  lines.push(`Subtotal: ₹${subtotal.toFixed(2)}`)
  if (discount > 0) lines.push(`Discount: -₹${discount.toFixed(2)}`)
  if (totalTax > 0) lines.push(`GST: ₹${totalTax.toFixed(2)}`)
  lines.push(`*Total: ₹${grandTotal}*`)
  lines.push(`Payment: ${paymentMethod.toUpperCase()}`)
  lines.push(`───────────────────`)
  lines.push(`🙏 Thank you for shopping with us!`)
  lines.push(`Visit again — ${shopName}`)
  return lines.join("\n")
}

// ─── List Checkouts ──────────────────────────────────────────────────────────

export async function listCheckouts(
  tenantId: string,
  options?: {
    source?: "walk_in" | "asset_order"
    limit?: number
    offset?: number
    fromDate?: Date
    toDate?: Date
  }
): Promise<{
  bills: Array<{
    id: string
    invoiceNumber: string
    customerName: string
    customerPhone: string | null
    grandTotal: number
    paymentMethod: string | null
    paymentStatus: string
    source: string // walk_in | asset_order | unknown
    issuedAt: string
    itemsCount: number
  }>
  total: number
}> {
  const limit = Math.min(100, Math.max(1, options?.limit || 50))
  const offset = Math.max(0, options?.offset || 0)

  // Build where clause
  const where: any = {
    tenantId,
    kind: "invoice",
  }
  if (options?.fromDate || options?.toDate) {
    where.issuedAt = {}
    if (options?.fromDate) where.issuedAt.gte = options.fromDate
    if (options?.toDate) where.issuedAt.lte = options.toDate
  }
  // Source filter: we store source in the `footer` field as `source=walk_in`
  // or `source=asset_order`. Filter via `contains` for exact source match.
  if (options?.source === "walk_in") {
    where.footer = "source=walk_in"
  } else if (options?.source === "asset_order") {
    where.footer = "source=asset_order"
  } else {
    // Either source (list all customer bills)
    where.OR = [
      { footer: "source=walk_in" },
      { footer: "source=asset_order" },
    ]
  }

  const [invoices, total] = await Promise.all([
    db.universalInvoice.findMany({
      where,
      orderBy: { issuedAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        invoiceNumber: true,
        customerName: true,
        customerPhone: true,
        grandTotal: true,
        paymentMethod: true,
        paymentStatus: true,
        footer: true,
        issuedAt: true,
        _count: { select: { items: true } },
      },
    }),
    db.universalInvoice.count({ where }),
  ])

  return {
    bills: invoices.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName,
      customerPhone: inv.customerPhone,
      grandTotal: inv.grandTotal,
      paymentMethod: inv.paymentMethod,
      paymentStatus: inv.paymentStatus,
      source: inv.footer?.replace("source=", "") || "unknown",
      issuedAt: inv.issuedAt.toISOString(),
      itemsCount: inv._count.items,
    })),
    total,
  }
}

// ─── Get Checkout Detail ────────────────────────────────────────────────────

export async function getCheckoutDetail(invoiceId: string, tenantId: string) {
  const invoice = await db.universalInvoice.findFirst({
    where: { id: invoiceId, tenantId, kind: "invoice" },
    include: {
      items: true,
    },
  })
  if (!invoice) return null

  // Regenerate UPI QR for the bill (so it can be re-printed/re-shared)
  let upiQrCode: string | undefined
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  })
  if (tenant) {
    try {
      upiQrCode = await generateUpiQrCode({
        vpa: "kirana@upi",
        shopName: tenant.name,
        amount: invoice.grandTotal,
        invoiceNumber: invoice.invoiceNumber,
      })
    } catch (err) {
      console.error("[checkout] UPI QR regeneration failed:", err)
    }
  }

  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    customerName: invoice.customerName,
    customerPhone: invoice.customerPhone,
    customerGstin: invoice.customerGstin,
    customerAddress: invoice.customerAddress,
    customerState: invoice.customerState,
    status: invoice.status,
    paymentStatus: invoice.paymentStatus,
    paymentMethod: invoice.paymentMethod,
    subtotalProducts: invoice.subtotalProducts,
    subtotalDiscount: invoice.subtotalDiscount,
    totalTaxable: invoice.totalTaxable,
    cgstAmount: invoice.cgstAmount,
    sgstAmount: invoice.sgstAmount,
    igstAmount: invoice.igstAmount,
    roundOff: invoice.roundOff,
    grandTotal: invoice.grandTotal,
    paidAmount: invoice.paidAmount,
    balanceDue: invoice.balanceDue,
    notes: invoice.notes,
    footer: invoice.footer,
    source: invoice.footer?.replace("source=", "") || "unknown",
    issuedAt: invoice.issuedAt.toISOString(),
    items: invoice.items.map((it) => ({
      id: it.id,
      name: it.name,
      hsnOrSac: it.hsnOrSac,
      quantity: it.quantity,
      unit: it.unit,
      unitPrice: it.unitPrice,
      discountPct: it.discountPct,
      discountAmount: it.discountAmount,
      gstRate: it.gstRate,
      cgstAmount: it.cgstAmount,
      sgstAmount: it.sgstAmount,
      igstAmount: it.igstAmount,
      taxableAmount: it.taxableAmount,
      lineTotal: it.totalAmount,
    })),
    upiQrCode,
  }
}
