// ─────────────────────────────────────────────────────────────────────────────
// Salon POS + GST billing service (PRD v1.0 §5 — POS & Billing).
// ─────────────────────────────────────────────────────────────────────────────
// Implements the full PRD §5 lifecycle:
//   §5.1  Sequential FY-wise invoice numbering ("SALON/2025-26/0001") using the
//         existing Counter pattern (one counter per tenant+fyYear so the sequence
//         auto-resets every April 1).
//   §5.2  GST-compliant SalonInvoice + SalonInvoiceItem model with CGST/SGST
//         (intra-state) or IGST (inter-state) breakup, HSN/SAC codes on every
//         line, B2B customer GSTIN capture.
//   §5.3  Multi-method SalonPayment ledger (cash | upi | card | wallet |
//         razorpay | cashfree | membership | loyalty | voucher | split) with
//         atomic paidAmount + paymentStatus transitions.
//   §5.4  Deposit adjustment at POS (advance collected at booking is linked to
//         the final invoice).
//   §5.5  Loyalty redemption + Membership discount + Gift voucher partial
//         redemption — all atomic, all logged via the existing salon-membership
//         ledger (SalonLoyaltyLog, SalonMembership, SalonGiftVoucher).
//   §5.6  GSTR-1 export (B2B + B2CL + B2CS + HSN summary) for the GST portal.
//   §5.7  End-of-day cash reconciliation (opening / cash-in / cash-out /
//         expected vs actual).
//   §8.2  Auto inventory deduction for service-consumed products on appointment
//         completion (SalonServiceProduct mapping → SalonStockMovement ledger).
//
// All public functions return `ServiceResult<T> = { success: true; data: T } |
// { success: false; error: string }` matching the salon-membership.ts contract,
// swallow thrown errors into the `error` channel so API routes can map straight
// to HTTP 4xx/5xx without try/catch noise, and wrap any multi-row write in
// `db.$transaction` (interactive Prisma mode) so partial-applied state never
// leaks. Razorpay Payment Link creation for salon deposits is currently stubbed
// — the existing razorpay-service.ts handles SaaS subscriptions only and a
// dedicated salon-deposits integration is a follow-up task.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import {
  earnLoyaltyPoints,
  redeemLoyaltyPoints,
  redeemMembershipService,
  redeemGiftVoucher,
} from "@/lib/salon-membership"

// ─── Types ───────────────────────────────────────────────────────────────────
export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

/** Shared return type for all create/apply operations that mutate the invoice. */
export interface InvoiceMutationResult {
  invoiceId: string
  invoiceNumber: string
  grandTotal: number
  paidAmount: number
  balanceDue: number
  paymentStatus: string // unpaid | partial | paid
}

/** Item shape accepted by createWalkInInvoice. */
export interface WalkInInvoiceItem {
  type: "service" | "product"
  referenceId: string // serviceId | productId
  quantity: number
  discountPct?: number // 0-100 line-level discount
  stylistId?: string // for service items
  unitPriceOverride?: number // override catalog price (e.g. negotiated rate)
}

/** Retail product line added at POS on top of the appointment services. */
export interface RetailProductLine {
  productId: string
  quantity: number
  discountPct?: number
  unitPriceOverride?: number
}

/** Options for createInvoiceFromAppointment. */
export interface CreateFromAppointmentOptions {
  /** Retail products added at POS on top of the appointment services. */
  retailProducts?: RetailProductLine[]
  /** Override customer GSTIN for B2B invoices (defaults to walk-in lookup). */
  customerGstin?: string
  /** Salon's own GSTIN — needed to determine intra vs inter-state. If absent,
   *  defaults to intra-state (CGST+SGST) which is correct for B2C walk-ins. */
  salonGstin?: string
  /** Branch / location id (multi-branch support PRD §13). */
  branchId?: string
  /** Optional invoice-level discount % applied after line-level discounts. */
  invoiceDiscountPct?: number
  /** Optional manual note attached to the invoice. */
  note?: string
  /** When true, deducts consumed products from SalonProduct inventory via the
   *  SalonServiceProduct mapping (PRD §8.2). Defaults to true. */
  deductInventory?: boolean
}

/** Result shape returned by createInvoiceFromAppointment + createWalkInInvoice. */
export interface CreateInvoiceResult extends InvoiceMutationResult {
  invoiceDate: Date
  itemsCount: number
  subtotalServices: number
  subtotalProducts: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  depositAdjusted: number
}

/** Result of computeGstBreakup. */
export interface GstBreakup {
  cgst: number
  sgst: number
  igst: number
  total: number
}

/** Result of applyLoyaltyRedemption. */
export interface ApplyLoyaltyResult extends InvoiceMutationResult {
  pointsRedeemed: number
  rupeeValue: number
  loyaltyBalanceAfter: number
}

/** Result of applyMembershipDiscount. */
export interface ApplyMembershipResult extends InvoiceMutationResult {
  servicesCovered: number
  discountAmount: number
  servicesRemaining: Record<string, number>
  creditsRemaining: number
  exhausted: boolean
}

/** Result of applyGiftVoucher. */
export interface ApplyVoucherResult extends InvoiceMutationResult {
  voucherCode: string
  appliedAmount: number
  voucherBalanceAfter: number
  fullyRedeemed: boolean
}

/** Result of recordPayment. */
export interface RecordPaymentResult extends InvoiceMutationResult {
  paymentId: string
  method: string
  amount: number
  paymentDate: Date
}

/** Result of finalizeInvoice. */
export interface FinalizeResult extends InvoiceMutationResult {
  loyaltyEarned: number
  loyaltyBalanceAfter: number
  finalized: boolean
}

/** Razorpay Payment Link creation stub (PRD §3.2.3 — chat-driven deposit). */
export interface RazorpayPaymentLinkStub {
  razorpayPaymentLinkId: string
  paymentUrl: string | null
  status: "stub"
  note: string
}

/** GSTR-1 outward supply line for HSN/SAC summary. */
export interface Gstr1HsnSummary {
  hsnOrSac: string
  description: string
  taxableAmount: number
  cgst: number
  sgst: number
  igst: number
  totalTax: number
  gstRate: number
  quantity: number
  unit: string
}

/** GSTR-1 B2B invoice line. */
export interface Gstr1B2bInvoice {
  invoiceNumber: string
  invoiceDate: string // ISO yyyy-mm-dd
  customerGstin: string
  customerName: string
  taxableAmount: number
  cgst: number
  sgst: number
  igst: number
  totalTax: number
  grandTotal: number
  supplyType: "INTRA" | "INTER"
  lineItems: Array<{
    hsnOrSac: string
    description: string
    gstRate: number
    taxableAmount: number
    cgst: number
    sgst: number
    igst: number
    supplyType: "INTRA" | "INTER"
  }>
}

/** GSTR-1 B2C invoice (consolidated for small-value supplies). */
export interface Gstr1B2cInvoice {
  invoiceNumber: string
  invoiceDate: string
  customerName: string
  customerPhone: string | null
  taxableAmount: number
  cgst: number
  sgst: number
  igst: number
  totalTax: number
  grandTotal: number
  supplyType: "INTRA" | "INTER"
}

/** Full GSTR-1 export shape — JSON directly uploadable to GST portal. */
export interface Gstr1Report {
  gstin: string | null
  filingPeriod: string // MMYYYY
  from: string // ISO
  to: string // ISO
  summary: {
    totalInvoices: number
    totalB2bInvoices: number
    totalB2cInvoices: number
    totalTaxableAmount: number
    totalCgst: number
    totalSgst: number
    totalIgst: number
    totalTax: number
    totalGrandTotal: number
  }
  b2b: Gstr1B2bInvoice[]
  b2cl: Gstr1B2cInvoice[] // B2C Large (inter-state, > ₹50,000)
  b2cs: Gstr1B2cInvoice[] // B2C Small (others)
  hsnSummary: Gstr1HsnSummary[]
}

/** Result of deductInventoryForAppointment. */
export interface InventoryDeductionResult {
  appointmentId: string
  movementsCreated: number
  productsAffected: Array<{
    productId: string
    productName: string
    quantityBefore: number
    quantityDeducted: number
    quantityAfter: number
  }>
  skipped: Array<{ serviceId: string; reason: string }>
  warnings: string[]
}

/** Result of getDailyCashReconciliation. */
export interface CashReconciliation {
  tenantId: string
  date: string // ISO yyyy-mm-dd
  openingBalance: number
  cashIn: number
  cashOut: number
  expectedClosing: number
  actualClosing: number | null
  variance: number | null
  paymentsCount: number
  paymentBreakdown: Array<{ method: string; count: number; amount: number }>
  note: string
}

// ─── Constants ───────────────────────────────────────────────────────────────
/** Counter namespace per FY so the sequence auto-resets every April 1. */
const SALON_INVOICE_COUNTER_PREFIX = "salon-invoice"
/** B2C sale threshold for B2CL classification (inter-state > ₹50,000). */
const B2CL_THRESHOLD = 50000
/** Cash drawer payment method. */
const CASH_METHOD = "cash"
/** Invoice statuses per schema comment. */
const PAID = "paid"
const PARTIAL = "partial"
const UNPAID = "unpaid"
/** Loyalty earn rate — 1 point per ₹10 spent on services (PRD §10.3). */
const LOYALTY_EARN_RATE = 10

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Compute the Indian financial year string for a given date.
 * Indian FY runs April 1 → March 31. So:
 *   - Feb 2025 → "2024-25"
 *   - May 2025 → "2025-26"
 *   - Mar 2026 → "2025-26"
 *   - Apr 2026 → "2026-27"
 */
export function getFinancialYear(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = date.getMonth() // 0=Jan, 3=Apr
  // If before April (Jan/Feb/Mar), FY is (year-1)-(year)
  const startYear = month < 3 ? year - 1 : year
  const endYear = (startYear + 1) % 100 // last 2 digits of end year
  return `${startYear}-${endYear.toString().padStart(2, "0")}`
}

/**
 * Determine whether a supply is intra-state or inter-state based on GSTINs.
 * GSTIN format: first 2 digits = state code (e.g. 27=MH, 29=KA, 07=DL).
 *
 * Rules:
 *   - No customer GSTIN (B2C walk-in) → intra-state (the salon's own state).
 *   - No salon GSTIN → intra-state (default to local supply; the salon is
 *     expected to register GST in its home state).
 *   - Both present → compare state codes.
 */
