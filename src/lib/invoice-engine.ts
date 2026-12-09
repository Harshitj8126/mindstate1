// ─────────────────────────────────────────────────────────────────────────────
// invoice-engine.ts — Universal Invoice Generator.
// ─────────────────────────────────────────────────────────────────────────────
// One engine to create invoices for all 10 business types. Built on per-type
// GST config (gst-config.ts) + per-line tax snapshot (UniversalInvoiceTax —
// akaunting pattern for GST audit) + sequential FY-wise numbering
// (crater-style placeholder format: {{PREFIX}}/{{FY}}/{{SEQ:4}}).
//
// Public API:
//   - generateInvoiceNumber(tenantId, kind?)         — sequential INV/2025-26/0001
//   - createInvoice(tenantId, input)                — full invoice with tax snapshot
//   - recordPayment(invoiceId, amount, method, ...)  — atomic payment + status update
//   - finalizeInvoice(invoiceId)                    — sets paid + computes loyalty
//   - voidInvoice(invoiceId, reason)                — cancellation with audit
//   - getGstReport(tenantId, from, to)               — GSTR-1 export
//   - getDayCashReconciliation(tenantId, date)      — daily cash report
//
// Designed to be used by:
//   - Salon POS billing (already wired in salon-billing.ts — to migrate)
//   - Kirana POS billing (kirana-invoice.ts — to migrate)
//   - Restaurant POS (existing)
//   - Medical store POS (existing)
//   - Electronics, auto, travel, real_estate, agency invoices
//
// Inspired by:
//   - akaunting (MIT) polymorphic Document model + per-line tax snapshot
//   - crater (MIT) SerialNumberFormatter placeholder parser
//   - invoice-ninja checkEntityNumber retry loop (collision-resistant)
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { getGstConfig, isIntraState, lookupHsn, isExemptItem, type BusinessType } from "@/lib/gst-config"

// ─── Types ──────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface InvoiceLineItem {
  itemType: "service" | "product" | "package" | "fee" | "discount"
  referenceId?: string
  referenceType?: string // SalonService|InventoryItem|RestaurantMenuItem|MedDrug|ElecProduct etc.
  name: string
  description?: string
  quantity: number
  unit?: string
  unitPrice: number
  discountPct?: number
  // GST overrides (optional — if not provided, looked up via gst-config)
  gstRate?: number
  hsnOrSac?: string
  // For service items: who performed (commission tracking)
  stylistId?: string
}

export interface CreateInvoiceInput {
  kind?: "invoice" | "credit_note" | "purchase_bill" | "quotation" | "estimate" | "proforma"
  customerId?: string
  appointmentId?: string
  customerName: string
  customerPhone?: string
  customerEmail?: string
  customerGstin?: string
  customerAddress?: string
  customerState?: string
  items: InvoiceLineItem[]
  // Optional metadata
  notes?: string
  internalNotes?: string
  terms?: string
  footer?: string
  dueAt?: Date
  referenceNumber?: string
  appointmentId?: string
  paymentStatus?: "unpaid" | "partial" | "paid"
  paymentMethod?: string
  paidAmount?: number
  cashierId?: string
  branchId?: string
  createdBy?: string
  templateName?: string
}

export interface InvoiceResult {
  invoiceId: string
  invoiceNumber: string
  kind: string
  status: string
  paymentStatus: string
  subtotal: number
  totalTaxable: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  cessAmount: number
  roundOff: number
  grandTotal: number
  paidAmount: number
  balanceDue: number
  items: Array<{
    id: string
    name: string
    hsnOrSac: string | null
    quantity: number
    unitPrice: number
    gstRate: number
    cgstAmount: number
    sgstAmount: number
    igstAmount: number
    taxableAmount: number
    totalAmount: number
  }>
  taxSnapshot: Array<{
    taxName: string
    taxRate: number
    taxComponent: string
    hsnOrSac: string | null
    taxableAmount: number
    taxAmount: number
  }>
}

// ─── Constants ───────────────────────────────────────────────────────────────

const ROUND_TOLERANCE = 0.05 // ₹0.05 tolerance for round-off adjustment

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function getFinancialYear(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = date.getMonth() // 0=Jan
  // Indian FY: April 1 to March 31
  if (month < 3) return `${year - 1}-${String(year).slice(-2)}`
  return `${year}-${String(year + 1).slice(-2)}`
}

