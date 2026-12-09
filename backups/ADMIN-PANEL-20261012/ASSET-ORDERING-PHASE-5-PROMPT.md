# ASSET Ordering Flow — Phase 5 Implementation Prompt
## Scale — Consumer Wallet + ONDC + BNPL + Loyalty + Cross-Vertical + B2B + Dynamic Pricing

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 2.2 (Non-Goals), 9 (Phase 5) before starting.
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` — read section 5 (ONDC / Beckn) before starting.
> **Previous phase:** Phase 4 (compliance + grievance SLA + place of supply + e-invoice + AI). Read Phase 4's worklog entry first.
> **Estimated effort:** Ongoing, ~4,000 LOC, ~83 test assertions.
> **Goal:** Build the scale layer — consumer wallet (store credit + refund to wallet), ONDC Seller NP adapter (Beckn protocol), dynamic pricing engine, loyalty integration, cross-vertical intelligence, B2B bulk ordering, and BNPL (Razorpay Pay Later).

---

## MISSION

After Phase 4, the ASSET marketplace is fully functional + legally compliant. Consumers can discover products, see refund policies, order, pay (UPI/card/COD), get Porter delivery, return/refund, file grievances, see reviews, use coupons, reorder. Merchants get settled, manage returns, manage grievances. Admin has full oversight + compliance dashboard.

This phase builds the SCALE layer — features that take MindStack from "works" to "scales":
- **Consumer wallet**: store credit from refunds, wallet payments at checkout, wallet balance visible in ASSET app
- **ONDC Seller NP adapter**: list MindStack tenants' products on ONDC (India's open commerce network) — consumers on ONDC apps (Paytm, PhonePe, etc.) can discover + order from MindStack merchants
- **Dynamic pricing engine**: time-of-day, weather, demand, inventory-level, day-of-week, holiday-based pricing rules
- **Loyalty integration**: tier-based discounts (bronze/silver/gold/platinum), earn points on orders, redeem points for discount
- **Cross-vertical intelligence**: "your salon customer also orders from this kirana" — recommendations across stores + verticals
- **B2B bulk ordering**: businesses ordering from other businesses with GSTIN, e-invoice, NET 30/60 payment terms
- **BNPL**: Razorpay Pay Later — consumers can "buy now, pay later"

After this phase, MindStack ASSET is a fully scaled marketplace: consumers have wallets + loyalty + BNPL, merchants have dynamic pricing + ONDC reach + B2B customers, and the platform has cross-vertical intelligence.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §2.2** — Non-Goals (ONDC is Phase 5, BNPL is Phase 5)
2. **PRD §9** — Implementation Phases (Phase 5 — Scale)
3. **PRD §11** — Edge Cases (B2B, BNPL, wallet)
4. **Research §5** — India-Specific Requirements (ONDC / Beckn protocol)
5. **`/home/z/my-project/prisma/schema.prisma`** — existing `ConsumerWallet` + `WalletTransaction` models (Phase 1A — schema only), `MarketplaceOrder` (Phase 1B), `UniversalInvoice` (with e-invoice), `Customer` (with loyalty fields), `UniversalPayment` (with method = "loyalty" | "wallet")
6. **`/home/z/my-project/src/lib/order-service.ts`** — Phase 1C (order creation)
7. **`/home/z/my-project/src/lib/checkout-service.ts`** — Phase 1B (checkout — add wallet + BNPL payment methods)
8. **`/home/z/my-project/src/lib/payment-service.ts`** — Phase 1B (Razorpay — add BNPL)
9. **`/home/z/my-project/src/lib/returns-refunds-service.ts`** — Phase 2 (refund to wallet option)
10. **`/home/z/my-project/src/lib/place-of-supply-service.ts`** — Phase 4 (for B2B inter-state orders)
11. **`/home/z/my-project/src/lib/e-invoice-service.ts`** — Phase 4 (for B2B e-invoices)

---

## PREREQUISITES

- Phase 1A + 1B + 1C + 2 + 3 + 4 complete
- `ConsumerWallet` + `WalletTransaction` models exist (Phase 1A — schema only)
- `Customer` model with loyalty fields exists
- All prior tests pass
- Dev server running on port 3000
- For ONDC: ONDC Seller NP credentials (subscriber_id, keys) — or sandbox
- For BNPL: Razorpay Pay Later enabled on platform account

```bash
cd /home/z/my-project
bun run lint
bun run db:push
# Verify Phase 1-4 tests pass
bun tests/grievance-service.test.ts && bun tests/place-of-supply.test.ts && bun tests/e-invoice.test.ts
```

---

## STEP 1 — New Prisma Models

### 1.1 B2BOrder model

```prisma
model B2BOrder {
  id              String   @id @default(cuid())
  tenantId        String   // seller tenant
  buyerTenantId   String   // buyer tenant (another MindStack tenant)
  orderNumber     String   // "B2B-2026-0001"
  itemsJson       String   // [{listingId, title, quantity, unitPrice, lineTotal, hsn, gstRate}]
  totalAmountPaise Int
  cgstAmountPaise  Int      @default(0)
  sgstAmountPaise  Int      @default(0)
  igstAmountPase  Int      @default(0)
  grandTotalPaise  Int
  buyerGstin      String
  placeOfSupply   String   // buyer state
  isIntraState    Boolean
  paymentTerms    String   @default("net_30") // net_30|net_60|prepaid
  paymentStatus   String   @default("pending") // pending|partial|paid|overdue
  paidAmountPaise Int      @default(0)
  paidAt          DateTime?
  dueAt           DateTime?
  status          String   @default("draft") // draft|placed|accepted|shipped|delivered|completed|cancelled
  invoiceId       String?  // FK to UniversalInvoice (with e-invoice IRN)
  deliveryOrderId String?  // FK to DeliveryOrder (Porter)
  notes           String?
  createdBy        String?
  placedAt        DateTime @default(now())
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant   @relation("B2BSeller", fields: [tenantId], references: [id], onDelete: Cascade)
  buyerTenant     Tenant   @relation("B2BBuyer", fields: [buyerTenantId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([buyerTenantId])
  @@index([status])
  @@index([paymentStatus])
}
```

### 1.2 OndcListingSync model

```prisma
model OndcListingSync {
  id              String   @id @default(cuid())
  tenantId        String
  listingId       String
  ondcProductId   String?  // ONDC's product ID
  ondcStoreId     String?  // ONDC's store ID
  syncStatus      String   @default("pending") // pending|synced|failed|delisted
  lastSyncAt      DateTime?
  ondcMetadata    String?  // JSON: ONDC catalog entry
  errorMessage    String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@unique([tenantId, listingId])
  @@index([tenantId, syncStatus])
}
```

### 1.3 OndcOrder model

```prisma
model OndcOrder {
  id              String   @id @default(cuid())
  tenantId        String
  ondcOrderId     String  @unique
  ondcBuyerNpName String  // e.g. "Paytm", "PhonePe"
  marketplaceOrderId String? // FK to MarketplaceOrder (created when ONDC order is received)
  itemsJson       String  // ONDC order items
  totalAmountPaise Int
  status          String   @default("received") // received|confirmed|cancelled|fulfilled
  paymentStatus   String   @default("pending")
  fulfillmentStatus String @default("not_required")
  rawPayload      String   // raw ONDC Beckn payload
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([ondcOrderId])
}
```

### 1.4 DynamicPriceRule model

```prisma
model DynamicPriceRule {
  id              String   @id @default(cuid())
  tenantId        String
  listingId       String?  // null = all listings for tenant
  ruleType        String   // time_of_day|weather|demand|inventory_level|day_of_week|holiday
  conditionJson   String   // JSON: rule-specific conditions
  priceMultiplier Float    // e.g. 0.9 = 10% off, 1.1 = 10% premium
  fixedPricePaise  Int?    // override multiplier with fixed price (optional)
  isActive        Boolean  @default(true)
  priority        Int      @default(0) // higher = evaluated first
  startDate       DateTime?
  endDate         DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, isActive])
  @@index([tenantId, listingId])
}
```

### 1.5 TenantOndcConfig model

```prisma
model TenantOndcConfig {
  id              String   @id @default(cuid())
  tenantId        String  @unique
  subscriberId    String  // ONDC subscriber ID
  publicKeyEncrypted String? // AES-256-GCM encrypted
  privateKeyEncrypted String?
  ondcRegistryUrl String  // ONDC registry URL (sandbox or prod)
  isActive        Boolean  @default(false)
  lastSyncAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}
