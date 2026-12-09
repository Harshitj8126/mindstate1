# ASSET Ordering Flow — Phase 1C Implementation Prompt
## Order Lifecycle + Merchant APIs + Admin Marketplace Orders + Invoice Auto-Generation

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 4.5, 4.13, 4.14 before starting.
> **Previous phase:** Phase 1B (cart + checkout + Razorpay + COD OTP + webhooks). Read Phase 1B's worklog entry first.
> **Estimated effort:** 2-3 weeks, ~2,000 LOC, ~60 test assertions.
> **Goal:** Complete the order management layer — merchant APIs (accept/reject/pack/dispatch), admin marketplace-orders dashboard + list + detail, UniversalInvoice auto-generation on payment capture, notification service, and cron jobs.

---

## MISSION

After Phase 1B, a consumer can place an order and pay via Razorpay or COD. The `MarketplaceOrder` exists with a 3-track state machine. But:
- The merchant can only list orders (no accept/reject/pack/dispatch APIs)
- There's no admin dashboard to see all orders across all tenants
- No GST-compliant invoice is auto-generated when payment is captured
- No notifications are sent to the merchant or consumer
- No cron job auto-rejects timed-out orders

This phase builds the order management layer: order service with all state transitions, invoice auto-generation, merchant order management APIs, admin marketplace-orders dashboard + list + detail UI, notification service, and cron jobs. After this phase, the end-to-end flow works: consumer places order → pays → merchant notified → merchant accepts → packs → dispatches → order completed.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §4.5** — Order Lifecycle (3-track state machine, appendStatusHistory)
2. **PRD §4.13** — Admin Panel Marketplace Orders (dashboard cards, orders table, order detail, settlements)
3. **PRD §4.14** — Consumer Mobile App APIs + Merchant endpoints
4. **PRD §7** — State Machines (order state machine ASCII diagram)
5. **PRD Appendix B** — GST Place of Supply Rules per Vertical (basic version — full engine is Phase 4)
6. **`/home/z/my-project/prisma/schema.prisma`** — existing UniversalInvoice + UniversalInvoiceItem + UniversalInvoiceTax models (~line 1370)
7. **`/home/z/my-project/src/lib/admin/rbac-service.ts`** — admin RBAC (add "marketplace_orders" section)
8. **`/home/z/my-project/src/app/admin/layout.tsx`** — admin sidebar (add "Marketplace Orders" entry)
9. **Phase 1B artifacts:** `src/lib/cart-service.ts`, `src/lib/payment-service.ts`, `src/lib/checkout-service.ts`, `MarketplaceOrder` model, `OrderStatusHistory` model
10. **`/home/z/my-project/src/lib/admin/audit-log-service.ts`** — admin audit logging
11. **`/home/z/my-project/src/components/dashboard/tabs/asset-tab.tsx`** — existing ASSET tab (add "Orders" sub-tab)

---

## PREREQUISITES

- Phase 1A complete (RefundPolicy, listing extensions, grievance officer)
- Phase 1B complete (MarketplaceOrder, cart, checkout, payment, webhooks)
- Dev server running on port 3000
- All 22 existing admin tests + Phase 1A/1B tests pass

```bash
cd /home/z/my-project
bun run lint
bun run db:push
bun tests/cart-service.test.ts && bun tests/payment-service.test.ts && bun tests/cod-otp-service.test.ts
```

---

## STEP 1 — Order Service

**New file:** `src/lib/order-service.ts`

### Functions:

```typescript
// Get order with all relations (tenant, storefront, consumer, cart, status history, webhooks)
export async function getOrder(tenantId: string, orderId: string): Promise<MarketplaceOrder | null>

// Get order for consumer (consumer-scoped — can only see their own orders)
export async function getOrderForConsumer(consumerId: string, orderId: string): Promise<MarketplaceOrder | null>

// List orders for a tenant (merchant view)
export async function listOrders(tenantId: string, filters: {
  orderState?: string
  paymentStatus?: string
  fulfillmentStatus?: string
  dateFrom?: Date
  dateTo?: Date
  search?: string // order number or consumer phone
}, pagination: { limit: number; offset: number }): Promise<{ rows: MarketplaceOrder[]; total: number }>

// List orders for a consumer
export async function listOrdersForConsumer(consumerId: string, filters: {
  status?: string // active (not completed/cancelled) | completed | cancelled
}, pagination: { limit: number; offset: number }): Promise<{ rows: MarketplaceOrder[]; total: number }>

// List ALL orders (admin view — across all tenants)
export async function listAllOrders(filters: {
  tenantId?: string
  orderState?: string
  paymentStatus?: string
  fulfillmentStatus?: string
  dateFrom?: Date
  dateTo?: Date
  search?: string
}, pagination: { limit: number; offset: number }): Promise<{ rows: MarketplaceOrder[]; total: number }>

// Merchant accepts the order → orderState=accepted, trigger fulfilment prep
export async function acceptOrder(tenantId: string, orderId: string, actorUserId: string): Promise<void>

// Merchant rejects the order → orderState=cancelled_by_merchant, auto-refund (Phase 2 implements full refund)
export async function rejectOrder(tenantId: string, orderId: string, reason: string, actorUserId: string): Promise<void>

// Merchant packs the order → orderState=packed, fulfillmentStatus=ready
export async function packOrder(tenantId: string, orderId: string, actorUserId: string): Promise<void>

// Merchant dispatches the order → mark ready for pickup (Phase 2 adds Porter auto-trigger)
export async function dispatchOrder(tenantId: string, orderId: string, actorUserId: string): Promise<void>

// Consumer cancels the order (before merchant acceptance = full refund; after = refund minus fee, Phase 2)
export async function cancelOrderByConsumer(consumerId: string, orderId: string, reason: string): Promise<void>

// System cancels the order (payment failed, timeout)
export async function cancelOrderBySystem(orderId: string, reason: string): Promise<void>

// Admin force cancels an order
export async function forceCancelOrder(adminUserId: string, orderId: string, reason: string): Promise<void>

// Append to OrderStatusHistory (append-only — never update or delete)
export async function appendStatusHistory(params: {
  orderId: string
  track: "order" | "payment" | "fulfillment"
  fromStatus?: string
  toStatus: string
  reason?: string
  actorType: "system" | "consumer" | "merchant" | "admin" | "rider" | "webhook"
  actorId?: string
  metadata?: any
}): Promise<void>

// Auto-reject orders not accepted within timeout (cron job)
// Perishables (food, medicine): 5 min. Non-perishables: 30 min.
export async function autoRejectIfTimedOut(): Promise<{ rejected: number }>

// Release stock for orders with paymentStatus=failed older than 15 min (cron job)
export async function releaseStockForFailedOrders(): Promise<{ released: number }>

// Poll Razorpay API for orders with paymentStatus=pending older than 30 min (webhook fallback)
export async function pollRazorpayForPendingPayments(): Promise<{ updated: number }>
```

### State transition rules:

| Current state | Event | New state | Actor |
|---|---|---|---|
| placed | merchant accepts | accepted | merchant |
| placed | merchant rejects | cancelled_by_merchant | merchant |
| placed | consumer cancels | cancelled_by_customer | consumer |
| placed | system timeout (5/30 min) | cancelled_by_system | system |
| placed | payment failed | cancelled_by_system | system/webhook |
| accepted | merchant packs | packed | merchant |
| packed | merchant dispatches | ready_for_pickup | merchant |
| ready_for_pickup | rider picks up (Phase 2) | out_for_delivery | rider |
| out_for_delivery | rider delivers (Phase 2) | delivered | rider |
| delivered | 24h pass | completed | system |
| any (before delivery) | admin force cancel | cancelled_by_system | admin |

---

## STEP 2 — Invoice Auto-Generation Service

**New file:** `src/lib/order-invoice-service.ts`

### Functions:

```typescript
// Auto-generate UniversalInvoice when payment is captured
export async function generateInvoiceForOrder(orderId: string): Promise<UniversalInvoice>

// Get invoice linked to an order
export async function getInvoiceForOrder(orderId: string): Promise<UniversalInvoice | null>

// Generate invoice PDF (stub — Phase 4 adds full PDF generation)
export async function generateInvoicePdf(invoiceId: string): Promise<{ pdfUrl: string }>
```

### generateInvoiceForOrder logic:

1. Fetch MarketplaceOrder with items snapshot, customer snapshot, tenant
2. Determine place of supply (basic — Phase 4 adds full per-vertical engine):
   - If `tenant.state == customer.state` → intra-state (CGST + SGST)
   - Else → inter-state (IGST)