/**
 * Format an invoice number using crater-style placeholders:
 *   {{PREFIX}}/{{FY}}/{{SEQ:4}}
 *   → SALON/2025-26/0001
 */
function formatInvoiceNumber(prefix: string, fy: string, seq: number, padLength = 4): string {
  return `${prefix}/${fy}/${String(seq).padStart(padLength, "0")}`
}

// ─── Public: generateInvoiceNumber ──────────────────────────────────────────

/**
 * Generate the next sequential invoice number for a tenant + invoice kind.
 * Uses the Counter table with name pattern `{kind}-{fyYear}` (e.g. invoice-2025-26).
 * The counter auto-resets each FY because the FY is part of the counter name.
 *
 * Implements invoice-ninja's checkEntityNumber retry loop (up to 100 attempts)
 * for collision resistance on concurrent inserts.
 */
export async function generateInvoiceNumber(
  tenantId: string,
  kind: string = "invoice",
): Promise<ServiceResult<{ invoiceNumber: string; fyYear: string; seq: number }>> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) return { success: false, error: "Tenant not found" }

  const gstConfig = getGstConfig(tenant.businessType)
  const prefix = gstConfig.defaultInvoicePrefix
  const fy = getFinancialYear()
  const counterName = `universal-${kind}-${fy}`

  // Atomic upsert + increment (Prisma transactions ensure row-level locking)
  let attempt = 0
  const MAX_ATTEMPTS = 100
  while (attempt < MAX_ATTEMPTS) {
    attempt++
    try {
      const counter = await db.counter.upsert({
        where: { tenantId_name: { tenantId, name: counterName } },
        update: { seq: { increment: 1 } },
        create: { tenantId, name: counterName, seq: 1 },
      })

      const invoiceNumber = formatInvoiceNumber(prefix, fy, counter.seq)

      // Verify uniqueness (defensive — invoiceNumber is part of the compound
      // unique constraint @@unique([tenantId, invoiceNumber]) in the schema,
      // so we must look up by the compound key, not by invoiceNumber alone).
      const existing = await db.universalInvoice.findUnique({
        where: { tenantId_invoiceNumber: { tenantId, invoiceNumber } },
        select: { id: true },
      })
      if (!existing) {
        return { success: true, data: { invoiceNumber, fyYear: fy, seq: counter.seq } }
      }
      // Collision — retry (extremely rare with sequential counter)
      console.warn(`[invoice-engine] invoiceNumber collision on attempt ${attempt}: ${invoiceNumber}`)
    } catch (err: any) {
      // P2002 = unique constraint violation — retry
      if (err?.code !== "P2002") {
        console.error("[invoice-engine] generateInvoiceNumber failed:", err?.message)
        return { success: false, error: err?.message || "Counter increment failed" }
      }
    }
  }
  // Fallback: random suffix after 100 collisions (invoice-ninja pattern)
  const fallbackSeq = Date.now() % 100000
  const fallbackNumber = `${prefix}/${fy}/${String(fallbackSeq).padStart(5, "0")}`
  return { success: true, data: { invoiceNumber: fallbackNumber, fyYear: fy, seq: fallbackSeq } }
}

// ─── Public: createInvoice ──────────────────────────────────────────────────

