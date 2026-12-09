# ASSET Ordering Flow — Phase 2 Implementation Prompt
## Porter Delivery + Returns/Refunds + RTO + Settlements

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 4.6 (settlement), 4.8 (Porter), 4.9 (returns/refunds), 4.13.4 (settlements) before starting.
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` — read sections 4 (Porter), 12 (Returns + Refunds) before starting.
> **Previous phase:** Phase 1C (order lifecycle + merchant APIs + admin + invoice). Read Phase 1C's worklog entry first.
> **Estimated effort:** 4-6 weeks, ~3,000 LOC, ~70 test assertions.
> **Goal:** Build the fulfilment + post-order layer — wire Porter auto-delivery to marketplace orders, handle Porter webhooks for live tracking, implement proof of delivery via OTP, build the returns + refunds workflow with RTO handling, and implement the daily settlement job with Razorpay Payouts.

---

## MISSION

After Phase 1C, the end-to-end order flow works up to dispatch: consumer places order → pays → merchant accepts → packs → dispatches → order is "ready for pickup". But:
- No Porter rider is auto-triggered for marketplace orders (kirana POS has it, ASSET doesn't)
- No live tracking for the consumer (no rider location, no ETA updates)
- No proof of delivery (no OTP — "I didn't receive" disputes possible)
- No returns/refunds workflow (consumer can't return, merchant can't refund)
- No RTO handling (undelivered orders go nowhere)
- No daily settlement (merchants don't get paid — money stuck in MindStack's account)
- No settlement reports (admin can't see settlement status)

This phase builds all of that. After this phase, the full "Success = Orders Flowing" loop works end-to-end: consumer places order → pays → merchant accepts → packs → dispatches → **Porter auto-triggered** → **rider assigned** → **live tracking on ASSET** → **delivered with OTP** → **daily settlement pays merchant**. Returns work too: consumer initiates return → merchant approves → **Porter pickup** → inspection → refund to source.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §4.6** — Multi-Tenant Payment Routing (v1: collect-then-payout, daily settlement)
2. **PRD §4.8** — Porter Delivery Integration (auto-trigger, live tracking, proof of delivery, RTO)
3. **PRD §4.9** — Returns + Refunds Workflow (OrderReturn + OrderRefund models, 5-step flow)
4. **PRD §4.13.4** — Settlements Report (admin)
5. **PRD Appendix D** — Porter Webhook Events to Handle (8 events)
6. **Research §4** — Porter Delivery API (already integrated — analysis of existing integration)
7. **Research §12** — Returns + Refunds Workflow (Amazon, Flipkart, Swiggy patterns)
8. **`/home/z/my-project/src/lib/porter-service.ts`** (701 LOC) — full Porter Enterprise API wrapper with dev-mode simulator. Exports: `getQuote`, `createOrder`, `trackOrder`, `cancelOrder`, `verifyWebhookSignature`, `PORTER_DEV_MODE`
9. **`/home/z/my-project/src/lib/delivery-tracker.ts`** (587 LOC) — Porter orchestration for kirana POS. Exports: `createDelivery`, `trackDelivery`, `cancelDelivery`, `listActiveDeliveries`
10. **`/home/z/my-project/prisma/schema.prisma`** — existing `DeliveryOrder` model (~line 6847), `MarketplaceOrder` (Phase 1B), `OrderStatusHistory` (Phase 1B)
11. **`/home/z/my-project/src/lib/order-service.ts`** — Phase 1C (dispatchOrder function)
12. **`/home/z/my-project/src/lib/payment-service.ts`** — Phase 1B (refundRazorpayPayment function)
13. **`/home/z/my-project/src/lib/order-notification-service.ts`** — Phase 1C

---

## PREREQUISITES

- Phase 1A + 1B + 1C complete
- Porter integration already exists (`porter-service.ts` + `delivery-tracker.ts`)
- Socket.io mini-service running on port 3004 (existing — for kirana live tracking)
- Dev server running on port 3000
- Environment: `PORTER_API_KEY` (optional — dev mode simulator if not set), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (platform account for payouts)

```bash
cd /home/z/my-project
bun run lint
bun run db:push
# Verify Phase 1A-1C tests pass
bun tests/order-service.test.ts && bun tests/cart-service.test.ts && bun tests/payment-service.test.ts
```

---

## STEP 1 — New Prisma Models

### 1.1 OrderReturn model (return request / RMA)

```prisma
model OrderReturn {
  id              String   @id @default(cuid())
  orderId         String
  tenantId        String
  returnNumber    String   // "RET-2026-0001" — sequential per tenant per FY
  consumerId      String?
  returnReason    String   // damaged|wrong_item|not_as_described|changed_mind|quality_issue|expired|other
  returnNotes     String?
  returnImageUrls String?  // JSON array — customer-uploaded photos
  returnType      String   // full|partial
  itemsJson       String   // [{listingId, quantity, reason}]
  pickupOrderId   String?  // FK to DeliveryOrder (Porter pickup)
  pickupStatus    String   @default("pending") // pending|scheduled|picked_up|completed|cancelled
  inspectionStatus String? // pending|approved|rejected|partial_approved
  inspectionNotes String?
  inspectedAt     DateTime?
  refundId        String?  // FK to OrderRefund (created on approval)
  status          String   @default("initiated") // initiated|approved|rejected|picked_up|inspected|refunded|cancelled
  initiatedAt     DateTime @default(now())
  updatedAt       DateTime @updatedAt

  order           MarketplaceOrder @relation(fields: [orderId], references: [id])

  @@index([tenantId])
  @@index([orderId])
  @@index([status])
}
```

### 1.2 OrderRefund model

```prisma
model OrderRefund {
  id              String   @id @default(cuid())
  orderId         String
  tenantId        String
  returnId        String?  // if refund is for a return
  refundNumber    String  // "REF-2026-0001"
  refundType      String  // full|partial|store_credit|platform_concession
  amountPaise     Int
  reason          String  // customer_request|merchant_approval|rto|damaged|wrong_item|system_error|platform_goodwill
  refundMethod    String  // source|store_credit|wallet
  razorpayRefundId String?
  status          String   @default("initiated") // initiated|processed|failed|pending
  processedAt     DateTime?
  metadata        String?  // JSON
  initiatedAt     DateTime @default(now())
  createdAt       DateTime @default(now())

  order           MarketplaceOrder @relation(fields: [orderId], references: [id])

  @@index([tenantId])
  @@index([orderId])
  @@index([status])
}
```

### 1.3 SettlementRun model (daily settlement job)

```prisma
model SettlementRun {
  id              String   @id @default(cuid())
  tenantId        String
  runDate         DateTime // the date being settled (e.g. 2026-10-15)
  totalOrders     Int
  totalGmvPaise   Int     // sum of grandTotalPaise for settled orders
  totalPlatformFeePaise Int
  merchantPayoutPaise Int // totalGmv - totalPlatformFee
  payoutReference String? // Razorpay payout ID
  status          String   @default("processing") // processing|settled|failed|partial
  errorMessage    String?
  settledAt       DateTime?
  createdAt       DateTime @default(now())

  items           SettlementItem[]
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, runDate])
  @@index([status])
}
```

### 1.4 SettlementItem model (per-order settlement detail)

```prisma
model SettlementItem {
  id              String   @id @default(cuid())
  settlementRunId String
  orderId         String
  orderNumber     String
  grandTotalPaise Int
  platformFeePaise Int
  merchantSharePaise Int
  status          String   @default("pending") // pending|settled|failed
  errorMessage    String?

  settlementRun   SettlementRun @relation(fields: [settlementRunId], references: [id], onDelete: Cascade)

  @@index([settlementRunId])
  @@index([orderId])
}
```

Add reverse relations to `Tenant` + `MarketplaceOrder`:
```prisma
// Tenant
  settlementRuns      SettlementRun[]