```

Add reverse relations to `Tenant`:
```prisma
  b2bOrdersAsSeller   B2BOrder[]        @relation("B2BSeller")
  b2bOrdersAsBuyer    B2BOrder[]        @relation("B2BBuyer")
  ondcListingSyncs    OndcListingSync[]
  ondcOrders          OndcOrder[]
  dynamicPriceRules   DynamicPriceRule[]
  ondcConfig          TenantOndcConfig?
```

Run: `bun run db:push`

---

## STEP 2 — Consumer Wallet Service

**New file:** `src/lib/wallet-service.ts`

### Functions:

```typescript
// Get or create wallet for a consumer
export async function getOrCreateWallet(consumerId: string): Promise<ConsumerWallet>

// Get wallet balance
export async function getWalletBalance(consumerId: string): Promise<number> // in paise

// Credit wallet (add store credit)
export async function creditWallet(params: {
  consumerId: string
  amountPaise: number
  reason: string // refund|store_credit|topup|adjustment
  referenceType?: string // order_refund|admin_adjustment|topup
  referenceId?: string
  notes?: string
}): Promise<WalletTransaction>

// Debit wallet (use credit for purchase)
export async function debitWallet(params: {
  consumerId: string
  amountPaise: number
  reason: string // purchase|adjustment|expiry
  referenceType?: string // purchase
  referenceId?: string // orderId
  notes?: string
}): Promise<WalletTransaction>
// Validates: sufficient balance

