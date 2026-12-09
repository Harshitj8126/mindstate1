// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — GSTR-1 Report [STUB — Phase 2/3 roadmap]
// ─────────────────────────────────────────────────────────────────────────────
/**
 * @deprecated Since R6 Phase 4. Use `r6-backoffice/gst-manager.ts → generateGstr1Report` instead.
 * This file is kept for backward compatibility with the existing GST report API route.
 * The R6 cross-vertical gst-manager.ts replaces this stub + handles all 9 verticals.
 */
// TODO: Implement GSTR-1 (outward supplies) report generation per CBIC spec.
// GSTR-1 is the monthly GST return every registered business must file,
// listing all outward (sales) supplies broken down by:
//   - 4. Rated supplies (B2B + B2C, intra-state + inter-state)
//   - 5. Zero-rated supplies
//   - 6. Nil-rated, exempted, non-GST supplies
//   - 7. Credit notes / debit notes / refund vouchers
//   - 8. HSN-wise summary of outward supplies
//   - 9. Documents issued (invoice numbers, cancelled, etc.)
//
// Once implemented, this should:
//   1. Fetch all OrderEvents for the tenant in the given month (Apr-Mar FY).
//   2. Aggregate by HSN code + GST rate + intra/inter-state.
//   3. Generate JSON in the official GSTN API payload shape + a printable PDF.
//   4. Optionally integrate with the GSTN API (requires GSTN credentials).

import { db } from "@/lib/db"

export interface Gstr1Report {
  status: "stub"
  message: string
  tenantId: string
  month: string                                // "YYYY-MM"
  estimatedInvoiceCount: number                // rough count for sizing
  roadmap: string
}

/**
 * STUB — generateGstr1Report is planned for Phase 2 of the kirana vertical.
 *
 * For now, returns a stub object with a TODO message + an estimated invoice
 * count so the UI can show a "coming soon" panel with realistic context.
 */
export async function generateGstr1Report(
  tenantId: string,
  month: string                                // "YYYY-MM"
): Promise<Gstr1Report> {
  // Count invoices in the given month (so the stub UI can show context)
  const [year, mon] = month.split("-").map(Number)
  if (!year || !mon) {
    throw new Error(`Invalid month format "${month}" — expected "YYYY-MM"`)
  }
  const from = new Date(Date.UTC(year, mon - 1, 1))
  const to = new Date(Date.UTC(year, mon, 1))

  const invoiceCount = await db.orderEvent.count({
    where: {
      tenantId,
      createdAt: { gte: from, lt: to },
      status: { not: "cancelled" },
    },
  })

  return {
    status: "stub",
    message:
      "GSTR-1 report generation is planned for Phase 2 of the kirana vertical. Once implemented, this will produce a GSTN-compliant JSON + PDF report of all outward supplies for the selected month, broken down by HSN code + GST rate + intra/inter-state.",
    tenantId,
    month,
    estimatedInvoiceCount: invoiceCount,
    roadmap:
      "Phase 2 tasks: (1) implement HSN-wise aggregation, (2) generate JSON in GSTN API payload shape, (3) PDF generation, (4) optional direct GSTN API filing.",
  }
}
