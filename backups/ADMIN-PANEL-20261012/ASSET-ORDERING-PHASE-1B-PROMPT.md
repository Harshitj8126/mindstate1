# ASSET Ordering Flow — Phase 1B Implementation Prompt
## Cart + Checkout + Razorpay Payment + COD OTP + Webhooks

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 4.3, 4.4, 4.6, 4.7 before starting.
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` — read sections 2 (Razorpay Magic Checkout), 8 (Order Verification) before starting.
> **Previous phase:** Phase 1A (data models + refund policy + grievance officer + listing extensions). Read Phase 1A's worklog entry first.
> **Estimated effort:** 3-4 weeks, ~2,500 LOC, ~55 test assertions.
> **Goal:** Build the transactional core — extend the Cart model, create consumer cart APIs, integrate Razorpay Magic Checkout (v1: collect-then-payout), implement COD with OTP verification, handle payment webhooks, and create the MarketplaceOrder model with the 3-track state machine.

---

## MISSION

After Phase 1A, the ASSET storefront shows products with MRP, discount, refund policy, and grievance officer info. But consumers still can't BUY anything — the "Order" button creates an `AssetInquiry` with `inquiryType="order"` that the business must follow up manually. There is no cart, no payment, no automatic inventory decrement, no invoice, no automatic delivery.

This phase builds the transactional core: a server-side cart with stock reservation, Razorpay Magic Checkout integration (v1: collect-then-payout — MindStack collects payment, daily settlement to merchant), COD with OTP verification, payment webhook handling with signature verification + deduplication, and the `MarketplaceOrder` model with the 3-track state machine (orderState, paymentStatus, fulfillmentStatus — independent tracks, never collapsed).

After this phase, a consumer can: add products to cart → see totals with GST + platform fee → checkout via Razorpay (UPI/card/netbanking) or COD (with OTP) → payment verified via webhook → order confirmed → inventory decremented. The merchant can see the order in a basic list. Phase 1C will add the full merchant management APIs (accept/reject/pack/dispatch) + admin dashboard.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §4.3** — Cart (extends existing Cart model with 12 new fields)
2. **PRD §4.4** — Checkout Flow (4 stages, Razorpay Magic Checkout, COD OTP)
3. **PRD §4.5** — Order Lifecycle (MarketplaceOrder model, 3-track state machine, OrderStatusHistory)
4. **PRD §4.6** — Multi-Tenant Payment Routing (v1: collect-then-payout, platform fee model)
5. **PRD §4.7** — Payment Verification + Webhooks (signature verification, WebhookEvent dedup, 14 Razorpay events)
6. **PRD Appendix C** — Razorpay Webhook Events to Handle (14 events)
7. **Research §2** — Razorpay Magic Checkout (one-click, split settlements, COD verification, UPI intent, webhooks, refunds)
8. **Research §8** — Order Verification Patterns (webhooks, idempotency, 3DS / RBI mandate)
9. **`/home/z/my-project/prisma/schema.prisma`** — existing Cart model (~line 5848), TenantPaymentConfig (~line 1320), AssetConsumer (~line 7928), AssetListing (extended in Phase 1A)
10. **`/home/z/my-project/src/lib/refund-policy-service.ts`** — Phase 1A (snapshotPolicy function for cart item snapshots)
11. **`/home/z/my-project/src/lib/api-helpers.ts`** — getAuthContext (tenant), AssetConsumer auth via verifyFirebaseIdToken
12. **`/home/z/my-project/src/lib/auth.ts`** — signToken, hashPassword, generateToken
13. **`/home/z/my-project/src/lib/integrations/credential-vault.ts`** — AES-256-GCM encryption for Razorpay keys

---

## PREREQUISITES

- Phase 1A complete (RefundPolicy, GrievanceOfficer, DeliveryAddress models exist; AssetListing extended with commerce fields; TenantPaymentConfig extended)
- `bun add razorpay` installed
- Environment variables: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (MindStack's platform account for v1 collect-then-payout), `MSG91_API_KEY`, `MSG91_SENDER_ID` (for COD OTP SMS)
- Dev server running on port 3000

```bash
cd /home/z/my-project
bun add razorpay
bun run lint
bun run db:push
```

---

## STEP 1 — New Prisma Models

### 1.1 MarketplaceOrder model (the order itself — 3-track state machine)

```prisma
model MarketplaceOrder {
  id                  String   @id @default(cuid())
  tenantId            String
  storefrontId        String
  consumerId          String?
  orderNumber         String   // "ORD-2026-0001" — sequential per tenant per year
  cartId              String?

  // Snapshot fields (immutable after creation)
  customerSnapshotJson    String  // {name, phone, email, address}
  itemsSnapshotJson       String  // [{listingId, title, image, variantId, variantName, quantity, unitPrice, lineTotal, hsn, gstRate, refundPolicyId, refundPolicySnapshot}]
  deliverySnapshotJson    String? // {mode, address, lat, lng, instructions, charge, etaMin}
  refundPolicySnapshotJson String? // per-order snapshot of the policy (if uniform across items)

  // Financial snapshot (all in paise to avoid float rounding)
  subtotalPaise           Int
  discountAmountPaise     Int  @default(0)
  deliveryChargePaise     Int  @default(0)
  platformFeePaise        Int  @default(0)
  cgstAmountPaise         Int  @default(0)
  sgstAmountPaise         Int  @default(0)
  igstAmountPaise         Int  @default(0)
  roundOffPaise           Int  @default(0)
  grandTotalPaise         Int

  // Three-track state (independent — never collapse)
  orderState              String  @default("placed") // placed|confirmed|accepted|packed|ready_for_pickup|out_for_delivery|delivered|completed|cancelled_by_customer|cancelled_by_merchant|cancelled_by_system|returned|refunded
  paymentStatus          String  @default("pending") // pending|authorized|captured|failed|refunded|partially_refunded|cod_pending|cod_collected|cod_failed
  fulfillmentStatus      String  @default("not_required") // not_required|preparing|ready|picked_up|in_transit|delivered|returned|rto

  // Payment gateway
  paymentMethod          String? // upi|card|netbanking|cod|wallet
  razorpayOrderId        String? @unique
  razorpayPaymentId      String?
  razorpaySignature      String?
  paymentGateway         String? // razorpay|cashfree|stripe

  // Settlement (Phase 2 fills these)
  settlementStatus       String  @default("pending") // pending|settled|failed
  settlementDate         DateTime?
  settlementAmountPaise  Int  @default(0)
  platformFeeCollectedPaise Int @default(0)

  // Fulfilment (Phase 2 fills these)
  deliveryOrderId        String?
  invoiceId              String?
  preparationStartedAt   DateTime?
  readyAt                DateTime?
  pickedUpAt             DateTime?
  deliveredAt           DateTime?
  cancelledAt           DateTime?
  cancelReason          String?

  // Idempotency
  idempotencyKey         String? @unique

  // Grievance (Phase 4 fills this)
  grievanceId            String?

  // Reviews (Phase 3 fills this)
  consumerRating         Int?
  consumerReviewText     String?
  consumerReviewedAt     DateTime?

  // Timestamps
  placedAt               DateTime @default(now())
  createdAt              DateTime @default(now())
  updatedAt              DateTime @updatedAt

  tenant                 Tenant                  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  storefront             AssetStorefront         @relation(fields: [storefrontId], references: [id])
  consumer               AssetConsumer?          @relation(fields: [consumerId], references: [id])
  cart                   Cart?                   @relation(fields: [cartId], references: [id])
  statusHistory          OrderStatusHistory[]
  webhooks               WebhookEvent[]

  @@index([tenantId])
  @@index([storefrontId])
  @@index([consumerId])
  @@index([orderState])
  @@index([paymentStatus])
  @@index([fulfillmentStatus])
  @@index([placedAt])
  @@index([idempotencyKey])
}
```

### 1.2 OrderStatusHistory model (append-only)

```prisma
model OrderStatusHistory {
  id          String   @id @default(cuid())
  orderId     String
  track       String   // order|payment|fulfillment
  fromStatus  String?
  toStatus    String
  reason      String?
  actorType   String   // system|consumer|merchant|admin|rider|webhook
  actorId     String?
  metadata    String?  // JSON
  createdAt   DateTime @default(now())

  order       MarketplaceOrder @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@index([orderId, createdAt])
}
```

### 1.3 WebhookEvent model (deduplication + audit)

```prisma
model WebhookEvent {
  id              String   @id @default(cuid())
  webhookSource   String   // razorpay|cashfree|stripe|porter
  eventId         String   @unique // gateway's event ID
  eventType       String
  payload         String   // raw JSON
  signature       String?
  processedAt     DateTime?
  error           String?
  createdAt       DateTime @default(now())

  orderId         String?
  order           MarketplaceOrder? @relation(fields: [orderId], references: [id])

  @@index([webhookSource, eventId])
  @@index([processedAt])
}
```

### 1.4 CouponRedemption model (schema only — service built in Phase 3)

```prisma
model CouponRedemption {
  id              String   @id @default(cuid())
  tenantId        String
  promotionId     String
  consumerId      String
  orderId         String
  couponCode      String?
  discountAmountPaise Int
  redeemedAt      DateTime @default(now())

  @@index([tenantId, promotionId])
  @@index([consumerId])
  @@index([orderId])
}
```

### 1.5 CodOtpVerification model

```prisma
model CodOtpVerification {
  id              String   @id @default(cuid())
  orderId         String  @unique
  phone           String
  otpHash         String   // bcrypt hash of OTP
  expiresAt       DateTime
  verifiedAt      DateTime?
  attempts        Int      @default(0)
  maxAttempts     Int      @default(3)
  createdAt       DateTime @default(now())

  @@index([orderId])
}
```

Add reverse relations to `Tenant`, `AssetStorefront`, `AssetConsumer`, `Cart`, `Promotion`:

```prisma
// Tenant
  marketplaceOrders    MarketplaceOrder[]
  orderStatusHistory   OrderStatusHistory[]
  webhookEvents        WebhookEvent[]
  couponRedemptions    CouponRedemption[]