// Get wallet transaction history (ledger)
export async function getWalletTransactions(consumerId: string, pagination: { limit: number; offset: number }): Promise<{ rows: WalletTransaction[]; total: number }>

// Use wallet balance for an order
export async function useWalletForOrder(consumerId: string, orderId: string, amountPaise: number): Promise<WalletTransaction>

// Refund to wallet (store credit option from Phase 2 returns-refunds)
export async function refundToWallet(consumerId: string, orderId: string, amountPaise: number): Promise<WalletTransaction>

// Expire wallet credits older than 1 year (cron — DPDP Act compliance)
export async function expireWalletCredits(): Promise<{ expired: number; totalPaise: number }>
```

### Update returns-refunds (Phase 2):

**Update:** `src/lib/returns-refunds-service.ts`

In `processRefund`, when `refundMethod = "store_credit"`:
```typescript
if (refundMethod === "store_credit") {
  // Add 10% bonus for choosing store credit (encourages retention)
  const bonusPaise = Math.round(refundAmountPaise * 0.1)
  await creditWallet({
    consumerId,
    amountPaise: refundAmountPaise + bonusPaise,
    reason: "store_credit",
    referenceType: "order_refund",
    referenceId: refund.id,
    notes: `Refund + 10% store credit bonus for order ${orderNumber}`,
  })
}
```

### Update checkout (Phase 1B):

**Update:** `src/lib/checkout-service.ts`

In `initiateCheckout`, add "wallet" as payment method:
```typescript
if (paymentMethod === "wallet") {
  const balance = await getWalletBalance(consumerId)
  if (balance < grandTotalPaise) {
    throw new Error("Insufficient wallet balance. Please top up or choose another payment method.")
  }
  // Debit wallet
  await debitWallet({
    consumerId,
    amountPaise: grandTotalPaise,
    reason: "purchase",
    referenceType: "order",
    referenceId: order.id,
  })
  // Mark payment as captured
  order.paymentStatus = "captured"
  order.paymentMethod = "wallet"
  // Trigger fulfilment (same as Razorpay captured)
  await handlePaymentCaptured(order.id, "wallet")
}
```

---

## STEP 3 — ONDC Seller NP Adapter

**New file:** `src/lib/ondc-seller-np-service.ts`

### Functions:

```typescript
// Sync a single ASSET listing to ONDC catalog
export async function syncListingToOndc(listingId: string): Promise<{ ondcProductId: string; syncStatus: string }>
// Map AssetListing → ONDC product schema:
// - descriptor: { name, short_desc, long_desc, images }
// - price: { currency, value }
// - category_id
// - provider: { id (storefrontId), descriptor, locations }
// Call ONDC Seller NP API (Beckn protocol /search → /select → /init → /confirm)
// Store sync status in OndcListingSync

// Bulk sync all active listings for a tenant
export async function syncAllListings(tenantId: string): Promise<{ synced: number; failed: number; skipped: number }>

// Update ONDC price (when sellingPrice changes)
export async function updateOndcPrice(listingId: string): Promise<void>

// Update ONDC inventory (when quantityInStock changes)
export async function updateOndcInventory(listingId: string): Promise<void>

// Delist from ONDC (out of stock or tenant paused)
export async function delistFromOndc(listingId: string): Promise<void>

