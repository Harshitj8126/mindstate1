# Khata System — Enterprise-Grade PRD + Phase-Wise Implementation Prompts
## Kirana Credit Account System for MindStack AI

> **Document status:** Planning — no coding. This is the product manager's blueprint for building an enterprise-grade Khata (credit account) system for kirana/grocery businesses on the ASSET marketplace.
> **Date:** 2026-10-22
> **Scope:** Khata system for `retail` (kirana) vertical only. Customers buy groceries on credit (khata), the shop tracks the running balance, generates monthly bills, sends payment reminders, and the owner manages credit limits + settlements via the dashboard.
> **Vertical restriction:** This feature is gated to `businessType: "retail"` (kirana/grocery stores). Other verticals (salon, restaurant, pharmacy, electronics, etc.) do NOT get khata.
> **Existing infrastructure:** Customer.khaataBalance + Customer.creditLimit + CustomerLedgerEntry model + kirana-customer-ledger.ts service + kirana-tab.tsx dashboard UI + API routes for ledger/settle — all exist but are POS-only (offline). This PRD extends khata to the ASSET online marketplace (WhatsApp orders via R1 + storefront).

---

## 0. Executive Summary

In Indian kirana stores, **khata** (Hindi for "account") is a traditional credit system where trusted customers buy groceries throughout the month on credit and settle the bill at month-end. The shopkeeper maintains a running ledger — each purchase adds to the balance, each payment reduces it. This is the #1 differentiator between a local kirana and an online grocery store: the personal relationship + credit trust.

MindStack AI already has POS khata (Customer.khaataBalance + CustomerLedgerEntry + kirana-customer-ledger.ts), but it's **offline-only** — it only works when the shopkeeper manually enters a sale at the counter. The ASSET online marketplace (MarketplaceOrder, checkout-service, R1 WhatsApp ordering) does NOT support khata — it only accepts UPI, card, COD, and wallet.

This PRD extends khata to the online flow:
1. **Any ASSET consumer** (AssetConsumer) can request a khata with a kirana shop
2. The **shop owner approves** the khata + sets a credit limit
3. The customer can **order groceries on WhatsApp** via R1 and choose **"Khata" as the payment method**
4. Each order adds to the **running balance** (CustomerLedgerEntry)
5. At month-end, R1 sends a **payment reminder** with the total due
6. The customer can **settle via UPI** (partial or full)
7. The **dashboard** shows all khata holders, total borrowings, bills, payment history, and analytics

---

## 1. Domain Research — How Khata Works in Indian Kirana

### 1.1 Traditional Khata Flow

```
Customer visits kirana store
  → Buces rice, dal, oil, vegetables (daily/weekly)
  → Shopkeeper writes in a "khaata bahi" (ledger book)
  → Each entry: date, items, amount
  → Running balance accumulates

End of month:
  → Shopkeeper tallies the total
  → Customer pays in cash (partial or full)
  → Balance carried forward if partial

Trust model:
  → Only known customers get khata (not walk-ins)
  → Credit limit is implicit (based on relationship)
  → Settlement is verbal, not contractual
  → No interest charged (it's a convenience, not a loan)
```

### 1.2 Digital Khata (What We're Building)

```
Customer orders on WhatsApp via R1:
  → "I want 2kg jeera rice and 1kg toor dal"
  → R1: "Order total: ₹786. Pay via UPI or Khata?"
  → Customer: "Khata"
  → R1 checks: Does this customer have an active khata?
    → If yes: Is the order amount within the credit limit?
      → If yes: Order placed, khata balance += ₹786
      → If no: "Your khata credit limit is ₹5,000. You currently owe ₹4,800.
                This order would exceed your limit. Please settle some of your balance
                or pay via UPI."
    → If no: "You don't have a khata with us yet. Would you like to request one?
              The shop owner will review and approve it."

Monthly billing cycle:
  → 1st of every month: R1 sends WhatsApp message to all khata holders:
    "📊 Your khata summary for October 2026:
     Total purchases: ₹12,450
     Previous balance: ₹2,000
     Payments made: ₹5,000
     Current outstanding: ₹9,450
     Credit limit: ₹15,000
     Available credit: ₹5,550
     Pay now: [UPI Link]"
  → Customer can pay partial or full via UPI
  → Each payment reduces the balance (CustomerLedgerEntry type="payment")

Dashboard:
  → "Khata Holders" tab showing all customers with active khata
  → Total borrowings (month-to-date)
  → Total outstanding (across all customers)
  → Bills generated (monthly)
  → Payment history
  → Credit limit utilization
  → Overdue customers (balance > 0 + no payment in 30 days)
  → Analytics: average outstanding, collection rate, top khata holders
```

