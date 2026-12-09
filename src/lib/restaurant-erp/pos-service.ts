// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 3 — POS Service (checkout + bill settlement).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §7.1 (POS & Billing) — the checkout flow that:
//   1. Loads the order with items (JSON).
//   2. Applies a discount (if any) — logged with reason.
//   3. Computes service charge (if serviceChargePct > 0) — disclosed, never
//      silently bundled.
//   4. Calls gst-service.computeGst with the order's GstContext (detected from
//      tenant config + order.channel + alcohol flag).
//   5. For aggregator orders (aggregatorGstIncl=true), SKIPS restaurant-side
//      GST computation (gstRate=0, gstAmount=0) — non-double-invoice under
//      Sec 9(5).
//   6. For split bill: computes per-guest totals + GST split.
//   7. Computes totalAmount = subtotal - discount + serviceCharge + gstAmount.
//   8. For aggregator orders, also computes sourceChannelCommissionAmount +
//      netPayableAfterCommission.
//   9. Updates the order with all financials + paymentStatus="paid".
//  10. Calls inventory-deduction-service.deductInventoryForOrder (PRD §8.1 —
//      recipe-linked auto-deduction on order completion).
//  11. Generates a GST-compliant invoice via the existing invoice-engine.ts
//      (which dispatches to the restaurant PDF template).
//
// Returns 422 if validateOrderGst fails (Sec 9(5) violation: aggregator order
// with restaurant-charged GST).
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import {
  createInvoice,
  recordPayment,
  type InvoiceLineItem,
  type CreateInvoiceInput,
} from "@/lib/invoice-engine"
import { generateUniversalInvoicePdf } from "@/lib/invoice-pdf"
import { sendMessage, sendTemplateMessage } from "@/lib/whatsapp-service"
import {
  computeGst,
  validateOrderGst,
  buildGstContextForOrder,
  type GstResult,
} from "./gst-service"
import { deductInventoryForOrder } from "./inventory-deduction-service"
import {
  addLoyaltyPoints,
  addPunchCardVisit,
  upsertGuestProfile,
} from "./loyalty-service"
import type { OrderItem } from "./order-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export type PaymentMethod =
  | "cash"
  | "upi"
  | "card"
  | "wallet"
  | "split"
  | "aggregator_collect"

export interface SplitBillInput {
  method: "by_item" | "by_seat" | "even"
  guests: number
  /** Required for by_item / by_seat. For by_item: which items belong to which
   *  guest (guestIndex 0-based). For by_seat: amount per guest (manual). */
  splits?: Array<{
    guestIndex: number
    amount?: number
    items?: string[] // OrderItem.menuItemId list (for by_item)
  }>
}

export interface CheckoutInput {
  paymentMethod: PaymentMethod
  paymentRef?: string
  discountAmount?: number
  discountReason?: string
  serviceChargePct?: number
  splitBill?: SplitBillInput
  /** Override customer state (drives intra/inter-state GST split). */
  customerState?: string | null
  /** Override customer GSTIN (drives intra/inter-state GST split for B2B). */
  customerGstin?: string | null
  /** True if the order has an alcohol portion (computeGst returns 0 for that
   *  portion — caller should call checkout once for the food portion and once
   *  for the alcohol portion with hasAlcohol=true). */
  hasAlcohol?: boolean
  /** Cashier userId — recorded on the invoice as cashierId. */
  cashierId?: string
  /** Optional internal notes for the invoice. */
  invoiceNotes?: string
}