3. Generate invoice number: `INV/2026-27/0001` (sequential per tenant per FY — Apr 1 to Mar 31)
4. Create `UniversalInvoice`:
   - kind = "invoice"
   - customerName, customerPhone, customerEmail, customerAddress (from snapshot)
   - customerGstin (if B2B)
   - customerState (for place of supply)
   - placeOfSupply = customer state
   - isIntraState = (tenant.state == customer.state)
   - subtotalProducts = sum of item lineTotals
   - totalTaxable = subtotalProducts - discountAmount
   - cgstAmount + sgstAmount (if intra-state) OR igstAmount (if inter-state)
   - grandTotal = totalTaxable + taxAmount + roundOff
   - paidAmount = grandTotal (payment captured)
   - paymentMethod = order.paymentMethod
   - status = "paid"
   - paymentStatus = "paid"
   - templateName = "marketplace_order" (or per vertical)
   - createdBy = "ai_whatsapp" | "ai_instagram" | "ai_website" | "asset_app" | "owner"
5. Create `UniversalInvoiceItem` for each order line item:
   - itemType = "product"
   - referenceId = listingId
   - referenceType = "AssetListing"
   - name = item title
   - hsnOrSac = item hsn
   - quantity = item quantity
   - unit = item unitOfMeasure
   - unitPrice = item unitPrice
   - discountPct + discountAmount (if any)
   - gstRate = item gstRate
6. Create `UniversalInvoiceTax` for each GST line (per gstRate):
   - gstRate, taxableAmount, cgstAmount/sgstAmount or igstAmount
7. Link to MarketplaceOrder.invoiceId
8. Return the created invoice

---

## STEP 3 — Merchant Order API Routes

**New files under `src/app/api/v1/orders/`:**

```
GET    /                              — list (extend Phase 1B basic list with filters)
GET    /:id                          — detail (extend Phase 1B)
POST   /:id/accept                   — accept order (owner/admin only)
POST   /:id/reject                   — reject order (body: { reason }, owner/admin only)
POST   /:id/pack                     — mark as packed (owner/admin only)
POST   /:id/dispatch                — mark ready for pickup (owner/admin only)
POST   /:id/cancel                   — merchant-initiated cancel (body: { reason }, owner/admin only)
```

All require tenant auth (`getAuthContext`) + role check (owner or admin only — not viewer).

---

## STEP 4 — Admin Marketplace Orders API Routes

**New files under `src/app/api/v1/admin/marketplace-orders/`:**

```
GET    /                              — list all orders (all tenants) with filters
GET    /:id                          — order detail (all relations)
POST   /:id/force-cancel             — admin force cancel (body: { reason })
POST   /:id/force-refund             — admin force refund (stub — Phase 2 implements)
POST   /:id/mark-settled             — admin manual settlement (stub — Phase 2 implements)
GET    /dashboard                    — dashboard stats
```

All require admin auth (`getAdminAuthContext`) + `assertCanAccess("marketplace_orders", "read" | "write")`.

### Dashboard stats endpoint returns:

```json
{
  "gmvTodayPaise": 1500000,
  "gmvThisWeekPaise": 8500000,
  "gmvThisMonthPaise": 32000000,
  "orderCountToday": 45,
  "orderCountThisWeek": 280,
  "orderCountThisMonth": 1200,
  "avgOrderValuePaise": 26667,
  "refundRate": 0.034,
  "rtoRate": 0.068,
  "settlementPendingPaise": 28000000,
  "settlementPendingCount": 180,
  "platformFeeCollectedTodayPaise": 85000,
  "takeRateRealization": 0.95
}
```

---

## STEP 5 — Add "marketplace_orders" to Admin RBAC

**Update:** `src/lib/admin/rbac-service.ts`

- Add `"marketplace_orders"` to `SECTIONS` array (after "api_keys")
- Add to `RBAC_MATRIX`:
  - `super_admin: write`
  - `admin: read`
  - `support_agent: read`
  - `billing_agent: write` (for settlements)
  - `onboarding_specialist: none`
  - `compliance_officer: read` (for grievance SLA)
  - `engineering: write`

---

## STEP 6 — Add "Marketplace Orders" to Admin Sidebar

**Update:** `src/app/admin/layout.tsx`

Add nav item (after "API Keys"):
```typescript
{ label: "Marketplace Orders", href: "/admin/marketplace-orders", icon: ShoppingCart, section: "marketplace_orders" }
```

---

## STEP 7 — Admin Marketplace Orders UI Page

**New file:** `src/app/admin/marketplace-orders/page.tsx`