// Handle an order received from ONDC Buyer NP
export async function handleOndcOrder(params: {
  tenantId: string
  ondcOrderId: string
  ondcBuyerNpName: string
  items: any[]
  deliveryAddress: any
  totalAmountPaise: number
  rawPayload: string
}): Promise<{ marketplaceOrderId: string }>
// Creates OndcOrder + MarketplaceOrder (same flow as consumer checkout, but paymentStatus = "captured" — ONDC handles payment)

// Confirm ONDC order (send confirmation back to ONDC Buyer NP)
export async function confirmOndcOrder(ondcOrderId: string): Promise<void>

// Cancel ONDC order
export async function cancelOndcOrder(ondcOrderId: string, reason: string): Promise<void>

// Update ONDC order status (sent to Buyer NP)
export async function updateOndcOrderStatus(ondcOrderId: string, status: string): Promise<void>
```

### ONDC Beckn protocol actions:

The ONDC Seller NP must handle these Beckn actions from Buyer NPs:
- `/search` — Buyer searches for products → return matching listings
- `/select` — Buyer selects items → return detailed pricing + availability
- `/init` — Buyer initializes order → return order draft
- `/confirm` — Buyer confirms order → create order + return confirmation
- `/status` — Buyer checks order status → return current status
- `/cancel` — Buyer cancels → process cancellation
- `/update` — Buyer updates → process update
- `/rating` — Buyer rates → store rating
- `/support` — Buyer requests support → return contact info

### Webhook endpoints for ONDC:

**New files under `src/app/api/v1/ondc/`:**

```
POST   /search                       — Buyer NP search
POST   /select                       — Buyer NP select
POST   /init                         — Buyer NP init
POST   /confirm                       — Buyer NP confirm (creates order)
POST   /status                       — Buyer NP status check
POST   /cancel                       — Buyer NP cancel
POST   /update                       — Buyer NP update
POST   /rating                       — Buyer NP rating
POST   /support                       — Buyer NP support request
```

All verify ONDC signature with `TenantOndcConfig.publicKeyEncrypted`.

---

## STEP 4 — ONDC Buyer NP Adapter (optional — ambitious)

**New file:** `src/lib/ondc-buyer-np-service.ts`

### Functions:

```typescript
// Search across all ONDC Seller NPs (MindStack acts as Buyer NP)
export async function searchOndcCatalog(query: string, filters?: any): Promise<any[]>

// Get product detail from ONDC Seller NP
export async function selectOndcProduct(productId: string, sellerNpId: string): Promise<any>

// Initialize order with Seller NP
export async function initOndcOrder(items: any[], deliveryAddress: any): Promise<any>

// Confirm order with Seller NP
export async function confirmOndcOrder(orderId: string): Promise<any>

// Track ONDC order
export async function trackOndcOrder(orderId: string): Promise<any>

// Cancel ONDC order
export async function cancelOndcOrder(orderId: string, reason: string): Promise<void>

// Rate ONDC order
export async function rateOndcOrder(orderId: string, rating: number, review?: string): Promise<void>
```

Note: This makes MindStack an ONDC Buyer NP — consumers on the ASSET app can order from ANY ONDC Seller NP (not just MindStack tenants). This is the most ambitious part + may be deferred to a sub-phase.

---

## STEP 5 — Dynamic Pricing Engine

**New file:** `src/lib/dynamic-pricing-service.ts`

### Functions:

```typescript
// Evaluate dynamic price for a listing (applies all active rules)
export async function evaluatePriceRules(listingId: string, context?: {
  currentTime?: Date
  weather?: string // sunny|rainy|cloudy|hot|cold
  demandLevel?: number // 0-100 (from order velocity)
}): Promise<{
  finalPricePaise: number
  originalPricePaise: number
  appliedRules: Array<{ ruleId: string; ruleType: string; priceEffect: string; multiplier?: number; fixedPrice?: number }>
}>

// Create a price rule
export async function createPriceRule(tenantId: string, data: {
  listingId?: string
  ruleType: "time_of_day" | "weather" | "demand" | "inventory_level" | "day_of_week" | "holiday"
  conditionJson: string // JSON: rule-specific conditions
  priceMultiplier?: number
  fixedPricePaise?: number
  priority?: number
  startDate?: Date
  endDate?: Date
}): Promise<DynamicPriceRule>

// List price rules for a tenant
export async function listPriceRules(tenantId: string, filters: { isActive?: boolean; listingId?: string; ruleType?: string }): Promise<DynamicPriceRule[]>

// Update a price rule
export async function updatePriceRule(tenantId: string, ruleId: string, patch: any): Promise<DynamicPriceRule>

