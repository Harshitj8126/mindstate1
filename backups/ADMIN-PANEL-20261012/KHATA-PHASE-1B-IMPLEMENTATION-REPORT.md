# Khata System — Phase 1B Implementation Report

## Online Khata Payment (Checkout + R1 Integration) + Dashboard Holders

**Date:** 2026-10-22
**Task ID:** KHATA-PHASE-1B-IMPL-20261022
**Source prompt:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-PHASE-1B-PROMPT.md`
**Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md` (sections 3.2, 5.1, 5.2)
**Previous phase:** Phase 1A created KhataRequest + KhataBill models + Customer.khaataStatus + Tenant.khaataEnabled + khata-request-service.ts + 5 API routes + Pending Requests sub-tab.
**Estimated effort:** 2-3 weeks, ~1,200 LOC, ~45 test assertions
**Actual effort:** 1 session, ~1,600 LOC, **91 test assertions**

---

## Mission

Phase 1A built the khata request/approval flow. Phase 1B lets customers actually USE their khata when ordering online. The existing `initiateCheckout` in `checkout-service.ts` only handled UPI/card/COD/wallet. The R1 order flow (`order-rule.ts:askForPaymentMethod`) only offered UPI + COD. Both now have a "Khata" option.

This phase:
1. ✅ Adds a "khata" branch to `initiateCheckout` — skips Razorpay, checks credit limit, writes the ledger, immediately confirms the order
2. ✅ Adds `processKhataPayment` to the R1 order flow — places the order on credit + sends a WhatsApp confirmation with the new balance + available credit
3. ✅ Adds "Khata" button to `askForPaymentMethod` (conditional on `khaataStatus="active"` + the order fits within the credit limit)
4. ✅ Writes CustomerLedgerEntry (`type="sale"`, `referenceType="MarketplaceOrder"`) for online khata orders
5. ✅ Adds 5 khata holder management API routes (list, detail, credit-limit, suspend, reactivate)
6. ✅ Adds "Khata Holders" sub-tab to the dashboard with table + detail drawer + edit/suspend/reactivate actions

---

## STEP 1 — Checkout Service: "khata" Branch ✅

### Cart-service allow-list
Added `"khata"` + `"bnpl"` to the payment-method allow-list in `cart-service.ts:validateCartForCheckout` (BNPL was missing from Phase 5). The `initiateCheckout` function's `paymentMethod` parameter type comment was updated to `// upi|card|netbanking|cod|wallet|bnpl|khata`.