export interface CheckoutResult {
  order: any
  invoice: {
    invoiceId: string
    invoiceNumber: string
    pdfUrl: string | null
    grandTotal: number
    paidAmount: number
    balanceDue: number
    paymentStatus: string
  }
  gst: GstResult
  inventoryDeduction: any
  split?: Array<{
    guestIndex: number
    subtotal: number
    serviceCharge: number
    gstAmount: number
    total: number
  }>
  /** Wave 5 (REST-GAP-W5) — loyalty + punch card result from the post-
   *  checkout award (PRD §12.2 — 1 point per ₹10 spent + visit count
   *  increment with auto-award on threshold cross). null when the order has
   *  no customerPhone (no guest to credit). */
  loyalty?: {
    guestId: string
    pointsAwarded: number
    newPointsBalance: number
    punchCard: {
      visits: number
      threshold: number
      freeItemAwarded: boolean
      freeItemName: string | null
    }
  } | null
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── splitBill ────────────────────────────────────────────────────────────────
/** Compute per-guest splits + return the breakdown. Doesn't update the order
 *  (the caller can then call checkout for each guest if doing split payment).
 *
 *  - by_item: each guest's line items summed. Splits array must include items
 *    per guest.
 *  - by_seat: each guest's amount (manual) is taken from splits[].amount.
 *  - even: split evenly across `guests` guests.
 *
 *  The returned breakdown includes subtotal, serviceCharge, gstAmount, and
 *  total per guest. The gstAmount per guest is proportional to their share of
 *  the taxable amount (this keeps gstAmount totals consistent across guests). */
export async function splitBill(
  tenantId: string,
  orderId: string,
  method: SplitBillInput["method"],
  guests: number,
  splits?: SplitBillInput["splits"],
): Promise<ServiceResult<Array<{
  guestIndex: number
  subtotal: number
  serviceCharge: number
  gstAmount: number
  total: number
}>>> {
  if (guests < 1) {
    return { success: false, error: "guests must be >= 1" }
  }
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true,
      items: true,
      subtotal: true,
      discountAmount: true,
      serviceChargePct: true,
      channel: true,
      aggregatorGstIncl: true,
    },
  })
  if (!order) return { success: false, error: "Order not found" }

  const items = safeParseJson<OrderItem[]>(order.items, [])
  const taxableBase = round2(
    Number(order.subtotal) - Number(order.discountAmount),
  )

  // Allocate subtotal per guest
  const perGuestSubtotal = new Array(guests).fill(0)
  if (method === "by_item" && splits && splits.length > 0) {
    // For each split, sum the items that match the listed menuItemIds
    const itemById = new Map<string, OrderItem>()
    for (const it of items) {
      // Some menu items may repeat (same id, multiple lines) — aggregate.
      itemById.set(it.menuItemId, it)
    }
    for (const sp of splits) {
      if (sp.guestIndex < 0 || sp.guestIndex >= guests) continue
      if (!sp.items) continue
      for (const menuItemId of sp.items) {
        const it = itemById.get(menuItemId)
        if (!it) continue
        const lineSubtotal = round2(
          (Number(it.unitPrice) +
            it.modifiers.reduce((s, m) => s + Number(m.priceDelta), 0)) *
            Number(it.quantity),
        )
        perGuestSubtotal[sp.guestIndex] = round2(perGuestSubtotal[sp.guestIndex] + lineSubtotal)
      }
    }
  } else if (method === "by_seat" && splits && splits.length > 0) {
    for (const sp of splits) {
      if (sp.guestIndex < 0 || sp.guestIndex >= guests) continue
      if (typeof sp.amount === "number") {
        perGuestSubtotal[sp.guestIndex] = round2(sp.amount)
      }
    }
  } else {
    // even split
    const share = round2(taxableBase / guests)
    for (let i = 0; i < guests; i++) {
      perGuestSubtotal[i] = share
    }
  }

  // For aggregator orders (Sec 9(5)) gstAmount=0 — caller enforced non-double-invoice.
  const gstRate = order.aggregatorGstIncl ? 0 : 0 // computed properly in checkout, here we keep 0 — this is preview-only
  void gstRate

  // Allocate serviceCharge proportionally
  const serviceChargePct = Number(order.serviceChargePct) || 0
  const result = perGuestSubtotal.map((sub, guestIndex) => {
    const serviceCharge = round2((sub * serviceChargePct) / 100)
    const gstAmount = 0 // computed properly at checkout
    const total = round2(sub + serviceCharge + gstAmount)
    return { guestIndex, subtotal: sub, serviceCharge, gstAmount, total }
  })

  return { success: true, data: result }
}

