# Universal Invoice System — Backup Summary

Built by researching invoice-ninja (MIT/AAL), crater (MIT), akaunting (MIT) repos.
Designed for all 10 MindStack business types with per-type GST rules.

## Architecture Decisions
1. **Polymorphic UniversalInvoice table** (one table serves invoices, credit notes, purchase bills, quotations, estimates, proforma) — inspired by akaunting's Document model
2. **Per-line tax snapshot** (UniversalInvoiceTax — immutable when master rates change, GST audit compliance)
3. **Sequential FY-wise numbering** with per-tenant Counter (auto-resets April 1 via FY embedded in counter name)
4. **Business-type-specific GST config** (gst-config.ts) — 10 configs with HSN/SAC codes, exempt items, abatements, composition rates
5. **10 different PDF templates** — single engine (jsPDF), different layouts per vertical

## Files

### Backend Services
- `src/lib/gst-config.ts` (~470 lines) — Per-business-type GST rules:
  - 10 GstConfig objects (one per business type)
  - 147 HSN/SAC codes mapped (restaurant 6, medical 11, retail 32, salon 11, coaching 5, electronics 21, auto 26, travel 14, real_estate 10, agency 11)
  - 26 exempt items identified
  - validateGstin (15-char pattern)
  - stateNameToCode (38 state codes)
  - isIntraState (place-of-supply determination)
  - lookupHsn + isExemptItem helpers

- `src/lib/invoice-engine.ts` (~540 lines) — Universal invoice generator:
  - generateInvoiceNumber (sequential FY-wise with collision retry loop)
  - createInvoice (per-line GST computation + CGST/SGST/IGST split + tax snapshot)
  - recordPayment (atomic + status update)
  - finalizeInvoice (idempotent + loyalty earn)
  - voidInvoice (audit with reason)
  - getGstReport (GSTR-1 export: summary + B2B + B2C + HSN summary)
  - getDayCashReconciliation (daily cash report)
  - Travel abatement calculation (70% abatement → effective 1.5% GST on tour packages)

- `src/lib/invoice-pdf.ts` (~440 lines) — PDF generator with 10 templates:
  - Restaurant: KOT format (A5 compact)
  - Medical Store: Drug invoice with batch+expiry notes
  - Retail/Kirana: A4 tax invoice
  - Salon: Service invoice with loyalty points
  - Coaching: Course fee invoice
  - Electronics: Tax invoice with IMEI/serial notes
  - Auto Service: Job card + vehicle details
  - Travel: Itinerary with booking refs + abatement note
  - Real Estate: Property invoice with RERA details
  - Agency: Service invoice with hours

### API Routes
- POST /api/v1/invoices — universal create with auto GST computation
- GET /api/v1/invoices — list with filters (kind/status/customer/date)
- GET /api/v1/invoices/[id] — full detail with items + tax snapshot + payments
- POST /api/v1/invoices/[id]?action=record-payment|finalize|void
- GET /api/v1/invoices/[id]/pdf — download PDF (business-type-specific template)
- GET /api/v1/gst-report?from=...&to=... — GSTR-1 export
- GET /api/v1/gst-config — tenant's GST config + business-type rules
- PATCH /api/v1/gst-config — update tenant GSTIN/state/scheme
- GET /api/v1/cash-reconciliation?date=... — daily cash report

### Schema
4 NEW Prisma models + Tenant extensions:
- UniversalInvoice: polymorphic kind (invoice/credit_note/purchase_bill/quotation/estimate/proforma), 30+ fields including CGST/SGST/IGST/cess breakup, customer snapshot, e-invoice data, void tracking
- UniversalInvoiceItem: polymorphic reference (no FK), per-line GST split, hsnOrSac, stylistId for commission
- UniversalInvoiceTax: per-line tax snapshot (immutable for GST audit), grouped by component+HSN
- UniversalPayment: multi-method (cash/upi/card/wallet/razorpay/cashfree/membership/loyalty/voucher/split), gateway tracking, refund tracking
- Tenant extensions: gstin, legalName, pan, state, gstScheme (regular/composition/exempt), gstConfigJson

## GST Config Per Business Type (verified)
| Business Type | Default GST | SAC | Prefix | HSN Codes | Exempt | Composition | Special |
|---|---|---|---|---|---|---|---|
| restaurant | 5% | 996331 | KOT | 6 | 3 | 5% | 18% if AC/liquor |
| medical_store | 12% | 9987 | MED | 11 | 4 | 1% | batch+expiry mandatory |
| retail (kirana) | 5% | 9982 | INV | 32 | 10 | 1% | 18% on FMCG |
| salon | 18% | 9972 | SALON | 11 | 0 | 1% | |
| coaching | 18% | 9992 | COACH | 5 | 6 | 1% | school education exempt |
| electronics | 18% | 9987 | ELEC | 21 | 0 | 1% | 28% on ACs |
| auto_service | 18% | 9987 | AUTO | 26 | 0 | 1% | 28% on parts |
| travel | 5% | 9985 | TRAV | 14 | 3 | 1% | 70% abatement |
| real_estate | 5% | 9972 | RE | 10 | 3 | 1% | 1% affordable, RCM |
| agency | 18% | 9983 | AGENCY | 11 | 0 | 1% | |

## E2E Test Results (all closed-loop verified)
- ✓ Intra-state GST split: ₹2,600 × 18% = ₹468 → CGST ₹234 + SGST ₹234
- ✓ Inter-state IGST: ₹600 × 18% = ₹108 (no CGST/SGST)
- ✓ B2C defaults to intra-state
- ✓ Travel abatement: ₹25,000 × 30% × 5% = ₹375 (CGST ₹187.5 + SGST ₹187.5)
- ✓ Sequential numbering: SALON/2026-27/0001, 0002, 0003
- ✓ PDF generation: 8.5KB valid PDF v1.3 (1 page)
- ✓ GSTR-1 export: 3 invoices, B2B/B2C/HSN summary
- ✓ Void with reason audit
- ✓ All 10 business types have proper GST config

## Open-Source Attribution
- akaunting (MIT) — polymorphic Document model + per-line tax snapshot pattern
- crater (MIT) — SerialNumberFormatter placeholder parser pattern
- invoice-ninja (AAL) — checkEntityNumber retry loop pattern (algorithmic only, no code copied)
- jsPDF — PDF generation library