export async function createInvoice(
  tenantId: string,
  input: CreateInvoiceInput,
): Promise<ServiceResult<InvoiceResult>> {
  if (!input.items || input.items.length === 0) {
    return { success: false, error: "At least one line item is required" }
  }

  // Fetch tenant + GST config
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, gstin: true, state: true, city: true, gstScheme: true, gstConfigJson: true },
  })
  if (!tenant) return { success: false, error: "Tenant not found" }

  const businessType = tenant.businessType as BusinessType
  const gstConfig = getGstConfig(businessType)

  // Determine intra/inter-state
  const isIntra = isIntraState(
    tenant.gstin,
    tenant.state,
    input.customerGstin,
    input.customerState,
  )

  // Process line items: lookup HSN + compute GST per line
  const processedItems = input.items.map((item, idx) => {
    // Lookup HSN if not provided
    let hsnOrSac = item.hsnOrSac
    let gstRate = item.gstRate
    if (!hsnOrSac || gstRate === undefined) {
      const lookup = lookupHsn(businessType, item.name)
      if (!hsnOrSac && lookup) hsnOrSac = lookup.hsn
      if (gstRate === undefined) {
        if (lookup) gstRate = lookup.rate
        else if (isExemptItem(businessType, item.name)) gstRate = 0
        else gstRate = gstConfig.defaultGstRate
      }
    }

    // Compute taxable amount
    const lineSubtotal = round2(item.unitPrice * item.quantity)
    const discountAmount = round2(lineSubtotal * ((item.discountPct || 0) / 100))
    const taxableAmount = round2(Math.max(0, lineSubtotal - discountAmount))

    // Compute GST split (CGST/SGST intra-state, IGST inter-state)
    const taxAmount = round2((taxableAmount * (gstRate || 0)) / 100)
    let cgst = 0, sgst = 0, igst = 0
    if (gstConfig.hasAbatement && gstConfig.abatementPct) {
      // Tour operator: 70% abatement → GST on 30% of taxable
      const abatedAmount = round2(taxableAmount * (1 - gstConfig.abatementPct / 100))
      const abatedTax = round2((abatedAmount * (gstRate || 0)) / 100)
      if (isIntra) {
        cgst = round2(abatedTax / 2)
        sgst = round2(abatedTax / 2)
      } else {
        igst = abatedTax
      }
    } else {
      if (isIntra) {
        cgst = round2(taxAmount / 2)
        sgst = round2(taxAmount / 2)
      } else {
        igst = taxAmount
      }
    }

    const totalAmount = round2(taxableAmount + cgst + sgst + igst)

    return {
      itemType: item.itemType,
      referenceId: item.referenceId,
      referenceType: item.referenceType,
      name: item.name,
      description: item.description,
      hsnOrSac: hsnOrSac || (item.itemType === "service" ? gstConfig.defaultSacCode : null),
      quantity: item.quantity,
      unit: item.unit || "pcs",
      unitPrice: item.unitPrice,
      discountPct: item.discountPct || 0,
      discountAmount,
      gstRate: gstRate || 0,
      cgstAmount: cgst,
      sgstAmount: sgst,
      igstAmount: igst,
      cessAmount: 0,
      taxableAmount,
      totalAmount,
      stylistId: item.stylistId,
      sortOrder: idx,
    }
  })

  // Aggregate totals
  const subtotalServices = round2(processedItems.filter(i => i.itemType === "service" || i.itemType === "package").reduce((s, i) => s + i.taxableAmount, 0))
  const subtotalProducts = round2(processedItems.filter(i => i.itemType === "product").reduce((s, i) => s + i.taxableAmount, 0))
  const subtotalDiscount = round2(processedItems.reduce((s, i) => s + i.discountAmount, 0))
  const totalTaxable = round2(processedItems.reduce((s, i) => s + i.taxableAmount, 0))
  const totalCgst = round2(processedItems.reduce((s, i) => s + i.cgstAmount, 0))
  const totalSgst = round2(processedItems.reduce((s, i) => s + i.sgstAmount, 0))
  const totalIgst = round2(processedItems.reduce((s, i) => s + i.igstAmount, 0))
  const totalCess = round2(processedItems.reduce((s, i) => s + i.cessAmount, 0))
  const totalTax = round2(totalCgst + totalSgst + totalIgst + totalCess)
  const unroundedTotal = round2(totalTaxable + totalTax)
  // Round to nearest rupee + track round-off (PRD §5.4)
  const grandTotal = Math.round(unroundedTotal)
  const roundOff = round2(grandTotal - unroundedTotal)

  // Paid amount (if invoice is created with payment already — e.g. POS)
  const paidAmount = input.paidAmount || 0
  const balanceDue = round2(grandTotal - paidAmount)
  const paymentStatus = input.paymentStatus || (paidAmount >= grandTotal ? "paid" : paidAmount > 0 ? "partial" : "unpaid")

  // Generate invoice number
  const numResult = await generateInvoiceNumber(tenantId, input.kind || "invoice")
  if (!numResult.success) return { success: false, error: numResult.error }

  // Build tax snapshot rows (group by component + HSN for GSTR-1)
  const taxGroups = new Map<string, { taxName: string; taxRate: number; taxComponent: string; hsnOrSac: string | null; taxableAmount: number; taxAmount: number }>()
  for (const item of processedItems) {
    if (item.gstRate === 0) continue
    const component = isIntra ? (item.cgstAmount > 0 ? "cgst" : "sgst") : "igst"
    const key = `${component}-${item.hsnOrSac || "no-hsn"}-${item.gstRate}`
    const existing = taxGroups.get(key)
    if (existing) {
      existing.taxableAmount = round2(existing.taxableAmount + item.taxableAmount)
      existing.taxAmount = round2(existing.taxAmount + (component === "cgst" ? item.cgstAmount : component === "sgst" ? item.sgstAmount : item.igstAmount))
    } else {
      const taxName = `${component.toUpperCase()} ${item.gstRate / (component === "igst" ? 1 : 2)}%`
      taxGroups.set(key, {
        taxName,
        taxRate: item.gstRate,
        taxComponent: component,
        hsnOrSac: item.hsnOrSac,
        taxableAmount: item.taxableAmount,
        taxAmount: component === "cgst" ? item.cgstAmount : component === "sgst" ? item.sgstAmount : item.igstAmount,
      })
    }
  }
  const taxSnapshot = Array.from(taxGroups.values()).map((t, idx) => ({ ...t, sortOrder: idx }))

  // Place of supply
  const placeOfSupply = input.customerState || tenant.state

  // Atomic create: invoice + items + tax snapshot
  const invoice = await db.$transaction(async (tx) => {
    const created = await tx.universalInvoice.create({
      data: {
        tenantId,
        kind: input.kind || "invoice",
        invoiceNumber: numResult.data.invoiceNumber,
        referenceNumber: input.referenceNumber || null,
        customerId: input.customerId || null,
        appointmentId: input.appointmentId || null,
        customerName: input.customerName,
        customerPhone: input.customerPhone || null,
        customerEmail: input.customerEmail || null,
        customerGstin: input.customerGstin || null,
        customerAddress: input.customerAddress || null,
        customerState: input.customerState || null,
        status: "issued",
        paymentStatus,
        paymentMethod: input.paymentMethod || null,
        issuedAt: new Date(),
        dueAt: input.dueAt || null,
        paidAt: paymentStatus === "paid" ? new Date() : null,
        placeOfSupply,
        isIntraState: isIntra,
        subtotalServices,
        subtotalProducts,
        subtotalDiscount,
        totalTaxable,
        cgstAmount: totalCgst,
        sgstAmount: totalSgst,
        igstAmount: totalIgst,
        cessAmount: totalCess,
        roundOff,
        grandTotal,
        paidAmount,
        balanceDue,
        templateName: input.templateName || "default",
        notes: input.notes || null,
        internalNotes: input.internalNotes || null,
        terms: input.terms || null,
        footer: input.footer || null,
        cashierId: input.cashierId || null,
        branchId: input.branchId || null,
        createdBy: input.createdBy || "owner",
        // Line items
        items: {
          create: processedItems.map(item => ({
            tenantId,
            itemType: item.itemType,
            referenceId: item.referenceId || null,
            referenceType: item.referenceType || null,
            name: item.name,
            description: item.description || null,
            hsnOrSac: item.hsnOrSac,
            quantity: item.quantity,
            unit: item.unit,
            unitPrice: item.unitPrice,
            discountPct: item.discountPct,
            discountAmount: item.discountAmount,
            gstRate: item.gstRate,
            cgstAmount: item.cgstAmount,
            sgstAmount: item.sgstAmount,
            igstAmount: item.igstAmount,
            cessAmount: item.cessAmount,
            taxableAmount: item.taxableAmount,
            totalAmount: item.totalAmount,
            stylistId: item.stylistId || null,
            sortOrder: item.sortOrder,
          })),
        },
        // Tax snapshot
        taxSnapshot: {
          create: taxSnapshot.map(t => ({
            tenantId,
            taxName: t.taxName,
            taxRate: t.taxRate,
            taxComponent: t.taxComponent,
            hsnOrSac: t.hsnOrSac,
            taxableAmount: t.taxableAmount,
            taxAmount: t.taxAmount,
            sortOrder: t.sortOrder,
          })),
        },
      },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        taxSnapshot: { orderBy: { sortOrder: "asc" } },
      },
    })

    // Record initial payment if provided (POS-style)
    if (paidAmount > 0 && input.paymentMethod) {
      await tx.universalPayment.create({
        data: {
          tenantId,
          invoiceId: created.id,
          appointmentId: input.appointmentId || null,
          amount: paidAmount,
          method: input.paymentMethod,
          status: "captured",
          cashierId: input.cashierId || null,
          branchId: input.branchId || null,
          paymentDate: new Date(),
        },
      })
    }

    return created
  })

  return {
    success: true,
    data: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      kind: invoice.kind,
      status: invoice.status,
      paymentStatus: invoice.paymentStatus,
      subtotal: round2(subtotalServices + subtotalProducts),
      totalTaxable,
      cgstAmount: totalCgst,
      sgstAmount: totalSgst,
      igstAmount: totalIgst,
      cessAmount: totalCess,
      roundOff,
      grandTotal,
      paidAmount,
      balanceDue,
      items: invoice.items.map(i => ({
        id: i.id,
        name: i.name,
        hsnOrSac: i.hsnOrSac,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        gstRate: i.gstRate,
        cgstAmount: i.cgstAmount,
        sgstAmount: i.sgstAmount,
        igstAmount: i.igstAmount,
        taxableAmount: i.taxableAmount,
        totalAmount: i.totalAmount,
      })),
      taxSnapshot: invoice.taxSnapshot.map(t => ({
        taxName: t.taxName,
        taxRate: t.taxRate,
        taxComponent: t.taxComponent,
        hsnOrSac: t.hsnOrSac,
        taxableAmount: t.taxableAmount,
        taxAmount: t.taxAmount,
      })),
    },
  }
}