// MarketplaceOrder
  returns             OrderReturn[]
  refunds             OrderRefund[]
  settlementItems     SettlementItem[]
```

Run: `bun run db:push`

---

## STEP 2 — Extend MarketplaceOrder Model

Add 6 fields:

```prisma
  // ─── Phase 2: Fulfilment + RTO ────────────────────────────────────────
  deliveryOrderId      String?  // FK to DeliveryOrder (Porter)
  deliveryOtp          String?  // 4-digit OTP for proof of delivery
  deliveryOtpExpiresAt DateTime?
  rtoStatus            String?  // null | pending | returned_to_store | refunded
  rtoAttempts          Int      @default(0)
  returnWindowEndsAt   DateTime? // computed from refund policy snapshot + deliveredAt

  deliveryOrder        DeliveryOrder?  @relation(fields: [deliveryOrderId], references: [id])
  returns              OrderReturn[]
  refunds              OrderRefund[]
```

Run: `bun run db:push`

---

## STEP 3 — Extend DeliveryOrder Model

Add 5 fields (to existing model, keeping kirana flow intact):

```prisma
  // ─── Phase 2: Marketplace order link ─────────────────────────────────
  marketplaceOrderId   String?  // FK to MarketplaceOrder (nullable — keeps kirana orders working)
  isMarketplaceOrder   Boolean  @default(false)
  proofOfDeliveryMethod String? // otp | signature | photo
  proofOfDeliveryData  String?  // JSON: {otp, signatureUrl, photoUrl}
  rtoCount             Int      @default(0) // RTO attempt count for this delivery

  marketplaceOrder     MarketplaceOrder? @relation(fields: [marketplaceOrderId], references: [id])
