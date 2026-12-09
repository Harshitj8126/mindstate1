// src/lib/order-invoice-service.ts
//
// ASSET marketplace order → UniversalInvoice generator — Phase 1C.
//
// When a marketplace order is paid (paymentStatus = captured or
// cod_collected), the merchant can issue a GST-compliant invoice. This
// service reads the immutable order snapshots (customer + items + delivery)
// and writes a UniversalInvoice + UniversalInvoiceItem rows that mirror
// the existing salon/clinic/elec invoice pattern.
//
// Phase 1C implements the BASIC GST split:
//   - if tenant.state == customer.state → CGST + SGST (50/50 split of total tax)
//   - else → IGST (full tax as IGST)
//
// Phase 4 will replace this with the full place-of-supply engine (handles
// exports, SEZ, reverse charge, composition dealers, exempt items, cess,
// and the e-invoice IRN/QR pipeline). For Phase 1C, intra-state vs inter-
// state is the only determination.
//
// Invoice numbering: "INV/{fy}/{seq:04d}" — sequential per tenant per FY.
// FY 2026-27 covers 1 April 2026 → 31 March 2027 (Indian financial year).

import { db } from "@/lib/db"

// ─── Helpers ───────────────────────────────────────────────────────────────

/** Returns the Indian financial-year tag for a date, e.g. "2026-27". */
function fyTag(d: Date): string {
  const year = d.getFullYear()
  // FY starts April 1. Jan-Mar belong to previous FY.
  if (d.getMonth() < 3) {
    // Jan/Feb/Mar of `year` → FY = (year-1)-(year)
    return `${year - 1}-${String(year).slice(-2)}`
  }
  return `${year}-${String(year + 1).slice(-2)}`
}