// ─── Public: recordPayment ──────────────────────────────────────────────────

export async function recordPayment(
  invoiceId: string,
  amount: number,
  method: string,
  referenceNumber?: string,
  gatewayPaymentId?: string,
  cashierId?: string,
): Promise<ServiceResult<{ paymentId: string; paymentStatus: string; paidAmount: number; balanceDue: number }>> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, tenantId: true, grandTotal: true, paidAmount: true, paymentStatus: true },
  })
  if (!invoice) return { success: false, error: "Invoice not found" }

  const newPaidAmount = round2(invoice.paidAmount + amount)
  const remainingBalance = round2(invoice.grandTotal - newPaidAmount)
  const newStatus = remainingBalance <= ROUND_TOLERANCE ? "paid" : newPaidAmount > 0 ? "partial" : "unpaid"

  const [payment, updated] = await db.$transaction([
    db.universalPayment.create({
      data: {
        tenantId: invoice.tenantId,
        invoiceId,
        amount,
        method,
        referenceNumber: referenceNumber || null,
        gatewayPaymentId: gatewayPaymentId || null,
        gatewayStatus: "captured",
        status: "captured",
        cashierId: cashierId || null,
        paymentDate: new Date(),
      },
    }),
    db.universalInvoice.update({
      where: { id: invoiceId },
      data: {
        paidAmount: newPaidAmount,
        balanceDue: Math.max(0, remainingBalance),
        paymentStatus: newStatus,
        paymentMethod: method,
        paidAt: newStatus === "paid" ? new Date() : null,
        status: newStatus === "paid" ? "paid" : "partial",
      },
    }),
  ])

  return {
    success: true,
    data: {
      paymentId: payment.id,
      paymentStatus: updated.paymentStatus,
      paidAmount: updated.paidAmount,
      balanceDue: updated.balanceDue,
    },
  }
}