```

Run: `bun run db:push`

---

## STEP 4 — Porter Delivery for Marketplace Orders

**Update:** `src/lib/delivery-tracker.ts` (extend existing functions)

### New function:

```typescript
// Create Porter delivery for a MarketplaceOrder (new — extends existing createDelivery which takes a kirana OrderEvent)
export async function createPorterDeliveryForMarketplaceOrder(orderId: string): Promise<{
  deliveryOrderId: string
  porterOrderId: string
  fare: number
  eta: number
  pickupEta: number
  vehicleType: string
}>
```

### Logic:

1. Fetch MarketplaceOrder with tenant + storefront + consumer
2. Get pickup lat/lng from `AssetStorefront.latitude` + `longitude` (Phase 1A added these)
3. Get drop lat/lng from `order.deliverySnapshotJson` (parsed)
4. Validate: both pickup + drop lat/lng present, order is in "ready_for_pickup" state, paymentStatus = "captured" or "cod_pending"
5. Build `CreateDeliveryParams` (existing interface from delivery-tracker.ts):
   - pickup: { lat, lng, address, contactName: storefront.name, contactPhone: storefront.phone }
   - drop: { lat, lng, address, contactName: customer.name, contactPhone: customer.phone }
   - vehicleType: "two_wheeler" (default — Phase 5 adds per-product vehicle selection)
   - packageInfo: { weight, dimensions, instructions }
6. Call existing `createDelivery()` (from delivery-tracker.ts — handles Porter API + dev mode simulator)
7. Link: `MarketplaceOrder.deliveryOrderId = deliveryOrder.id`
8. Set `DeliveryOrder.marketplaceOrderId = orderId`, `isMarketplaceOrder = true`
9. Update order: `fulfillmentStatus = "preparing"`
10. Generate 4-digit delivery OTP, store on `MarketplaceOrder.deliveryOtp`, set `deliveryOtpExpiresAt = now + 24h`
11. Send OTP to consumer via SMS (`sms-service.sendSms`)
12. Notify consumer: "Order dispatched! Rider assigned. Track your order: [link]"
13. Return delivery details

### Fallback: Porter unavailable (system down or pincode not serviceable)

1. Catch Porter API error (or `isPorterConfigured()` returns false)
2. Set `order.deliveryMode = "self_delivery"` (update snapshot)
3. Notify merchant: "Porter unavailable — please self-deliver or contact customer at [phone]"
4. Notify consumer: "Delivery mode changed to self-delivery. Merchant will deliver directly."
5. Update order with note: "Porter unavailable — fell back to self_delivery"
6. Do NOT mark as failed — the order continues with self_delivery

### Trigger point:

When merchant calls `dispatchOrder` (Phase 1C API: `POST /api/v1/orders/:id/dispatch`):
- If `deliveryMode = "porter_delivery"` → auto-trigger `createPorterDeliveryForMarketplaceOrder`
- If `deliveryMode = "click_collect"` → no Porter (consumer picks up)
- If `deliveryMode = "self_delivery"` → no Porter (merchant delivers)

---

## STEP 5 — Porter Webhook Handler

**New file:** `src/app/api/v1/orders/webhook/porter/route.ts`

### POST handler:

```typescript
export async function POST(req: NextRequest) {
  const body = await req.text() // raw body for signature verification
  const signature = req.headers.get("x-porter-signature")
  const webhookSecret = process.env.PORTER_WEBHOOK_SECRET!

  // Verify signature
  if (!verifyPorterWebhookSignature(body, signature!, webhookSecret)) {
    return new NextResponse("Invalid signature", { status: 400 })
  }

  const event = JSON.parse(body)
  const result = await processPorterWebhookEvent({
    eventId: event.event_id,
    eventType: event.event,
    payload: body,
    signature,
  })

  return NextResponse.json({ processed: result.processed })
}
```

### Events to handle (per PRD Appendix D):

| Event | Action |
|---|---|
| `order.assigned` | Update DeliveryOrder: riderName, riderPhone, riderLat, riderLng. Emit socket.io `delivery:rider_assigned`. Notify consumer: "Rider [name] assigned, ETA [X] min" |
| `order.picked_up` | Update: fulfillmentStatus = "picked_up", pickedUpAt = now(). Emit `delivery:status_changed`. Notify consumer: "Rider picked up your order" |
| `order.en_route` | Update: fulfillmentStatus = "in_transit", enRouteAt = now(). Emit `delivery:status_changed`. Notify consumer: "Rider on the way" |
| `order.delivered` | Call `markDelivered(orderId, "otp", {otp})`. Update: orderState = "delivered", fulfillmentStatus = "delivered", deliveredAt = now(). Notify consumer + merchant. Trigger review prompt (Phase 3) |
| `order.cancelled` | If customer-initiated: refund minus Porter cancellation fee. If system: refund full. If merchant: refund + notify consumer |
| `order.rto` | Call `handleRto(orderId)`. Set fulfillmentStatus = "rto", rtoStatus = "pending", rtoAttempts++. Trigger RTO refund flow |
| `order.eta_updated` | Update DeliveryOrder.eta. Emit `delivery:eta_updated`. Push to consumer |
| `order.location_updated` | Update DeliveryOrder.riderLat, riderLng. Emit `delivery:rider_location`. Push to consumer (live tracking) |

Use existing `WebhookEvent` model (Phase 1B) for deduplication via `eventId`.

---

## STEP 6 — Proof of Delivery Service

**New file:** `src/lib/proof-of-delivery-service.ts`

### Functions:

```typescript
// Generate 4-digit delivery OTP (already stored on MarketplaceOrder in Step 4)
export function generateDeliveryOtp(): string

