# Khata System — Phase 1A Implementation Prompt
## Data Models + Khata Request/Approval + Dashboard Pending Requests

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md` — read sections 2, 3.1, 4, 6 before starting.
> **Estimated effort:** 2-3 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** Add the KhataRequest + KhataBill Prisma models, extend Customer (khaataStatus) + Tenant (khaataEnabled), add `paymentMethod: "khata"` to MarketplaceOrder, build the khata-request-service.ts (request/approve/reject/suspend/reactivate), create API routes, and add a "Pending Requests" sub-tab to the kirana dashboard.

---

## MISSION

Today, khata in MindStack AI is POS-only — the shopkeeper manually enters sales at the counter. The ASSET online marketplace doesn't support khata at all. Before we can let customers order groceries on credit via WhatsApp, we need:
1. The data models (KhataRequest, KhataBill)
2. The khata request/approval flow (customer requests → owner approves/rejects)
3. The tenant-level enable/disable flag (khaataEnabled on Tenant)
4. The customer-level khata status tracking (khaataStatus on Customer)
5. The dashboard UI for pending requests

---

## STEP 1 — Prisma Schema Changes

Add KhataRequest + KhataBill models. Extend Customer + Tenant + CustomerLedgerEntry.

### 1.1 KhataRequest model (after CustomerLedgerEntry ~line 5774)
```prisma
model KhataRequest {
  id              String   @id @default(cuid())
  tenantId        String
  customerId      String
  customerPhone   String
  customerName    String
  requestedLimit  Float
  approvedLimit   Float?
  status          String   @default("pending") // pending|approved|rejected|suspended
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

### 1.2 KhataBill model (after KhataRequest)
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

### 1.3 Extend Customer model (after khaataBalance/creditLimit fields ~line 5985)
```prisma
  khaataStatus        String   @default("none") // none|active|suspended|overdue
  khaataActivatedAt   DateTime?
  khaataSuspendedAt   DateTime?
  khaataSuspendedReason String?
  // Relations
  khataRequests       KhataRequest[]
  khataBills          KhataBill[]
```

### 1.4 Extend Tenant model (after ownerPhone ~line 26)
```prisma
  khaataEnabled       Boolean  @default(false) // gates the khata feature for this tenant
```

### 1.5 Add relations to Tenant model
```prisma
  khataRequests       KhataRequest[]
  khataBills          KhataBill[]
```

### 1.6 Extend CustomerLedgerEntry (add idempotencyKey)
```prisma
  idempotencyKey      String?  @unique // prevent duplicate entries
```

### 1.7 Add index on Customer.khaataBalance
```prisma
  @@index([tenantId, khaataBalance])
  @@index([tenantId, khaataStatus])
```

Run `bun run db:push`.

---

## STEP 2 — Build the Khata Request Service

Create `src/lib/kirana/khata-request-service.ts`:

Functions:
- `requestKhata({ tenantId, customerId, customerPhone, customerName, requestedLimit })` → creates KhataRequest (status="pending"). Checks: tenant.khaataEnabled, no existing active/pending request for this customer.
- `approveKhataRequest({ tenantId, requestId, approvedLimit, approvedBy })` → updates KhataRequest (status="approved", approvedLimit), updates Customer (creditLimit=approvedLimit, khaataStatus="active", khaataActivatedAt=now), sends WhatsApp notification.
- `rejectKhataRequest({ tenantId, requestId, rejectionReason })` → updates KhataRequest (status="rejected"), sends WhatsApp notification.
- `suspendKhata({ tenantId, customerId, reason })` → updates Customer (khaataStatus="suspended", khaataSuspendedAt, khaataSuspendedReason).
- `reactivateKhata({ tenantId, customerId })` → updates Customer (khaataStatus="active", clears suspended fields).
- `listPendingRequests({ tenantId })` → returns all KhataRequest rows with status="pending".
- `getKhataStatus({ tenantId, customerId })` → returns { status, khaataBalance, creditLimit, availableCredit }.

---

## STEP 3 — API Routes

Create under `src/app/api/v1/kirana/khata/`:
- `POST /request` — customer requests khata (body: customerId, customerPhone, customerName, requestedLimit)
- `GET /requests` — owner lists pending requests
- `POST /requests/[id]/approve` — owner approves (body: approvedLimit)
- `POST /requests/[id]/reject` — owner rejects (body: rejectionReason)
- `GET /status` — customer/owner checks khata status (query: customerId)

All routes use `getAuthContext` for tenant auth.

---

## STEP 4 — Dashboard: Pending Requests Sub-tab

Add a "Pending Requests" section to the kirana-tab.tsx:
- Fetch from `GET /api/v1/kirana/khata/requests`
- Display: customer name, phone, requested limit, date
- Approve button (opens credit limit input) + Reject button (opens reason input)
- On approve: PATCH credit limit + POST approve
- On reject: POST reject with reason

---

## STEP 5 — Tests

Create `tests/khata-phase-1a.test.ts`:
- KhataRequest model accessible via Prisma
- KhataBill model accessible via Prisma
- Tenant.khaataEnabled field exists + defaults to false
- Customer.khaataStatus field exists + defaults to "none"
- requestKhata creates a pending request
- approveKhataRequest updates Customer creditLimit + khaataStatus="active"
- rejectKhataRequest updates request status="rejected"
- suspendKhata updates Customer.khaataStatus="suspended"
- reactivateKhata updates Customer.khaataStatus="active"
- requestKhata throws if tenant.khaataEnabled is false
- requestKhata throws if customer already has an active/pending request
- API route files exist
- Dashboard component file exists (or kirana-tab.tsx contains khata references)

Total: ~15 scenarios, ~40 assertions.

---

## CRITICAL — Do Not
1. Do NOT allow khata for non-retail tenants. Gate on `businessType === "retail"`.
2. Do NOT allow khata requests if `tenant.khaataEnabled` is false.
3. Do NOT create duplicate KhataRequest rows — check for existing pending/approved requests first.
4. Do NOT set creditLimit to 0 on approval — enforce a minimum of ₹500.
5. Do NOT break existing kirana-customer-ledger.ts or kirana-tab.tsx functionality.

---

## NEXT PHASE HANDOFF

Phase 1B (Online Khata Payment) depends on:
- KhataRequest model + approval flow (Phase 1A)
- Customer.khaataStatus field (Phase 1A)
- Tenant.khaataEnabled flag (Phase 1A)
- MarketplaceOrder accepting paymentMethod="khata" (Phase 1A schema change)

Phase 1B will:
1. Add "khata" branch to `initiateCheckout` in checkout-service.ts
2. Add `processKhataPayment` to order-rule.ts (R1 WhatsApp flow)
3. Add "Khata" button to `askForPaymentMethod`
4. Credit limit check before order placement
5. Write CustomerLedgerEntry for online khata orders

---

**END OF PHASE 1A PROMPT**