// ─── Public: finalizeInvoice ────────────────────────────────────────────────

export async function finalizeInvoice(
  invoiceId: string,
  loyaltyEarnRate: number = 10, // 1 point per ₹10 of services
): Promise<ServiceResult<{ invoiceId: string; paymentStatus: string; loyaltyEarned: number }>> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, tenantId: true, customerId: true, paymentStatus: true, paidAmount: true, grandTotal: true, subtotalServices: true, loyaltyEarned: true },
  })
  if (!invoice) return { success: false, error: "Invoice not found" }
  if (invoice.loyaltyEarned > 0) {
    return { success: true, data: { invoiceId, paymentStatus: invoice.paymentStatus, loyaltyEarned: 0 } }
  }

  // Compute loyalty points (1 pt per ₹X of services)
  const loyaltyEarned = Math.floor(invoice.subtotalServices / loyaltyEarnRate)
  if (loyaltyEarned > 0 && invoice.customerId) {
    // Customer may not exist for all business types — try salon first, then generic
    try {
      const { earnLoyaltyPoints } = await import("@/lib/salon-membership")
      const result = await earnLoyaltyPoints(invoice.tenantId, invoice.customerId, loyaltyEarned, "invoice", invoice.id, `Earned for invoice ${invoice.id}`)
      if (!result.success) {
        console.warn("[invoice-engine] loyalty earn failed:", result.error)
      }
    } catch (e: any) {
      // Customer may not be a salon customer — skip loyalty
      console.warn("[invoice-engine] loyalty earn skipped (no salon customer):", e?.message)
    }
  }

  await db.universalInvoice.update({
    where: { id: invoiceId },
    data: {
      loyaltyEarned,
      status: invoice.paymentStatus === "paid" ? "paid" : "sent",
    },
  })

  return { success: true, data: { invoiceId, paymentStatus: invoice.paymentStatus, loyaltyEarned } }
}