// Send delivery OTP to consumer via SMS
export async function sendDeliveryOtp(orderId: string): Promise<{ sent: boolean }>

// Verify delivery OTP (called by Porter webhook or merchant manual entry)
export async function verifyDeliveryOtp(orderId: string, otp: string): Promise<{ verified: boolean; reason?: string }>

// Mark order as delivered (with verification method + data)
export async function markDelivered(orderId: string, verificationMethod: "otp" | "signature" | "photo" | "manual", verificationData?: any): Promise<void>
```

### markDelivered logic:

1. Verify the OTP (if method = "otp") — compare with `MarketplaceOrder.deliveryOtp`
2. Update order:
   - orderState = "delivered"
   - fulfillmentStatus = "delivered"
   - deliveredAt = now()
   - returnWindowEndsAt = deliveredAt + (refund policy snapshot's returnWindowDays * 24h)
3. Update DeliveryOrder: status = "delivered", deliveredAt = now(), proofOfDeliveryMethod, proofOfDeliveryData
4. Append to OrderStatusHistory (track: "order", to: "delivered")
5. Append to OrderStatusHistory (track: "fulfillment", to: "delivered")
6. Notify consumer: "Order delivered! Rate your order: [link]" (Phase 3 adds review flow)
7. Notify merchant: "Order [orderNumber] delivered to [consumer]"
8. Trigger settlement (mark order as eligible for next settlement run)
9. Emit socket.io `order:delivered`

---

## STEP 7 — Socket.io Real-time Updates (extend existing mini-service)

**Update:** existing socket.io mini-service (port 3004 — used for kirana delivery tracking)

### New rooms:

- `order:<orderId>` — for consumer live tracking (ASSET mobile app subscribes)
- `merchant:<tenantId>` — for merchant new-order + status notifications

### New events to emit:

```typescript
// Order status changed (any of the 3 tracks)
io.to(`order:${orderId}`).emit("order:status_changed", {
  orderId,
  track: "order" | "payment" | "fulfillment",
  fromStatus,
  toStatus,
  at: new Date().toISOString(),
})