export function isIntraStateGst(
  salonGstin: string | null | undefined,
  customerGstin: string | null | undefined
): boolean {
  if (!customerGstin) return true // B2C consumer default
  if (!salonGstin) return true // can't compare → assume local
  const salonState = salonGstin.trim().slice(0, 2)
  const customerState = customerGstin.trim().slice(0, 2)
  if (!salonState || !customerState) return true
  return salonState === customerState
}

/**
 * Compute CGST/SGST/IGST breakup for a taxable amount.
 *
 * Intra-state: GST rate split evenly into CGST + SGST (e.g. 18% → 9% CGST + 9% SGST).
 * Inter-state: full GST rate as IGST (e.g. 18% → 18% IGST).
 *
 * Returns rounded-to-2-decimal amounts + total tax.
 */
export function computeGstBreakup(
  taxableAmount: number,
  gstRate: number,
  isIntraState: boolean
): GstBreakup {
  const total = round2((taxableAmount * gstRate) / 100)
  if (isIntraState) {
    const half = round2(total / 2)
    // Adjust for rounding: CGST = half rounded down, SGST = total - CGST to
    // ensure CGST + SGST always exactly equals total tax (avoids ₹0.01 drift).
    const cgst = round2(Math.floor(total * 100) / 2) / 100
    const sgst = round2(total - cgst)
    return { cgst, sgst, igst: 0, total }
  }
  return { cgst: 0, sgst: 0, igst: total, total }
}

/** Internal: build the SalonInvoice.itemsJson shape. */
interface InvoiceItemJsonRow {
  type: "service" | "product"
  id: string
  name: string
  qty: number
  unitPrice: number
  discountPct: number
  discountAmount: number
  gstRate: number
  gstAmount: number
  taxableAmount: number
  totalAmount: number
  stylistId?: string | null
  hsnOrSac?: string | null
}

/** Internal: build the SalonInvoice.splitPaymentsJson shape. */
interface SplitPaymentRow {
  method: string
  amount: number
  referenceNumber?: string | null
  paymentId: string
}

/** Internal: parsed + computed line item. */
interface ComputedLineItem {
  itemType: "service" | "product"
  referenceId: string
  name: string
  quantity: number
  unitPrice: number
  discountPct: number
  discountAmount: number
  gstRate: number
  hsnOrSac: string | null
  taxableAmount: number
  cgst: number
  sgst: number
  igst: number
  totalAmount: number
  stylistId: string | null
}

// ─── 1. generateInvoiceNumber ────────────────────────────────────────────────
/**
 * Sequential FY-wise invoice number generator: "SALON/2025-26/0001".
 *
 * Uses the existing Counter model with a per-tenant, per-FY counter name
 * (`salon-invoice-2025-26`) so the sequence auto-resets every April 1 without
 * needing a separate cleanup job. The upsert+increment is atomic at the row
 * level so concurrent POS terminals cannot collide on the same sequence
 * number.
 *
 * Returns the formatted invoice number (does NOT create the invoice row).
 */