// AssetStorefront
  marketplaceOrders    MarketplaceOrder[]

// AssetConsumer
  marketplaceOrders    MarketplaceOrder[]

// Cart (add to existing)
  marketplaceOrder     MarketplaceOrder?

// Promotion
  couponRedemptions    CouponRedemption[]
```

Run: `bun run db:push`

---

## STEP 2 — Extend Cart Model

Add 12 fields to existing `Cart` model:

```prisma
  // ─── Phase 1B: Checkout extensions ──────────────────────────────────
  consumerId        String?   // FK to AssetConsumer (for ASSET carts)
  storefrontId      String?   // The storefront this cart belongs to
  deliveryMode      String?   // porter_delivery|click_collect|self_delivery
  deliveryAddressJson String? // JSON: {name, phone, line1, line2, city, state, pincode, lat, lng, instructions}
  deliveryCharge    Float     @default(0)
  deliveryEtaMin    Int?
  appliedCouponCode String?   // One coupon per cart (Phase 3 implements)
  appliedPromotionsJson String? // JSON: [{promotionId, type, amountSaved}]
  platformFeePaise  Int       @default(0)
  gstBreakupJson    String?   // JSON: {cgst, sgst, igst, totalTax}
  grandTotalPaise    Int       @default(0)
  idempotencyKey    String?   // Client-generated UUID for the eventual order