// Rider location updated (from Porter webhook order.location_updated)
io.to(`order:${orderId}`).emit("delivery:rider_location", {
  orderId,
  lat: riderLat,
  lng: riderLng,
  eta: etaMin,
})

// Delivery status changed
io.to(`order:${orderId}`).emit("delivery:status_changed", {
  orderId,
  status: "assigned" | "picked_up" | "in_transit" | "delivered" | "rto",
  riderName,
  riderPhone,
})

// Merchant notification (new order, status change)
io.to(`merchant:${tenantId}`).emit("order:new", { orderId, orderNumber, consumerName, total })
io.to(`merchant:${tenantId}`).emit("order:status_changed", { orderId, ... })
```

---

## STEP 8 — Returns + Refunds Service

**New file:** `src/lib/returns-refunds-service.ts`

### Functions:

```typescript
// Consumer initiates a return
export async function initiateReturn(params: {
  consumerId: string
  orderId: string
  items: Array<{ listingId: string; quantity: number; reason: string }>
  returnReason: string
  returnNotes?: string
  imageUrls?: string[]
}): Promise<OrderReturn>
// Validates: order is delivered, return window still open, items are returnable per refund policy snapshot

// List returns for a tenant (merchant view)
export async function listReturns(tenantId: string, filters: { status?: string }, pagination): Promise<{ rows: OrderReturn[]; total: number }>

// List returns for a consumer
export async function listReturnsForConsumer(consumerId: string, pagination): Promise<{ rows: OrderReturn[]; total: number }>

// Get return detail
export async function getReturn(tenantId: string, returnId: string): Promise<OrderReturn | null>

// Merchant approves return + schedules Porter pickup
export async function approveReturn(tenantId: string, returnId: string, params: {
  refundAmountPaise: number
  notes?: string
  actorUserId: string
}): Promise<void>

// Merchant rejects return
export async function rejectReturn(tenantId: string, returnId: string, reason: string, actorUserId: string): Promise<void>

// Merchant partial approves (some items approved, some rejected)
export async function partialApproveReturn(tenantId: string, returnId: string, params: {
  approvedItems: Array<{ listingId: string; quantity: number }>
  rejectedItems: Array<{ listingId: string; reason: string }>
  refundAmountPaise: number
  notes: string
  actorUserId: string
}): Promise<void>

// Schedule Porter return pickup (consumer → merchant)
export async function scheduleReturnPickup(returnId: string): Promise<{ deliveryOrderId: string }>

// Merchant inspects returned items (after Porter pickup)
export async function inspectReturn(tenantId: string, returnId: string, params: {
  inspectionStatus: "approved" | "rejected" | "partial_approved"
  inspectionNotes?: string
  refundAmountPaise: number
  actorUserId: string
}): Promise<void>

// Process refund (initiate via Razorpay Refunds API)
export async function processRefund(params: {
  orderId: string
  returnId?: string
  refundAmountPaise: number
  refundType: "full" | "partial" | "store_credit" | "platform_concession"
  refundMethod: "source" | "store_credit" | "wallet"
  reason: string
}): Promise<OrderRefund>

// Handle refund webhook (called by webhook handler when Razorpay confirms refund)
export async function handleRefundWebhook(refundId: string, status: string): Promise<void>

// Compute refund amount based on refund policy snapshot
export async function computeRefundAmount(orderId: string, items: any[], refundPolicySnapshot: any): Promise<{
  amountPaise: number
  breakdown: { itemSubtotal: number; restockingFee: number; gstProportional: number; returnShippingFee: number }
}>

// Check if return window is still open
export async function isReturnWindowOpen(orderId: string): Promise<{ open: boolean; endsAt?: Date; reason?: string }>
```

### Refund amount calculation (per PRD §4.9.3):

- **Full refund**: `amountPaise = grandTotalPaise` (no restocking fee, no return shipping)
- **Partial refund**: `amountPaise = (itemSubtotal - restockingFee) + proportionalGst - returnShippingFee`
- **Store credit**: `amountPaise = refundAmount * 1.1` — 10% bonus for choosing store credit (encourages retention)
- **Platform concession**: MindStack eats the cost (rare — used for goodwill gestures)

---

## STEP 9 — RTO Service

**New file:** `src/lib/rto-service.ts`

### Functions:

```typescript
// Handle RTO (called by Porter webhook order.rto)
export async function handleRto(orderId: string): Promise<void>
// If prepaid: initiate full refund (minus RTO charge if applicable)
// If COD: no refund (business loses COD fee), increment customer RTO score
// Notify merchant: "Order returned to store — RTO"
// Notify consumer: "Order returned — refund initiated" (prepaid) or "Order returned — COD charges apply" (COD)