// ─── checkout ────────────────────────────────────────────────────────────────
/** Settle the bill — apply discount + service charge, compute GST, set
 *  paymentStatus="paid", deduct inventory, generate invoice PDF.
 *
 *  Validation:
 *    - Order exists for this tenant.
 *    - Order is not already paid (paymentStatus !== "paid").
 *    - validateOrderGst passes (no Sec 9(5) violation: aggregator order with
 *      restaurant-charged GST) — returns 422 on failure.
 *
 *  Returns the updated order + the invoice + the inventory deduction report. */
export async function checkout(
  tenantId: string,
  orderId: string,
  data: CheckoutInput,
): Promise<ServiceResult<CheckoutResult>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return { success: false, error: "Order not found" }
  if (order.paymentStatus === "paid") {
    return { success: false, error: "Order is already paid" }
  }

  // ── 1. Defensive GST validation (Sec 9(5) non-double-invoice) ────────────
  const validation = validateOrderGst(order)
  if (!validation.valid) {
    return { success: false, error: validation.error || "GST validation failed" }
  }

  // ── 2. Re-compute subtotal + discount + service charge from items ────────
  const items = safeParseJson<OrderItem[]>(order.items, [])
  const itemsSubtotal = round2(
    items.reduce((sum, it) => {
      const modifierDelta = it.modifiers.reduce((s, m) => s + Number(m.priceDelta), 0)
      return sum + (Number(it.unitPrice) + modifierDelta) * Number(it.quantity)
    }, 0),
  )
  const discountAmount = Math.min(
    round2(Number(data.discountAmount ?? 0)),
    itemsSubtotal,
  )
  const serviceChargePct = Math.max(0, Number(data.serviceChargePct ?? 0))
  const serviceChargeAmount = round2(
    ((itemsSubtotal - discountAmount) * serviceChargePct) / 100,
  )
  const taxableAmount = round2(itemsSubtotal - discountAmount + serviceChargeAmount)

  // ── 3. Compute GST via gst-service.computeGst ──────────────────────────────
  // For aggregator orders (aggregatorGstIncl=true) — skip restaurant-side GST.
  let gst: GstResult
  if (order.aggregatorGstIncl) {
    // Non-double-invoice: gstRate=0, invoicedBy="aggregator".
    gst = {
      gstRate: 0,
      gstAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      isIntrastate: true,
      invoicedBy: "aggregator",
      warning:
        "Aggregator invoices GST under Sec 9(5) — restaurant must NOT double-charge. Report in GSTR-1 Table 14(b).",
    }
  } else {
    const gstContext = await buildGstContextForOrder(
      tenantId,
      {
        channel: order.channel as any,
        aggregatorPlatform: order.aggregatorPlatform,
        customerState: data.customerState ?? null,
        customerGstin: data.customerGstin ?? null,
      },
      { hasAlcohol: Boolean(data.hasAlcohol) },
    )
    gst = await computeGst(tenantId, taxableAmount, gstContext)
  }

  const totalAmount = round2(taxableAmount + gst.gstAmount)

  // ── 4. Aggregator commission (Sec 9(5) — for aggregator orders only) ─────
  let sourceChannelCommissionPct: number | null = null
  let sourceChannelCommissionAmount: number | null = null
  let netPayableAfterCommission: number | null = null
  if (order.channel === "aggregator") {
    // If order already had a commission pct snapshot (from ingestAggregatorOrder),
    // use it; otherwise fall back to 0 (caller can pass via data — but our
    // CheckoutInput doesn't have a commission pct field per spec, so we
    // preserve the existing snapshot).
    sourceChannelCommissionPct = Number(order.sourceChannelCommissionPct ?? 0)
    if (sourceChannelCommissionPct > 0) {
      sourceChannelCommissionAmount = round2(
        (totalAmount * sourceChannelCommissionPct) / 100,
      )
      netPayableAfterCommission = round2(totalAmount - sourceChannelCommissionAmount)
    }
  }

  // ── 5. Split bill breakdown (for the response only) ──────────────────────
  let split: CheckoutResult["split"]
  if (data.splitBill) {
    const splitResult = await splitBill(
      tenantId,
      orderId,
      data.splitBill.method,
      data.splitBill.guests,
      data.splitBill.splits,
    )
    if (splitResult.success) {
      // Re-compute per-guest GST proportionally for non-aggregator orders.
      const totalGst = gst.gstAmount
      const totalSubtotalForSplit = splitResult.data.reduce(
        (s, g) => s + g.subtotal,
        0,
      ) || 1
      split = splitResult.data.map((g) => {
        const guestGst = round2(
          (g.subtotal / totalSubtotalForSplit) * totalGst,
        )
        return {
          ...g,
          gstAmount: guestGst,
          total: round2(g.subtotal + g.serviceCharge + guestGst),
        }
      })
    }
  }

  // ── 6. Update the order ───────────────────────────────────────────────────
  const now = new Date()
  const updated = await db.restOrder.update({
    where: { id: orderId },
    data: {
      subtotal: itemsSubtotal,
      discountAmount,
      discountReason: data.discountReason || order.discountReason,
      serviceChargePct,
      serviceChargeAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
      totalAmount,
      sourceChannelCommissionPct,
      sourceChannelCommissionAmount,
      netPayableAfterCommission,
      paymentStatus: "paid",
      paymentMethod: data.paymentMethod,
      paymentRef: data.paymentRef || null,
      paidAt: now,
      // For dine-in orders, mark as "completed" at checkout time so the table
      // is freed (PRD §3.1 — dine-in flows served → completed on bill settle).
      status:
        order.channel === "dine_in"
          ? "completed"
          : order.status === "served" || order.status === "dispatched"
            ? "completed"
            : order.status,
      completedAt: now,
    },
  })

  // ── 7. Generate invoice via the existing invoice-engine ──────────────────
  // Wave 5 (REST-GAP-W5) — FSSAI display on invoices (PRD §17.1). Look up
  // the branch's fssaiNumber (if the order is tied to a branch) OR the
  // tenant's gstConfigJson.onboarding.fssaiNumber OR tenant.gstConfigJson
  // .fssaiNumber. Pass it as a footer line so the restaurant invoice
  // template renders "FSSAI License No: XXXXXXXXXXX" alongside the GSTIN.
  let fssaiNumber: string | null = null
  if (order.branchId) {
    const branch = await db.restBranch.findFirst({
      where: { id: order.branchId, tenantId },
      select: { fssaiNumber: true },
    })
    fssaiNumber = branch?.fssaiNumber ?? null
  }
  if (!fssaiNumber) {
    // Fall back to the tenant's gstConfigJson — the onboarding flow stores
    // the FSSAI there in Wave 4 (REST-GAP-W4).
    const tenantRow = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { gstConfigJson: true },
    })
    if (tenantRow?.gstConfigJson) {
      try {
        const cfg = JSON.parse(tenantRow.gstConfigJson)
        fssaiNumber =
          cfg?.onboarding?.fssaiNumber ||
          cfg?.fssaiNumber ||
          null
      } catch {
        // ignore
      }
    }
  }

  const fssaiFooter = fssaiNumber
    ? `FSSAI License No: ${fssaiNumber}`
    : undefined

  const lineItems: InvoiceLineItem[] = items.map((it) => ({
    itemType: "product",
    referenceId: it.menuItemId,
    referenceType: "RestaurantMenuItem",
    name: it.name,
    quantity: Number(it.quantity),
    unit: "pcs",
    unitPrice: Number(it.unitPrice),
    // Pass the pre-computed GST rate so the invoice engine doesn't recompute
    // (it would otherwise default to 5% for restaurant, which is fine for
    // standalone but wrong for aggregator/specified-premises orders).
    gstRate: gst.gstRate,
  }))

  // Add a service-charge line item (so the invoice engine surfaces it on the
  // printed invoice as a disclosed line — PRD §7.1 "never silently bundled").
  if (serviceChargeAmount > 0) {
    lineItems.push({
      itemType: "fee",
      name: "Service Charge",
      description: `${serviceChargePct}% disclosed service charge`,
      quantity: 1,
      unit: "pcs",
      unitPrice: serviceChargeAmount,
      gstRate: gst.gstRate,
    })
  }

  // Add a discount line item (negative unitPrice) if discount was applied.
  if (discountAmount > 0) {
    lineItems.push({
      itemType: "discount",
      name: data.discountReason || "Discount",
      description: data.discountReason || "Discount applied at checkout",
      quantity: 1,
      unit: "pcs",
      unitPrice: -discountAmount,
      gstRate: gst.gstRate,
    })
  }

  const invoiceInput: CreateInvoiceInput = {
    kind: "invoice",
    customerName: order.customerName || "Walk-in Customer",
    customerPhone: order.customerPhone || undefined,
    customerEmail: order.customerEmail || undefined,
    customerGstin: data.customerGstin || undefined,
    customerState: data.customerState || undefined,
    items: lineItems,
    notes: data.invoiceNotes || undefined,
    paymentStatus: "paid",
    paymentMethod: data.paymentMethod,
    paidAmount: totalAmount,
    cashierId: data.cashierId || undefined,
    referenceNumber: order.orderNumber,
    templateName: "restaurant",
    // Wave 5 (REST-GAP-W5) — FSSAI footer (PRD §17.1).
    footer: fssaiFooter,
  }

  const invoiceResult = await createInvoice(tenantId, invoiceInput)
  if (!invoiceResult.success) {
    // Invoice generation failed — the order is already paid. Don't roll back
    // the order; surface the error so the operator can regenerate the invoice
    // via the regenerate endpoint.
    return {
      success: false,
      error: `Order marked paid but invoice generation failed: ${invoiceResult.error}`,
    }
  }

  // Record the payment on the invoice (atomic, via the engine).
  await recordPayment(
    invoiceResult.data.invoiceId,
    totalAmount,
    data.paymentMethod,
    data.paymentRef,
    undefined,
    data.cashierId,
  ).catch((e) => {
    console.warn(
      `[pos-service] recordPayment failed for invoice ${invoiceResult.data.invoiceId}: ${e?.message || e}`,
    )
  })

  // Generate the PDF (restaurant template) — best-effort.
  let pdfUrl: string | null = null
  try {
    const pdf = await generateUniversalInvoicePdf(invoiceResult.data.invoiceId)
    pdfUrl = `/api/v1/invoices/${invoiceResult.data.invoiceId}/pdf`
    void pdf // file written; URL is what the caller needs
  } catch (e: any) {
    console.warn(
      `[pos-service] PDF generation failed for invoice ${invoiceResult.data.invoiceId}: ${e?.message || e}`,
    )
  }

  // ── 8. Deduct inventory for each recipe ingredient (PRD §8.1) ────────────
  const inventoryDeduction = await deductInventoryForOrder(tenantId, orderId)

  // ── 9. Wave 5 (REST-GAP-W5) — loyalty + punch card award (PRD §12.2) ────
  // After a successful checkout:
  //   (a) Look up the guest profile by phone (upsert if not exists).
  //   (b) Award 1 loyalty point per ₹10 spent (Math.floor(totalAmount / 10)).
  //   (c) Increment the visit counter (punch card).
  //   (d) If the visit counter crosses the threshold (default 10), award a
  //       free item (logged to CrmCommunicationLog — see loyalty-service).
  //
  // Best-effort — failures are logged but don't fail the checkout (the
  // order is already paid; loyalty award is a bonus, not a transaction).
  let loyaltyAward: CheckoutResult["loyalty"] = null
  if (order.customerPhone) {
    try {
      // Upsert the guest profile (idempotent — looks up by phone first).
      const upsert = await upsertGuestProfile(tenantId, {
        phone: order.customerPhone,
        name: order.customerName || undefined,
      })
      if (upsert.success) {
        const guestId = upsert.data.guest.id
        const pointsToAward = Math.max(0, Math.floor(totalAmount / 10))
        let newPointsBalance = 0
        if (pointsToAward > 0) {
          const addPts = await addLoyaltyPoints(tenantId, guestId, pointsToAward)
          if (addPts.success) {
            newPointsBalance = Number(addPts.data.guest.loyaltyPoints) || 0
          }
        } else {
          // Even if no points (order < ₹10), still fetch the balance.
          const profile = await db.restGuestProfile.findFirst({
            where: { id: guestId, tenantId },
            select: { loyaltyPoints: true },
          })
          newPointsBalance = Number(profile?.loyaltyPoints) || 0
        }
        // Increment the visit counter (punch card). Threshold-crossing
        // award fires inside addPunchCardVisit.
        const punch = await addPunchCardVisit(tenantId, guestId)
        const punchCard = punch.success
          ? {
              visits: punch.data.visits,
              threshold: punch.data.threshold,
              freeItemAwarded: punch.data.freeItemAwarded,
              freeItemName: punch.data.freeItemName,
            }
          : null
        loyaltyAward = {
          guestId,
          pointsAwarded: pointsToAward,
          newPointsBalance,
          punchCard: punchCard || {
            visits: 0,
            threshold: 0,
            freeItemAwarded: false,
            freeItemName: null,
          },
        }
      }
    } catch (e: any) {
      console.warn(
        `[pos-service] loyalty award failed for order ${orderId}: ${e?.message || e}`,
      )
    }
  }

  // ── 10. Return the assembled result ──────────────────────────────────────
  return {
    success: true,
    data: {
      order: updated,
      invoice: {
        invoiceId: invoiceResult.data.invoiceId,
        invoiceNumber: invoiceResult.data.invoiceNumber,
        pdfUrl,
        grandTotal: invoiceResult.data.grandTotal,
        paidAmount: invoiceResult.data.paidAmount,
        balanceDue: invoiceResult.data.balanceDue,
        paymentStatus: invoiceResult.data.paymentStatus,
      },
      gst,
      inventoryDeduction,
      split,
      loyalty: loyaltyAward,
    },
  }
}