```

Add relations:
```prisma
  consumer          AssetConsumer? @relation(fields: [consumerId], references: [id], onDelete: Cascade)
  storefront        AssetStorefront? @relation(fields: [storefrontId], references: [id], onDelete: Cascade)
```

Run: `bun run db:push`

---

## STEP 3 — Cart Service

**New file:** `src/lib/cart-service.ts`

### Functions:

```typescript
// Create an empty cart for a consumer on a specific storefront
export async function createCart(consumerId: string, storefrontId: string): Promise<Cart>

// Get the consumer's current active cart (status=draft)
export async function getCart(consumerId: string): Promise<Cart | null>

// Add an item to cart. Validates: listing isPublished, listing has stock, quantity within min/max order qty.
// Attaches refund policy snapshot (via refund-policy-service.snapshotPolicy).
// Computes line total (sellingPrice * quantity + variant price delta).
// Reserves stock (decrements InventoryItem.quantityInStock if linked).
export async function addItemToCart(consumerId: string, listingId: string, variantId?: string, quantity?: number): Promise<Cart>

// Update item quantity (0 = remove). Re-reserves stock.
export async function updateItemQty(consumerId: string, listingId: string, quantity: number): Promise<Cart>

// Remove item from cart. Releases reserved stock.
export async function removeItemFromCart(consumerId: string, listingId: string): Promise<Cart>