// ─── Public: voidInvoice ────────────────────────────────────────────────────

export async function voidInvoice(
  invoiceId: string,
  reason: string,
): Promise<ServiceResult<{ invoiceId: string; status: string }>> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, status: true },
  })
  if (!invoice) return { success: false, error: "Invoice not found" }
  if (invoice.status === "void" || invoice.status === "cancelled") {
    return { success: false, error: "Invoice is already voided/cancelled" }
  }

  await db.universalInvoice.update({
    where: { id: invoiceId },
    data: {
      status: "void",
      voidedAt: new Date(),
      voidReason: reason,
    },
  })

  return { success: true, data: { invoiceId, status: "void" } }
}

// ─── Public: getGstReport (GSTR-1 export) ───────────────────────────────────

export interface Gstr1Report {
  summary: {
    totalInvoices: number
    totalTaxableValue: number
    totalCgst: number
    totalSgst: number
    totalIgst: number
    totalCess: number
    totalTaxAmount: number
    totalInvoiceValue: number
  }
  b2bInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerGstin: string
    customerName: string
    taxableValue: number
    cgst: number
    sgst: number
    igst: number
    cess: number
    totalTax: number
    invoiceValue: number
  }>
  b2cInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerName: string
    taxableValue: number
    cgst: number
    sgst: number
    igst: number
    cess: number
    totalTax: number
    invoiceValue: number
  }>
  hsnSummary: Array<{
    hsnOrSac: string
    description: string
    totalQuantity: number
    totalTaxableValue: number
    totalTaxAmount: number
    cgst: number
    sgst: number
    igst: number
    cess: number
  }>
}

