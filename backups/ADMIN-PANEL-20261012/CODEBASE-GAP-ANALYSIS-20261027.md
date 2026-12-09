# Codebase Gap Analysis Report — 2026-10-27

**Agent:** main (codebase audit — no coding session)
**Scope:** Full codebase analysis to find missing routes, broken imports, database issues, and other gaps.

---

## Executive Summary

The codebase is in **good shape overall**. The database was NOT wiped or reset (230 tenants, 205 users, 137 chatbots, 306 conversations, 1037 messages, 475 tables). All 52 key library files exist. All 32 dashboard tab files exist + resolve. Lint passes with 0 errors. Tests pass.

However, **3 API routes were deleted** in commit `839e6be` (an automated commit that seems to have accidentally removed them). These routes are referenced by the frontend and will cause 404 errors when users try to upload documents. Additionally, 2 cron secrets are missing from `.env`.

---

## Gap 1: Missing API Routes (P0 — CRITICAL)

**3 routes deleted in commit `839e6be`:**

### 1a. `/api/v1/documents/upload` (314 LOC — CRITICAL)
- **File:** `src/app/api/v1/documents/upload/route.ts`
- **Impact:** Knowledge Base document upload — users can't upload files to their knowledge base. Onboarding step 2 (upload document) is broken. Electronics warranty card upload is broken.
- **Frontend calls:**
  - `src/components/dashboard/tabs/knowledge-base-tab.tsx:912` — `api.upload("/api/v1/documents/upload", formData)`
  - `src/components/dashboard/tabs/electronics-tab.tsx:191` — `api.upload("/api/v1/documents/upload?structured=warranty", formData)`
  - `src/components/onboarding/onboarding-view.tsx:62` — `api.upload("/api/v1/documents/upload", formData)`
- **Restore from:** `git show c952cdc:src/app/api/v1/documents/upload/route.ts`
- **Status:** Can be restored from git history (file exists at commit c952cdc)

### 1b. `/api/v1/integrations/spreadsheet/upload` (52 LOC)
- **File:** `src/app/api/v1/integrations/spreadsheet/upload/route.ts`
- **Impact:** Spreadsheet import for inventory/POS sync — users can't import inventory from spreadsheets.
- **Restore from:** `git show c952cdc:src/app/api/v1/integrations/spreadsheet/upload/route.ts`
- **Status:** Can be restored from git history

### 1c. `/api/v1/pos/upload` (81 LOC)
- **File:** `src/app/api/v1/pos/upload/route.ts`
- **Impact:** POS bill scan upload — users can't scan + upload POS bills for inventory reconciliation.
- **Restore from:** `git show c952cdc:src/app/api/v1/pos/upload/route.ts`
- **Status:** Can be restored from git history

---

## Gap 2: Missing Environment Variables (P2 — Non-critical for dev)

### 2a. `R7_CRON_SECRET`
- **Required by:** 3 cron routes — `r7-daily-briefing`, `r7-proactive-check`, `r7-competitor-scan`
- **Impact:** The crons return 401 when called without the secret. In production, the external scheduler needs this env var. In dev, the crons just won't run (which is fine — they're designed to be called by an external scheduler).
- **Fix:** Add `R7_CRON_SECRET=<any-random-string>` to `.env`

### 2b. `R5_CRON_SECRET`
- **Required by:** 2 cron routes — `r5-daily-tick`, `r5-campaign-check`
- **Impact:** Same as R7 — the crons return 401 without the secret.
- **Fix:** Add `R5_CRON_SECRET=<any-random-string>` to `.env`

---

## Gap 3: Database State (P0 — NOT an issue)

- **DB file exists:** `db/custom.db` (18.8 MB)
- **475 tables exist:** All schema tables are present (including R5MarketingPreferences, R5CampaignPerformance, R7OwnerPreferences, R7ComplianceTracker, R7CompetitorPrice, ServiceJob)
- **Data NOT wiped:** 230 tenants, 205 users, 137 chatbots, 306 conversations, 1037 messages, 31 AiActionProposals
- **Schema sync:** `bun run db:push` generates Prisma Client successfully (schema is in sync with the DB)
- **Test runs:** Tests pass (R5 Phase 1A: 55/55, R7 Phase 1A: 129/129) — the DB is functional

---

## Gap 4: Dashboard Status (NOT an issue)

- All 32 dashboard tab component files exist ✓
- All 30 dynamic imports in `dashboard-view.tsx` resolve to existing files ✓
- `COMMON_NAV` has 10 items (R7 moved into AI Center — correct) ✓
- `INDUSTRY_TABS` has 12 entries (including `services` + `coaching`) ✓
- AI Center sub-tab includes R7 Assistant ✓
- All 4 R5 + R7 API route groups exist ✓

---

## Gap 5: Library Files (NOT an issue)

- All 52 key library files exist ✓
- All R7 source files (17 files in `src/lib/r7-assistant/`) exist ✓
- All R5 source files (8 files in `src/lib/r5-marketer/`) exist ✓
- All R1 source files exist ✓
- All shared infrastructure (event bus, configs, employee loop, proactive service, etc.) exist ✓

---

## Gap 6: Test Suite (NOT an issue)

- All 11 R5+R7 test files exist ✓
- R5 Phase 1A: 55/55 passed ✓
- R7 Phase 1A: 129/129 passed ✓
- No test failures detected

---

## Gap 7: Lint (NOT an issue)

- 0 errors, 1 pre-existing warning (`backups/layout.tsx` — `<head>` element warning)
- No new lint issues introduced

---

## Gap 8: Git Status (NOT an issue)

- Only `db/custom.db` + `.zscripts/dev.pid` modified (expected from test runs)
- No uncommitted code changes
- All R5/R7 work is committed

---

## Recommended Actions

1. **Restore the 3 deleted upload routes** from git commit `c952cdc`:
   ```bash
   git show c952cdc:src/app/api/v1/documents/upload/route.ts > src/app/api/v1/documents/upload/route.ts
   git show c952cdc:src/app/api/v1/integrations/spreadsheet/upload/route.ts > src/app/api/v1/integrations/spreadsheet/upload/route.ts
   git show c952cdc:src/app/api/v1/pos/upload/route.ts > src/app/api/v1/pos/upload/route.ts
   ```

2. **Add cron secrets to `.env`:**
   ```
   R7_CRON_SECRET=<any-random-string>
   R5_CRON_SECRET=<any-random-string>
   ```

3. **Run `bun run db:push`** to ensure the schema is fully in sync with the database (in case any new models from R5/R7 work haven't been pushed yet).

---

**END OF GAP ANALYSIS REPORT**