/** Sequential invoice number per tenant per FY, e.g. "INV/2026-27/0001". */
async function nextInvoiceNumber(tenantId: string): Promise<string> {
  const fy = fyTag(new Date())
  // Count existing invoices for this tenant + FY. The invoiceNumber is
  // unique per tenant, so we use the prefix "INV/{fy}/" as a startsWith
  // filter and count matches.
  const prefix = `INV/${fy}/`
  const count = await db.universalInvoice.count({
    where: {
      tenantId,
      invoiceNumber: { startsWith: prefix },
    },
  })
  return `${prefix}${String(count + 1).padStart(4, "0")}`
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── Per-line tax computation ───────────────────────────────────────────────

interface ItemInvoiceRow {
  tenantId: string
  invoiceId: string
  itemType: string
  referenceId: string | null
  referenceType: string | null
  name: string
  description: string | null
  hsnOrSac: string | null
  quantity: number
  unit: string
  unitPrice: number
  gstRate: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  taxableAmount: number
  totalAmount: number
  sortOrder: number
}

// ─── generateInvoiceForOrder ───────────────────────────────────────────────

export async function generateInvoiceForOrder(orderId: string) {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
  })
  if (!order) throw new Error("Order not found")
  // MarketplaceOrder has no Prisma relation to Tenant — fetch separately.
  const tenant = await db.tenant.findUnique({
    where: { id: order.tenantId },
    select: { state: true, name: true, gstin: true, legalName: true },
  })
  if (!tenant) throw new Error("Tenant not found for order")

  // Already has an invoice? Return the existing one (idempotent).
  if (order.invoiceId) {
    const existing = await db.universalInvoice.findUnique({
      where: { id: order.invoiceId },
      include: { items: true, taxSnapshot: true },
    })
    if (existing) return existing
  }

  const customerSnap = parseJson<any>(order.customerSnapshotJson, {})
  const itemsSnap = parseJson<any[]>(order.itemsSnapshotJson, [])

  // Use the full place-of-supply engine (Phase 4)
  let isIntraState: boolean
  let placeOfSupply: string
  try {
    const { determinePlaceOfSupply } = await import("./place-of-supply-service")
    const pos = await determinePlaceOfSupply(order.id)
    isIntraState = !pos.isInterState
    placeOfSupply = pos.state || ""
  } catch (e) {
    // Fallback to basic check if place-of-supply-service fails
    console.warn("[invoice] Place-of-supply engine failed, using basic check:", e)
    const customerState =
      customerSnap?.address?.state ||
      customerSnap?.state ||
      null
    const tenantState = tenant.state || ""
    isIntraState = !!(tenantState && customerState && tenantState === customerState)
    placeOfSupply = customerState || tenantState
  }

  // Compute per-line taxable + tax amounts.
  // unitPrice + lineTotal are in PAISE. Convert to rupees for the
  // UniversalInvoice (which stores Float INR).
  let totalTaxable = 0
  let totalCgst = 0
  let totalSgst = 0
  let totalIgst = 0
  let subtotalProducts = 0

  const itemRows: Omit<ItemInvoiceRow, "invoiceId">[] = itemsSnap.map((item: any, idx: number) => {
    const unitPricePaise = Number(item.unitPrice || 0)
    const lineTotalPaise = Number(item.lineTotal || 0)
    const qty = Number(item.quantity || 1)
    const gstRate = Number(item.gstRate || 0)
    const isInclusive = item.isInclusiveGst !== false // default true for ASSET
    // Inclusive: tax is embedded in lineTotal.
    // Exclusive: tax = lineTotal * gstRate / 100, taxable = lineTotal.
    const taxablePaise = isInclusive
      ? Math.round(lineTotalPaise / (1 + gstRate / 100))
      : lineTotalPaise
    const taxPaise = isInclusive
      ? lineTotalPaise - taxablePaise
      : Math.round((lineTotalPaise * gstRate) / 100)
    const taxableRupees = taxablePaise / 100
    const taxRupees = taxPaise / 100
    const unitPriceRupees = unitPricePaise / 100

    // Split tax into CGST/SGST (intra-state) or IGST (inter-state).
    const cgst = isIntraState ? taxRupees / 2 : 0
    const sgst = isIntraState ? taxRupees / 2 : 0
    const igst = isIntraState ? 0 : taxRupees

    totalTaxable += taxableRupees
    totalCgst += cgst
    totalSgst += sgst
    totalIgst += igst
    subtotalProducts += unitPriceRupees * qty

    return {
      tenantId: order.tenantId,
      itemType: "product",
      referenceId: item.listingId || null,
      referenceType: "AssetListing",
      name: item.title || "Item",
      description: item.variantName || null,
      hsnOrSac: item.hsn || null,
      quantity: qty,
      unit: "pcs",
      unitPrice: unitPriceRupees,
      gstRate,
      cgstAmount: cgst,
      sgstAmount: sgst,
      igstAmount: igst,
      taxableAmount: taxableRupees,
      totalAmount: lineTotalPaise / 100,
      sortOrder: idx,
    }
  })

  const grandTotalRupees = order.grandTotalPaise / 100

  const invoiceNumber = await nextInvoiceNumber(order.tenantId)

  // Use a transaction so the invoice + items + order link are atomic.
  const invoice = await db.$transaction(async (tx) => {
    const inv = await tx.universalInvoice.create({
      data: {
        tenantId: order.tenantId,
        kind: "invoice",
        invoiceNumber,
        customerName: customerSnap?.name || "Customer",
        customerPhone: customerSnap?.phone || null,
        customerEmail: customerSnap?.email || null,
        customerAddress: customerSnap?.address
          ? [
              customerSnap.address.line1,
              customerSnap.address.line2,
              customerSnap.address.city,
              customerSnap.address.state,
              customerSnap.address.pincode,
            ]
              .filter(Boolean)
              .join(", ")
          : null,
        customerState: placeOfSupply || null,
        status: "paid",
        paymentStatus: "paid",
        paymentMethod: order.paymentMethod || null,
        issuedAt: new Date(),
        paidAt: new Date(),
        placeOfSupply: placeOfSupply || tenant.state || null,
        isIntraState,
        subtotalProducts,
        totalTaxable,
        cgstAmount: totalCgst,
        sgstAmount: totalSgst,
        igstAmount: totalIgst,
        grandTotal: grandTotalRupees,
      },
    })
    await tx.universalInvoiceItem.createMany({
      data: itemRows.map((r) => ({ ...r, invoiceId: inv.id })),
    })
    // Link the order to the invoice
    await tx.marketplaceOrder.update({
      where: { id: orderId },
      data: { invoiceId: inv.id },
    })
    return inv
  })

  // Re-fetch with relations for the return value
  return db.universalInvoice.findUnique({
    where: { id: invoice.id },
    include: { items: true, taxSnapshot: true },
  })
}

// ─── getInvoiceForOrder ─────────────────────────────────────────────────────

export async function getInvoiceForOrder(orderId: string) {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { invoiceId: true },
  })
  if (!order || !order.invoiceId) return null
  return db.universalInvoice.findUnique({
    where: { id: order.invoiceId },
    include: { items: true, taxSnapshot: true },
  })
}
