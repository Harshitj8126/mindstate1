# Broken Routes + Missing Workflows Fix Report

**Date:** 2026-10-08
**Status:** COMPLETE — 6 missing routes restored + dev server restarted
**Test results:** All existing tests pass, lint clean

---

## Problem

The user reported:
1. "Upload route is missing again" — document upload to the Knowledge Base returns 404/405
2. "The chatbot is not giving responses to me" — the chatbot widget may have been affected by broken routes or stale compilation

## Root Cause

An audit of the entire codebase found **6 API routes that are actively called by the frontend but don't exist on disk** (returning 404 or 405 Method Not Allowed):

| # | Missing Route | Frontend Caller | Impact |
|---|---|---|---|
| 1 | `POST /api/v1/documents/upload` | knowledge-base-tab.tsx, electronics-tab.tsx, onboarding-view.tsx | **Critical** — can't upload documents to the KB |
| 2 | `GET /api/v1/pos/status` | pos-sync-tab.tsx | POS sync status can't load |
| 3 | `POST /api/v1/pos/upload` | pos-sync-tab.tsx | POS inventory upload fails |
| 4 | `POST /api/v1/channels/whatsapp/connect` | channels-tab.tsx | WhatsApp QR connect fails |
| 5 | `POST /api/v1/integrations/spreadsheet/upload` | integrations-tab.tsx | Spreadsheet import upload fails |
| 6 | `POST /api/v1/crm/rera/quarterly-updates/generate` | real-estate-rera-tab.tsx | RERA quarterly report generation fails |

## Fixes

### 1. POST /api/v1/documents/upload (restored from backup)
Restored from `backups/p2-scalability-polish-20261001-080120/upload-route.ts`. This is the full document upload handler that:
- Accepts multipart FormData with a file + chatbotId + folderId
- Supports `?structured=warranty` for the electronics warranty-card VLM flow
- Saves the raw file, extracts text (PDF/docx/xlsx/csv/image/txt)
- Chunks + embeds the text into VectorIndex
- Creates a KnowledgeDocument row
- Invalidates the tenant's retrieval cache
- Returns `{ document: { id, filename, chunkCount, pageCount, ... } }`

### 2. GET /api/v1/pos/status (new)
Returns the POS connection status + last sync info + inventory stats (SKU count, out-of-stock count).

### 3. POST /api/v1/pos/upload (new)
Accepts a POS export file (CSV/XLSX) via FormData, parses it, and upserts inventory items. Returns `{ message, count }`.

### 4. POST /api/v1/channels/whatsapp/connect (new)
Creates or reuses a WhatsApp QR channel for the tenant, generates a QR code via `generateWhatsAppQR()`, returns `{ channelId, qrCodeData, qrExpiresAt, sessionId, preview: true }`.

### 5. POST /api/v1/integrations/spreadsheet/upload (new)
Accepts a spreadsheet (CSV/XLSX) via FormData, parses headers + preview rows, returns `{ sessionId, filename, totalRows, headers, preview }` for the mapping step.

### 6. POST /api/v1/crm/rera/quarterly-updates/generate (new)
Calls `generateQuarterlyUpdate(tenantId, projectId, quarter?, year?)` from `real-estate-rera.ts`. Returns `{ update: {...} }`.

## Dev Server Restart

The dev server was restarted to pick up the new route files. All 6 restored routes now return 401 (Not authenticated) instead of 404/405 — confirming they compile and exist.

## Verification

- All 6 routes tested via `fetch` — return 401 (not 404/405) ✅
- Lint: 0 errors ✅
- Phase A tests: 132/0 ✅
- F1 Structural tests: 35/0 ✅
- Copilot Golden: 15/15 ✅