// Delete a price rule
export async function deletePriceRule(tenantId: string, ruleId: string): Promise<void>

// Get price rule history (audit log of price changes for a listing)
export async function getPriceRuleHistory(listingId: string, dateRange: { from: Date; to: Date }): Promise<any[]>
```

### Rule types + condition examples:

| Rule type | Condition JSON | Effect |
|---|---|---|
| time_of_day | `{"startHour": 14, "endHour": 17}` (2-5 PM) | 0.9 (10% off — afternoon slump) |
| weather | `{"weather": "rainy"}` | 0.95 (5% off — rainy day boost) |
| demand | `{"minDemandLevel": 80}` (high demand) | 1.1 (10% premium — surge) |
| inventory_level | `{"maxStockPct": 10}` (low stock) | 1.05 (5% premium — scarcity) |
| inventory_level | `{"minStockPct": 90}` (high stock) | 0.9 (10% off — clearance) |
| day_of_week | `{"days": [0, 6]}` (weekends) | 0.95 (5% off — weekend promo) |
| holiday | `{"holiday": "diwali", "date": "2026-10-21"}` | 0.85 (15% off — Diwali sale) |

### Critical rule: dynamic pricing can NEVER exceed MRP.

In `evaluatePriceRules`:
```typescript
const finalPrice = Math.min(computedPrice, listing.mrp * 100) // paise
// If computed > MRP, cap at MRP (illegal in India to sell above MRP)
```

### Update cart service:

**Update:** `src/lib/cart-service.ts`

In `computeCartTotals`, when computing line totals:
```typescript
// Instead of: lineTotal = listing.sellingPrice * quantity
const dynamicPrice = await evaluatePriceRules(listing.id)
lineTotal = dynamicPrice.finalPricePaise * quantity / 100 // convert paise to rupees
// Show "Dynamic pricing applied" indicator if any rules applied
```

---

## STEP 6 — Loyalty Integration

**New file:** `src/lib/loyalty-marketplace-service.ts`

### Functions:

```typescript
// Get consumer's loyalty tier at a specific tenant
export async function getConsumerLoyaltyTier(consumerId: string, tenantId: string): Promise<{
  tier: "bronze" | "silver" | "gold" | "platinum"
  totalSpentPaise: number
  totalOrders: number
  nextTierThresholdPaise: number
  progressToNextTierPct: number
}>
// Tiers:
// bronze: 0-10 orders OR ₹0-₹10k spent
// silver: 11-30 orders OR ₹10k-₹30k
// gold: 31-100 orders OR ₹30k-₹100k
// platinum: 100+ orders OR ₹100k+ spent

// Apply tier-based discount to cart
export async function applyLoyaltyDiscount(cartId: string, tier: string): Promise<{ discountPaise: number }>
// bronze: 0%, silver: 2%, gold: 5%, platinum: 10%

// Earn loyalty points on order completion (1 point per ₹100)
export async function earnLoyaltyPoints(orderId: string): Promise<{ pointsEarned: number }>

// Redeem loyalty points for discount (1 point = ₹1)
export async function redeemLoyaltyPoints(consumerId: string, points: number, orderId: string): Promise<{ discountPaise: number }>

// Get loyalty points balance
export async function getLoyaltyBalance(consumerId: string, tenantId: string): Promise<{ points: number; valuePaise: number }>

// Get loyalty history (earn + redeem)
export async function getLoyaltyHistory(consumerId: string, tenantId: string, pagination): Promise<{ rows: any[]; total: number }>
```

Integrate with existing `Customer` model (loyalty fields) + `UniversalPayment.method = "loyalty"`.

### Auto-apply at checkout:

**Update:** `src/lib/checkout-service.ts`

In `initiateCheckout`:
```typescript
// Auto-apply loyalty tier discount
const tier = await getConsumerLoyaltyTier(consumerId, tenantId)
if (tier.tier !== "bronze") {
  const loyaltyDiscount = await applyLoyaltyDiscount(cartId, tier.tier)
  // Add to appliedPromotionsJson
}
```

---

## STEP 7 — Cross-Vertical Intelligence

**New file:** `src/lib/cross-vertical-intelligence-service.ts`

### Functions:

```typescript
// Get cross-store recommendations for a consumer
export async function getCrossStoreRecommendations(consumerId: string): Promise<Array<{
  tenantId: string
  tenantName: string
  businessType: string
  reason: string // "you ordered from Sharma Kirana, also try Gupta Medical"
  score: number
}>>