// Get consumer's RTO score (count of RTOs in last 90 days)
export async function getCustomerRtoScore(consumerId: string): Promise<number>

// Should COD be disabled for this consumer? (true if RTO score >= 3 in 90 days)
export async function shouldDisableCodForConsumer(consumerId: string): Promise<boolean>

// Auto-disable COD if high RTO (called on each RTO event)
export async function autoDisableCodIfHighRto(consumerId: string): Promise<{ disabled: boolean }>
```

### RTO flow:

1. Porter marks order as RTO (3 attempts failed — customer not available)
2. `handleRto(orderId)`:
   - Set `order.fulfillmentStatus = "rto"`, `rtoStatus = "returned_to_store"`
   - Increment `rtoAttempts`
   - If `paymentMethod = "upi" | "card" | "netbanking"` (prepaid):
     - Initiate full refund via `processRefund` (minus Porter RTO charge if tenant configured)
     - Notify consumer: "Order returned to store — refund of ₹X initiated"
   - If `paymentMethod = "cod"`:
     - No refund (business loses COD fee + Porter charge)
     - Notify consumer: "Order returned to store. COD charges apply."
     - Increment consumer RTO score
     - Check `shouldDisableCodForConsumer` — if true, disable COD for this consumer (store flag)
   - Notify merchant: "Order [orderNumber] returned to store (RTO). Goods ready for restocking."
   - Restore inventory (call `cart-service.releaseStock`)

---

## STEP 10 — Settlement Service

**New file:** `src/lib/settlement-service.ts`

### Functions:

```typescript
// Run daily settlement (cron at 2 AM) — for each tenant with captured orders not yet settled
export async function runDailySettlement(): Promise<{ tenantsSettled: number; totalPayoutPaise: number; failures: number }>

// Retry failed settlement (admin manual trigger)
export async function retryFailedSettlement(settlementRunId: string): Promise<{ success: boolean; errorMessage?: string }>

// Get settlement report for a tenant
export async function getSettlementReport(tenantId: string, dateRange: { from: Date; to: Date }): Promise<{
  runs: SettlementRun[]
  totalGmvPaise: number
  totalPlatformFeePaise: number
  totalMerchantPayoutPaise: number
}>