### Layout:
1. **Dashboard cards** (top):
   - GMV Today / Week / Month (₹ formatted from paise)
   - Order Count Today / Week / Month
   - Average Order Value
   - Refund Rate (% of orders with refund — Phase 2 fills)
   - RTO Rate (Phase 2 fills)
   - Settlement Pending (count + total amount — Phase 2 fills)
   - Take Rate Realization (Phase 2 fills)
   - Platform Fee Collected Today

2. **Filters bar:**
   - Tenant dropdown (search by tenant name)
   - Order state dropdown (placed/accepted/packed/delivered/completed/cancelled)
   - Payment status dropdown (pending/captured/failed/refunded/cod_pending)
   - Fulfillment status dropdown
   - Date range picker (from/to)
   - Search by order number or consumer phone
   - Apply Filters button

3. **Orders table:**
   - Columns: Order #, Tenant, Consumer, Total (₹), Items count, Payment status, Order state, Fulfillment, Placed at, Actions
   - Per-row actions: View detail, Force cancel, Force refund (Phase 2), Mark settled (Phase 2)
   - Row click → navigate to /admin/marketplace-orders/[id]
   - Pagination (50 per page, Previous/Next)

4. **CSV export** button (exports current filtered view)

Use shadcn/ui components: Card, Badge, Select, Input, Table, Button, Pagination.

---

## STEP 8 — Admin Marketplace Order Detail Page

**New file:** `src/app/admin/marketplace-orders/[id]/page.tsx`

### Layout:
1. **Header:**
   - Order # (e.g. "ORD-2026-0001")
   - Tenant name (with link to tenant detail)
   - Consumer name + phone
   - Placed at timestamp
   - Grand total (₹)
   - Status badges: order state, payment status, fulfillment status (color-coded)

2. **Three-track status timeline** (vertical, with all transitions from OrderStatusHistory):
   - Order track: placed → accepted → packed → dispatched → delivered → completed
   - Payment track: pending → captured (or cod_pending → cod_collected)
   - Fulfillment track: not_required → preparing → ready → picked_up → in_transit → delivered
   - Each transition shows: from → to, timestamp, actor (system/consumer/merchant/admin/rider/webhook), reason

3. **Customer snapshot** (immutable):
   - Name, phone, email
   - Address (formatted)
   - Pincode + lat/lng

4. **Items snapshot** (with images, qty, line totals, refund policy per item):
   - Table: image, title, variant (if any), qty, unit price, line total, GST rate, refund policy
   - Subtotal, discount, delivery, platform fee, GST (CGST/SGST or IGST), grand total

5. **Delivery snapshot:**
   - Mode (porter_delivery/click_collect/self_delivery)
   - Address
   - Charge, ETA
   - Instructions

6. **Payment details:**
   - Gateway (Razorpay)
   - Razorpay order ID, payment ID, signature
   - Settlement status (pending/settled/failed — Phase 2 fills)
   - Settlement date + amount (Phase 2)

7. **Invoice link:**
   - Link to UniversalInvoice (opens in new tab — Phase 4 adds PDF generation)
   - Invoice number, status, grand total

8. **Refunds + returns history** (empty in Phase 1C — Phase 2 fills)

9. **Webhook events log:**
   - Table: event ID, source (Razorpay/Porter), event type, processed at, error (if any)

10. **Admin actions:**
    - Force cancel (with reason input)
    - Force refund (stub — Phase 2)
    - Mark settled (stub — Phase 2)
    - View audit log (link to admin audit log filtered by this order)

---

## STEP 9 — Merchant Order Management UI

**Update:** `src/components/dashboard/tabs/asset-tab.tsx`

Add a new "Orders" sub-tab (alongside existing "Storefront", "Listings", "Inquiries", "Promote" sub-tabs):

### Orders sub-tab:
1. **Stat cards:**
   - Orders today, Orders this week, GMV today, Pending acceptance count
2. **Filters:**
   - Status dropdown (active = placed/accepted/packed | completed | cancelled)
   - Search by order number or consumer phone
3. **Orders table:**
   - Columns: Order #, Consumer, Items count, Total (₹), Payment status, Order state, Placed at, Actions
   - Per-row actions (based on order state):
     - If `placed`: Accept (green), Reject (red)
     - If `accepted`: Pack (blue)
     - If `packed`: Dispatch (blue)
     - If `ready_for_pickup`: Awaiting pickup (read-only — Phase 2 adds Porter auto-trigger)
     - If `delivered`: View (read-only)
     - If `cancelled`: View (read-only)
   - Row click → order detail modal (or separate page)