// Get "consumers like you also ordered from" recommendations
export async function getSimilarConsumersRecommendations(consumerId: string): Promise<Array<{
  tenantId: string
  tenantName: string
  score: number
}>>

// Get store recommendations for a specific consumer at a specific store
export async function getStoreRecommendationsForConsumer(tenantId: string, consumerId: string): Promise<Array<{
  tenantId: string
  tenantName: string
  reason: string
  score: number
}>>

// Get citywide trending products
export async function getCitywideTrending(consumerId: string): Promise<Array<{
  listingId: string
  title: string
  tenantName: string
  orderCount: number
  trend: "rising" | "stable" | "falling"
}>>
```

### Recommendation logic:

**Cross-store:**
- Based on consumer's order history across tenants
- Filter by: same city, complementary vertical (kirana → pharmacy, salon → spa, restaurant → kirana)
- Score by: order frequency + recency + complementary vertical match

**Similar consumers:**
- Find consumers who ordered from the same tenants
- Rank by order overlap (Jaccard similarity)
- Recommend tenants that similar consumers ordered from but this consumer hasn't

**Citywide trending:**
- Aggregate order count per listing in consumer's city (last 7 days)
- Compute trend (rising/stable/falling) based on 7-day vs previous 7-day comparison

### Use for:
- ASSET app "Discover" feed personalization
- Post-purchase "You might also like" suggestions
- Merchant dashboard "Cross-sell opportunities"

---

## STEP 8 — B2B Bulk Ordering

**New file:** `src/lib/b2b-order-service.ts`

### Functions:

```typescript
// Create a B2B order (seller creates on behalf of buyer, or buyer creates from seller's storefront)
export async function createB2BOrder(params: {
  sellerTenantId: string
  buyerTenantId: string
  items: Array<{ listingId: string; quantity: number }>
  buyerGstin: string
  deliveryAddress: any
  paymentTerms: "net_30" | "net_60" | "prepaid"
  notes?: string
}): Promise<B2BOrder>
// Requires buyer GSTIN
// Auto-generate e-invoice (IRN + QR) via Phase 4 e-invoice service
// Place of supply = buyer location (likely inter-state)

// List B2B orders (seller or buyer view)
export async function listB2BOrders(tenantId: string, role: "seller" | "buyer", filters: {
  status?: string
  paymentStatus?: string
}, pagination): Promise<{ rows: B2BOrder[]; total: number }>

// Get B2B order detail
export async function getB2BOrder(orderId: string, tenantId: string): Promise<B2BOrder | null>

// Seller accepts B2B order
export async function acceptB2BOrder(tenantId: string, orderId: string): Promise<void>

// Seller ships B2B order (via Porter or third-party logistics)
export async function shipB2BOrder(tenantId: string, orderId: string, trackingInfo: any): Promise<void>

// Record B2B payment (NET 30/60 — buyer pays later)
export async function recordB2BPayment(orderId: string, params: {
  amountPaise: number
  method: string // bank_transfer|upi|cheque
  reference: string
}): Promise<void>

// Generate B2B GST invoice (with buyer GSTIN + e-invoice IRN)
export async function generateB2BInvoice(orderId: string): Promise<UniversalInvoice>
```

### API routes:

**New files under `src/app/api/v1/b2b/`:**

```
POST   /orders                       — create B2B order
GET    /orders                       — list (role: seller|buyer)
GET    /orders/:id                   — detail
POST   /orders/:id/accept            — seller accepts
POST   /orders/:id/ship              — seller ships
POST   /orders/:id/payment           — record payment
GET    /orders/:id/invoice           — get B2B invoice
```

### Admin UI:

**New file:** `src/app/admin/marketplace-orders/b2b/page.tsx`

- B2B orders dashboard: seller view, buyer view
- GSTIN compliance check (all B2B orders have buyer GSTIN)
- E-invoice status (IRN generated for all B2B ≥ ₹50k)
- Payment terms tracking (NET 30/60 overdue alerts)

---

## STEP 9 — BNPL (Razorpay Pay Later)

**New file:** `src/lib/bnpl-service.ts`

### Functions:

```typescript
// Check BNPL eligibility for a consumer
export async function checkBnplEligibility(consumerId: string, amountPaise: number): Promise<{
  eligible: boolean
  maxAmountPaise: number
  reason?: string
}>

// Initiate BNPL checkout via Razorpay Pay Later
export async function initiateBnplCheckout(orderId: string): Promise<{
  bnplReference: string
  razorpayOrderId: string
  approved: boolean
}>