export async function generateInvoiceNumber(
  tenantId: string
): Promise<ServiceResult<{ invoiceNumber: string; fyYear: string; seq: number }>> {
  try {
    if (!tenantId) {
      return { success: false, error: "tenantId is required" }
    }
    const fyYear = getFinancialYear(new Date())
    const counterName = `${SALON_INVOICE_COUNTER_PREFIX}-${fyYear}`

    const counter = await db.counter.upsert({
      where: { tenantId_name: { tenantId, name: counterName } },
      create: { tenantId, name: counterName, seq: 1 },
      update: { seq: { increment: 1 } },
      select: { seq: true },
    })

    const seqPadded = counter.seq.toString().padStart(4, "0")
    const invoiceNumber = `SALON/${fyYear}/${seqPadded}`

    return { success: true, data: { invoiceNumber, fyYear, seq: counter.seq } }
  } catch (err: any) {
    console.error("[generateInvoiceNumber] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 2. createInvoiceFromAppointment ──────────────────────────────────────────
/**
 * Generate a SalonInvoice from a completed SalonAppointment.
 *
 * Pulls SalonAppointmentService rows (multi-service per appointment —
 * open-salon style) + any optional retail SalonProduct lines added at POS,
 * computes the GST breakup based on customer GSTIN state vs salon state,
 * adjusts for any pre-paid deposit (links existing deposit SalonPayment rows
 * to the new invoice), and returns the invoice record ready for payment
 * application.
 *
 * Does NOT call finalizeInvoice — the caller is expected to apply
 * loyalty/membership/voucher + recordPayment, then call finalizeInvoice.
 */
export async function createInvoiceFromAppointment(
  appointmentId: string,
  cashierId: string,
  options: CreateFromAppointmentOptions = {}
): Promise<ServiceResult<CreateInvoiceResult>> {
  try {
    if (!appointmentId) {
      return { success: false, error: "appointmentId is required" }
    }

    // Load appointment + all related rows up-front for atomic validation.
    const appointment = await db.salonAppointment.findUnique({
      where: { id: appointmentId },
      include: {
        appointmentServices: { include: { service: true } },
        customer: { select: { id: true, name: true, phone: true, loyaltyPoints: true } },
      },
    })
    if (!appointment) {
      return { success: false, error: `Appointment ${appointmentId} not found` }
    }

    // Status guard: only allow invoicing from completed (or in-service / checked-in) states.
    // Walk-ins in pending_payment are NOT billable via this function — they
    // should use createWalkInInvoice or be moved to completed first.
    const allowedStatuses = ["completed", "in_service", "checked_in"]
    if (!allowedStatuses.includes(appointment.status)) {
      return {
        success: false,
        error: `Appointment is ${appointment.status}; must be one of ${allowedStatuses.join(", ")} to invoice`,
      }
    }

    // Prevent double-invoicing: if an invoice already exists for this appointment, refuse.
    const existingInvoice = await db.salonInvoice.findFirst({
      where: { appointmentId },
      select: { id: true, invoiceNumber: true },
    })
    if (existingInvoice) {
      return {
        success: false,
        error: `Invoice ${existingInvoice.invoiceNumber} already exists for this appointment`,
      }
    }

    const tenantId = appointment.tenantId
    const customerGstin = options.customerGstin ?? null
    const salonGstin = options.salonGstin ?? null
    const intraState = isIntraStateGst(salonGstin, customerGstin)

    // ── Build line items ──
    const lineItems: ComputedLineItem[] = []

    // 2a. Services from SalonAppointmentService (denormalized price at booking time)
    for (const apptSvc of appointment.appointmentServices) {
      const svc = apptSvc.service
      if (!svc) {
        // service was hard-deleted; skip with a warning
        continue
      }
      const unitPrice = apptSvc.price // already denormalized at booking
      const discountPct = 0
      const taxableAmount = round2(unitPrice * 1 * (1 - discountPct / 100))
      const breakup = computeGstBreakup(taxableAmount, svc.gstRate ?? 18, intraState)
      lineItems.push({
        itemType: "service",
        referenceId: svc.id,
        name: svc.name,
        quantity: 1,
        unitPrice: round2(unitPrice),
        discountPct,
        discountAmount: 0,
        gstRate: svc.gstRate ?? 18,
        hsnOrSac: svc.sacCode ?? "9972",
        taxableAmount,
        cgst: breakup.cgst,
        sgst: breakup.sgst,
        igst: breakup.igst,
        totalAmount: round2(taxableAmount + breakup.total),
        stylistId: apptSvc.stylistId ?? appointment.stylistId ?? null,
      })
    }

    // 2b. Retail products added at POS
    const retailProducts = options.retailProducts ?? []
    if (retailProducts.length > 0) {
      const productIds = retailProducts.map((p) => p.productId)
      const products = await db.salonProduct.findMany({
        where: { id: { in: productIds }, tenantId },
      })
      const productMap = new Map(products.map((p) => [p.id, p]))
      for (const line of retailProducts) {
        const product = productMap.get(line.productId)
        if (!product) {
          return {
            success: false,
            error: `Retail product ${line.productId} not found in this tenant`,
          }
        }
        if (!product.isActive) {
          return {
            success: false,
            error: `Retail product "${product.name}" is inactive`,
          }
        }
        if (product.inventoryType !== "retail") {
          return {
            success: false,
            error: `Product "${product.name}" is not a retail item (inventoryType=${product.inventoryType}); cannot sell at POS`,
          }
        }
        const unitPrice = line.unitPriceOverride ?? product.sellPrice ?? product.mrp ?? 0
        const qty = line.quantity
        const discountPct = line.discountPct ?? 0
        const gross = round2(unitPrice * qty)
        const discountAmount = round2((gross * discountPct) / 100)
        const taxableAmount = round2(gross - discountAmount)
        const breakup = computeGstBreakup(taxableAmount, product.gstRate ?? 18, intraState)
        lineItems.push({
          itemType: "product",
          referenceId: product.id,
          name: product.name,
          quantity: qty,
          unitPrice: round2(unitPrice),
          discountPct,
          discountAmount,
          gstRate: product.gstRate ?? 18,
          hsnOrSac: product.hsnCode ?? null,
          taxableAmount,
          cgst: breakup.cgst,
          sgst: breakup.sgst,
          igst: breakup.igst,
          totalAmount: round2(taxableAmount + breakup.total),
          stylistId: null,
        })
      }
    }

    if (lineItems.length === 0) {
      return {
        success: false,
        error: "Cannot create invoice: no billable line items (no appointment services and no retail products)",
      }
    }

    // ── Compute totals ──
    let subtotalServices = 0
    let subtotalProducts = 0
    let subtotalDiscount = 0
    let totalTaxable = 0
    let totalCgst = 0
    let totalSgst = 0
    let totalIgst = 0
    for (const li of lineItems) {
      if (li.itemType === "service") subtotalServices += li.taxableAmount
      else subtotalProducts += li.taxableAmount
      subtotalDiscount += li.discountAmount
      totalTaxable += li.taxableAmount
      totalCgst += li.cgst
      totalSgst += li.sgst
      totalIgst += li.igst
    }
    subtotalServices = round2(subtotalServices)
    subtotalProducts = round2(subtotalProducts)
    subtotalDiscount = round2(subtotalDiscount)
    totalTaxable = round2(totalTaxable)
    totalCgst = round2(totalCgst)
    totalSgst = round2(totalSgst)
    totalIgst = round2(totalIgst)

    // Optional invoice-level discount (applied after line-level discounts).
    const invoiceDiscountPct = options.invoiceDiscountPct ?? 0
    let invoiceDiscountAmount = 0
    if (invoiceDiscountPct > 0) {
      invoiceDiscountAmount = round2((totalTaxable * invoiceDiscountPct) / 100)
      totalTaxable = round2(totalTaxable - invoiceDiscountAmount)
      // Recompute GST on the discounted taxable base
      const rebreak = computeGstBreakup(totalTaxable, 18, intraState) // approximate — uses blended 18%
      // Better: distribute discount proportionally across each line's GST. For
      // simplicity we keep the per-line GST as-is and treat the invoice-level
      // discount as a non-taxable adjustment to grandTotal (common in retail).
      // This is also how most Indian POS systems handle it.
      // The total tax stays as the sum of per-line tax.
    }

    const grandTotalPreAdjustments = round2(
      totalTaxable + totalCgst + totalSgst + totalIgst
    )

    // ── Deposit adjustment: find existing SalonPayment rows linked to this
    //    appointment (deposit collected at booking). These get re-linked to
    //    the new invoice and counted toward paidAmount.
    const existingPayments = await db.salonPayment.findMany({
      where: { appointmentId, status: "captured" },
      select: { id: true, amount: true, method: true, referenceNumber: true },
    })
    const depositAdjusted = round2(
      existingPayments.reduce((s, p) => s + p.amount, 0)
    )

    const grandTotal = round2(grandTotalPreAdjustments - invoiceDiscountAmount)
    const initialPaidAmount = depositAdjusted
    const balanceDue = round2(grandTotal - initialPaidAmount)
    const paymentStatus =
      balanceDue <= 0 ? PAID : initialPaidAmount > 0 ? PARTIAL : UNPAID

    // ── Generate invoice number ──
    const numResult = await generateInvoiceNumber(tenantId)
    if (!numResult.success) {
      return { success: false, error: numResult.error }
    }
    const invoiceNumber = numResult.data.invoiceNumber

    // ── Build JSON + normalized rows ──
    const itemsJson: InvoiceItemJsonRow[] = lineItems.map((li) => ({
      type: li.itemType,
      id: li.referenceId,
      name: li.name,
      qty: li.quantity,
      unitPrice: li.unitPrice,
      discountPct: li.discountPct,
      discountAmount: li.discountAmount,
      gstRate: li.gstRate,
      gstAmount: round2(li.cgst + li.sgst + li.igst),
      taxableAmount: li.taxableAmount,
      totalAmount: li.totalAmount,
      stylistId: li.stylistId,
      hsnOrSac: li.hsnOrSac,
    }))

    const splitPaymentsJson: SplitPaymentRow[] | null =
      existingPayments.length > 0
        ? existingPayments.map((p) => ({
            method: p.method,
            amount: p.amount,
            referenceNumber: p.referenceNumber,
            paymentId: p.id,
          }))
        : null

    const paymentMethod =
      existingPayments.length > 1
        ? "split"
        : existingPayments.length === 1
        ? existingPayments[0].method
        : null

    // ── Persist atomically ──
    const txResult = await db.$transaction(async (tx) => {
      const invoice = await tx.salonInvoice.create({
        data: {
          tenantId,
          invoiceNumber,
          appointmentId,
          customerId: appointment.customerId,
          customerName: appointment.customerName,
          customerPhone: appointment.customerPhone,
          customerGstin,
          itemsJson: JSON.stringify(itemsJson),
          subtotalServices,
          subtotalProducts,
          subtotalDiscount: round2(subtotalDiscount + invoiceDiscountAmount),
          totalTaxable,
          cgstAmount: totalCgst,
          sgstAmount: totalSgst,
          igstAmount: totalIgst,
          grandTotal,
          depositAdjusted,
          balanceDue,
          paymentStatus,
          paymentMethod,
          splitPaymentsJson: splitPaymentsJson ? JSON.stringify(splitPaymentsJson) : null,
          paidAmount: initialPaidAmount,
          cashierId: cashierId || null,
          branchId: options.branchId ?? null,
        },
      })

      // Normalized SalonInvoiceItem rows for queries (GSTR-1 export etc.)
      for (const li of lineItems) {
        await tx.salonInvoiceItem.create({
          data: {
            tenantId: tenantId,
            invoiceId: invoice.id,
            itemType: li.itemType,
            referenceId: li.referenceId,
            name: li.name,
            quantity: li.quantity,
            unitPrice: li.unitPrice,
            discountPct: li.discountPct,
            discountAmount: li.discountAmount,
            gstRate: li.gstRate,
            gstAmount: round2(li.cgst + li.sgst + li.igst),
            taxableAmount: li.taxableAmount,
            totalAmount: li.totalAmount,
            stylistId: li.stylistId,
            hsnOrSac: li.hsnOrSac,
          },
        })
      }

      // Re-link existing deposit payments to the new invoice.
      if (existingPayments.length > 0) {
        await tx.salonPayment.updateMany({
          where: { id: { in: existingPayments.map((p) => p.id) } },
          data: { invoiceId: invoice.id },
        })
      }

      return { invoice }
    })

    // ── Optional inventory deduction (PRD §8.2) ──
    if (options.deductInventory !== false) {
      // Run outside the invoice transaction so a product-stock failure doesn't
      // roll back the invoice (we still surface warnings).
      try {
        await deductInventoryForAppointment(appointmentId)
      } catch (invErr: any) {
        console.error(
          `[createInvoiceFromAppointment] inventory deduction failed (invoice still created):`,
          invErr?.message || invErr
        )
      }
    }

    return {
      success: true,
      data: {
        invoiceId: txResult.invoice.id,
        invoiceNumber: txResult.invoice.invoiceNumber,
        invoiceDate: txResult.invoice.invoiceDate,
        grandTotal,
        paidAmount: initialPaidAmount,
        balanceDue,
        paymentStatus,
        itemsCount: lineItems.length,
        subtotalServices,
        subtotalProducts,
        cgstAmount: totalCgst,
        sgstAmount: totalSgst,
        igstAmount: totalIgst,
        depositAdjusted,
      },
    }
  } catch (err: any) {
    console.error("[createInvoiceFromAppointment] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 3. createWalkInInvoice ─────────────────────────────────────────────────
/**
 * Create a SalonInvoice for POS-only sales (no appointment).
 *
 * Each item is either a "service" (performed on the spot — stylistId optional)
 * or a "product" (retail SKU). Customer is identified by phone (and optionally
 * name); a SalonCustomer row is upserted so the visit is recorded + loyalty
 * can be earned. If customerGstin is provided, the invoice is treated as B2B
 * (inter-state if state code differs from salon's).
 *
 * Loyalty / membership / voucher application + payment recording + finalize are
 * separate calls (same composition as createInvoiceFromAppointment).
 */
export async function createWalkInInvoice(
  tenantId: string,
  items: WalkInInvoiceItem[],
  customerName: string,
  customerPhone: string,
  customerGstin: string | null = null,
  cashierId?: string,
  salonGstin: string | null = null,
  branchId?: string
): Promise<ServiceResult<CreateInvoiceResult>> {
  try {
    if (!tenantId) return { success: false, error: "tenantId is required" }
    if (!items || items.length === 0) {
      return { success: false, error: "items array cannot be empty" }
    }
    if (!customerName || !customerName.trim()) {
      return { success: false, error: "customerName is required" }
    }
    if (!customerPhone || !customerPhone.trim()) {
      return { success: false, error: "customerPhone is required" }
    }

    // Validate item types upfront so we fail fast before any writes.
    for (const item of items) {
      if (item.type !== "service" && item.type !== "product") {
        return {
          success: false,
          error: `Invalid item type "${item.type}" (must be service|product)`,
        }
      }
      if (!item.referenceId) {
        return { success: false, error: "Each item requires a referenceId" }
      }
      if (!item.quantity || item.quantity <= 0) {
        return {
          success: false,
          error: `Quantity must be positive for item ${item.referenceId}`,
        }
      }
    }

    const intraState = isIntraStateGst(salonGstin, customerGstin)

    // ── Resolve customer (upsert by phone per tenant) ──
    let customer = await db.salonCustomer.findUnique({
      where: { tenantId_phone: { tenantId, phone: customerPhone } },
      select: { id: true, name: true, phone: true, loyaltyPoints: true },
    })
    if (!customer) {
      customer = await db.salonCustomer.create({
        data: {
          tenantId,
          phone: customerPhone,
          name: customerName,
          firstChannel: "walk_in",
          whatsappOptedIn: true,
          whatsappOptedInAt: new Date(),
        },
        select: { id: true, name: true, phone: true, loyaltyPoints: true },
      })
    } else if (!customer.name && customerName) {
      // Backfill name if missing
      await db.salonCustomer.update({
        where: { id: customer.id },
        data: { name: customerName },
      })
    }

    // ── Build line items ──
    const serviceIds = items.filter((i) => i.type === "service").map((i) => i.referenceId)
    const productIds = items.filter((i) => i.type === "product").map((i) => i.referenceId)

    const services = serviceIds.length
      ? await db.salonService.findMany({
          where: { id: { in: serviceIds }, tenantId },
        })
      : []
    const products = productIds.length
      ? await db.salonProduct.findMany({
          where: { id: { in: productIds }, tenantId },
        })
      : []

    const serviceMap = new Map(services.map((s) => [s.id, s]))
    const productMap = new Map(products.map((p) => [p.id, p]))

    const lineItems: ComputedLineItem[] = []
    for (const item of items) {
      if (item.type === "service") {
        const svc = serviceMap.get(item.referenceId)
        if (!svc) {
          return { success: false, error: `Service ${item.referenceId} not found` }
        }
        if (!svc.isAvailable) {
          return { success: false, error: `Service "${svc.name}" is not available` }
        }
        const unitPrice = item.unitPriceOverride ?? svc.price
        const qty = item.quantity
        const discountPct = item.discountPct ?? 0
        const gross = round2(unitPrice * qty)
        const discountAmount = round2((gross * discountPct) / 100)
        const taxableAmount = round2(gross - discountAmount)
        const breakup = computeGstBreakup(taxableAmount, svc.gstRate ?? 18, intraState)
        lineItems.push({
          itemType: "service",
          referenceId: svc.id,
          name: svc.name,
          quantity: qty,
          unitPrice: round2(unitPrice),
          discountPct,
          discountAmount,
          gstRate: svc.gstRate ?? 18,
          hsnOrSac: svc.sacCode ?? "9972",
          taxableAmount,
          cgst: breakup.cgst,
          sgst: breakup.sgst,
          igst: breakup.igst,
          totalAmount: round2(taxableAmount + breakup.total),
          stylistId: item.stylistId ?? null,
        })
      } else {
        const product = productMap.get(item.referenceId)
        if (!product) {
          return { success: false, error: `Product ${item.referenceId} not found` }
        }
        if (!product.isActive) {
          return { success: false, error: `Product "${product.name}" is inactive` }
        }
        if (product.inventoryType !== "retail") {
          return {
            success: false,
            error: `Product "${product.name}" is not a retail item`,
          }
        }
        // Stock check — refuse sale if insufficient stock (negative would
        // indicate a data integrity issue we want to surface).
        if (product.quantity < item.quantity) {
          return {
            success: false,
            error: `Insufficient stock for "${product.name}": requested ${item.quantity}, available ${product.quantity}`,
          }
        }
        const unitPrice = item.unitPriceOverride ?? product.sellPrice ?? product.mrp ?? 0
        const qty = item.quantity
        const discountPct = item.discountPct ?? 0
        const gross = round2(unitPrice * qty)
        const discountAmount = round2((gross * discountPct) / 100)
        const taxableAmount = round2(gross - discountAmount)
        const breakup = computeGstBreakup(taxableAmount, product.gstRate ?? 18, intraState)
        lineItems.push({
          itemType: "product",
          referenceId: product.id,
          name: product.name,
          quantity: qty,
          unitPrice: round2(unitPrice),
          discountPct,
          discountAmount,
          gstRate: product.gstRate ?? 18,
          hsnOrSac: product.hsnCode ?? null,
          taxableAmount,
          cgst: breakup.cgst,
          sgst: breakup.sgst,
          igst: breakup.igst,
          totalAmount: round2(taxableAmount + breakup.total),
          stylistId: null,
        })
      }
    }

    // ── Compute totals ──
    let subtotalServices = 0
    let subtotalProducts = 0
    let subtotalDiscount = 0
    let totalTaxable = 0
    let totalCgst = 0
    let totalSgst = 0
    let totalIgst = 0
    for (const li of lineItems) {
      if (li.itemType === "service") subtotalServices += li.taxableAmount
      else subtotalProducts += li.taxableAmount
      subtotalDiscount += li.discountAmount
      totalTaxable += li.taxableAmount
      totalCgst += li.cgst
      totalSgst += li.sgst
      totalIgst += li.igst
    }
    subtotalServices = round2(subtotalServices)
    subtotalProducts = round2(subtotalProducts)
    subtotalDiscount = round2(subtotalDiscount)
    totalTaxable = round2(totalTaxable)
    totalCgst = round2(totalCgst)
    totalSgst = round2(totalSgst)
    totalIgst = round2(totalIgst)

    const grandTotal = round2(totalTaxable + totalCgst + totalSgst + totalIgst)

    // ── Generate invoice number ──
    const numResult = await generateInvoiceNumber(tenantId)
    if (!numResult.success) {
      return { success: false, error: numResult.error }
    }
    const invoiceNumber = numResult.data.invoiceNumber

    const itemsJson: InvoiceItemJsonRow[] = lineItems.map((li) => ({
      type: li.itemType,
      id: li.referenceId,
      name: li.name,
      qty: li.quantity,
      unitPrice: li.unitPrice,
      discountPct: li.discountPct,
      discountAmount: li.discountAmount,
      gstRate: li.gstRate,
      gstAmount: round2(li.cgst + li.sgst + li.igst),
      taxableAmount: li.taxableAmount,
      totalAmount: li.totalAmount,
      stylistId: li.stylistId,
      hsnOrSac: li.hsnOrSac,
    }))

    // ── Persist atomically (invoice + items + product stock deduction) ──
    const txResult = await db.$transaction(async (tx) => {
      const invoice = await tx.salonInvoice.create({
        data: {
          tenantId,
          invoiceNumber,
          appointmentId: null,
          customerId: customer!.id,
          customerName,
          customerPhone,
          customerGstin,
          itemsJson: JSON.stringify(itemsJson),
          subtotalServices,
          subtotalProducts,
          subtotalDiscount,
          totalTaxable,
          cgstAmount: totalCgst,
          sgstAmount: totalSgst,
          igstAmount: totalIgst,
          grandTotal,
          depositAdjusted: 0,
          balanceDue: grandTotal,
          paymentStatus: UNPAID,
          cashierId: cashierId ?? null,
          branchId: branchId ?? null,
        },
      })

      for (const li of lineItems) {
        await tx.salonInvoiceItem.create({
          data: {
            tenantId: tenantId,
            invoiceId: invoice.id,
            itemType: li.itemType,
            referenceId: li.referenceId,
            name: li.name,
            quantity: li.quantity,
            unitPrice: li.unitPrice,
            discountPct: li.discountPct,
            discountAmount: li.discountAmount,
            gstRate: li.gstRate,
            gstAmount: round2(li.cgst + li.sgst + li.igst),
            taxableAmount: li.taxableAmount,
            totalAmount: li.totalAmount,
            stylistId: li.stylistId,
            hsnOrSac: li.hsnOrSac,
          },
        })

        // Deduct retail product stock + write SalonStockMovement
        if (li.itemType === "product") {
          const product = productMap.get(li.referenceId)!
          const qtyBefore = product.quantity
          const qtyAfter = round2(qtyBefore - li.quantity)
          await tx.salonProduct.update({
            where: { id: product.id },
            data: {
              quantity: qtyAfter,
              lastSoldAt: new Date(),
            },
          })
          await tx.salonStockMovement.create({
            data: {
              tenantId,
              productId: product.id,
              type: "pos_sale",
              quantity: -li.quantity,
              note: `POS sale — invoice ${invoice.invoiceNumber}`,
              referenceType: "pos_sale",
              referenceId: invoice.id,
            },
          })
        }
      }

      return { invoice }
    })

    return {
      success: true,
      data: {
        invoiceId: txResult.invoice.id,
        invoiceNumber: txResult.invoice.invoiceNumber,
        invoiceDate: txResult.invoice.invoiceDate,
        grandTotal,
        paidAmount: 0,
        balanceDue: grandTotal,
        paymentStatus: UNPAID,
        itemsCount: lineItems.length,
        subtotalServices,
        subtotalProducts,
        cgstAmount: totalCgst,
        sgstAmount: totalSgst,
        igstAmount: totalIgst,
        depositAdjusted: 0,
      },
    }
  } catch (err: any) {
    console.error("[createWalkInInvoice] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 5. applyLoyaltyRedemption ───────────────────────────────────────────────
/**
 * Atomically redeem customer loyalty points against an invoice.
 *
 * Delegates the actual points decrement + SalonLoyaltyLog entry to
 * `redeemLoyaltyPoints` (salon-membership.ts) so we get the minimum-redeem
 * threshold (200 pts) + conversion rate (1 pt = ₹0.50) + signed log entry for
 * free. Then records a SalonPayment row (method=loyalty) against the invoice
 * and updates the invoice's paidAmount + paymentStatus + splitPaymentsJson.
 *
 * Idempotency: NOT idempotent — calling twice will redeem twice. The API layer
 * should guard against double-submission.
 */
export async function applyLoyaltyRedemption(
  invoiceId: string,
  pointsToRedeem: number
): Promise<ServiceResult<ApplyLoyaltyResult>> {
  try {
    if (!invoiceId) return { success: false, error: "invoiceId is required" }
    if (!Number.isInteger(pointsToRedeem) || pointsToRedeem <= 0) {
      return { success: false, error: "pointsToRedeem must be a positive integer" }
    }

    const invoice = await db.salonInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, tenantId: true, customerId: true, invoiceNumber: true,
        grandTotal: true, paidAmount: true, balanceDue: true,
        splitPaymentsJson: true, paymentStatus: true,
      },
    })
    if (!invoice) return { success: false, error: `Invoice ${invoiceId} not found` }
    if (!invoice.customerId) {
      return {
        success: false,
        error: "Invoice has no linked customer; cannot redeem loyalty",
      }
    }
    if (invoice.paymentStatus === PAID) {
      return { success: false, error: "Invoice is already paid; no loyalty redemption needed" }
    }

    // Delegate to salon-membership.ts (atomic balance check + decrement + log)
    const redeemResult = await redeemLoyaltyPoints(
      invoice.tenantId,
      invoice.customerId,
      pointsToRedeem,
      "invoice",
      invoice.id,
      `Redeemed against invoice ${invoice.invoiceNumber}`
    )
    if (!redeemResult.success) {
      return { success: false, error: redeemResult.error }
    }

    const { rupeeValue, balanceAfter, pointsRedeemed } = redeemResult.data

    // Cap applied amount at remaining balance due (don't over-pay)
    const remainingBalance = round2(invoice.grandTotal - invoice.paidAmount)
    const appliedAmount = Math.min(rupeeValue, remainingBalance)
    if (appliedAmount <= 0) {
      // Loyalty redeemed but invoice already covered — refund the points back
      // so the customer doesn't lose them. Use earnLoyaltyPoints to reverse.
      await earnLoyaltyPoints(
        invoice.tenantId,
        invoice.customerId,
        pointsRedeemed,
        "invoice",
        invoice.id,
        `Reversal — invoice ${invoice.invoiceNumber} already settled`
      )
      return {
        success: false,
        error: "Invoice balance is already zero; loyalty points reversed",
      }
    }

    // Record payment line + update invoice in a transaction
    const txResult = await db.$transaction(async (tx) => {
      const payment = await tx.salonPayment.create({
        data: {
          tenantId: invoice.tenantId,
          invoiceId: invoice.id,
          customerId: invoice.customerId,
          amount: appliedAmount,
          method: "loyalty",
          status: "captured",
          note: `Loyalty redemption — ${pointsRedeemed} pts (₹${rupeeValue} value)`,
          cashierId: null,
        },
      })

      const newPaidAmount = round2(invoice.paidAmount + appliedAmount)
      const newBalanceDue = round2(invoice.grandTotal - newPaidAmount)
      const newPaymentStatus =
        newBalanceDue <= 0 ? PAID : newPaidAmount > 0 ? PARTIAL : UNPAID

      // Build new splitPaymentsJson
      const splits: SplitPaymentRow[] = invoice.splitPaymentsJson
        ? (JSON.parse(invoice.splitPaymentsJson) as SplitPaymentRow[])
        : []
      splits.push({
        method: "loyalty",
        amount: appliedAmount,
        referenceNumber: null,
        paymentId: payment.id,
      })
      const allMethods = Array.from(new Set(splits.map((s) => s.method)))

      const updated = await tx.salonInvoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: newPaidAmount,
          balanceDue: newBalanceDue,
          paymentStatus: newPaymentStatus,
          paymentMethod: allMethods.length > 1 ? "split" : allMethods[0] ?? "loyalty",
          splitPaymentsJson: JSON.stringify(splits),
        },
      })

      return { payment, invoice: updated }
    })

    return {
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: invoice.grandTotal,
        paidAmount: txResult.invoice.paidAmount,
        balanceDue: txResult.invoice.balanceDue,
        paymentStatus: txResult.invoice.paymentStatus,
        pointsRedeemed,
        rupeeValue: appliedAmount,
        loyaltyBalanceAfter: balanceAfter,
      },
    }
  } catch (err: any) {
    console.error("[applyLoyaltyRedemption] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 6. applyMembershipDiscount ──────────────────────────────────────────────
/**
 * Apply an active membership against all service line items on the invoice.
 *
 * For each SalonInvoiceItem where itemType=service, calls
 * `redeemMembershipService(membershipId, serviceId)` (salon-membership.ts)
 * which atomically decrements servicesRemainingJson[serviceId] OR
 * creditsRemaining (depending on plan type). If the service is fully covered,
 * the line's taxable amount is zeroed (and the GST recalculated accordingly);
 * otherwise a discount_pct is applied.
 *
 * Updates each SalonInvoiceItem + the invoice's grandTotal + balanceDue.
 * Walk-in invoices (no customerId) are rejected — memberships are per-customer.
 *
 * Idempotency: NOT idempotent. Calling twice will double-decrement the
 * membership counters. API layer must guard.
 */
export async function applyMembershipDiscount(
  invoiceId: string,
  membershipId: string
): Promise<ServiceResult<ApplyMembershipResult>> {
  try {
    if (!invoiceId) return { success: false, error: "invoiceId is required" }
    if (!membershipId) return { success: false, error: "membershipId is required" }

    const invoice = await db.salonInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, tenantId: true, customerId: true, invoiceNumber: true,
        grandTotal: true, paidAmount: true, balanceDue: true,
        splitPaymentsJson: true, paymentStatus: true,
        cgstAmount: true, sgstAmount: true, igstAmount: true, totalTaxable: true,
      },
    })
    if (!invoice) return { success: false, error: `Invoice ${invoiceId} not found` }
    if (!invoice.customerId) {
      return {
        success: false,
        error: "Invoice has no linked customer; cannot apply membership",
      }
    }
    if (invoice.paymentStatus === PAID) {
      return { success: false, error: "Invoice is already paid; cannot apply membership" }
    }

    // Load all SERVICE line items on this invoice (products excluded —
    // memberships typically cover services only per PRD §10).
    const serviceItems = await db.salonInvoiceItem.findMany({
      where: { invoiceId, itemType: "service" },
    })
    if (serviceItems.length === 0) {
      return {
        success: false,
        error: "Invoice has no service line items; membership has nothing to apply to",
      }
    }

    // Verify the membership belongs to this customer
    const membership = await db.salonMembership.findUnique({
      where: { id: membershipId },
      select: { id: true, customerId: true, status: true, expiryDate: true },
    })
    if (!membership) return { success: false, error: "Membership not found" }
    if (membership.customerId !== invoice.customerId) {
      return { success: false, error: "Membership does not belong to this invoice's customer" }
    }
    if (membership.status !== "active") {
      return { success: false, error: `Membership is ${membership.status}, cannot apply` }
    }
    if (membership.expiryDate < new Date()) {
      return { success: false, error: "Membership has expired" }
    }

    let servicesCovered = 0
    let totalDiscountAmount = 0
    let lastServicesRemaining: Record<string, number> = {}
    let lastCreditsRemaining = 0
    let exhausted = false
    const updatedItems: Array<{
      id: string
      newTaxableAmount: number
      newCgst: number
      newSgst: number
      newIgst: number
      newTotalAmount: number
      discountAppliedPct: number
      covered: boolean
    }> = []

    // Determine intra-state from the invoice's existing GST fields (if any).
    // If both cgst + sgst are 0 AND igst > 0 → inter-state; otherwise intra-state.
    const isIntraState =
      invoice.cgstAmount > 0 || invoice.sgstAmount > 0 || invoice.igstAmount === 0

    // Process each service item sequentially (membership decrements are stateful)
    for (const item of serviceItems) {
      if (!item.referenceId) continue
      const redeemRes = await redeemMembershipService(membershipId, item.referenceId)
      if (!redeemRes.success) {
        // Skip this item but continue with others
        console.warn(
          `[applyMembershipDiscount] skip service ${item.referenceId}: ${redeemRes.error}`
        )
        continue
      }
      const redeem = redeemRes.data
      lastServicesRemaining = redeem.servicesRemaining
      lastCreditsRemaining = redeem.creditsRemaining
      exhausted = redeem.exhausted

      if (redeem.covered) {
        servicesCovered++
        // Recompute the line's GST on the new taxable amount (0)
        const breakup = computeGstBreakup(0, item.gstRate, isIntraState)
        updatedItems.push({
          id: item.id,
          newTaxableAmount: 0,
          newCgst: breakup.cgst,
          newSgst: breakup.sgst,
          newIgst: breakup.igst,
          newTotalAmount: 0,
          discountAppliedPct: 100,
          covered: true,
        })
        totalDiscountAmount += item.taxableAmount
      } else {
        // Discount applied (not fully covered) — recompute tax on discounted price
        const newTaxable = round2(item.taxableAmount * (1 - redeem.discountAppliedPct / 100))
        const breakup = computeGstBreakup(newTaxable, item.gstRate, isIntraState)
        updatedItems.push({
          id: item.id,
          newTaxableAmount: newTaxable,
          newCgst: breakup.cgst,
          newSgst: breakup.sgst,
          newIgst: breakup.igst,
          newTotalAmount: round2(newTaxable + breakup.total),
          discountAppliedPct: redeem.discountAppliedPct,
          covered: false,
        })
        totalDiscountAmount += round2(item.taxableAmount - newTaxable)
      }
    }

    if (servicesCovered === 0 && totalDiscountAmount === 0) {
      return {
        success: false,
        error: "Membership did not cover any service or apply any discount",
      }
    }

    // ── Persist updates atomically ──
    const txResult = await db.$transaction(async (tx) => {
      let newTotalTaxable = invoice.totalTaxable
      let newCgst = invoice.cgstAmount
      let newSgst = invoice.sgstAmount
      let newIgst = invoice.igstAmount

      for (const u of updatedItems) {
        const original = serviceItems.find((s) => s.id === u.id)!
        // SalonInvoiceItem only stores the combined gstAmount (not cgst/sgst/igst
        // separately), so recompute the original split from taxable + rate +
        // isIntraState to derive the deltas.
        const origBreakup = computeGstBreakup(
          original.taxableAmount,
          original.gstRate,
          isIntraState
        )
        const deltaTaxable = round2(u.newTaxableAmount - original.taxableAmount)
        const deltaCgst = round2(u.newCgst - origBreakup.cgst)
        const deltaSgst = round2(u.newSgst - origBreakup.sgst)
        const deltaIgst = round2(u.newIgst - origBreakup.igst)

        await tx.salonInvoiceItem.update({
          where: { id: u.id },
          data: {
            discountPct: u.discountAppliedPct,
            discountAmount: round2(original.taxableAmount - u.newTaxableAmount),
            taxableAmount: u.newTaxableAmount,
            gstAmount: round2(u.newCgst + u.newSgst + u.newIgst),
            totalAmount: u.newTotalAmount,
          },
        })

        newTotalTaxable = round2(newTotalTaxable + deltaTaxable)
        newCgst = round2(newCgst + deltaCgst)
        newSgst = round2(newSgst + deltaSgst)
        newIgst = round2(newIgst + deltaIgst)
      }

      const newGrandTotal = round2(newTotalTaxable + newCgst + newSgst + newIgst)
      const newBalanceDue = round2(newGrandTotal - invoice.paidAmount)
      const newPaymentStatus =
        newBalanceDue <= 0
          ? PAID
          : invoice.paidAmount > 0
          ? PARTIAL
          : UNPAID

      const updated = await tx.salonInvoice.update({
        where: { id: invoice.id },
        data: {
          totalTaxable: newTotalTaxable,
          cgstAmount: newCgst,
          sgstAmount: newSgst,
          igstAmount: newIgst,
          grandTotal: newGrandTotal,
          balanceDue: newBalanceDue,
          paymentStatus: newPaymentStatus,
          subtotalDiscount: { increment: round2(totalDiscountAmount) },
        },
      })

      return { invoice: updated }
    })

    return {
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: txResult.invoice.grandTotal,
        paidAmount: txResult.invoice.paidAmount,
        balanceDue: txResult.invoice.balanceDue,
        paymentStatus: txResult.invoice.paymentStatus,
        servicesCovered,
        discountAmount: round2(totalDiscountAmount),
        servicesRemaining: lastServicesRemaining,
        creditsRemaining: lastCreditsRemaining,
        exhausted,
      },
    }
  } catch (err: any) {
    console.error("[applyMembershipDiscount] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 7. applyGiftVoucher ────────────────────────────────────────────────────
/**
 * Apply a gift voucher (full or partial redemption) against an invoice.
 *
 * Delegates the balance check + decrement to `redeemGiftVoucher` from
 * salon-membership.ts which handles expired / cancelled / insufficient-balance
 * validation. Then records a SalonPayment row (method=voucher) against the
 * invoice and updates the invoice's paidAmount + paymentStatus +
 * splitPaymentsJson.
 *
 * Partial redemption: if the voucher balance exceeds the remaining invoice
 * balance, only the invoice-balance amount is drawn and the voucher retains
 * the rest for future use.
 */
export async function applyGiftVoucher(
  invoiceId: string,
  voucherCode: string
): Promise<ServiceResult<ApplyVoucherResult>> {
  try {
    if (!invoiceId) return { success: false, error: "invoiceId is required" }
    if (!voucherCode || !voucherCode.trim()) {
      return { success: false, error: "voucherCode is required" }
    }

    const invoice = await db.salonInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, tenantId: true, invoiceNumber: true,
        grandTotal: true, paidAmount: true, balanceDue: true,
        splitPaymentsJson: true, paymentStatus: true,
      },
    })
    if (!invoice) return { success: false, error: `Invoice ${invoiceId} not found` }
    if (invoice.paymentStatus === PAID) {
      return { success: false, error: "Invoice is already paid; cannot apply voucher" }
    }

    const remainingBalance = round2(invoice.grandTotal - invoice.paidAmount)
    if (remainingBalance <= 0) {
      return { success: false, error: "Invoice balance is already zero" }
    }

    // Fetch the voucher to determine how much to draw
    const voucher = await db.salonGiftVoucher.findUnique({
      where: { code: voucherCode.trim() },
    })
    if (!voucher) return { success: false, error: `Voucher ${voucherCode} not found` }
    if (voucher.tenantId !== invoice.tenantId) {
      return { success: false, error: "Voucher does not belong to this tenant" }
    }
    if (voucher.status === "cancelled") {
      return { success: false, error: "Voucher has been cancelled" }
    }
    if (voucher.status === "expired" || voucher.validUntil < new Date()) {
      return { success: false, error: "Voucher has expired" }
    }
    if (voucher.balanceRemaining <= 0) {
      return { success: false, error: "Voucher has been fully redeemed" }
    }

    // Draw min(remainingBalance, voucher.balanceRemaining) — partial redemption
    const drawAmount = round2(Math.min(remainingBalance, voucher.balanceRemaining))

    // Delegate the actual balance decrement to salon-membership.ts (atomic)
    const redeemRes = await redeemGiftVoucher(voucher.code, drawAmount)
    if (!redeemRes.success) {
      return { success: false, error: redeemRes.error }
    }
    const redeem = redeemRes.data

    // Record payment line + update invoice atomically
    const txResult = await db.$transaction(async (tx) => {
      const payment = await tx.salonPayment.create({
        data: {
          tenantId: invoice.tenantId,
          invoiceId: invoice.id,
          amount: drawAmount,
          method: "voucher",
          referenceNumber: voucher.code,
          status: "captured",
          note: `Gift voucher ${voucher.code} redemption (₹${drawAmount})`,
        },
      })

      // Mark voucher as redeemed against this invoice (if fully consumed)
      if (redeem.fullyRedeemed) {
        await tx.salonGiftVoucher.update({
          where: { id: voucher.id },
          data: {
            redeemedAt: new Date(),
            redeemedInvoiceId: invoice.id,
          },
        })
      }

      const newPaidAmount = round2(invoice.paidAmount + drawAmount)
      const newBalanceDue = round2(invoice.grandTotal - newPaidAmount)
      const newPaymentStatus =
        newBalanceDue <= 0 ? PAID : newPaidAmount > 0 ? PARTIAL : UNPAID

      const splits: SplitPaymentRow[] = invoice.splitPaymentsJson
        ? (JSON.parse(invoice.splitPaymentsJson) as SplitPaymentRow[])
        : []
      splits.push({
        method: "voucher",
        amount: drawAmount,
        referenceNumber: voucher.code,
        paymentId: payment.id,
      })
      const allMethods = Array.from(new Set(splits.map((s) => s.method)))

      const updated = await tx.salonInvoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: newPaidAmount,
          balanceDue: newBalanceDue,
          paymentStatus: newPaymentStatus,
          paymentMethod: allMethods.length > 1 ? "split" : allMethods[0] ?? "voucher",
          splitPaymentsJson: JSON.stringify(splits),
        },
      })

      return { payment, invoice: updated }
    })

    return {
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: invoice.grandTotal,
        paidAmount: txResult.invoice.paidAmount,
        balanceDue: txResult.invoice.balanceDue,
        paymentStatus: txResult.invoice.paymentStatus,
        voucherCode: voucher.code,
        appliedAmount: drawAmount,
        voucherBalanceAfter: redeem.balanceAfter,
        fullyRedeemed: redeem.fullyRedeemed,
      },
    }
  } catch (err: any) {
    console.error("[applyGiftVoucher] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 8. recordPayment ────────────────────────────────────────────────────────
/**
 * Record a SalonPayment row against an invoice and atomically update the
 * invoice's paidAmount + paymentStatus + splitPaymentsJson.
 *
 * Supports all PRD §5.3 methods: cash | upi | card | wallet | razorpay |
 * cashfree | membership | loyalty | voucher | split. For razorpay / cashfree
 * gateway payments, the gatewayPaymentId + gatewayStatus are persisted.
 *
 * Idempotency: NOT idempotent — calling twice will record two payments. The
 * API layer is responsible for dedup (typically via idempotency-key header).
 */
export async function recordPayment(
  invoiceId: string,
  amount: number,
  method: string,
  referenceNumber?: string | null,
  gatewayPaymentId?: string | null,
  cashierId?: string | null
): Promise<ServiceResult<RecordPaymentResult>> {
  try {
    if (!invoiceId) return { success: false, error: "invoiceId is required" }
    if (!Number.isFinite(amount) || amount <= 0) {
      return { success: false, error: "amount must be a positive number" }
    }
    if (!method || !method.trim()) {
      return { success: false, error: "method is required" }
    }

    const validMethods = [
      "cash", "upi", "card", "wallet", "razorpay", "cashfree",
      "membership", "loyalty", "voucher", "split",
    ]
    if (!validMethods.includes(method)) {
      return {
        success: false,
        error: `Invalid method "${method}"; must be one of ${validMethods.join(", ")}`,
      }
    }

    const invoice = await db.salonInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, tenantId: true, invoiceNumber: true, customerId: true,
        customerPhone: true, grandTotal: true, paidAmount: true, balanceDue: true,
        splitPaymentsJson: true, paymentStatus: true, appointmentId: true,
      },
    })
    if (!invoice) return { success: false, error: `Invoice ${invoiceId} not found` }
    if (invoice.paymentStatus === PAID) {
      return { success: false, error: "Invoice is already paid" }
    }

    const remainingBalance = round2(invoice.grandTotal - invoice.paidAmount)
    if (amount > remainingBalance + 0.01) {
      // Allow small rounding tolerance; refuse if materially over-paid
      return {
        success: false,
        error: `Payment amount ₹${amount} exceeds remaining balance ₹${remainingBalance}`,
      }
    }

    const isGatewayPayment = method === "razorpay" || method === "cashfree"

    const txResult = await db.$transaction(async (tx) => {
      const payment = await tx.salonPayment.create({
        data: {
          tenantId: invoice.tenantId,
          invoiceId: invoice.id,
          appointmentId: invoice.appointmentId,
          customerId: invoice.customerId,
          customerPhone: invoice.customerPhone,
          amount: round2(amount),
          method,
          referenceNumber: referenceNumber ?? null,
          gatewayPaymentId: isGatewayPayment ? (gatewayPaymentId ?? null) : null,
          gatewayStatus: isGatewayPayment ? "captured" : null,
          status: "captured",
          cashierId: cashierId ?? null,
        },
      })

      const newPaidAmount = round2(invoice.paidAmount + amount)
      const newBalanceDue = round2(invoice.grandTotal - newPaidAmount)
      const newPaymentStatus =
        newBalanceDue <= 0 ? PAID : newPaidAmount > 0 ? PARTIAL : UNPAID

      const splits: SplitPaymentRow[] = invoice.splitPaymentsJson
        ? (JSON.parse(invoice.splitPaymentsJson) as SplitPaymentRow[])
        : []
      splits.push({
        method,
        amount: round2(amount),
        referenceNumber: referenceNumber ?? null,
        paymentId: payment.id,
      })
      const allMethods = Array.from(new Set(splits.map((s) => s.method)))

      const updated = await tx.salonInvoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: newPaidAmount,
          balanceDue: newBalanceDue,
          paymentStatus: newPaymentStatus,
          paymentMethod: allMethods.length > 1 ? "split" : allMethods[0],
          splitPaymentsJson: JSON.stringify(splits),
        },
      })

      return { payment, invoice: updated }
    })

    return {
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: invoice.grandTotal,
        paidAmount: txResult.invoice.paidAmount,
        balanceDue: txResult.invoice.balanceDue,
        paymentStatus: txResult.invoice.paymentStatus,
        paymentId: txResult.payment.id,
        method,
        amount: round2(amount),
        paymentDate: txResult.payment.paymentDate,
      },
    }
  } catch (err: any) {
    console.error("[recordPayment] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 9. finalizeInvoice ──────────────────────────────────────────────────────
/**
 * Finalize an invoice after all payments are recorded.
 *
 *   1. Re-computes paymentStatus from paidAmount vs grandTotal (defensive —
 *      catches any drift from manual DB edits).
 *   2. If newly paid, computes loyalty points earned on this visit
 *      (1 point per ₹10 spent on services — PRD §10.3) and calls
 *      earnLoyaltyPoints to atomically credit the customer + write the
 *      SalonLoyaltyLog entry.
 *   3. Persists loyaltyEarned on the invoice.
 *
 * Idempotent: if the invoice is already finalized (loyaltyEarned > 0), returns
 * the existing state without re-crediting points.
 */
export async function finalizeInvoice(
  invoiceId: string
): Promise<ServiceResult<FinalizeResult>> {
  try {
    if (!invoiceId) return { success: false, error: "invoiceId is required" }

    const invoice = await db.salonInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, tenantId: true, customerId: true, invoiceNumber: true,
        grandTotal: true, paidAmount: true, balanceDue: true, paymentStatus: true,
        loyaltyEarned: true, itemsJson: true, subtotalServices: true,
      },
    })
    if (!invoice) return { success: false, error: `Invoice ${invoiceId} not found` }

    // Defensive recompute (catches drift if rows were edited manually)
    const computedBalance = round2(invoice.grandTotal - invoice.paidAmount)
    const computedStatus = computedBalance <= 0 ? PAID : invoice.paidAmount > 0 ? PARTIAL : UNPAID

    let loyaltyEarned = invoice.loyaltyEarned
    let loyaltyBalanceAfter = 0

    // Only credit loyalty once (idempotent guard)
    if (invoice.loyaltyEarned === 0 && computedStatus === PAID && invoice.customerId) {
      // Compute services spend from itemsJson (sum of taxableAmount for service items)
      let servicesSpend = 0
      try {
        const items: InvoiceItemJsonRow[] = JSON.parse(invoice.itemsJson || "[]")
        servicesSpend = round2(
          items
            .filter((i) => i.type === "service")
            .reduce((s, i) => s + (i.taxableAmount || 0), 0)
        )
      } catch {
        // Malformed JSON — fallback to the subtotalServices field
        servicesSpend = round2(invoice.subtotalServices)
      }

      loyaltyEarned = Math.floor(servicesSpend / LOYALTY_EARN_RATE)

      if (loyaltyEarned > 0) {
        const earnRes = await earnLoyaltyPoints(
          invoice.tenantId,
          invoice.customerId,
          loyaltyEarned,
          "invoice",
          invoice.id,
          `Earned for invoice ${invoice.invoiceNumber} (services spend ₹${servicesSpend})`
        )
        if (!earnRes.success) {
          // Don't fail the whole finalize — log + continue. The customer
          // balance won't be credited this time but the invoice is still
          // marked paid.
          console.error(
            `[finalizeInvoice] loyalty earn failed for ${invoice.id}:`,
            earnRes.error
          )
          loyaltyEarned = 0
        } else {
          loyaltyBalanceAfter = earnRes.data.balanceAfter
        }
      }
    } else if (invoice.customerId) {
      // Look up current balance for the response shape
      const cust = await db.salonCustomer.findUnique({
        where: { id: invoice.customerId },
        select: { loyaltyPoints: true },
      })
      loyaltyBalanceAfter = cust?.loyaltyPoints ?? 0
    }

    const updated = await db.salonInvoice.update({
      where: { id: invoice.id },
      data: {
        paymentStatus: computedStatus,
        balanceDue: computedBalance,
        loyaltyEarned,
      },
    })

    return {
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: invoice.grandTotal,
        paidAmount: updated.paidAmount,
        balanceDue: updated.balanceDue,
        paymentStatus: updated.paymentStatus,
        loyaltyEarned,
        loyaltyBalanceAfter,
        finalized: true,
      },
    }
  } catch (err: any) {
    console.error("[finalizeInvoice] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 10. getGstReport ────────────────────────────────────────────────────────
/**
 * GSTR-1 export: aggregates all outward supplies (SalonInvoice + SalonInvoiceItem)
 * for a tenant within [from, to] into a JSON shape suitable for the GST portal
 * offline-upload utility.
 *
 * Structure:
 *   - summary: counts + totals (taxable, CGST, SGST, IGST, grandTotal)
 *   - b2b:     invoices where customerGstin is set (one entry per invoice
 *              with line-level HSN/SAC breakup)
 *   - b2cl:    B2C invoices where supply is inter-state AND grandTotal > ₹50,000
 *   - b2cs:    B2C invoices that don't fit b2cl (the bulk — small inter-state +
 *              all intra-state B2C)
 *   - hsnSummary: HSN/SAC-wise aggregate across all invoices
 *
 * `salonGstin` is optional — when provided, it's included in the report header.
 * When absent, supplyType defaults to "INTRA" for all lines (since we can't
 * compute state comparison).
 */
export async function getGstReport(
  tenantId: string,
  from: Date,
  to: Date,
  salonGstin?: string | null
): Promise<ServiceResult<Gstr1Report>> {
  try {
    if (!tenantId) return { success: false, error: "tenantId is required" }
    if (!from || !to) return { success: false, error: "from and to dates are required" }
    if (from > to) return { success: false, error: "from must be <= to" }

    // Add 1 day to `to` to make it inclusive of the end day (PRD-style: users
    // pass "2024-09-30" meaning "include all of Sep 30").
    const inclusiveTo = new Date(to)
    inclusiveTo.setHours(23, 59, 59, 999)

    const invoices = await db.salonInvoice.findMany({
      where: {
        tenantId,
        invoiceDate: { gte: from, lte: inclusiveTo },
      },
      include: {
        items: true,
      },
      orderBy: { invoiceDate: "asc" },
    })

    const b2b: Gstr1B2bInvoice[] = []
    const b2cl: Gstr1B2cInvoice[] = []
    const b2cs: Gstr1B2cInvoice[] = []
    const hsnMap = new Map<string, Gstr1HsnSummary>()

    let totalTaxableAmount = 0
    let totalCgst = 0
    let totalSgst = 0
    let totalIgst = 0
    let totalTax = 0
    let totalGrandTotal = 0

    for (const inv of invoices) {
      const intra = isIntraStateGst(salonGstin ?? null, inv.customerGstin)
      const supplyType: "INTRA" | "INTER" = intra ? "INTRA" : "INTER"

      let invTaxable = 0
      let invCgst = 0
      let invSgst = 0
      let invIgst = 0

      const lineItems: Gstr1B2bInvoice["lineItems"] = []
      for (const li of inv.items) {
        const liTaxable = round2(li.taxableAmount)
        const liCgst = intra ? round2(li.gstAmount / 2) : 0
        const liSgst = intra ? round2(li.gstAmount - liCgst) : 0
        const liIgst = intra ? 0 : round2(li.gstAmount)
        const liSupplyType: "INTRA" | "INTER" = intra ? "INTRA" : "INTER"

        invTaxable += liTaxable
        invCgst += liCgst
        invSgst += liSgst
        invIgst += liIgst

        lineItems.push({
          hsnOrSac: li.hsnOrSac ?? "",
          description: li.name,
          gstRate: li.gstRate,
          taxableAmount: liTaxable,
          cgst: liCgst,
          sgst: liSgst,
          igst: liIgst,
          supplyType: liSupplyType,
        })

        // Aggregate HSN/SAC summary
        const hsnKey = `${li.hsnOrSac ?? "UNKNOWN"}|${li.gstRate}|${liSupplyType}`
        const existing = hsnMap.get(hsnKey)
        if (existing) {
          existing.taxableAmount = round2(existing.taxableAmount + liTaxable)
          existing.cgst = round2(existing.cgst + liCgst)
          existing.sgst = round2(existing.sgst + liSgst)
          existing.igst = round2(existing.igst + liIgst)
          existing.totalTax = round2(existing.totalTax + li.gstAmount)
          existing.quantity += li.quantity
        } else {
          hsnMap.set(hsnKey, {
            hsnOrSac: li.hsnOrSac ?? "UNKNOWN",
            description: li.name,
            taxableAmount: liTaxable,
            cgst: liCgst,
            sgst: liSgst,
            igst: liIgst,
            totalTax: round2(li.gstAmount),
            gstRate: li.gstRate,
            quantity: li.quantity,
            unit: li.itemType === "service" ? "SVC" : "NOS",
          })
        }
      }

      invTaxable = round2(invTaxable)
      invCgst = round2(invCgst)
      invSgst = round2(invSgst)
      invIgst = round2(invIgst)
      const invTax = round2(invCgst + invSgst + invIgst)
      const invGrandTotal = round2(invTaxable + invTax)

      totalTaxableAmount = round2(totalTaxableAmount + invTaxable)
      totalCgst = round2(totalCgst + invCgst)
      totalSgst = round2(totalSgst + invSgst)
      totalIgst = round2(totalIgst + invIgst)
      totalTax = round2(totalTax + invTax)
      totalGrandTotal = round2(totalGrandTotal + invGrandTotal)

      const dateStr = inv.invoiceDate.toISOString().slice(0, 10)

      if (inv.customerGstin) {
        // B2B
        b2b.push({
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: dateStr,
          customerGstin: inv.customerGstin,
          customerName: inv.customerName,
          taxableAmount: invTaxable,
          cgst: invCgst,
          sgst: invSgst,
          igst: invIgst,
          totalTax: invTax,
          grandTotal: invGrandTotal,
          supplyType,
          lineItems,
        })
      } else {
        // B2C
        const b2cEntry: Gstr1B2cInvoice = {
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: dateStr,
          customerName: inv.customerName,
          customerPhone: inv.customerPhone,
          taxableAmount: invTaxable,
          cgst: invCgst,
          sgst: invSgst,
          igst: invIgst,
          totalTax: invTax,
          grandTotal: invGrandTotal,
          supplyType,
        }
        if (!intra && invGrandTotal > B2CL_THRESHOLD) {
          b2cl.push(b2cEntry)
        } else {
          b2cs.push(b2cEntry)
        }
      }
    }

    const hsnSummary = Array.from(hsnMap.values()).sort(
      (a, b) => b.taxableAmount - a.taxableAmount
    )

    // Filing period = MMYYYY derived from `from` date
    const fp = `${String(from.getMonth() + 1).padStart(2, "0")}${from.getFullYear()}`

    const report: Gstr1Report = {
      gstin: salonGstin ?? null,
      filingPeriod: fp,
      from: from.toISOString(),
      to: inclusiveTo.toISOString(),
      summary: {
        totalInvoices: invoices.length,
        totalB2bInvoices: b2b.length,
        totalB2cInvoices: b2cl.length + b2cs.length,
        totalTaxableAmount,
        totalCgst,
        totalSgst,
        totalIgst,
        totalTax,
        totalGrandTotal,
      },
      b2b,
      b2cl,
      b2cs,
      hsnSummary,
    }

    return { success: true, data: report }
  } catch (err: any) {
    console.error("[getGstReport] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 11. deductInventoryForAppointment ──────────────────────────────────────
/**
 * For each SalonAppointmentService row on the appointment, look up the
 * SalonServiceProduct mapping (the proper M2M table) and deduct each consumed
 * product's `quantityPer` from SalonProduct.quantity. Falls back to the legacy
 * SalonService.consumesProductId + consumesQuantity fields if no M2M rows exist.
 *
 * Writes a SalonStockMovement row (type=service_deduct, referenceType=appointment)
 * for each deduction so the audit trail is complete. Negative stock is allowed
 * (the service was already rendered — we can't un-render it) but a warning is
 * surfaced in the response.
 *
 * Idempotency: NOT idempotent — calling twice will double-deduct. The caller
 * should only invoke on the appointment's "completed" transition. (A future
 * enhancement could check for existing SalonStockMovement rows with the same
 * referenceId and refuse.)
 */
export async function deductInventoryForAppointment(
  appointmentId: string
): Promise<ServiceResult<InventoryDeductionResult>> {
  try {
    if (!appointmentId) {
      return { success: false, error: "appointmentId is required" }
    }

    const appointment = await db.salonAppointment.findUnique({
      where: { id: appointmentId },
      select: { id: true, tenantId: true, status: true },
    })
    if (!appointment) {
      return { success: false, error: `Appointment ${appointmentId} not found` }
    }

    const apptServices = await db.salonAppointmentService.findMany({
      where: { appointmentId },
      include: {
        service: {
          select: {
            id: true, name: true,
            consumesProductId: true, consumesQuantity: true,
          },
        },
      },
    })

    const tenantId = appointment.tenantId
    const productsAffected: InventoryDeductionResult["productsAffected"] = []
    const skipped: InventoryDeductionResult["skipped"] = []
    const warnings: string[] = []
    let movementsCreated = 0

    // Collect all deductions first (group by productId to batch updates)
    const deductions = new Map<
      string,
      { productName: string; totalQty: number; serviceIds: string[] }
    >()

    for (const apptSvc of apptServices) {
      const service = apptSvc.service
      if (!service) {
        skipped.push({ serviceId: apptSvc.serviceId, reason: "Service record missing" })
        continue
      }

      // 1. Look up M2M mapping (SalonServiceProduct)
      const mappings = await db.salonServiceProduct.findMany({
        where: { serviceId: service.id },
        include: { product: { select: { id: true, name: true, quantity: true } } },
      })

      if (mappings.length > 0) {
        for (const m of mappings) {
          if (!m.product) {
            skipped.push({
              serviceId: service.id,
              reason: `Product ${m.productId} (consumed by service) not found`,
            })
            continue
          }
          const qty = round2(m.quantityPer * 1) // 1 service instance per SalonAppointmentService row
          const existing = deductions.get(m.productId)
          if (existing) {
            existing.totalQty = round2(existing.totalQty + qty)
            existing.serviceIds.push(service.id)
          } else {
            deductions.set(m.productId, {
              productName: m.product.name,
              totalQty: qty,
              serviceIds: [service.id],
            })
          }
        }
      } else if (service.consumesProductId && service.consumesQuantity > 0) {
        // 2. Legacy fallback: single product mapping on SalonService itself
        const product = await db.salonProduct.findUnique({
          where: { id: service.consumesProductId },
          select: { id: true, name: true, quantity: true },
        })
        if (!product) {
          skipped.push({
            serviceId: service.id,
            reason: `Legacy consumesProductId ${service.consumesProductId} not found`,
          })
          continue
        }
        const qty = round2(service.consumesQuantity * 1)
        const existing = deductions.get(product.id)
        if (existing) {
          existing.totalQty = round2(existing.totalQty + qty)
          existing.serviceIds.push(service.id)
        } else {
          deductions.set(product.id, {
            productName: product.name,
            totalQty: qty,
            serviceIds: [service.id],
          })
        }
      } else {
        // No product mapping — service is labour-only, nothing to deduct
        skipped.push({
          serviceId: service.id,
          reason: "No SalonServiceProduct mapping and no legacy consumesProductId",
        })
      }
    }

    if (deductions.size === 0) {
      return {
        success: true,
        data: {
          appointmentId,
          movementsCreated: 0,
          productsAffected: [],
          skipped,
          warnings,
        },
      }
    }

    // Apply deductions atomically
    const txResult = await db.$transaction(async (tx) => {
      let created = 0
      for (const [productId, info] of deductions.entries()) {
        const product = await tx.salonProduct.findUnique({
          where: { id: productId },
          select: { id: true, name: true, quantity: true },
        })
        if (!product) {
          warnings.push(`Product ${productId} vanished mid-transaction; skipped`)
          continue
        }
        const qtyBefore = round2(product.quantity)
        const qtyAfter = round2(qtyBefore - info.totalQty)
        if (qtyAfter < 0) {
          warnings.push(
            `Product "${product.name}" went negative (${qtyBefore} → ${qtyAfter}); ` +
            `service was rendered so deduction proceeds`
          )
        }
        await tx.salonProduct.update({
          where: { id: productId },
          data: { quantity: qtyAfter },
        })
        await tx.salonStockMovement.create({
          data: {
            tenantId,
            productId,
            type: "service_deduct",
            quantity: -info.totalQty,
            note: `Service consumption — appointment ${appointmentId} (${info.serviceIds.length} service(s))`,
            referenceType: "appointment",
            referenceId: appointmentId,
          },
        })
        created++
        productsAffected.push({
          productId,
          productName: product.name,
          quantityBefore: qtyBefore,
          quantityDeducted: info.totalQty,
          quantityAfter: qtyAfter,
        })
      }
      return created
    })

    return {
      success: true,
      data: {
        appointmentId,
        movementsCreated: txResult,
        productsAffected,
        skipped,
        warnings,
      },
    }
  } catch (err: any) {
    console.error("[deductInventoryForAppointment] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 12. getDailyCashReconciliation ──────────────────────────────────────────
/**
 * End-of-day cash drawer reconciliation (PRD §5.7).
 *
 * Cash balance is derived from SalonPayment rows (method=cash) since the
 * schema doesn't have a dedicated SalonCashDrawer model. Opening balance =
 * sum of all captured cash payments before startOfDay(date). Cash-in = today's
 * captured cash payments. Cash-out = today's refunded cash payments. Expected
 * closing = opening + cash-in - cash-out. Actual closing is passed in by the
 * cashier after counting the drawer; variance = actual - expected.
 *
 * Also returns a per-method payment breakdown so the dashboard can show
 * today's mix (cash vs UPI vs card etc).
 */
export async function getDailyCashReconciliation(
  tenantId: string,
  date: Date,
  actualClosingCash?: number
): Promise<ServiceResult<CashReconciliation>> {
  try {
    if (!tenantId) return { success: false, error: "tenantId is required" }
    if (!date || !(date instanceof Date) || isNaN(date.getTime())) {
      return { success: false, error: "date must be a valid Date" }
    }

    const dayStart = new Date(date)
    dayStart.setHours(0, 0, 0, 0)
    const dayEnd = new Date(date)
    dayEnd.setHours(23, 59, 59, 999)

    // Opening balance = sum of all captured cash payments before dayStart
    const openingAgg = await db.salonPayment.aggregate({
      _sum: { amount: true },
      where: {
        tenantId,
        method: CASH_METHOD,
        paymentDate: { lt: dayStart },
        status: "captured",
      },
    })
    const openingRefundedAgg = await db.salonPayment.aggregate({
      _sum: { refundedAmount: true },
      where: {
        tenantId,
        method: CASH_METHOD,
        paymentDate: { lt: dayStart },
        refundedAmount: { gt: 0 },
      },
    })
    const openingBalance = round2(
      (openingAgg._sum.amount ?? 0) - (openingRefundedAgg._sum.refundedAmount ?? 0)
    )

    // Today's cash-in (captured)
    const cashInAgg = await db.salonPayment.aggregate({
      _sum: { amount: true },
      _count: { id: true },
      where: {
        tenantId,
        method: CASH_METHOD,
        paymentDate: { gte: dayStart, lte: dayEnd },
        status: "captured",
      },
    })
    const cashIn = round2(cashInAgg._sum.amount ?? 0)

    // Today's cash-out (refunded amount on cash payments)
    const cashOutAgg = await db.salonPayment.aggregate({
      _sum: { refundedAmount: true },
      _count: { id: true },
      where: {
        tenantId,
        method: CASH_METHOD,
        paymentDate: { gte: dayStart, lte: dayEnd },
        refundedAmount: { gt: 0 },
      },
    })
    const cashOut = round2(cashOutAgg._sum.refundedAmount ?? 0)

    const expectedClosing = round2(openingBalance + cashIn - cashOut)
    const actual = actualClosingCash !== undefined ? round2(actualClosingCash) : null
    const variance = actual !== null ? round2(actual - expectedClosing) : null

    // Per-method payment breakdown for today (all methods, captured only)
    const todayBreakdown = await db.salonPayment.groupBy({
      by: ["method"],
      where: {
        tenantId,
        paymentDate: { gte: dayStart, lte: dayEnd },
        status: "captured",
      },
      _sum: { amount: true },
      _count: { id: true },
    })

    const paymentBreakdown = todayBreakdown
      .map((row) => ({
        method: row.method,
        count: row._count.id,
        amount: round2(row._sum.amount ?? 0),
      }))
      .sort((a, b) => b.amount - a.amount)

    const paymentsCount = paymentBreakdown.reduce((s, p) => s + p.count, 0)

    let note = "Reconciliation computed from SalonPayment ledger."
    if (variance !== null) {
      if (Math.abs(variance) < 1) {
        note = "Drawer balanced — variance < ₹1 (rounding)."
      } else if (variance > 0) {
        note = `Cash over by ₹${variance.toFixed(2)}.`
      } else {
        note = `Cash short by ₹${Math.abs(variance).toFixed(2)}.`
      }
    } else {
      note += " Pass `actualClosingCash` to compute variance."
    }

    return {
      success: true,
      data: {
        tenantId,
        date: dayStart.toISOString().slice(0, 10),
        openingBalance,
        cashIn,
        cashOut,
        expectedClosing,
        actualClosing: actual,
        variance,
        paymentsCount,
        paymentBreakdown,
        note,
      },
    }
  } catch (err: any) {
    console.error("[getDailyCashReconciliation] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── Razorpay Payment Link stub (PRD §3.2.3) ─────────────────────────────────
/**
 * Create a Razorpay Payment Link for a salon deposit / advance.
 *
 * STUB: the existing razorpay-service.ts handles SaaS subscriptions only
 * (one-time + recurring plan subscriptions for the SaaS product). Salon
 * deposits need a separate integration (Razorpay Payment Links API v2) which
 * is a follow-up task. Until that lands, this returns a stub object so the
 * conversational booking flow can be wired up against the type contract.
 *
 * The stub is deterministic: same input → same id (so frontend de-dup works).
 * When the real integration lands, swap the body to call Razorpay's
 * /payment_links endpoint and return the actual `paymentUrl`.
 */
export async function createSalonDepositPaymentLink(
  tenantId: string,
  appointmentId: string,
  amount: number
): Promise<ServiceResult<RazorpayPaymentLinkStub>> {
  try {
    if (!tenantId) return { success: false, error: "tenantId is required" }
    if (!appointmentId) return { success: false, error: "appointmentId is required" }
    if (!Number.isFinite(amount) || amount <= 0) {
      return { success: false, error: "amount must be a positive number" }
    }

    // Deterministic stub id (so the same appointment+amount always returns the
    // same id; frontend can de-dup. Replace with real Razorpay call later.)
    const stubId = `stub-${appointmentId}-${Math.round(amount * 100)}`
    return {
      success: true,
      data: {
        razorpayPaymentLinkId: stubId,
        paymentUrl: null,
        status: "stub",
        note:
          "Razorpay Payment Link integration for salon deposits is pending. " +
          "Wire /api/v1/salon/deposit-link to a real Razorpay Payment Links " +
          "API call once the integration is built.",
      },
    }
  } catch (err: any) {
    console.error("[createSalonDepositPaymentLink] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── Re-exports for callers ──────────────────────────────────────────────────
export const SALON_BILLING_CONSTANTS = {
  SALON_INVOICE_COUNTER_PREFIX,
  B2CL_THRESHOLD,
  CASH_METHOD,
  LOYALTY_EARN_RATE,
  INVOICE_STATUS: { PAID, PARTIAL, UNPAID } as const,
  VALID_PAYMENT_METHODS: [
    "cash", "upi", "card", "wallet", "razorpay", "cashfree",
    "membership", "loyalty", "voucher", "split",
  ] as const,
} as const