4. **Order detail modal:**
   - Customer info, items, totals, delivery, refund policy
   - Action buttons (Accept/Reject/Pack/Dispatch based on state)
   - Status timeline

---

## STEP 10 — Notification Service

**New file:** `src/lib/order-notification-service.ts`

### Functions:

```typescript
// Notify merchant of new order (push + dashboard alert + WhatsApp)
export async function notifyMerchantNewOrder(orderId: string): Promise<void>

// Notify consumer that order is confirmed (push + WhatsApp + SMS)
export async function notifyConsumerOrderConfirmed(orderId: string): Promise<void>

// Notify consumer that merchant accepted the order (push + WhatsApp)
export async function notifyConsumerOrderAccepted(orderId: string): Promise<void>

// Notify consumer that order is rejected (push + WhatsApp + SMS with refund info)
export async function notifyConsumerOrderRejected(orderId: string, reason: string): Promise<void>

// Notify consumer that order is packed (push)
export async function notifyConsumerOrderPacked(orderId: string): Promise<void>

// Notify consumer that order is dispatched (push + SMS with tracking link — Phase 2 adds Porter tracking URL)
export async function notifyConsumerOrderDispatched(orderId: string): Promise<void>

// Notify consumer that order is delivered (push + "Rate your order" prompt)
export async function notifyConsumerOrderDelivered(orderId: string): Promise<void>

// Notify consumer of payment failure (push + WhatsApp + SMS)
export async function notifyConsumerPaymentFailed(orderId: string): Promise<void>
```

Use existing infrastructure:
- `PushSubscription` model + FCM (existing)
- WhatsApp Business API (existing `src/lib/whatsapp-service.ts` or similar)
- SMS via `src/lib/sms-service.ts` (Phase 1B)
- Dashboard alert via socket.io (existing mini-service port 3004)

---

## STEP 11 — Cron Jobs

**Update:** existing scheduler route (or create `/api/v1/scheduler` if not exists)

Add these cron jobs:

1. **Every 1 min:** `autoRejectIfTimedOut()`
   - Check orders with orderState = "placed" + paymentStatus = "captured"
   - If age > 5 min AND tenant businessType in ["restaurant", "pharmacy"] → auto-reject (perishable)
   - If age > 30 min AND other verticals → auto-reject (non-perishable)
   - On auto-reject: set orderState = "cancelled_by_system", cancelReason = "Auto-rejected: merchant did not accept within timeout", trigger refund (Phase 2)

2. **Every 5 min:** `releaseStockForFailedOrders()`
   - Check orders with paymentStatus = "failed" + age > 15 min
   - Release reserved stock (call cart-service.releaseStock)
   - Set orderState = "cancelled_by_system"

3. **Every 30 min:** `pollRazorpayForPendingPayments()`
   - Check orders with paymentStatus = "pending" + age > 30 min
   - Call Razorpay API to fetch payment status
   - If captured → handlePaymentCaptured (webhook fallback)
   - If failed → handlePaymentFailed

4. **Every 24h:** `markOldDeliveredOrdersCompleted()`
   - Check orders with orderState = "delivered" + age > 24h
   - Set orderState = "completed"
   - Trigger review prompt notification (Phase 3 implements review flow)

---

## STEP 12 — Tests

**New file:** `tests/order-service.test.ts` (~30 assertions)

1. `getOrder` + `getOrderForConsumer` — found + not found + wrong tenant
2. `listOrders` — filters by orderState, paymentStatus, dateRange, search
3. `listOrdersForConsumer` — active vs completed vs cancelled
4. `listAllOrders` — admin view, tenantId filter
5. `acceptOrder` — state transition placed → accepted + notification sent
6. `rejectOrder` — state transition + auto-refund trigger (stub) + notification
7. `packOrder` — state transition accepted → packed
8. `dispatchOrder` — state transition packed → ready_for_pickup
9. `cancelOrderByConsumer` — before acceptance (full refund) vs after (Phase 2 handles minus fee)
10. `cancelOrderBySystem` — payment failed
11. `forceCancelOrder` — admin force cancel + audit log
12. `appendStatusHistory` — append-only (never update or delete)
13. `autoRejectIfTimedOut` — 5 min for perishables, 30 min for non-perishables
14. `releaseStockForFailedOrders` — releases stock for failed payments > 15 min
15. `pollRazorpayForPendingPayments` — polls + updates status (mock Razorpay API)

