// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — GST CGST / SGST / IGST split helper (BizzAI gap #9)
// ─────────────────────────────────────────────────────────────────────────────
// India's GST is split differently depending on whether the supply is
// intra-state (within the same state) or inter-state (across state borders):
//
//   - INTRA-STATE  → CGST = gstRate/2 % + SGST = gstRate/2 %    (IGST = 0)
//   - INTER-STATE  →IGST = gstRate %                            (CGST = SGST = 0)
//
// For a ₹100 item at 18% GST:
//   - Intra-state: CGST ₹9 + SGST ₹9  (total tax ₹18)
//   - Inter-state: IGST ₹18           (total tax ₹18)
//
// The total tax collected is identical — only the bucket it lands in differs.
// This matters for GSTR-1 / GSTR-3B filing: CGST+SGST stays with the state
// government, IGST goes to the central pool and is settled later.
//
// Used by:
//   - kirana-bills.ts (supplier invoice accounting)
//   - kirana-gst-report.ts (monthly GST return stub — to be wired in next)
//   - kirana-invoice.ts (PDF tax breakdown — to be wired in next)

// ─── Types ───────────────────────────────────────────────────────────────────
export interface GstSplit {
  cgst: number
  sgst: number
  igst: number
  totalTax: number
}

export interface InvoiceGstItem {
  name: string
  hsnCode?: string | null
  quantity: number
  taxableValue: number       // qty × rate (before tax)
  gstRate: number            // %
  cgst: number
  sgst: number
  igst: number
  totalTax: number
  total: number              // taxableValue + totalTax
}

export interface InvoiceGstBreakdown {
  isInterState: boolean
  supplierState: string | null
  buyerState: string | null
  items: InvoiceGstItem[]
  subtotal: number           // sum of taxableValue
  totalCGST: number
  totalSGST: number
  totalIGST: number
  totalTax: number
  grandTotal: number         // subtotal + totalTax
}

// ─── Core: calculateGstSplit ─────────────────────────────────────────────────
/**
 * Compute the CGST / SGST / IGST split for a single taxable amount.
 *
 * @param taxableAmount The pre-tax amount in ₹.
 * @param gstRate        The GST rate as a percentage (e.g. 0, 5, 12, 18, 28).
 * @param isInterState   true if supplier state ≠ buyer state (use IGST).
 *                       false if intra-state (split CGST/SGST).
 *
 * @example
 *   calculateGstSplit(100, 18, false)  // → { cgst: 9, sgst: 9, igst: 0, totalTax: 18 }
 *   calculateGstSplit(100, 18, true)   // → { cgst: 0, sgst: 0, igst: 18, totalTax: 18 }
 */
export function calculateGstSplit(
  taxableAmount: number,
  gstRate: number,
  isInterState: boolean
): GstSplit {
  const totalTax = round2((taxableAmount * gstRate) / 100)
  if (isInterState) {
    return { cgst: 0, sgst: 0, igst: totalTax, totalTax }
  }
  // Intra-state: half each (gstRate / 200 = gstRate / 2 / 100).
  const half = round2((taxableAmount * gstRate) / 200)
  return {
    cgst: half,
    sgst: half,
    igst: 0,
    totalTax: round2(half * 2) || totalTax, // re-round to avoid drift
  }
}

// ─── calculateInvoiceGst ─────────────────────────────────────────────────────
export interface InvoiceLineInput {
  name: string
  hsnCode?: string | null
  quantity: number
  unitPrice: number          // per-unit rate (pre-tax)
  gstRate: number            // %
  discount?: number          // flat ₹ discount on the line (optional)
}

/**
 * Compute the full GST breakdown for an invoice/bill given the supplier state
 * and buyer state. If both states are present and differ → inter-state (IGST).
 * If either is null → default to intra-state (CGST/SGST split) — caller can
 * override per-line if they have more info.
 *
 * @example
 *   calculateInvoiceGst(
 *     [{ name: "Soap", hsnCode: "3401", quantity: 2, unitPrice: 50, gstRate: 18 }],
 *     "Maharashtra",
 *     "Karnataka"
 *   )
 *   // → isInterState=true, IGST ₹18, grandTotal ₹118
 */
export function calculateInvoiceGst(
  items: InvoiceLineInput[],
  supplierState: string | null,
  buyerState: string | null
): InvoiceGstBreakdown {
  const isInterState =
    !!supplierState &&
    !!buyerState &&
    supplierState.trim().toLowerCase() !== buyerState.trim().toLowerCase()

  const lineItems: InvoiceGstItem[] = items.map((item) => {
    const lineSubtotal = round2(item.unitPrice * item.quantity)
    const taxableValue = round2(Math.max(0, lineSubtotal - (item.discount ?? 0)))
    const split = calculateGstSplit(taxableValue, item.gstRate, isInterState)
    return {
      name: item.name,
      hsnCode: item.hsnCode ?? null,
      quantity: item.quantity,
      taxableValue,
      gstRate: item.gstRate,
      cgst: split.cgst,
      sgst: split.sgst,
      igst: split.igst,
      totalTax: split.totalTax,
      total: round2(taxableValue + split.totalTax),
    }
  })

  const subtotal = round2(lineItems.reduce((s, i) => s + i.taxableValue, 0))
  const totalCGST = round2(lineItems.reduce((s, i) => s + i.cgst, 0))
  const totalSGST = round2(lineItems.reduce((s, i) => s + i.sgst, 0))
  const totalIGST = round2(lineItems.reduce((s, i) => s + i.igst, 0))
  const totalTax = round2(totalCGST + totalSGST + totalIGST)
  const grandTotal = round2(subtotal + totalTax)

  return {
    isInterState,
    supplierState,
    buyerState,
    items: lineItems,
    subtotal,
    totalCGST,
    totalSGST,
    totalIGST,
    totalTax,
    grandTotal,
  }
}

// ─── formatGstBreakdown ──────────────────────────────────────────────────────
/**
 * Render a GST split as a human-readable line for invoices / receipts.
 *
 * @example
 *   formatGstBreakdown({ cgst: 9, sgst: 9, igst: 0, totalTax: 18 })
 *   // → "CGST ₹9.00 + SGST ₹9.00"
 *
 *   formatGstBreakdown({ cgst: 0, sgst: 0, igst: 18, totalTax: 18 })
 *   // → "IGST ₹18.00"
 */
export function formatGstBreakdown(
  split: Pick<GstSplit, "cgst" | "sgst" | "igst">
): string {
  const parts: string[] = []
  if (split.cgst > 0) parts.push(`CGST ₹${split.cgst.toFixed(2)}`)
  if (split.sgst > 0) parts.push(`SGST ₹${split.sgst.toFixed(2)}`)
  if (split.igst > 0) parts.push(`IGST ₹${split.igst.toFixed(2)}`)
  return parts.length > 0 ? parts.join(" + ") : "No GST"
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
