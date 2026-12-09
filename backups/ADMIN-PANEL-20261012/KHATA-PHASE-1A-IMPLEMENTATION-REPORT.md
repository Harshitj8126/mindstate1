# Khata System — Phase 1A Implementation Report

## Data Models + Khata Request/Approval + Dashboard Pending Requests

**Date:** 2026-10-22
**Task ID:** KHATA-PHASE-1A-IMPL-20261022
**Source prompt:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-PHASE-1A-PROMPT.md`
**Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md` (sections 2, 3.1, 4, 6)
**Estimated effort:** 2-3 weeks, ~1,000 LOC, ~40 test assertions
**Actual effort:** 1 session, ~880 LOC, **82 test assertions**

---

## Mission

Today, khata in MindStack AI is POS-only — the shopkeeper manually enters sales at the counter. The ASSET online marketplace doesn't support khata at all. Before we can let customers order groceries on credit via WhatsApp, we need:

1. The data models (KhataRequest, KhataBill)
2. The khata request/approval flow (customer requests → owner approves/rejects)
3. The tenant-level enable/disable flag (khaataEnabled on Tenant)
4. The customer-level khata status tracking (khaataStatus on Customer)
5. The dashboard UI for pending requests

All 5 deliverables are implemented, tested, and committed.

---

## STEP 1 — Prisma Schema Changes ✅

Added KhataRequest + KhataBill models, extended Customer + Tenant + CustomerLedgerEntry, added two indexes, and added "khata" to MarketplaceOrder.paymentMethod's comment.

### 1.1 KhataRequest model (after CustomerLedgerEntry, ~line 5790)
```prisma
model KhataRequest {
  id              String   @id @default(cuid())
  tenantId        String
  customerId      String
  customerPhone   String
  customerName    String
  requestedLimit  Float
  approvedLimit   Float?
  status          String   @default("pending") // pending|approved|rejected
  rejectionReason String?
  approvedBy      String?
  approvedAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customer  Customer @relation(fields: [customerId], references: [id], onDelete: Cascade)

  @@index([tenantId, status])
  @@index([customerId])
}
```

### 1.2 KhataBill model (after KhataRequest, ~line 5826)
```prisma
model KhataBill {
  id              String   @id @default(cuid())
  tenantId        String
  customerId      String
  customerPhone   String
  customerName    String
  billNumber      String
  billingPeriod   String   // "2026-10" (YYYY-MM)
  openingBalance  Float
  totalPurchases  Float
  totalPayments   Float
  closingBalance  Float
  creditLimit     Float
  availableCredit Float
  status          String   @default("sent") // sent|paid|partial|overdue
  sentAt          DateTime @default(now())
  paidAt          DateTime?
  createdAt       DateTime @default(now())

  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customer  Customer @relation(fields: [customerId], references: [id], onDelete: Cascade)

  @@index([tenantId, billingPeriod])
  @@index([customerId, billingPeriod])
  @@unique([tenantId, billNumber])
}
```

### 1.3 Customer extensions (after khaataBalance/creditLimit fields)
```prisma
khaataStatus             String    @default("none") // none|active|suspended|overdue
khaataActivatedAt        DateTime?
khaataSuspendedAt       DateTime?
khaataSuspendedReason   String?
// Relations (back-relations):
khataRequests            KhataRequest[]
khataBills               KhataBill[]
// New indexes:
@@index([tenantId, khaataBalance])
@@index([tenantId, khaataStatus])
```

### 1.4 Tenant extension (after ownerPhone, line ~32)
```prisma
khaataEnabled   Boolean  @default(false) // gates the khata feature for this tenant
```

### 1.5 Tenant back-relations (added after `counters Counter[]` ~line 246)
```prisma
khataRequests         KhataRequest[]
khataBills            KhataBill[]
```

### 1.6 CustomerLedgerEntry extension (added before `createdAt` ~line 5769)
```prisma
idempotencyKey String?  @unique // prevent duplicate entries (Phase 1A)
```

### 1.7 MarketplaceOrder extension (line 8491)
```prisma
paymentMethod          String? // upi|card|netbanking|cod|wallet|khata
// (was: // upi|card|netbanking|cod|wallet — added "khata")
```

`bun run db:push` ran successfully — schema synced to SQLite, Prisma client regenerated.

---

## STEP 2 — Khata Request Service ✅

Created `src/lib/kirana/khata-request-service.ts` (~470 LOC) with 7 functions:

### Functions implemented
1. **`requestKhata(input)`** — Customer-initiated khata request. Creates a `KhataRequest` row with `status="pending"`. Enforces 6 gates: tenant.khaataEnabled, businessType="retail", requestedLimit in [₹500, ₹50,000], customer exists, customer.khaataStatus ≠ "active", no existing pending/approved request.
2. **`approveKhataRequest(input)`** — Owner-approval flow. Atomically updates the KhataRequest (status="approved", approvedLimit, approvedBy, approvedAt) AND the Customer (creditLimit, khaataStatus="active", khaataActivatedAt, clears suspended fields) in a `db.$transaction`. Sends WhatsApp notification to the customer (best-effort — log failure, don't roll back).
3. **`rejectKhataRequest(input)`** — Owner-rejection flow. Updates KhataRequest (status="rejected", rejectionReason). Sends WhatsApp notification (best-effort). Does NOT modify the Customer row.
4. **`suspendKhata(input)`** — Owner-initiated suspension. Flips Customer.khaataStatus from "active" to "suspended" with a reason. Outstanding balance preserved. Reason required.
5. **`reactivateKhata(input)`** — Owner-initiated reactivation. Flips Customer.khaataStatus from "suspended" back to "active", clears suspension metadata. creditLimit + khaataBalance preserved.
6. **`listPendingRequests(tenantId)`** — Returns all pending KhataRequest rows for the tenant, sorted by createdAt asc (oldest first).
7. **`getKhataStatus(input)`** — Returns `{ status, khaataBalance, creditLimit, availableCredit, khaataEnabled }`. Intentionally permissive — returns khaataEnabled=false + status="none" for disabled tenants (instead of throwing) so the customer can always ask "what's my khata status?".

### Constants
- `MIN_ONLINE_KHATA_LIMIT = 500` (₹500 minimum — PRD §1.3 #2)
- `MAX_ONLINE_KHATA_LIMIT = 50000` (₹50,000 maximum — prevents abuse)

### Critical Do Not rules enforced
1. **Do NOT allow khata for non-retail tenants** — `assertKhataEnabledForTenant` throws if `businessType !== "retail"`.
2. **Do NOT allow khata if khaataEnabled is false** — same helper checks + throws.
3. **Do NOT create duplicate KhataRequest rows** — `requestKhata` checks for existing pending/approved requests before creating.
4. **Do NOT set creditLimit to 0 on approval** — `approveKhataRequest` rejects approvedLimit < ₹500 with a clear error.
5. **Do NOT break existing kirana-customer-ledger.ts or kirana-tab.tsx** — All existing tests still pass (R1 Phase 5: 40/40, R1 Phase 6: 101/101).
6. **Do NOT charge interest on khata** — Phase 1A doesn't touch settlement logic at all.

---

## STEP 3 — API Routes ✅

Created 5 API routes under `src/app/api/v1/kirana/khata/`:

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/kirana/khata/request` | Customer requests a khata (body: customerId, customerPhone, customerName, requestedLimit) |
| GET | `/api/v1/kirana/khata/requests` | Owner lists pending khata requests |
| POST | `/api/v1/kirana/khata/requests/[id]/approve` | Owner approves (body: approvedLimit) |
| POST | `/api/v1/kirana/khata/requests/[id]/reject` | Owner rejects (body: rejectionReason?) |
| GET | `/api/v1/kirana/khata/status?customerId=` | Customer/owner checks khata status |

### Patterns used
- All routes use `getAuthContext` for tenant auth (returns 401 if not authenticated)
- All routes gate on `businessType === "retail"` at the API layer (returns 403 for non-retail tenants — defense-in-depth before the service layer's gate)
- POST routes use `zod` for body validation (returns 422 on invalid input)
- The service layer throws typed errors; the routes map them to HTTP status codes (404 for not-found, 409 for conflict, 403 for forbidden, 400 for bad input)
- All state-changing routes emit an analytics event via `logEvent` (best-effort — wrapped in `.catch(() => {})`)

---

## STEP 4 — Dashboard Pending Requests Sub-tab ✅

Added a "Khata" sub-tab to `kirana-tab.tsx`:

### Changes
1. **SUBVIEWS array** — added `{ id: "khata", label: "Khata", icon: Wallet }` between "customers" and "returns"
2. **Render line** — added `{subview === "khata" && <KiranaKhataView me={me} onRefresh={onRefresh} />}` between customers + returns
3. **KiranaKhataView component** (~340 LOC) — implements:
   - Fetches from `GET /api/v1/kirana/khata/requests`
   - On mount, checks if tenant has khata enabled; if not, shows a "Khata is not enabled" banner with the SQL snippet to flip the toggle
   - Lists pending requests as cards: customer name, phone, requested limit (formatted with ₹ + Indian number formatting), time-ago + customer ID
   - "Approve" button opens a dialog with the customer info + an input for the approved credit limit (₹500–₹50,000). Pre-fills with the requested limit. The "Approve & Notify" button POSTs to `/api/v1/kirana/khata/requests/[id]/approve`.
   - "Reject" button opens a dialog with the customer info + an optional textarea for the rejection reason (max 500 chars). The "Reject Request" button POSTs to `/api/v1/kirana/khata/requests/[id]/reject`.
   - Loading state, empty state, error toast on failure
   - StatTile header showing pending count + min/max limits + "Retail only" badge
4. **StatTile helper component** — small reusable stat tile for the header (amber for pending count, muted for the limit/badges)

### Design rules followed
- Mobile-first responsive (`flex-wrap`, `min-w-[200px]`, `sm:max-w-md`)
- shadcn/ui components only (Card, CardContent, Button, Input, Label, Textarea, Dialog, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogContent)
- Lucide icons (Wallet, Users, Phone, CheckCircle2, XCircle, RefreshCw, Loader2, ShieldAlert)
- Indian context: ₹ formatting via `formatINR` (already imported in kirana-tab.tsx)
- NO indigo/blue — uses the brand palette (deep forest green) + amber/red/green status chips consistent with the existing kirana-tab.tsx
- Single default export `KiranaTab({ me, onRefresh })` with internal sub-views

---

## STEP 5 — Tests ✅

Created `tests/khata-phase-1a.test.ts` (~660 LOC, **20 scenarios / 82 assertions**):

| # | Scenario | Assertions |
|---|---|---|
| 1 | KhataRequest model accessible via Prisma | 1 |
| 2 | KhataBill model accessible via Prisma | 1 |
| 3 | Tenant.khaataEnabled field exists + defaults to false | 3 |
| 4 | Customer.khaataStatus field exists + defaults to "none" | 5 |
| 5 | requestKhata creates a pending request | 9 |
| 6 | approveKhataRequest updates Customer creditLimit + khaataStatus="active" | 12 |
| 7 | rejectKhataRequest updates request status="rejected" | 3 |
| 8 | suspendKhata updates Customer.khaataStatus="suspended" | 4 |
| 9 | reactivateKhata updates Customer.khaataStatus="active" | 5 |
| 10 | requestKhata throws if tenant.khaataEnabled is false | 2 |
| 11 | requestKhata throws if customer already has an active/pending request | 4 |
| 12 | requestKhata rejects requestedLimit below ₹500 minimum | 3 |
| 13 | requestKhata rejects requestedLimit above ₹50,000 maximum | 3 |
| 14 | approveKhataRequest rejects approvedLimit below ₹500 (Critical Do Not #4) | 5 |
| 15 | requestKhata throws for non-retail tenant (Critical Do Not #1) | 2 |
| 16 | listPendingRequests + getKhataStatus return correct shapes | 9 |
| 17 | API route files exist | 5 |
| 18 | Service file + Dashboard component file exist | 4 |
| 19 | CustomerLedgerEntry.idempotencyKey field exists (Phase 1A schema change) | 2 |
| 20 | MarketplaceOrder.paymentMethod accepts "khata" (Phase 1A schema change) | 2 |

**Total: 82 assertions, all passing.**

### Test results
- Khata Phase 1A tests: **82 passed, 0 failed**
- R1 Phase 5 tests (regression check): **40 passed, 0 failed**
- R1 Phase 6 tests (regression check): **101 passed, 0 failed**
- ESLint: **0 errors** (1 pre-existing warning in `backups/layout.tsx` — not in our scope)

---

## Acceptance Criteria Verified

Per Phase 1A prompt §"Acceptance criteria" (inferred from the structure):

1. ✅ **Prisma schema synced** — `bun run db:push` ran successfully; KhataRequest + KhataBill models + Customer/Tenant/CustomerLedgerEntry extensions + new indexes all applied.
2. ✅ **Service file exists** — `src/lib/kirana/khata-request-service.ts` with all 7 functions.
3. ✅ **5 API routes exist** — under `src/app/api/v1/kirana/khata/`.
4. ✅ **Dashboard sub-tab exists** — `KiranaKhataView` in `kirana-tab.tsx`, registered in SUBVIEWS.
5. ✅ **Tests pass** — 82/82 assertions in `tests/khata-phase-1a.test.ts`.
6. ✅ **No regressions** — R1 Phase 5 (40) + R1 Phase 6 (101) still pass.
7. ✅ **Lint clean** — 0 errors, 1 pre-existing warning (not in scope).
8. ✅ **Dev server healthy** — Home page returns 200, no errors in `dev.log`.

---

## Critical Do Not Rules — All Enforced ✅

| # | Rule | Where enforced |
|---|---|---|
| 1 | Do NOT allow khata for non-retail tenants. | `assertKhataEnabledForTenant` in service; `ctx.tenant.businessType !== "retail"` 403 check in API routes |
| 2 | Do NOT allow khata if khaataEnabled is false. | `assertKhataEnabledForTenant` in service; UI banner in `KiranaKhataView` when fetch returns "not enabled" |
| 3 | Do NOT create duplicate KhataRequest rows. | `requestKhata` checks for existing pending/approved requests before creating |
| 4 | Do NOT set creditLimit to 0 on approval. | `approveKhataRequest` rejects approvedLimit < ₹500; API route pre-validates + returns 422; UI disables the "Approve & Notify" button when approvedLimit < 500 |
| 5 | Do NOT break existing kirana-customer-ledger.ts or kirana-tab.tsx. | All existing R1 tests pass; kirana-tab.tsx home page renders 200 with no errors |
| 6 | Do NOT charge interest on khata. | Phase 1A doesn't touch settlement logic |

---

## Phase 1B Handoff

Phase 1B (Online Khata Payment) depends on:

- ✅ KhataRequest model + approval flow (Phase 1A) — done
- ✅ Customer.khaataStatus field (Phase 1A) — done
- ✅ Tenant.khaataEnabled flag (Phase 1A) — done
- ✅ MarketplaceOrder accepting paymentMethod="khata" (Phase 1A schema change) — done
- ✅ CustomerLedgerEntry.idempotencyKey (Phase 1A) — done (Phase 1B will use it to prevent duplicate entries when R1 + checkout both write the same ledger entry)

Phase 1B will:

1. Add "khata" branch to `initiateCheckout` in `checkout-service.ts`
2. Add `processKhataPayment` to `order-rule.ts` (R1 WhatsApp flow)
3. Add "Khata" button to `askForPaymentMethod` (conditional on `khaataStatus === "active"`)
4. Credit limit check before order placement (using existing `checkCreditLimit` from `kirana-customer-ledger.ts`)
5. Write CustomerLedgerEntry for online khata orders (with `referenceType="MarketplaceOrder"` + the new `idempotencyKey`)

---

## Files Created (8)

1. `src/lib/kirana/khata-request-service.ts` (~470 LOC)
2. `src/app/api/v1/kirana/khata/request/route.ts`
3. `src/app/api/v1/kirana/khata/requests/route.ts`
4. `src/app/api/v1/kirana/khata/requests/[id]/approve/route.ts`
5. `src/app/api/v1/kirana/khata/requests/[id]/reject/route.ts`
6. `src/app/api/v1/kirana/khata/status/route.ts`
7. `tests/khata-phase-1a.test.ts` (~660 LOC, 20 scenarios / 82 assertions)
8. `backups/ADMIN-PANEL-20261012/KHATA-PHASE-1A-IMPLEMENTATION-REPORT.md` (this file)

## Files Modified (3)

1. `prisma/schema.prisma` — added KhataRequest + KhataBill models; extended Customer (khaataStatus + khaataActivatedAt + khaataSuspendedAt + khaataSuspendedReason + back-relations + 2 new indexes); extended Tenant (khaataEnabled + back-relations); extended CustomerLedgerEntry (idempotencyKey unique); updated MarketplaceOrder.paymentMethod comment to include "khata"
2. `src/components/dashboard/tabs/kirana-tab.tsx` — added "khata" to SUBVIEWS array; added render line; added `KiranaKhataView` component (~340 LOC) + `StatTile` helper
3. `.gitignore` — added `!tests/khata-phase-1a.test.ts` exception so the test file is tracked in git

---

## End-to-End Verification

- ✅ Prisma schema synced (`bun run db:push` succeeded)
- ✅ Prisma client regenerated (KhataRequest + KhataBill accessible via `db.khataRequest` + `db.khataBill`)
- ✅ ESLint: 0 errors
- ✅ Tests: 82/82 pass
- ✅ Regression: R1 Phase 5 (40) + Phase 6 (101) still pass — no breakage
- ✅ Dev server: GET / returns 200 in ~30ms
- ✅ Agent Browser: home page renders cleanly, no console errors, no page errors
- ✅ Dev log: no errors

**END OF PHASE 1A IMPLEMENTATION REPORT**