**New file:** `tests/order-invoice-service.test.ts` (~15 assertions)

1. `generateInvoiceForOrder` — creates UniversalInvoice with correct fields
2. Invoice number sequential per tenant per FY (INV/2026-27/0001, 0002, ...)
3. Place of supply — intra-state (CGST+SGST) vs inter-state (IGST)
4. GST split per item based on item.gstRate
5. UniversalInvoiceItem created for each order line
6. UniversalInvoiceTax created for each GST rate
7. Invoice linked to MarketplaceOrder.invoiceId
8. `getInvoiceForOrder` — returns linked invoice
9. Invoice status = "paid" when payment captured

**New file:** `tests/admin-marketplace-orders.test.ts` (~15 assertions)

1. RBAC: super_admin can access, support_agent can read, onboarding_specialist cannot
2. `listAllOrders` — tenantId filter, dateRange, search
3. `getOrder` — admin can see any tenant's order
4. `forceCancelOrder` — state transition + audit log
5. Dashboard stats computation (GMV, order count, avg order value)
6. API: GET /api/v1/admin/marketplace-orders → paginated list
7. API: GET /api/v1/admin/marketplace-orders/:id → detail with all relations
8. API: GET /api/v1/admin/marketplace-orders/dashboard → stats

---

## STEP 13 — Acceptance

```bash
cd /home/z/my-project
bun run db:push                              # No schema changes (models from Phase 1B)
bun run lint                                  # 0 errors
bun tests/order-service.test.ts             # 30 assertions pass
bun tests/order-invoice-service.test.ts      # 15 assertions pass
bun tests/admin-marketplace-orders.test.ts   # 15 assertions pass
bun run dev &                                # Dev server compiles
# All existing tests still pass (no regression)
# Agent Browser: /admin/marketplace-orders → dashboard cards + filters + orders table
# Agent Browser: /admin/marketplace-orders/[id] → full detail with 3-track timeline
# Agent Browser: dashboard → asset tab → orders sub-tab → merchant order list
# E2E: consumer checkout → payment captured → merchant sees order → accepts → packs → dispatches
# E2E: invoice auto-generated with GST split
# E2E: merchant doesn't accept in 5 min (restaurant) → auto-rejected
```

---

## CRITICAL — DO NOT

- DO NOT build the Porter delivery integration (that's Phase 2 — `dispatchOrder` just marks ready_for_pickup)
- DO NOT build the returns/refunds workflow (that's Phase 2)
- DO NOT build the settlements job (that's Phase 2 — `mark-settled` is a stub)
- DO NOT build the promotions engine (that's Phase 3)
- DO NOT build the grievance SLA dashboard (that's Phase 4)
- DO NOT modify the existing `UniversalInvoice` model (only create new rows in it)
- DO NOT break the existing `invoice-service.ts` (if it exists — only extend, don't replace)
- DO NOT skip the auto-reject timeout cron (critical for perishables — food goes bad)
- DO NOT skip the notification service (merchant + consumer must know order status changes)
- DO NOT use float for money (use paise — Int)
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

Phase 2 will build the fulfilment + returns/refunds layer. It depends on:
- `MarketplaceOrder` (created in Phase 1B) — with 3-track state machine
- `OrderStatusHistory` (created in Phase 1B) — append-only status log
- Merchant accept/pack/dispatch APIs (built in this phase)
- UniversalInvoice auto-generation (built in this phase)
- Notification service (built in this phase)

Phase 2 will add:
- Wire Porter auto-delivery to `MarketplaceOrder` (extend `delivery-tracker.ts`)
- Porter webhook handler (8 events)
- Live tracking via socket.io (existing mini-service port 3004)
- Proof of delivery (OTP)
- `OrderReturn` + `OrderRefund` models + workflow
- RTO handling
- `SettlementRun` + `SettlementItem` models + daily settlement job (Razorpay Payouts)
- Settlement reports

The next agent (Phase 2 implementer) should read this phase's worklog entry to understand what was built. The key artifacts:
- `src/lib/order-service.ts` — order state machine + merchant actions + cron jobs
- `src/lib/order-invoice-service.ts` — GST-compliant invoice auto-generation
- `src/lib/order-notification-service.ts` — push + WhatsApp + SMS notifications
- Admin marketplace-orders UI (dashboard + list + detail)
- Merchant order management UI (asset-tab orders sub-tab)
- Cron jobs (auto-reject, release stock, poll pending, mark completed)

---

**END OF PHASE 1C PROMPT**