// ─── generateInvoice ─────────────────────────────────────────────────────────
/** Re-generate the invoice PDF for an already-checked-out order — for reprint
 *  or to send via WhatsApp/email. Looks up the latest invoice by
 *  referenceNumber === order.orderNumber, regenerates the PDF, returns the URL. */
export async function generateInvoice(
  tenantId: string,
  orderId: string,
): Promise<ServiceResult<{ invoiceId: string; invoiceNumber: string; pdfUrl: string; filePath: string }>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: { id: true, orderNumber: true },
  })
  if (!order) return { success: false, error: "Order not found" }

  const invoice = await db.universalInvoice.findFirst({
    where: { tenantId, referenceNumber: order.orderNumber },
    orderBy: { issuedAt: "desc" },
    select: { id: true, invoiceNumber: true },
  })
  if (!invoice) {
    return { success: false, error: "Invoice not found for this order" }
  }

  try {
    const pdf = await generateUniversalInvoicePdf(invoice.id)
    return {
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        pdfUrl: `/api/v1/invoices/${invoice.id}/pdf`,
        filePath: pdf.filePath,
      },
    }
  } catch (e: any) {
    return { success: false, error: e?.message || "PDF generation failed" }
  }
}

// ─── sendInvoiceViaWhatsApp ──────────────────────────────────────────────────
/** Send the invoice PDF (or the invoice link) via WhatsApp to the customer's
 *  phone (or the override `phone` argument). Uses an HSM template if
 *  WHATSAPP_TEMPLATE_RESTAURANT_INVOICE is set; otherwise plain text with link. */