// Handle BNPL approval (webhook from Razorpay)
export async function handleBnplApproval(orderId: string, bnplReference: string): Promise<void>

// Handle BNPL repayment (consumer repays Razorpay later)
export async function handleBnplRepayment(bnplReference: string, amountPaise: number): Promise<void>
```

### Update checkout:

**Update:** `src/lib/checkout-service.ts`

Add "bnpl" as payment method:
```typescript
if (paymentMethod === "bnpl") {
  const eligibility = await checkBnplEligibility(consumerId, grandTotalPaise)
  if (!eligibility.eligible) {
    throw new Error(eligibility.reason || "BNPL not available for this order")
  }
  const bnpl = await initiateBnplCheckout(order.id)
  if (bnpl.approved) {
    order.paymentStatus = "captured"
    order.paymentMethod = "bnpl"
    await handlePaymentCaptured(order.id, "bnpl")
  }
}
```

---

## STEP 10 — Tests

**New file:** `tests/wallet-service.test.ts` (~15 assertions)

1. `getOrCreateWallet` — creates with 0 balance if not exists
2. `getWalletBalance` — returns balance
3. `creditWallet` — happy path + WalletTransaction created with correct balanceAfterPaise
4. `debitWallet` — happy path + insufficient balance throws
5. `useWalletForOrder` — debits + creates transaction
6. `refundToWallet` — credits + 10% bonus
7. `getWalletTransactions` — ledger in chronological order
8. `expireWalletCredits` — credits > 1 year expired
9. Wallet payment at checkout (sufficient balance → order paid)
10. Wallet payment at checkout (insufficient balance → error)

**New file:** `tests/ondc-seller-np.test.ts` (~15 assertions)

1. `syncListingToOndc` — listing synced + OndcListingSync created (mock ONDC API)
2. `syncAllListings` — bulk sync + stats (synced/failed/skipped)
3. `updateOndcPrice` + `updateOndcInventory` — ONDC updated
4. `delistFromOndc` — listing delisted
5. `handleOndcOrder` — creates OndcOrder + MarketplaceOrder
6. `confirmOndcOrder` + `cancelOndcOrder` — status updates
7. Beckn protocol actions: /search, /select, /init, /confirm (mock)
8. ONDC webhook signature verification (valid + invalid)

**New file:** `tests/dynamic-pricing.test.ts` (~15 assertions)

1. `evaluatePriceRules` — no rules → returns original price
2. `evaluatePriceRules` — time_of_day rule (10% off 2-5 PM) → applied
3. `evaluatePriceRules` — weather rule (rainy day 5% off) → applied
4. `evaluatePriceRules` — demand rule (high demand 10% premium) → applied
5. `evaluatePriceRules` — inventory_level (low stock 5% premium) → applied
6. `evaluatePriceRules` — day_of_week (weekend 5% off) → applied
7. `evaluatePriceRules` — holiday (Diwali 15% off) → applied
8. `evaluatePriceRules` — multiple rules by priority (highest priority first)
9. **Critical: dynamic price can NEVER exceed MRP** (cap at MRP)
10. `createPriceRule` + `listPriceRules` + `updatePriceRule` + `deletePriceRule`
11. `getPriceRuleHistory` — audit log of price changes

**New file:** `tests/loyalty-marketplace.test.ts` (~10 assertions)

1. `getConsumerLoyaltyTier` — bronze (0 orders) → silver (11+) → gold (31+) → platinum (100+)
2. `applyLoyaltyDiscount` — bronze (0%) → silver (2%) → gold (5%) → platinum (10%)
3. `earnLoyaltyPoints` — 1 point per ₹100 spent
4. `redeemLoyaltyPoints` — 1 point = ₹1 discount
5. `getLoyaltyBalance` — points + value
6. `getLoyaltyHistory` — earn/redeem ledger
7. Auto-apply at checkout (silver+ gets discount)

**New file:** `tests/cross-vertical-intelligence.test.ts` (~8 assertions)

1. `getCrossStoreRecommendations` — returns complementary verticals
2. `getSimilarConsumersRecommendations` — finds consumers with overlapping orders
3. `getStoreRecommendationsForConsumer` — store-specific recommendations
4. `getCitywideTrending` — trending products in consumer's city
5. Recommendation score computed correctly
6. Same-city filter works

**New file:** `tests/b2b-order.test.ts` (~12 assertions)

1. `createB2BOrder` — happy path (with buyer GSTIN)
2. `createB2BOrder` — missing GSTIN throws
3. `createB2BOrder` — auto-generates e-invoice (IRN) for ≥ ₹50k
4. `listB2BOrders` — seller + buyer views
5. `acceptB2BOrder` + `shipB2BOrder`
6. `recordB2BPayment` — NET 30/60 payment recording
7. `generateB2BInvoice` — B2B GST invoice with buyer GSTIN
8. Inter-state GST (IGST) for different-state buyer/seller

**New file:** `tests/bnpl.test.ts` (~8 assertions)

1. `checkBnplEligibility` — eligible + not eligible
2. `initiateBnplCheckout` — returns BNPL reference + approval
3. `handleBnplApproval` — order payment status → captured
4. `handleBnplRepayment` — repayment recorded
5. BNPL checkout flow end-to-end (eligible → approved → paid)

---

## STEP 11 — Acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun tests/wallet-service.test.ts
bun tests/ondc-seller-np.test.ts
bun tests/dynamic-pricing.test.ts
bun tests/loyalty-marketplace.test.ts
bun tests/cross-vertical-intelligence.test.ts
bun tests/b2b-order.test.ts
bun tests/bnpl.test.ts
# All existing tests still pass (no regression)
# Dev server compiles
# E2E: refund to wallet → consumer uses wallet for next order
# E2E: tenant enables ONDC → listings sync → ONDC order received → fulfilled
# E2E: dynamic pricing rule (10% off 2-5 PM) → consumer sees discounted price during that window
# E2E: dynamic pricing capped at MRP (never exceeds)
# E2E: consumer reaches gold tier → 5% off applied automatically at checkout
# E2E: B2B order with GSTIN → e-invoice generated → NET 30 payment recorded
# E2E: BNPL checkout → eligible → approved → order placed
# Agent Browser: /admin/marketplace-orders/b2b → B2B orders dashboard
# Agent Browser: ASSET app → wallet balance visible → BNPL option at checkout
```