### 1.3 Key Design Decisions

1. **Khata is per-customer, per-shop** — each Customer has one khata with one shop (tenant). The existing `Customer.khaataBalance` + `Customer.creditLimit` fields are the authoritative state.

2. **Credit limit is set by the shop owner** — the owner approves the khata request and sets a credit limit (₹0 = unlimited, but for online khata, we enforce a minimum of ₹500 + a maximum of ₹50,000 to prevent abuse).

3. **No interest** — khata is a convenience, not a loan. No interest is charged. This is the cultural norm in India.

4. **Monthly billing cycle** — the 1st of every month, R1 sends a WhatsApp bill to all khata holders. The bill is a summary (not an itemized invoice — that's available on the dashboard).

5. **Khata is only for retail (kirana)** — gated by `businessType === "retail"`. Other verticals don't get it.

6. **Online khata uses the same CustomerLedgerEntry** — the existing audit trail. Each online order creates a `type="sale"` entry with `referenceType="MarketplaceOrder"` (instead of `OrderEvent` for POS sales).

7. **MarketplaceOrder.paymentMethod** gets a new value: `"khata"`. The checkout flow checks credit limit before allowing the order.

8. **R1 integrates khata into the order flow** — when the customer picks a payment method, "Khata" is offered if the customer has an active khata + the order is within their credit limit.

---

## 2. Current State Assessment

### 2.1 What EXISTS (POS-only khata)

| Component | Status | Quality |
|---|---|---|
| `Customer.khaataBalance` + `Customer.creditLimit` | ✅ Exists | Well-designed — positive = customer owes |
| `CustomerLedgerEntry` model | ✅ Exists | Balance-snapshot ledger with audit trail |
| `kirana-customer-ledger.ts` service | ✅ Exists | logCustomerLedgerEntry, getCustomerLedger, getCustomersWithDues, settleDue, checkCreditLimit, deleteCustomer — all functional |
| `kirana-inventory.ts:recordKiranaSale` | ✅ Exists | Handles `paymentMode="khaata"` — writes ledger entries, checks credit limit |
| `kirana-cart.ts:checkoutCart` | ✅ Exists | Accepts `paymentMode="khaata"` — forwards to recordKiranaSale |
| `kirana-tab.tsx` dashboard UI | ✅ Exists | Full khaata UI: customer cards with balance, ledger tab, settle due form, credit display |
| API routes: GET ledger, POST settle | ✅ Exists | `/api/v1/kirana/customer-ledger` + `/api/v1/kirana/customer-ledger/settle` |
| `kirana-ai-tools.ts` | ✅ Exists | `tool_get_customer` returns khaataBalance, `tool_get_customer_dues` returns available credit, `tool_confirm_order` accepts paymentMode="khaata" |
| `industry-prompts.ts` | ✅ Exists | Kirana system prompt includes khaata scope + guardrails |

### 2.2 What's BROKEN / MISSING (Online khata gaps)

| Issue | Root Cause | Impact |
|---|---|---|
| **MarketplaceOrder doesn't support "khata"** | `paymentMethod` enum is `upi|card|netbanking|cod|wallet` — no "khata" | Online orders can't be placed on credit |
| **Checkout service doesn't check credit limit** | `initiateCheckout` in `checkout-service.ts` only handles UPI/card/COD/wallet — no khata branch | A customer could order on khata without the shop owner's approval |
| **R1 order flow doesn't offer "Khata"** | The `askForPaymentMethod` in `order-rule.ts` only offers UPI + COD — no Khata button | WhatsApp customers can't choose credit |
| **No khata request/approval flow** | There's no way for a customer to request a khata + no owner approval UI | Only POS-created customers have khaataBalance; online customers can't get one |
| **No monthly billing cycle** | No cron job sends monthly khata summaries | Customers don't get reminded to pay |
| **No khata dashboard for online** | The kirana-tab.tsx UI shows POS khaata — no ASSET/online khata view | Owner can't see online khata holders separately |
| **No "khaata" segment** | Customer.segment doesn't include "khaata" — high-balance customers aren't auto-bucketed | Can't target khata holders for reminders/campaigns |
| **No tenant-level khaata toggle** | No `khaataEnabled` flag on Tenant | Feature is implicitly always-on for all retail tenants (some may not want it) |
| **UniversalInvoice checkout doesn't write ledger** | `kirana-checkout.ts` accepts `paymentMethod="khaata"` but doesn't write CustomerLedgerEntry | Ledger integrity broken if invoice path is used |
| **No index on khaataBalance** | `getCustomersWithDues` does a full table scan | Performance issue on large tenants |
| **No idempotency on CustomerLedgerEntry** | Manual `logCustomerLedgerEntry` calls have no dedup key | Duplicate entries possible on retries |
| **No khata analytics** | No dedicated analytics for khata metrics (collection rate, average outstanding, aging) | Owner can't track khata performance |
| **No payment reminder via WhatsApp** | No cron sends "Your khata balance is ₹X. Pay now: [UPI link]" | Customers forget to pay |

---

## 3. Feature Specification

### 3.1 Khata Request + Approval Flow (NEW)

**Customer initiates:**
```
Customer: "I want to start a khata with you"
R1: "Great! I'll send a request to {businessName}. They'll review and approve it.
     You'll get a WhatsApp message once your khata is active.
     What credit limit would you like? (e.g. ₹5,000 per month)"
Customer: "₹5,000"
R1: "Request sent! {businessName} will review it shortly."
     [Creates KhataRequest row with status="pending"]
```

**Owner approves:**
```
Owner dashboard → Khata tab → Pending Requests
  → Sees: Customer name, phone, requested credit limit
  → Clicks "Approve" → sets credit limit (can adjust from requested)
  → Customer gets WhatsApp: "✅ Your khata with {businessName} is approved!
     Credit limit: ₹5,000/month. You can now order groceries on khata."
     [KhataRequest status="approved", Customer.creditLimit set, Customer.segment="khaata"]
```

**Owner rejects:**
```
Owner dashboard → Khata tab → Pending Requests
  → Clicks "Reject" → optional reason
  → Customer gets WhatsApp: "Your khata request with {businessName} was not approved.
     You can still order via UPI or Cash on Delivery."
     [KhataRequest status="rejected"]
```

### 3.2 Khata Payment in Online Orders (NEW)

**R1 order flow integration:**
```
Customer: "I want 2kg jeera rice and 1kg toor dal"
R1: [builds cart, computes totals]
R1: "Order total: ₹786. How would you like to pay?"
    [Buttons: UPI, Cash on Delivery, Khata]
Customer: [taps "Khata"]
R1: [checks if customer has active khata]
  → If no khata: "You don't have a khata with us. Would you like to request one?
                  Reply 'khata request' to start the process."
  → If khata active: [checks credit limit]
    → If within limit: "✅ Order placed on khata! Order #ORD-2026-0042
                        Your khata balance: ₹4,786 (limit: ₹5,000)
                        The shop has been notified."
                        [MarketplaceOrder.paymentMethod="khata", CustomerLedgerEntry type="sale"]
    → If over limit: "Your khata credit limit is ₹5,000. You currently owe ₹4,800.
                      This order (₹786) would exceed your limit (total: ₹5,586).
                      Please settle some of your balance or pay via UPI."
```

### 3.3 Monthly Billing Cycle (NEW)

**1st of every month at 9 AM IST:**
```
For each customer with khaataBalance > 0:
  → Generate a KhataBill (monthly summary):
    - Billing period: 1st to last day of previous month
    - Opening balance: khaataBalance at start of month
    - Total purchases: sum of type="sale" entries
    - Total payments: sum of type="payment" entries
    - Closing balance: current khaataBalance
    - Credit limit: Customer.creditLimit
    - Available credit: creditLimit - khaataBalance

  → Send WhatsApp bill:
    "📊 Your {businessName} khata bill for October 2026:

     Opening balance: ₹2,000
     Purchases this month: ₹12,450
     Payments this month: ₹5,000
     ─────────────────────
     Current outstanding: ₹9,450
     Credit limit: ₹15,000
     Available credit: ₹5,550

     Pay now: [UPI Link for ₹9,450]
     Or pay partial: Reply with the amount (e.g. '5000')

     Thank you for shopping with us! 🙏"

  → Create KhataBill row (stored in DB for audit + dashboard display)
```

### 3.4 Payment Reminders (NEW)

**7 days after bill sent (if balance > 0):**
```
R1: "🔔 Friendly reminder: your khata balance with {businessName} is ₹9,450.
     Pay now: [UPI Link]
     Or visit the store to settle in person."
```

**15 days after bill sent (if balance > 0):**
```
R1: "⚠️ Your khata balance is ₹9,450 (15 days overdue).
     Please pay at your earliest convenience.
     Pay now: [UPI Link]"
```

**30 days after bill sent (if balance > 0):**
```
R1: "🔴 Your khata balance of ₹9,450 is now 30 days overdue.
     Your khata may be suspended if not settled soon.
     Pay now: [UPI Link]
     Or reply 'talk to owner' to discuss."
```

### 3.5 Settlement Flow (ENHANCE EXISTING)

**Via WhatsApp:**
```
Customer: "I want to pay ₹5,000 on my khata"
R1: "Thanks! Sending you a UPI link for ₹5,000."
    [Generates UPI link for ₹5,000]
    "Pay now: [UPI Link]
     Once you pay, I'll update your khata balance."
Customer: [pays via UPI]
R1: [webhook confirms payment] "✅ Payment received! ₹5,000
     Your new khata balance: ₹4,450
     Available credit: ₹10,550"
     [CustomerLedgerEntry type="payment", amount=-5000]
```

**Via Dashboard:**
```
Owner dashboard → Khata Holders → Customer detail
  → "Settle Due" form
  → Enters amount + payment method (cash/UPI/card)
  → Clicks "Settle"
  → CustomerLedgerEntry type="due_adjustment", Customer.khaataBalance decremented
```

### 3.6 Dashboard — Khata Holders View (NEW + ENHANCE EXISTING)

**Khata tab in the kirana dashboard:**

Sub-tabs:
1. **Overview** — summary cards: Total outstanding (all customers), Total credit extended, Collection rate (this month), Overdue count, Active khata holders count
2. **Khata Holders** — list of all customers with khaataBalance > 0 OR creditLimit > 0. Columns: Name, Phone, Balance, Credit Limit, Utilization %, Last Payment, Status (active/overdue/suspended)
3. **Pending Requests** — customers who requested khata (status="pending"). Columns: Name, Phone, Requested Limit, Date, Approve/Reject buttons
4. **Bills** — monthly bills generated. Columns: Customer, Period, Opening, Purchases, Payments, Closing, Status (sent/paid/partial/overdue)
5. **Analytics** — charts: Outstanding over time, Collection rate trend, Top khata holders, Aging buckets (0-7d, 8-15d, 16-30d, 30+d)

### 3.7 Analytics (NEW)

Metrics computed by the khata analytics service:
- **Total Outstanding** — sum of all khaataBalance > 0
- **Total Credit Extended** — sum of all creditLimit
- **Credit Utilization** — total outstanding / total credit extended
- **Collection Rate** — (total payments this month) / (total outstanding at start of month + total purchases this month)
- **Average Outstanding per Customer** — mean khaataBalance across active khata holders
- **Overdue Count** — customers with khaataBalance > 0 + no payment in 30 days
- **Aging Buckets** — outstanding amounts grouped by days since last payment (0-7, 8-15, 16-30, 30+)
- **Top Khata Holders** — top 10 customers by khaataBalance
- **Monthly Trend** — outstanding at end of each month for the last 12 months
- **Khata Adoption Rate** — (customers with active khata) / (total customers)

---

## 4. Data Model Changes

### 4.1 New Models

```prisma
model KhataRequest {
  id              String   @id @default(cuid())
  tenantId        String
  customerId      String  // FK to Customer
  customerPhone   String
  customerName    String
  requestedLimit  Float   // what the customer asked for
  approvedLimit   Float?  // what the owner set (may differ)
  status          String   @default("pending") // pending|approved|rejected|suspended
  rejectionReason String?
  approvedBy      String?  // userId of the approver
  approvedAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customer  Customer @relation(fields: [customerId], references: [id], onDelete: Cascade)

  @@index([tenantId, status])
  @@index([customerId])
}

model KhataBill {
  id              String   @id @default(cuid())
  tenantId        String
  customerId      String
  customerPhone   String
  customerName    String
  billNumber      String   // "KHATA-2026-10-NNNN"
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

### 4.2 Extended Models

- **MarketplaceOrder** — add `paymentMethod: "khata"` as a valid value (schema-level: just add "khata" to the comment's enum list; no structural change since it's a String)
- **Customer** — add `khaataStatus String @default("none") // none|active|suspended|overdue` + `khaataActivatedAt DateTime?` + `khaataSuspendedAt DateTime?` + `khaataSuspendedReason String?`
- **Tenant** — add `khaataEnabled Boolean @default(false)` (gates the feature per tenant)
- **CustomerLedgerEntry** — add `referenceType: "MarketplaceOrder"` as a valid value (for online khata purchases) + add `idempotencyKey String? @unique` (prevent duplicate entries)

### 4.3 Schema Index

- **Customer** — add `@@index([tenantId, khaataBalance])` for the "customers with dues" query
- **Customer** — add `@@index([tenantId, khaataStatus])` for filtering active/suspended/overdue

---

## 5. Integration Points

### 5.1 R1 Receptionist Order Flow (Phase 3 order-rule.ts)
- `askForPaymentMethod` adds "Khata" button if the customer has an active khata
- `processKhataPayment` — new function: checks credit limit → creates MarketplaceOrder with `paymentMethod="khata"` → writes CustomerLedgerEntry
- If no khata → offers to create one (KhataRequest flow)

### 5.2 Checkout Service (checkout-service.ts)
- `initiateCheckout` — new `paymentMethod: "khata"` branch: skips Razorpay/COD, directly creates the order, writes the ledger entry, checks credit limit

### 5.3 Monthly Billing Cron (NEW)
- `sendMonthlyKhataBills()` — runs on the 1st of every month at 9 AM IST
- For each customer with khaataBalance > 0: generate KhataBill + send WhatsApp bill

### 5.4 Payment Reminder Cron (NEW)
- `sendKhataPaymentReminders()` — runs daily at 10 AM IST
- 7-day reminder, 15-day reminder, 30-day warning

### 5.5 Dashboard (kirana-tab.tsx)
- Add "Khata" sub-tab with 5 sub-sections (Overview, Holders, Requests, Bills, Analytics)
- Fetch from new API routes: `/api/v1/kirana/khata/*`

### 5.6 WhatsApp Service
- Monthly bill sending via `sendMessage` (with UPI link)
- Payment reminder sending via `sendMessage`
- Khata approval notification via `sendMessage`

### 5.7 Customer Segment Engine
- Add "khaata" as a valid segment
- Auto-assign when `khaataStatus = "active"`

---

## 6. API Routes (NEW)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/kirana/khata/request` | Customer requests a khata (from WhatsApp via R1 or storefront) |
| GET | `/api/v1/kirana/khata/requests` | Owner lists pending khata requests |
| POST | `/api/v1/kirana/khata/requests/[id]/approve` | Owner approves + sets credit limit |
| POST | `/api/v1/kirana/khata/requests/[id]/reject` | Owner rejects with optional reason |
| GET | `/api/v1/kirana/khata/holders` | List all khata holders with balances + limits |
| GET | `/api/v1/kirana/khata/holders/[id]` | Khata holder detail: balance, ledger, bills, credit limit |
| PATCH | `/api/v1/kirana/khata/holders/[id]/credit-limit` | Update credit limit |
| POST | `/api/v1/kirana/khata/holders/[id]/suspend` | Suspend khata (no more credit purchases) |
| POST | `/api/v1/kirana/khata/holders/[id]/reactivate` | Reactivate suspended khata |
| GET | `/api/v1/kirana/khata/bills` | List monthly bills (with filters: period, status, customer) |
| GET | `/api/v1/kirana/khata/bills/[id]` | Bill detail (itemized purchases + payments for the period) |
| GET | `/api/v1/kirana/khata/analytics` | Khata analytics (outstanding, collection rate, aging, top holders) |
| POST | `/api/v1/kirana/khata/settle` | Settle khata balance (same as existing settle but with khata-specific metadata) |

---

## 7. Implementation Phases

### Phase 1 — Foundation (Data Models + Khata Request/Approval)
- Add KhataRequest + KhataBill models to schema
- Extend Customer (khaataStatus, khaataActivatedAt, etc.) + Tenant (khaataEnabled)
- Add `paymentMethod: "khata"` to MarketplaceOrder
- Build khata-request-service.ts (request, approve, reject, suspend, reactivate)
- API routes: POST request, GET requests, POST approve, POST reject
- Dashboard: Pending Requests sub-tab
- Tests: ~40 assertions

### Phase 2 — Online Khata Payment (Checkout + R1 Integration)
- Add "khata" branch to `initiateCheckout` in checkout-service.ts
- Add `processKhataPayment` to order-rule.ts (R1 WhatsApp flow)
- Add "Khata" button to `askForPaymentMethod` (conditional on khaataStatus="active")
- Credit limit check before order placement
- Write CustomerLedgerEntry for online khata orders (referenceType="MarketplaceOrder")
- API routes: GET holders, GET holder detail, PATCH credit-limit, POST suspend, POST reactivate
- Dashboard: Khata Holders sub-tab
- Tests: ~45 assertions

### Phase 3 — Monthly Billing + Payment Reminders
- Build khata-billing-service.ts (generateMonthlyBill, sendMonthlyKhataBills)
- Build khata-reminder-service.ts (sendKhataPaymentReminders — 7d/15d/30d)
- Cron jobs: monthly billing (1st of month 9 AM IST), daily reminders (10 AM IST)
- KhataBill generation + WhatsApp sending
- UPI payment link in the bill (for full or partial settlement)
- API routes: GET bills, GET bill detail
- Dashboard: Bills sub-tab
- Tests: ~35 assertions

### Phase 4 — Analytics + Dashboard Polish + Segment
- Build khata-analytics-service.ts (totalOutstanding, collectionRate, aging, topHolders, monthly trend)
- Dashboard: Overview sub-tab (summary cards) + Analytics sub-tab (charts)
- Add "khaata" segment to segmentation-engine.ts
- API route: GET analytics
- R1 integration: "I want to pay my khata" → settlement flow via WhatsApp
- Tests: ~30 assertions

**Total: 4 phases, ~150 test assertions, ~3,500 LOC estimated.**

---

## 8. Critical — Do Not

1. **Do NOT charge interest on khata.** This is a cultural norm in India — khata is a convenience, not a loan. Charging interest would destroy the relationship.
2. **Do NOT allow khata for non-retail verticals.** Gate on `businessType === "retail"`.
3. **Do NOT allow khata without owner approval.** Every khata must be explicitly approved by the shop owner (KhataRequest → approve flow).
4. **Do NOT allow khata orders beyond the credit limit.** Always check `khaataBalance + orderTotal <= creditLimit` before placing an order.
5. **Do NOT auto-suspend khata without warning.** The 30-day reminder warns "may be suspended" — actual suspension requires owner action.
6. **Do NOT send bills more than once per month.** The monthly billing cycle is the 1st of every month — no mid-month bills.
7. **Do NOT expose another customer's khata balance.** This is a privacy guardrail already in `industry-prompts.ts`.
8. **Do NOT use CustomerLedgerEntry for non-khata transactions.** The ledger is the khata audit trail — don't pollute it with loyalty points or wallet transactions.

---

## 9. Success Metrics

| Metric | Target (3 months) | Benchmark |
|---|---|---|
| Khata adoption rate | 20% of active customers have khata | India kirana average: 30-40% |
| Monthly outstanding | ₹50,000 average per tenant | India kirana average: ₹30,000-80,000 |
| Collection rate | 80% within 15 days | India kirana average: 70-85% |
| Overdue rate | < 10% of khata holders | India kirana average: 15-20% |
| R1 khata orders | 15% of online orders use khata | — |
| Customer satisfaction (CSAT) | 4.5/5 for khata experience | — |

---

**END OF KHATA SYSTEM PRD**