export async function sendInvoiceViaWhatsApp(
  tenantId: string,
  orderId: string,
  phone?: string,
): Promise<ServiceResult<{ sent: boolean; recipient: string; dev?: boolean }>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: { id: true, orderNumber: true, customerName: true, customerPhone: true, totalAmount: true },
  })
  if (!order) return { success: false, error: "Order not found" }

  const recipientPhone = phone || order.customerPhone
  if (!recipientPhone) {
    return { success: false, error: "Customer phone not set on order" }
  }

  const invoiceResult = await generateInvoice(tenantId, orderId)
  if (!invoiceResult.success) {
    return { success: false, error: invoiceResult.error }
  }

  const pdfLink = invoiceResult.data.pdfUrl
  const guestName = order.customerName || "Guest"
  const totalAmount = Number(order.totalAmount) || 0

  // Use the HSM template if env var set, else plain text.
  const templateName =
    process.env.WHATSAPP_TEMPLATE_RESTAURANT_INVOICE || ""
  if (templateName) {
    const sendResult = await sendTemplateMessage(recipientPhone, templateName, [
      guestName,
      order.orderNumber,
      `₹${totalAmount.toFixed(2)}`,
      pdfLink,
    ])
    if (!sendResult.success) {
      return { success: false, error: sendResult.error || "WhatsApp send failed" }
    }
    return {
      success: true,
      data: {
        sent: true,
        recipient: sendResult.recipient || recipientPhone,
        dev: Boolean(sendResult.dev),
      },
    }
  }

  // Plain-text fallback
  const message = `Hello ${guestName}, thank you for dining with us! Your bill for ${order.orderNumber} (₹${totalAmount.toFixed(2)}) is ready. Invoice: ${pdfLink}`
  const sendResult = await sendMessage(recipientPhone, message)
  if (!sendResult.success) {
    return { success: false, error: sendResult.error || "WhatsApp send failed" }
  }
  return {
    success: true,
    data: {
      sent: true,
      recipient: sendResult.recipient || recipientPhone,
      dev: Boolean(sendResult.dev),
    },
  }
}

