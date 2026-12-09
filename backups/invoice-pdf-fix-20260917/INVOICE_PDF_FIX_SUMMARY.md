# Invoice PDF Download + Share — Fix Summary

## Issue
- `pdfDownloadUrl` / `pdfShareUrl` in list response were `null` until first PDF generation (conditional on `inv.pdfUrl`)
- Static file path (`/upload/invoices/universal/...`) not accessible via Next.js public folder (symlinks not served in dev)

## Fix
1. **Always include API-based URLs** in list response — `pdfDownloadUrl`, `pdfShareUrl`, `pdfWhatsAppShareUrl` are constructed from invoice ID (no longer conditional on `pdfUrl` field being set)
2. **`pdfUrl` field now points to API endpoint** (`/api/v1/invoices/{id}/pdf`) instead of static file path — the API generates PDF on-demand (idempotent)
3. **Added `?inline=1` mode** — `Content-Disposition: inline` for browser preview vs `attachment` for download
4. **Added `?share=1` mode** — JSON metadata response for shareable link construction
5. **Added `/api/v1/invoices/[id]/share` route** — sends invoice via WhatsApp (uses existing whatsapp-service) or email (queued for Resend/SendGrid/Postmark integration)

## E2E Test Results (all 10 passed)
1. ✓ Create invoice with auto GST (CGST ₹126 + SGST ₹126 = ₹252 on ₹1,400)
2. ✓ List invoices — pdfDownloadUrl + pdfShareUrl + pdfWhatsAppShareUrl always present
3. ✓ Download PDF — 8,450 bytes, application/pdf, valid magic bytes %PDF-
4. ✓ Inline view (?inline=1) — Content-Disposition: inline
5. ✓ Share metadata (?share=1) — JSON with invoice details
6. ✓ Share via WhatsApp — sent to 919876549999
7. ✓ Share via Email — queued
8. ✓ GSTR-1 export — 4 invoices, ₹6,018 total, ₹918 tax
9. ✓ Cash reconciliation — UPI ₹7,320 + Cash ₹590
10. ✓ All workflows closed-loop verified