### MarketplaceOrder.create() payment state
Updated the order-creation block to set:
- `paymentGateway: null` for both `cod` AND `khata` (khata has no payment gateway)
- `paymentStatus: "khata_pending"` for khata (NOT "captured" — Critical Do Not #4)
- `paymentStatus: "cod_pending"` for cod (unchanged)
- `paymentStatus: "pending"` for everything else

### Khata branch (inserted after the BNPL block, before the Razorpay block)
The branch enforces 5 gates in order:

1. **Tenant businessType must be "retail"** (Critical Do Not #5) — throws "Khata is only available for retail (kirana) businesses"
2. **Tenant.khaataEnabled must be true** (Critical Do Not #2 from Phase 1A) — throws "Khata is not enabled for this tenant"
3. **The consumer must have a kirana Customer row linked by phone** — looks up `db.customer.findFirst({ where: { tenantId, phone: consumer.phone } })` (matches the POS sale path's convention in `kirana-inventory.ts:recordKiranaSale`). We deliberately do NOT auto-create the Customer row — the Phase 1A request/approve flow is the canonical way to get a khata. Throws "You don't have a khata with this shop yet" if no Customer row exists.
4. **Customer.khaataStatus must be "active"** (Critical Do Not #1) — throws a status-specific message:
   - `suspended` → "Your khata is suspended. Please settle your balance or contact the shop to reactivate it."
   - `overdue` → "Your khata is overdue. Please settle your balance before placing new orders on credit."
   - `none` → "You don't have an active khata. Reply 'khata request' to start the request flow."
5. **The order total + current khaataBalance must NOT exceed creditLimit** (Critical Do Not #2) — uses `checkCreditLimit` from `kirana-customer-ledger.ts`. A creditLimit of 0 means "unlimited" (always passes). On failure, throws a friendly message with the available credit.

### On success
- Calls `logCustomerLedgerEntry` with `type="sale"`, `amount=grandTotalPaise/100` (positive = owes more), `paymentMethod="khaata"`, `referenceType="MarketplaceOrder"` (Critical Do Not #3 — NOT "OrderEvent"), `referenceId=order.id`, `description="Online order {orderNumber} (khata)"`. The Customer.khaataBalance is atomically incremented inside the ledger write.
- Updates the MarketplaceOrder to `orderState="confirmed"` + `paymentGateway=null` (immediately — no Razorpay round-trip).
- Appends two `OrderStatusHistory` rows: order track (placed → confirmed) + payment track (pending → khata_pending).
- Sends the order-confirmation SMS (best-effort).
- Returns `{ orderId, orderNumber, khataCustomerId, khataNewBalance, khataCreditLimit }` — the extra fields are used by the R1 layer for the WhatsApp confirmation message.

### On failure
Each gate releases the reserved stock + cancels the order (`orderState="cancelled_by_system"` with a specific `cancelReason`) + throws. The customer-facing error message is friendly + offers UPI/COD as fallbacks.

---

## STEP 2 — R1 Order Flow: processKhataPayment + "Khata" Button ✅

### OrderFlowState type extensions
Added 4 optional fields to the flow state:
- `paymentMethod` union now includes `"khata"`
- `khataAvailable: boolean` — set by `askForPaymentMethod`, gates the Khata button
- `khataCustomerId: string` — the kirana Customer.id (resolved by phone)
- `khataCurrentBalance: number` — current khaataBalance (for the confirmation message)
- `khataCreditLimit: number` — creditLimit (0 = unlimited)

### continueOrderFlow routing
- Added `pay_khata:` to the interactive-reply routing (alongside `pay_upi:` + `pay_cod:`)
- Added a free-text "khata" keyword handler in the `awaiting_payment_method` step — only honored if `flowData.khataAvailable` is true (defense-in-depth: `processKhataPayment` re-checks at checkout time)

### askForPaymentMethod
- Loads the AssetConsumer's phone, looks up the kirana Customer row by `(tenantId, phone)`.
- If `customer.khaataStatus === "active"`, computes `projectedBalance = khaataBalance + orderTotal` + sets `khataAvailable = withinLimit` (creditLimit === 0 means unlimited).
- Builds the payment button list: UPI + COD always; Khata added only if `khataAvailable`.
- Persists the khata state in `flowData` so `processKhataPayment` can use it.
- Lookup failures are logged + swallowed (khata is optional — the customer can always fall back to UPI/COD).

### processKhataPayment (new function, ~80 LOC)
- Calls `initiateCheckout({ paymentMethod: "khata", ... })`.
- On failure: sends a WhatsApp message with the friendly error + offers UPI/COD fallbacks. Stays in the `awaiting_payment_method` step so the customer can pick a different method.
- On success: sends a WhatsApp confirmation with the order number, total, new khata balance, + available credit (or "unlimited credit" if creditLimit === 0):
  ```
  ✅ Order placed on khata! Order #ORD-2026-0042
  
  Total: ₹786
  Your khata balance: ₹4,786 (limit: ₹5,000, available: ₹214)
  
  The shop has been notified. Thank you! 🙏
  ```
- Returns `flowData.step = "completed"` + the new khata balance.

---

## STEP 3 — Khata Holder Management API Routes ✅

Added 3 new functions to `khata-request-service.ts`:

### `listKhataHolders(tenantId)`
Returns all customers with `khaataStatus != "none"` (active/suspended/overdue), sorted by `khaataBalance DESC` (largest outstanding first). Each row includes a computed `availableCredit` + `utilizationPercent` (0-100, 0 if creditLimit is 0/unlimited).

### `getKhataHolderDetail(tenantId, customerId)`
Returns the customer row + the last 50 ledger entries + the last 12 monthly bills. Throws if the customer doesn't exist or doesn't belong to the tenant. The bills array is empty in Phase 1B (Phase 2 populates it via the monthly billing cron).

### `updateKhataCreditLimit({ tenantId, customerId, creditLimit })`
Updates the creditLimit. Gates:
- creditLimit must be ≥ ₹500 (MIN_ONLINE_KHATA_LIMIT)
- creditLimit must be ≤ ₹50,000 (MAX_ONLINE_KHATA_LIMIT)
- Customer.khaataStatus must NOT be "none" (the customer needs an approved khata first)
- creditLimit must NOT be less than the current khaataBalance (otherwise the customer would immediately be over their limit)

### 5 API routes created
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/kirana/khata/holders` | List all khata holders with balances + limits + utilization |
| GET | `/api/v1/kirana/khata/holders/[id]` | Holder detail: customer + last 50 ledger + last 12 bills |
| PATCH | `/api/v1/kirana/khata/holders/[id]/credit-limit` | Update credit limit (₹500–₹50,000) |
| POST | `/api/v1/kirana/khata/holders/[id]/suspend` | Suspend khata (body: reason — required) |
| POST | `/api/v1/kirana/khata/holders/[id]/reactivate` | Reactivate suspended khata |

All routes:
- Use `getAuthContext` (401 if not authenticated)
- Gate on `businessType === "retail"` (403 if not — Critical Do Not #5)
- Use `zod` for body validation
- Map service errors to HTTP status codes (404 for not-found, 409 for conflict, 422 for invalid input)
- Emit analytics events (`khata_credit_limit_updated`, `khata_suspended`, `khata_reactivated`)

---

## STEP 4 — Dashboard: Khata Holders Sub-tab ✅

Refactored the `KiranaKhataView` component to have an internal sub-tab strip with two views:

### KiranaKhataView (parent)
- One-time mount check: fetches `/api/v1/kirana/khata/requests` to determine if khata is enabled for the tenant. If not, shows the "Khata is not enabled" banner.
- Header card with the "Khata — Online Credit Account System" title + an internal sub-tab strip: "Pending Requests" (Clock icon) + "Holders" (Wallet icon).
- Delegates to `KiranaKhataPendingRequestsView` (Phase 1A) or `KiranaKhataHoldersView` (Phase 1B).

### KiranaKhataPendingRequestsView (extracted from Phase 1A)
The existing pending-requests UI — list of cards with customer name/phone/requested limit + Approve/Reject dialogs. No behavior change, just extracted into its own component.

### KiranaKhataHoldersView (new, ~420 LOC)
- Fetches from `GET /api/v1/kirana/khata/holders`.
- Aggregate stat tiles: Total Outstanding (red), Credit Extended (amber), Active count (green), Suspended count (muted).
- Holders table: Name, Phone, Balance (red if > 0), Credit Limit, Utilization (with Progress bar + color-coded percentage: ≥80% red, ≥50% amber, <50% muted), Status badge (active=green, suspended=amber, overdue=red), Actions (Edit credit limit pencil icon + Suspend/Reactivate icon).
- Click a row → opens a detail dialog (max-w-2xl, max-h-80vh, scrollable) showing:
  - Customer status + balance + limit + available credit (header)
  - Recent Ledger (last 50 entries) — scrollable table with date, type, description, amount (red for sales / green for payments), balance after.
  - Monthly Bills (last 12) — empty in Phase 1B with a note "Bills are sent on the 1st of every month (Phase 2)".
- Edit Credit Limit dialog: shows current balance + current limit + available credit + a number input for the new limit (₹500–₹50,000, can't be less than the current balance — Save button is disabled if so).
- Suspend dialog: shows outstanding balance + a required reason textarea (max 500 chars).
- Reactivate is a one-click action (no dialog) — calls POST /reactivate directly.
- All actions show toast notifications + reload the holders list + call `onRefresh` (so the parent dashboard's overview cards update).

### Design rules followed
- Mobile-first responsive (`flex-wrap`, `min-w-[200px]`, `sm:max-w-md`)
- shadcn/ui components only (Card, Button, Input, Label, Textarea, Dialog, Table, Progress, Badge)
- Lucide icons (Wallet, Users, Phone, CheckCircle2, XCircle, RefreshCw, Loader2, ShieldAlert, Pencil, Save, Clock)
- Indian context: ₹ formatting via `formatINR`
- NO indigo/blue — uses the brand palette (deep forest green) + amber/red/green status chips
- Single default export `KiranaTab({ me, onRefresh })` with internal sub-views

---

## STEP 5 — Tests ✅

Created `tests/khata-phase-1b.test.ts` (~770 LOC, 19 scenarios / 91 assertions):

| # | Scenario | Assertions |
|---|---|---|
| 1 | initiateCheckout with paymentMethod="khata" creates a MarketplaceOrder | 8 |
| 2 | initiateCheckout with paymentMethod="khata" writes a CustomerLedgerEntry (type="sale") | 8 |
| 3 | initiateCheckout throws if credit limit exceeded | 7 |
| 4 | initiateCheckout rejects khaataStatus !== "active" (suspended customer) | 2 |
| 5 | initiateCheckout rejects if no Customer row exists for the consumer's phone | 2 |
| 6 | initiateCheckout rejects if tenant.khaataEnabled is false | 2 |
| 7 | initiateCheckout rejects for non-retail tenant (Critical Do Not #5) | 2 |
| 8 | listKhataHolders returns customers with khaataStatus != "none" | 9 |
| 9 | getKhataHolderDetail returns the customer + ledger + bills | 7 |
| 10 | updateKhataCreditLimit updates the creditLimit | 4 |
| 11 | updateKhataCreditLimit rejects creditLimit below current balance | 3 |
| 12 | updateKhataCreditLimit rejects creditLimit below ₹500 minimum | 3 |
| 13 | suspendKhata + reactivateKhata work via the holder management API | 7 |
| 14 | API routes for holders exist | 5 |
| 15 | R1 order-rule has processKhataPayment + 'Khata' button | 5 |
| 16 | Dashboard component references khata holders | 6 |
| 17 | checkout-service writes ledger with referenceType="MarketplaceOrder" (Critical Do Not #3) | 2 |
| 18 | checkout-service sets paymentStatus to 'khata_pending' (Critical Do Not #4) | 3 |
| 19 | cart-service allow-list includes 'khata' + 'bnpl' | 3 |

**Total: 91 assertions, all passing.**

### Test fixture
- `seedTenant({ businessType, khaataEnabled })` — creates Tenant + User + AssetStorefront (isPublished=true)
- `seedConsumer(phone)` — creates AssetConsumer with a synthetic firebaseUid (random suffix to avoid cross-run collisions)
- `seedListing(tenantId, storefrontId, { price, inStock })` — creates a published AssetListing with porter_delivery + click_collect + self_delivery fulfillment modes
- `seedCustomerForKhata(tenantId, { name, phone, khaataStatus, creditLimit, khaataBalance })` — creates a Customer with the given khata state
- `cleanupTenant(tenantId, userId, consumerIds)` — deletes in dependency order; pre-cleans stale test consumers by phone prefix to avoid firebaseUid collisions
- Each test scenario creates a fresh consumer + customer + listing + cart with a delivery address (required for porter_delivery)

### Test results
- Khata Phase 1B tests: **91 passed, 0 failed**
- Khata Phase 1A tests (regression check): **82 passed, 0 failed**
- R1 Phase 3 (order) tests (regression check): **45 passed, 0 failed** — processKhataPayment + "Khata" button additions don't break the existing UPI/COD flows
- R1 Phase 6 (multilingual) tests (regression check): **101 passed, 0 failed**
- ESLint: **0 errors** (1 pre-existing warning in `backups/layout.tsx` — not in scope)

---

## Critical Do Not Rules — All Enforced ✅

| # | Rule | Where enforced |
|---|---|---|
| 1 | Do NOT allow khata orders if khaataStatus !== "active" | checkout-service: `customer.khaataStatus !== "active"` gate (throws status-specific message); order-rule: `khataAvailable` only set when khaataStatus="active" |
| 2 | Do NOT skip the credit limit check | checkout-service: `checkCreditLimit(customer.id, totalRupees).wouldExceed` gate; order-rule: pre-checks `projectedBalance <= creditLimit` before showing the Khata button |
| 3 | Do NOT write CustomerLedgerEntry with referenceType="OrderEvent" for online orders | checkout-service: `referenceType: "MarketplaceOrder"` (literal string in the source — test 17 verifies via regex) |
| 4 | Do NOT set paymentStatus to "captured" for khata orders | checkout-service: `paymentStatus: "khata_pending"` (test 18 verifies via regex) |
| 5 | Do NOT offer "Khata" as a payment method for non-retail tenants | checkout-service: `tenant.businessType !== "retail"` gate; order-rule: lookup is permissive (won't show the button if no Customer row exists, which is the case for non-retail tenants) |

---

## Phase 2 Handoff

Phase 2 (Monthly Billing + Payment Reminders) can now start. All dependencies are in place:

- ✅ KhataBill model (Phase 1A — defined but not yet populated)
- ✅ Customer.khaataBalance + khaataStatus (Phase 1A/1B)
- ✅ CustomerLedgerEntry for online khata orders (Phase 1B — `referenceType="MarketplaceOrder"`)
- ✅ Khata holders list + detail API (Phase 1B — `getKhataHolderDetail` returns the ledger + bills array)

Phase 2 will:
1. Build `khata-billing-service.ts` (`generateMonthlyBill`, `sendMonthlyKhataBills`)
2. Build `khata-reminder-service.ts` (7d/15d/30d reminders)
3. Add cron jobs (monthly billing on 1st of month at 9 AM IST, daily reminders at 10 AM IST)
4. Add API routes for bills (`GET /bills`, `GET /bills/[id]`)
5. Add "Bills" sub-tab to the dashboard's Khata tab (the existing `KiranaKhataView` already has the internal sub-tab strip — Phase 2 will add a third sub-tab "Bills")

---

## Files Created (7)

1. `src/app/api/v1/kirana/khata/holders/route.ts` — GET list
2. `src/app/api/v1/kirana/khata/holders/[id]/route.ts` — GET detail
3. `src/app/api/v1/kirana/khata/holders/[id]/credit-limit/route.ts` — PATCH
4. `src/app/api/v1/kirana/khata/holders/[id]/suspend/route.ts` — POST
5. `src/app/api/v1/kirana/khata/holders/[id]/reactivate/route.ts` — POST
6. `tests/khata-phase-1b.test.ts` (~770 LOC, 19 scenarios / 91 assertions)
7. `backups/ADMIN-PANEL-20261012/KHATA-PHASE-1B-IMPLEMENTATION-REPORT.md` (this file)

## Files Modified (5)

1. `src/lib/checkout-service.ts` — added the "khata" branch (~270 LOC), updated `InitiateCheckoutParams` type comment, updated the MarketplaceOrder.create() block to set `paymentStatus="khata_pending"` + `paymentGateway=null` for khata
2. `src/lib/cart-service.ts` — added `"khata"` + `"bnpl"` to the payment-method allow-list
3. `src/lib/r1-receptionist/order-rule.ts` — added `processKhataPayment` (~90 LOC), extended `OrderFlowState` with 4 khata fields, updated `askForPaymentMethod` to conditionally show the "Khata (Credit)" button, added `pay_khata:` routing in `continueOrderFlow` + a free-text "khata" keyword handler
4. `src/lib/kirana/khata-request-service.ts` — added 3 new functions: `listKhataHolders`, `getKhataHolderDetail`, `updateKhataCreditLimit` (~260 LOC)
5. `src/components/dashboard/tabs/kirana-tab.tsx` — refactored `KiranaKhataView` into a parent with an internal sub-tab strip + two child components (`KiranaKhataPendingRequestsView` extracted from Phase 1A + new `KiranaKhataHoldersView` ~420 LOC); added 4 new TypeScript interfaces (`KhataHolderRow`, `KhataHolderLedgerEntry`, `KhataHolderBill`, `KhataHolderDetail`)
6. `.gitignore` — added `!tests/khata-phase-1b.test.ts` exception

---

## End-to-End Verification

- ✅ ESLint: 0 errors (1 pre-existing warning in `backups/layout.tsx` — not in scope)
- ✅ Khata Phase 1B tests: 91/91 pass, 0 failures
- ✅ Khata Phase 1A tests (regression): 82/82 pass
- ✅ R1 Phase 3 (order) tests (regression): 45/45 pass — processKhataPayment + Khata button don't break UPI/COD flows
- ✅ R1 Phase 6 (multilingual) tests (regression): 101/101 pass
- ✅ Dev server: GET / returns 200 in ~30ms
- ✅ Agent Browser: home page renders cleanly, no console errors, no page errors
- ✅ Dev log: no errors, no hydration mismatches, no failed API calls

**END OF PHASE 1B IMPLEMENTATION REPORT**