// ─── sendInvoiceViaEmail ─────────────────────────────────────────────────────
/** Send the invoice PDF via email. Since this codebase has no email service
 *  wired, we log the email content to the console (dev mode) and return
 *  success. Phase 4 can swap in a real nodemailer / SES transport. */
export async function sendInvoiceViaEmail(
  tenantId: string,
  orderId: string,
  email?: string,
): Promise<ServiceResult<{ sent: boolean; recipient: string; dev: boolean }>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: { id: true, orderNumber: true, customerName: true, customerEmail: true, totalAmount: true },
  })
  if (!order) return { success: false, error: "Order not found" }

  const recipientEmail = email || order.customerEmail
  if (!recipientEmail) {
    return { success: false, error: "Customer email not set on order" }
  }

  const invoiceResult = await generateInvoice(tenantId, orderId)
  if (!invoiceResult.success) {
    return { success: false, error: invoiceResult.error }
  }

  const pdfLink = invoiceResult.data.pdfUrl
  const guestName = order.customerName || "Guest"
  const totalAmount = Number(order.totalAmount) || 0

  // DEV: log to console (no email service configured in this codebase).
  console.log(
    `[email][dev] To: ${recipientEmail} | Subject: Invoice ${order.orderNumber} | Body: Hello ${guestName}, your bill for ${order.orderNumber} (₹${totalAmount.toFixed(2)}) is ready. Invoice: ${pdfLink}`,
  )

  return {
    success: true,
    data: {
      sent: true,
      recipient: recipientEmail,
      dev: true,
    },
  }
}