// Get platform settlement report (admin — all tenants)
export async function getPlatformSettlementReport(dateRange: { from: Date; to: Date }): Promise<{
  perTenant: Array<{ tenantId: string; tenantName: string; totalGmvPaise: number; totalPayoutPaise: number; status: string }>
  grandTotalGmvPaise: number
  grandTotalPayoutPaise: number
}>
```

### runDailySettlement logic:

1. For each tenant with orders where `paymentStatus = "captured"` AND `settlementStatus = "pending"`:
2. Compute `merchantShare = sum(grandTotalPaise - platformFeePaise)` for those orders
3. Create `SettlementRun` record:
   - tenantId, runDate (yesterday), totalOrders, totalGmvPaise, totalPlatformFeePaise, merchantPayoutPaise
   - status = "processing"
4. For each order: create `SettlementItem` (orderId, grandTotalPaise, platformFeePaise, merchantSharePaise, status = "pending")
5. Call Razorpay Payouts API:
   - Use platform Razorpay instance (`getPlatformRazorpay()`)
   - Create payout to merchant's `settlementBankAccount` + `settlementIfsc` (from `TenantPaymentConfig`)
   - Amount = `merchantPayoutPaise`
   - Notes: { settlementRunId, tenantId }
6. On success:
   - Update each `MarketplaceOrder.settlementStatus = "settled"`, `settlementDate = now()`, `settlementAmountPaise = merchantShare`
   - Update each `SettlementItem.status = "settled"`
   - Update `SettlementRun.status = "settled"`, `settledAt = now()`, `payoutReference = razorpayPayoutId`
7. On failure:
   - Update `SettlementRun.status = "failed"`, `errorMessage = error`
   - Retry 3x over 24h (cron checks failed runs every hour)
   - After 3 failures: alert admin (email/push)

---

## STEP 11 — Merchant Returns + Refunds API Routes

**New files under `src/app/api/v1/orders/:id/return/`:**

```
GET    /                              — list returns for an order (merchant)
POST   /                              — consumer initiates return (body: { items, reason, notes, imageUrls })
GET    /:returnId                     — return detail
POST   /:returnId/approve             — merchant approves (body: { refundAmountPaise, notes })
POST   /:returnId/reject              — merchant rejects (body: { reason })
POST   /:returnId/partial-approve     — merchant partial approves (body: { approvedItems, rejectedItems, refundAmountPaise, notes })
POST   /:returnId/inspect             — merchant inspects (body: { inspectionStatus, inspectionNotes, refundAmountPaise })
```

**New files under `src/app/api/v1/returns/`:**

```
GET    /                              — list all returns for tenant (merchant)
GET    /:id                          — return detail
```

---

## STEP 12 — Admin Settlements API Routes

**New files under `src/app/api/v1/admin/marketplace-orders/settlements/`:**

```
GET    /                              — list settlement runs (all tenants, with filters: tenantId, status, dateRange)
GET    /:id                          — settlement run detail with per-order breakdown (SettlementItem)
POST   /:id/retry                    — retry failed settlement
GET    /report                        — settlement report (CSV export)
```

---

## STEP 13 — Admin Settlements UI

**Add to** `src/app/admin/marketplace-orders/page.tsx` (new "Settlements" tab):

1. **Settlements table:**
   - Columns: Date, Tenant, Total Orders, GMV (₹), Platform Fee (₹), Merchant Payout (₹), Status, Actions
   - Status badge: settled (green) / processing (blue) / failed (red)
   - Click row → settlement detail page
2. **Settlement detail:**
   - Per-order breakdown table: Order #, Grand Total, Platform Fee, Merchant Share, Status
   - Retry button (if failed)
   - Payout reference (Razorpay payout ID)
3. **CSV export** button (date range filter)

**New file:** `src/app/admin/marketplace-orders/settlements/[id]/page.tsx` — settlement detail page

---

## STEP 14 — Merchant Returns UI

**Add to** `src/components/dashboard/tabs/asset-tab.tsx` (new "Returns" sub-tab):

1. **Returns table:**
   - Columns: Return #, Order #, Consumer, Items count, Reason, Status, Initiated at, Actions
   - Status badge: initiated (blue) / approved (green) / rejected (red) / picked_up (amber) / inspected (purple) / refunded (green)
   - Click row → return detail modal
2. **Return detail modal:**
   - Consumer info, order link, items with reasons, photos
   - Approve / Reject / Partial Approve buttons (if status = initiated)
   - Inspect form (if status = picked_up)
   - Refund amount calculator (based on refund policy snapshot)
   - Status timeline

---

## STEP 15 — Tests

**New file:** `tests/delivery-marketplace.test.ts` (~20 assertions)

1. `createPorterDeliveryForMarketplaceOrder` — happy path (dev mode simulator)
2. Porter unavailable fallback to self_delivery
3. Delivery OTP generated + sent via SMS
4. `verifyDeliveryOtp` — correct + wrong + expired
5. `markDelivered` — state transitions (order → delivered, fulfillment → delivered) + notifications
6. `markDelivered` with signature/photo method (manual verification)
7. Porter webhook order.assigned → rider info updated
8. Porter webhook order.picked_up → fulfillmentStatus = picked_up
9. Porter webhook order.delivered → markDelivered called
10. Porter webhook order.rto → handleRto called

**New file:** `tests/returns-refunds.test.ts` (~25 assertions)

1. `initiateReturn` — happy path (within return window)
2. `initiateReturn` — outside return window throws
3. `initiateReturn` — non-returnable item throws (per refund policy)
4. `listReturns` + `listReturnsForConsumer` — filters
5. `approveReturn` — status transition + Porter pickup scheduled
6. `rejectReturn` — status transition
7. `partialApproveReturn` — some items approved, some rejected
8. `scheduleReturnPickup` — Porter pickup (dev mode)
9. `inspectReturn` — approved + rejected + partial_approved
10. `processRefund` — Razorpay refund API mock
11. `computeRefundAmount` — full (no restocking) + partial (with restocking + return shipping) + store credit (10% bonus)
12. `isReturnWindowOpen` — open + closed (past returnWindowEndsAt)
13. `handleRefundWebhook` — refund status update

**New file:** `tests/rto-service.test.ts` (~10 assertions)

1. `handleRto` — prepaid (full refund) vs COD (no refund + score increment)
2. `getCustomerRtoScore` — count of RTOs in 90 days
3. `shouldDisableCodForConsumer` — 3 RTOs in 90 days → true
4. `autoDisableCodIfHighRto` — 3 RTOs → COD disabled
5. Inventory restored after RTO

**New file:** `tests/settlement-service.test.ts` (~15 assertions)

1. `runDailySettlement` — happy path (orders settled, payout created)
2. merchantShare computation = grandTotal - platformFee
3. Razorpay Payouts API mock (success + failure)
4. `SettlementRun` + `SettlementItem` created correctly
5. `MarketplaceOrder.settlementStatus` updated to "settled"
6. Failed settlement retry (3x)
7. `getSettlementReport` + `getPlatformSettlementReport`

---

## STEP 16 — Acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun tests/delivery-marketplace.test.ts
bun tests/returns-refunds.test.ts
bun tests/rto-service.test.ts
bun tests/settlement-service.test.ts
# All existing tests still pass (no regression)
# Dev server compiles
# E2E: order accepted → dispatched → Porter auto-triggered → rider assigned → picked up → delivered (via OTP) → settled
# E2E: return initiated → approved → Porter pickup → inspected → refunded
# E2E: RTO → refund (prepaid) or charge (COD) + RTO score
# E2E: daily settlement cron (mock) → Razorpay payout → settled
# Agent Browser: /admin/marketplace-orders → settlements tab
# Agent Browser: merchant dashboard → returns sub-tab
# Socket.io: consumer subscribes to order:<orderId> → receives live rider location updates
```