// Clear all items from cart. Release all reserved stock.
export async function clearCart(consumerId: string): Promise<void>

// Compute cart totals: subtotal, GST (per line, based on gstRate + isInclusiveGst), delivery charge, platform fee, grand total.
// Platform fee model: per plan tier (student: ₹0, starter/growth: 0.5% + ₹1, professional: 0.4% + ₹1, business: 0.3% + ₹1).
// All amounts in paise.
export async function computeCartTotals(cartId: string): Promise<{
  subtotalPaise: number
  discountAmountPaise: number
  deliveryChargePaise: number
  platformFeePaise: number
  cgstAmountPaise: number
  sgstAmountPaise: number
  igstAmountPaise: number
  roundOffPaise: number
  grandTotalPaise: number
  gstBreakupJson: string
}>

// Apply coupon (stub for Phase 3 — returns "Coupons not yet supported")
export async function applyCoupon(consumerId: string, couponCode: string): Promise<Cart>

// Remove coupon (stub for Phase 3)
export async function removeCoupon(consumerId: string): Promise<Cart>

// Get delivery quote from Porter (calls porter-service.getQuote)
// Returns delivery charge + ETA based on pickup (storefront lat/lng) + drop (delivery address lat/lng)
export async function getDeliveryQuote(cartId: string, deliveryMode: string, deliveryAddress: any): Promise<{
  deliveryCharge: number
  deliveryEtaMin: number
  porterQuoteId?: string
}>

// Validate cart for checkout: all items in stock, delivery address present, payment method valid
export async function validateCartForCheckout(cartId: string, deliveryMode: string, paymentMethod: string): Promise<{
  valid: boolean
  errors: string[]
}>

// Reserve stock (set Cart.status = "confirmed", decrement InventoryItem for each linked listing)
export async function reserveStock(cartId: string): Promise<void>

// Release stock (restore InventoryItem for each linked listing, set Cart.status = "cancelled")
// Called on payment failure or order cancellation
export async function releaseStock(cartId: string): Promise<void>
```

---

## STEP 4 — Razorpay Client Factory

**New file:** `src/lib/razorpay-client.ts`

```typescript
import Razorpay from "razorpay"
import { db } from "./db"
import { decrypt } from "./integrations/credential-vault"

// Cache of Razorpay instances per tenant
const instances = new Map<string, Razorpay>()

// Get a Razorpay instance for a specific tenant using their configured keys
export async function getTenantRazorpay(tenantId: string): Promise<Razorpay | null> {
  if (instances.has(tenantId)) return instances.get(tenantId)!

  const config = await db.tenantPaymentConfig.findUnique({ where: { tenantId } })
  if (!config || !config.keyIdEncrypted || !config.keySecretEncrypted) return null

  const keyId = decrypt(config.keyIdEncrypted)
  const keySecret = decrypt(config.keySecretEncrypted)

  const instance = new Razorpay({ key_id: keyId, key_secret: keySecret })
  instances.set(tenantId, instance)
  return instance
}