---

## CRITICAL — DO NOT

- DO NOT break the existing `MarketplaceOrder` flow (B2B is separate via `B2BOrder` model — doesn't interfere with consumer orders)
- DO NOT skip ONDC webhook signature verification (security critical — fake ONDC orders = financial loss)
- DO NOT skip e-invoice for B2B orders ≥ ₹50,000 (legal mandate — non-compliance = penalty)
- DO NOT let dynamic pricing override MRP (illegal in India — MRP is the ceiling, enforced in `evaluatePriceRules`)
- DO NOT store plaintext ONDC private keys or NIC passwords (encrypt via credential-vault)
- DO NOT skip wallet balance validation (debit > balance = error, not negative balance)
- DO NOT skip loyalty tier computation (must be real-time based on actual order history)
- DO NOT use float for money (use paise — Int)
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

Phase 5 is the final phase in this PRD. The ASSET ordering flow is now fully enterprise-grade + scaled.

After Phase 5, the complete "Success = Orders Flowing" loop from PROJECT_VISION.md works end-to-end:
- Consumer discovers product on ASSET → sees MRP, discount, refund policy, delivery options, reviews
- Adds to cart → applies coupon + loyalty discount → sees dynamic price (time/weather/demand-aware)
- Checks out via UPI / card / COD (with OTP) / wallet / BNPL
- Payment verified via webhook → order confirmed → inventory decremented → GST invoice generated (with IRN for B2B)
- Merchant notified → accepts → packs → dispatches → Porter auto-triggered
- Live tracking on ASSET → delivered with OTP proof of delivery
- Consumer rates + reviews → review visible on storefront
- Consumer can reorder, return (with Porter pickup), or file grievance (with AI triage + 48h/30d SLA)
- Daily settlement pays merchant via Razorpay Payouts
- Dynamic pricing optimizes revenue
- ONDC integration expands reach
- Loyalty + wallet + BNPL increase retention + conversion
- B2B opens new revenue stream
- Cross-vertical intelligence drives discovery

Future enhancements (Phase 6+, beyond this PRD):
- International expansion (UAE, Singapore)
- White-label ASSET for other marketplaces
- ASSET consumer app v2 (native iOS/Android rewrite)
- AI-powered dynamic inventory forecasting
- Voice commerce (Alexa, Google Assistant)
- AR product preview (furniture, electronics)
- Blockchain-based supply chain tracking
- Carbon-neutral delivery options

---

**END OF PHASE 5 PROMPT**

**END OF ALL PHASE PROMPTS — ASSET ORDERING FLOW PRD FULLY DECOMPOSED INTO 7 EXECUTABLE PHASES**