---

## CRITICAL — DO NOT

- DO NOT rebuild the Porter integration (`porter-service.ts` + `delivery-tracker.ts` are correct — only extend)
- DO NOT break the existing kirana Porter delivery flow (add marketplace flow alongside, don't replace)
- DO NOT build the promotions engine (that's Phase 3)
- DO NOT build the grievance SLA dashboard (that's Phase 4)
- DO NOT modify the existing `DeliveryOrder` model's kirana flow (only add `marketplaceOrderId` + `isMarketOrder` + proof of delivery fields)
- DO NOT skip RTO handling (it's critical for COD profitability)
- DO NOT skip OTP proof of delivery (prevents "I didn't receive" disputes)
- DO NOT skip the daily settlement cron (merchants must get paid — money can't stay in MindStack's account)
- DO NOT skip Razorpay Payouts API signature verification (security)
- DO NOT use float for money (use paise — Int)
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

Phase 3 will build the promotions + reviews + reorder layer. It depends on:
- `MarketplaceOrder` (Phase 1B/1C) — for review linking + reorder
- `OrderReturn` + `OrderRefund` (this phase) — for refund-related promotions
- Settlement models (this phase) — for revenue impact analysis of promotions

Phase 3 will add:
- Extend `Promotion` with coupon codes + segments + flash sales
- `CouponRedemption` deduplication (model from Phase 1B)
- `OrderReview` + `AbandonedCart` models
- Coupon application at checkout (replace Phase 1B stubs)
- Customer reviews + ratings
- Reorder flow
- Support ticket linkage to orders

The next agent (Phase 3 implementer) should read this phase's worklog entry to understand what was built. The key artifacts:
- `src/lib/delivery-tracker.ts` (extended with `createPorterDeliveryForMarketplaceOrder`)
- `src/lib/proof-of-delivery-service.ts` — OTP proof of delivery
- `src/lib/returns-refunds-service.ts` — returns + refunds workflow
- `src/lib/rto-service.ts` — RTO handling + COD risk scoring
- `src/lib/settlement-service.ts` — daily settlement + Razorpay Payouts
- Porter webhook handler (8 events)
- Socket.io live tracking (order + merchant rooms)
- Admin settlements UI + merchant returns UI

---

**END OF PHASE 2 PROMPT**