export async function getGstReport(
  tenantId: string,
  from: Date,
  to: Date,
): Promise<ServiceResult<Gstr1Report>> {
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      issuedAt: { gte: from, lte: to },
      status: { notIn: ["void", "cancelled", "draft"] },
    },
    include: {
      items: true,
      taxSnapshot: true,
    },
    orderBy: { issuedAt: "asc" },
  })

  const b2bInvoices = invoices.filter(i => i.customerGstin)
  const b2cInvoices = invoices.filter(i => !i.customerGstin)

  const summary = {
    totalInvoices: invoices.length,
    totalTaxableValue: round2(invoices.reduce((s, i) => s + i.totalTaxable, 0)),
    totalCgst: round2(invoices.reduce((s, i) => s + i.cgstAmount, 0)),
    totalSgst: round2(invoices.reduce((s, i) => s + i.sgstAmount, 0)),
    totalIgst: round2(invoices.reduce((s, i) => s + i.igstAmount, 0)),
    totalCess: round2(invoices.reduce((s, i) => s + i.cessAmount, 0)),
    totalTaxAmount: round2(invoices.reduce((s, i) => s + i.cgstAmount + i.sgstAmount + i.igstAmount + i.cessAmount, 0)),
    totalInvoiceValue: round2(invoices.reduce((s, i) => s + i.grandTotal, 0)),
  }

  const hsnMap = new Map<string, { hsnOrSac: string; description: string; totalQuantity: number; totalTaxableValue: number; totalTaxAmount: number; cgst: number; sgst: number; igst: number; cess: number }>()

  for (const inv of invoices) {
    for (const item of inv.items) {
      const hsn = item.hsnOrSac || "no-hsn"
      const existing = hsnMap.get(hsn) || {
        hsnOrSac: hsn,
        description: item.name,
        totalQuantity: 0,
        totalTaxableValue: 0,
        totalTaxAmount: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
      }
      existing.totalQuantity += item.quantity
      existing.totalTaxableValue = round2(existing.totalTaxableValue + item.taxableAmount)
      existing.cgst = round2(existing.cgst + item.cgstAmount)
      existing.sgst = round2(existing.sgst + item.sgstAmount)
      existing.igst = round2(existing.igst + item.igstAmount)
      existing.cess = round2(existing.cess + item.cessAmount)
      existing.totalTaxAmount = round2(existing.cgst + existing.sgst + existing.igst + existing.cess)
      hsnMap.set(hsn, existing)
    }
  }

  return {
    success: true,
    data: {
      summary,
      b2bInvoices: b2bInvoices.map(i => ({
        invoiceNumber: i.invoiceNumber,
        invoiceDate: i.issuedAt.toISOString(),
        customerGstin: i.customerGstin!,
        customerName: i.customerName,
        taxableValue: i.totalTaxable,
        cgst: i.cgstAmount,
        sgst: i.sgstAmount,
        igst: i.igstAmount,
        cess: i.cessAmount,
        totalTax: round2(i.cgstAmount + i.sgstAmount + i.igstAmount + i.cessAmount),
        invoiceValue: i.grandTotal,
      })),
      b2cInvoices: b2cInvoices.map(i => ({
        invoiceNumber: i.invoiceNumber,
        invoiceDate: i.issuedAt.toISOString(),
        customerName: i.customerName,
        taxableValue: i.totalTaxable,
        cgst: i.cgstAmount,
        sgst: i.sgstAmount,
        igst: i.igstAmount,
        cess: i.cessAmount,
        totalTax: round2(i.cgstAmount + i.sgstAmount + i.igstAmount + i.cessAmount),
        invoiceValue: i.grandTotal,
      })),
      hsnSummary: Array.from(hsnMap.values()).sort((a, b) => b.totalTaxableValue - a.totalTaxableValue),
    },
  }
}

// ─── Public: getDayCashReconciliation ───────────────────────────────────────

export async function getDayCashReconciliation(
  tenantId: string,
  date: Date,
  actualClosingCash?: number,
): Promise<ServiceResult<{
  date: string
  openingBalance: number
  cashIn: number
  cashOut: number
  expectedClosing: number
  actualClosing: number | null
  variance: number | null
  byMethod: Record<string, { count: number; amount: number }>
}>> {
  const dayStart = new Date(date)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(date)
  dayEnd.setHours(23, 59, 59, 999)

  const payments = await db.universalPayment.findMany({
    where: {
      tenantId,
      paymentDate: { gte: dayStart, lte: dayEnd },
      status: "captured",
    },
    select: { method: true, amount: true },
  })

  const byMethod: Record<string, { count: number; amount: number }> = {}
  let cashIn = 0
  let totalIn = 0
  for (const p of payments) {
    if (!byMethod[p.method]) byMethod[p.method] = { count: 0, amount: 0 }
    byMethod[p.method].count++
    byMethod[p.method].amount = round2(byMethod[p.method].amount + p.amount)
    totalIn = round2(totalIn + p.amount)
    if (p.method === "cash") cashIn = round2(cashIn + p.amount)
  }

  // Opening balance = previous day's closing (we don't track this yet — default 0)
  const openingBalance = 0
  const cashOut = 0 // No expense tracking here yet
  const expectedClosing = round2(openingBalance + cashIn - cashOut)

  return {
    success: true,
    data: {
      date: dayStart.toISOString().slice(0, 10),
      openingBalance,
      cashIn,
      cashOut,
      expectedClosing,
      actualClosing: actualClosingCash ?? null,
      variance: actualClosingCash != null ? round2(actualClosingCash - expectedClosing) : null,
      byMethod,
    },
  }
}