// Get the platform Razorpay instance (MindStack's account for v1 collect-then-payout)
export function getPlatformRazorpay(): Razorpay {
  const keyId = process.env.RAZORPAY_KEY_ID!
  const keySecret = process.env.RAZORPAY_KEY_SECRET!
  return new Razorpay({ key_id: keyId, key_secret: keySecret })
}
```

---

## STEP 5 — Payment Service

**New file:** `src/lib/payment-service.ts`

### Functions:

```typescript
// Create a Razorpay order (v1: use platform account, note tenantId + platformFeePaise)
export async function createRazorpayOrder(params: {
  tenantId: string
  amountPaise: number
  notes: { orderId: string; tenantId: string; platformFeePaise: number }
}): Promise<{ razorpayOrderId: string; razorpayAmount: number; razorpayKey: string }>

// Verify Razorpay payment signature (client-side verification after checkout)
export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string
  razorpayPaymentId: string
  razorpaySignature: string
  webhookSecret: string
}): boolean

// Verify Razorpay webhook signature (server-side, HMAC SHA-256)
export function verifyWebhookSignature(payload: string, signature: string, webhookSecret: string): boolean

// Process a webhook event (deduplicate via eventId, route to handler)
export async function processWebhookEvent(event: {
  webhookSource: string
  eventId: string
  eventType: string
  payload: string
  signature?: string
}): Promise<{ processed: boolean; error?: string }>

// Handle payment.captured event → update order, trigger fulfilment
export async function handlePaymentCaptured(orderId: string, paymentId: string): Promise<void>

// Handle payment.failed event → cancel order, release inventory
export async function handlePaymentFailed(orderId: string, reason: string): Promise<void>

// Handle refund.processed event → update OrderRefund (stub for Phase 2)
export async function handleRefundProcessed(refundId: string, status: string): Promise<void>

// Handle payout.processed event → update settlement (stub for Phase 2)
export async function handlePayoutProcessed(payoutId: string, status: string): Promise<void>
```

### Webhook processing logic:

1. Compute signature: `crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex')`
2. Compare with `X-Razorpay-Signature` header
3. If mismatch → log to WebhookEvent with error, return 400
4. Insert into WebhookEvent with `eventId` unique constraint
   - If insert fails (duplicate) → return 200 (idempotent — already processed)
5. Parse event type
6. Route to handler:
   - `payment.authorized` → set `paymentStatus = authorized`
   - `payment.captured` → `handlePaymentCaptured` (update order + trigger fulfilment)
   - `payment.failed` → `handlePaymentFailed` (cancel + release inventory)
   - `payment.refunded` → `handleRefundProcessed`
   - `refund.processed` → `handleRefundProcessed`
   - `payment.dispute.created` → alert admin + tenant
   - `payout.processed` → `handlePayoutProcessed` (Phase 2)
   - `payout.failed` → alert admin (Phase 2)
7. Mark `processedAt`

---

## STEP 6 — Checkout Service

**New file:** `src/lib/checkout-service.ts`

### Functions:

```typescript
// Initiate checkout — validate cart, create MarketplaceOrder, reserve stock, create Razorpay order
export async function initiateCheckout(params: {
  consumerId: string
  idempotencyKey: string
  deliveryMode: string
  deliveryAddress: any
  paymentMethod: string // upi|card|netbanking|cod|wallet
  appliedCouponCode?: string
}): Promise<{
  orderId: string
  orderNumber: string
  razorpayOrderId: string
  razorpayAmount: number
  razorpayKey: string
}>

// Confirm payment (client-side verification after Razorpay checkout)
export async function confirmPayment(params: {
  consumerId: string
  orderId: string
  razorpayPaymentId: string
  razorpaySignature: string
}): Promise<{ ok: boolean; orderState: string }>

// Handle COD checkout — generate OTP, send via SMS
export async function handleCodCheckout(consumerId: string, orderId: string): Promise<{ otpSent: boolean }>

// Verify COD OTP — on success, mark order as confirmed
export async function verifyCodOtp(consumerId: string, orderId: string, otp: string): Promise<{ verified: boolean }>

// Cancel order by consumer (before merchant acceptance — full refund; after rider assignment — refund minus fee, Phase 2)
export async function cancelOrderByConsumer(consumerId: string, orderId: string, reason: string): Promise<void>
```

### initiateCheckout flow:

1. Check idempotency: if `MarketplaceOrder` with `idempotencyKey` exists → return existing order (don't create duplicate)
2. Get consumer's cart → validate not empty
3. Validate cart for checkout (stock, address, payment method)
4. Compute final totals (subtotal, GST, delivery, platform fee, grand total) — all in paise
5. Create `MarketplaceOrder`:
   - orderState = "placed"
   - paymentStatus = "pending"
   - fulfillmentStatus = "not_required" (or "preparing" if delivery)
   - Snapshot: customer, items (with refund policy snapshot per item), delivery
   - Financial: all amounts in paise
   - idempotencyKey
6. Reserve stock (decrement inventory)
7. If paymentMethod = "upi" | "card" | "netbanking":
   - Call `createRazorpayOrder` → get razorpayOrderId
   - Update order.razorpayOrderId
   - Return { orderId, orderNumber, razorpayOrderId, razorpayAmount, razorpayKey }
8. If paymentMethod = "cod":
   - Call `handleCodCheckout` → generate OTP, send SMS
   - Set paymentStatus = "cod_pending"
   - Return { orderId, orderNumber, otpSent: true }

### confirmPayment flow:

1. Verify signature: `verifyRazorpayPaymentSignature(...)`
2. If valid → update order: razorpayPaymentId, razorpaySignature, paymentStatus = "captured"
3. Append to OrderStatusHistory (track: "payment", to: "captured")
4. Trigger fulfilment (Phase 1C adds merchant notification; Phase 2 adds Porter)
5. Generate UniversalInvoice (Phase 1C adds invoice service)
6. Return { ok: true, orderState: "confirmed" }

---

## STEP 7 — COD OTP Service

**New file:** `src/lib/cod-otp-service.ts`

```typescript
// Generate 4-digit OTP
export function generateOtp(): string

// Hash OTP (bcrypt)
export function hashOtp(otp: string): string

// Verify OTP against stored hash
export function verifyOtp(otp: string, hash: string): boolean

// Store OTP for an order (with 5-min expiry)
export async function storeOtp(orderId: string, phone: string, otp: string): Promise<void>

// Send OTP via SMS
export async function sendOtpSms(phone: string, otp: string): Promise<boolean>

// Verify OTP for an order (with attempt limit + expiry check)
export async function verifyOrderOtp(orderId: string, otp: string): Promise<{ verified: boolean; reason?: string }>
```

---

## STEP 8 — SMS Service

**New file:** `src/lib/sms-service.ts`

```typescript
// Send SMS via MSG91 (or stub in dev mode)
export async function sendSms(phone: string, message: string): Promise<{ success: boolean; messageId?: string }>

// Send OTP SMS
export async function sendOtpSms(phone: string, otp: string): Promise<{ success: boolean }>

// Send order confirmation SMS
export async function sendOrderConfirmationSms(phone: string, orderNumber: string, amount: number): Promise<{ success: boolean }>

// Send delivery confirmation SMS (Phase 2)
export async function sendDeliveryConfirmationSms(phone: string, orderNumber: string): Promise<{ success: boolean }>
```

Dev mode: if `MSG91_API_KEY` not set, log to console.

---

## STEP 9 — Consumer Cart API Routes

**New files under `src/app/api/v1/asset/consumer/`:**

All require `Authorization: Bearer <firebase_id_token>` (AssetConsumer auth via existing `verifyFirebaseIdToken`).

```
POST   /cart                          — create cart (body: { storefrontId })
GET    /cart                          — get current cart
POST   /cart/items                    — add item (body: { listingId, variantId?, quantity })
PATCH  /cart/items/:listingId         — update qty (body: { quantity })
DELETE /cart/items/:listingId         — remove item
POST   /cart/coupon                   — apply coupon (stub)
DELETE /cart/coupon                   — remove coupon (stub)
POST   /cart/quote                    — get delivery quote (body: { deliveryMode, deliveryAddress })
```

---

## STEP 10 — Consumer Checkout + Order API Routes

**New files under `src/app/api/v1/asset/consumer/`:**

```
POST   /cart/checkout                 — initiate checkout (body: { idempotencyKey, deliveryMode, deliveryAddress, paymentMethod })
POST   /orders/:id/confirm-payment    — confirm payment (body: { razorpayPaymentId, razorpaySignature })
POST   /orders/:id/cod-otp            — request COD OTP (body: {})
POST   /orders/:id/cod-verify         — verify COD OTP (body: { otp })
GET    /orders                        — list my orders (query: ?status=active|completed|cancelled&page=1)
GET    /orders/:id                    — order detail + tracking
POST   /orders/:id/cancel             — cancel order (body: { reason })
POST   /orders/:id/grievance          — file grievance (stub for Phase 4)
```

---

## STEP 11 — Webhook API Route

**New file:** `src/app/api/v1/orders/webhook/razorpay/route.ts`

```typescript
export async function POST(req: NextRequest) {
  const body = await req.text() // raw body for signature verification
  const signature = req.headers.get("x-razorpay-signature")
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET!

  // Verify signature
  if (!verifyWebhookSignature(body, signature!, webhookSecret)) {
    return new NextResponse("Invalid signature", { status: 400 })
  }

  const event = JSON.parse(body)
  const result = await processWebhookEvent({
    webhookSource: "razorpay",
    eventId: event.event_id,
    eventType: event.event,
    payload: body,
    signature,
  })

  // Always return 200 (even on errors) to prevent Razorpay retries
  return NextResponse.json({ processed: result.processed })
}
```

---

## STEP 12 — Merchant Order List API (basic)

**New files under `src/app/api/v1/orders/`:**

```
GET    /                              — list tenant's orders (query: ?status&page)
GET    /:id                           — order detail
```

These require tenant auth (getAuthContext). Full accept/reject/pack/dispatch APIs are Phase 1C.

---

## STEP 13 — Tests

**New file:** `tests/cart-service.test.ts` (~25 assertions)

1. `createCart` + `getCart` — happy path
2. `addItemToCart` — happy path + stock validation + refund policy snapshot attached
3. `addItemToCart` — out of stock throws
4. `addItemToCart` — quantity below minOrderQty throws
5. `addItemToCart` — quantity above maxOrderQty throws
6. `updateItemQty` — update + remove (qty=0)
7. `removeItemFromCart` — item removed + stock released
8. `computeCartTotals` — subtotal, GST (inclusive + exclusive), platform fee per plan tier, grand total
9. `validateCartForCheckout` — out of stock, invalid delivery address, invalid payment method
10. `reserveStock` + `releaseStock` — inventory decrement/restore
11. Idempotency — same `idempotencyKey` doesn't create duplicate order
12. Cart is single-store — cannot add items from a different storefront

**New file:** `tests/payment-service.test.ts` (~20 assertions)

1. `createRazorpayOrder` — mock Razorpay API, returns order ID
2. `verifyRazorpayPaymentSignature` — valid signature + invalid signature
3. `verifyWebhookSignature` — valid + invalid
4. `processWebhookEvent` — deduplication via eventId (second insert fails)
5. `handlePaymentCaptured` — order state transition (pending → captured → confirmed)
6. `handlePaymentFailed` — order cancel + inventory release
7. Webhook signature mismatch → log + return 400
8. All 14 Razorpay event types routed to correct handler (or stub)

**New file:** `tests/cod-otp-service.test.ts` (~10 assertions)

1. `generateOtp` — 4 digits
2. `hashOtp` + `verifyOtp` — happy path + wrong OTP
3. `storeOtp` + `verifyOrderOtp` — happy path
4. Expired OTP → verification fails
5. Max attempts (3) → blocked
6. `sendOtpSms` — dev mode (console.log) + prod mode (mock MSG91)

---

## STEP 14 — Acceptance

```bash
cd /home/z/my-project
bun run db:push                              # New models + extended Cart
bun run lint                                  # 0 errors
bun tests/cart-service.test.ts              # 25 assertions pass
bun tests/payment-service.test.ts           # 20 assertions pass
bun tests/cod-otp-service.test.ts            # 10 assertions pass
bun run dev &                                # Dev server compiles
# API test: POST /api/v1/asset/consumer/cart → create cart
# API test: POST /api/v1/asset/consumer/cart/items → add item
# API test: POST /api/v1/asset/consumer/cart/checkout → returns razorpayOrderId
# API test: POST /api/v1/orders/webhook/razorpay → handles payment.captured (mock)
# All 22 existing admin tests still pass (no regression)
# Agent Browser: /asset/[slug] → add to cart (API call) → checkout → Razorpay test mode
```

---

## CRITICAL — DO NOT

- DO NOT build the admin marketplace-orders UI (that's Phase 1C)
- DO NOT build the merchant accept/reject/pack/dispatch APIs (that's Phase 1C)
- DO NOT build the Porter delivery integration (that's Phase 2)
- DO NOT build the returns/refunds workflow (that's Phase 2)
- DO NOT build the promotions engine (that's Phase 3 — coupon stubs are fine for now)
- DO NOT store plaintext Razorpay keys (use existing TenantPaymentConfig encryption)
- DO NOT skip webhook signature verification (security critical — fake webhooks = fake orders)
- DO NOT skip idempotency (duplicate orders = double charging — use `idempotencyKey` unique constraint)
- DO NOT skip the 3-track state machine (order/payment/fulfillment are independent — never collapse)
- DO NOT use float for money (use paise — Int — to avoid rounding errors)
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

Phase 1C will build the order management layer. It depends on:
- `MarketplaceOrder` model (created in this phase) — with 3-track state machine
- `OrderStatusHistory` (created in this phase) — append-only status log
- `WebhookEvent` (created in this phase) — webhook dedup
- Payment verification (built in this phase) — `handlePaymentCaptured` triggers fulfilment
- Cart service (built in this phase) — `reserveStock` + `releaseStock`

Phase 1C will add:
- Order service (accept, reject, pack, dispatch, cancel, auto-reject timeout)
- Invoice auto-generation (UniversalInvoice with GST split)
- Merchant order management APIs (accept/reject/pack/dispatch)
- Admin marketplace-orders dashboard + list + detail
- Notification service (push + WhatsApp + SMS)
- Cron jobs (auto-reject timeout, release stock for failed payments, poll pending payments)

The next agent (Phase 1C implementer) should read this phase's worklog entry to understand what was built. The key artifacts:
- `src/lib/cart-service.ts` — cart CRUD + totals + stock reservation
- `src/lib/payment-service.ts` — Razorpay integration + webhook handling
- `src/lib/checkout-service.ts` — checkout flow + COD OTP
- `src/lib/cod-otp-service.ts` — COD OTP generation/verification
- `src/lib/sms-service.ts` — SMS sending
- `src/lib/razorpay-client.ts` — per-tenant + platform Razorpay instances
- `MarketplaceOrder` model with 3-track state machine
- `WebhookEvent` deduplication table

---

**END OF PHASE 1B PROMPT**
