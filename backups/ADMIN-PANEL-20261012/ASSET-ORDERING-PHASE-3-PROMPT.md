# ASSET Ordering Flow — Phase 3 Implementation Prompt
## Promotions Engine + Reviews + Reorder + Support Ticket Linkage

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 4.10, 4.13.2 before starting.
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` — read section 9 (Discounts + Promotions Engine) before starting.
> **Previous phase:** Phase 2 (Porter delivery + returns/refunds + settlements). Read Phase 2's worklog entry first.
> **Estimated effort:** 4-6 weeks, ~2,500 LOC, ~56 test assertions.
> **Goal:** Build the growth layer — extend the promotions engine with coupon codes + customer segments + flash sales, implement customer reviews + ratings, add the reorder flow, link support tickets to orders, and capture abandoned carts for recovery.

---

## MISSION

After Phase 2, the full order flow works end-to-end: consumer places order → pays → merchant accepts → packs → dispatches → Porter delivers → consumer can return/refund → merchant gets settled. But:
- No coupon codes or discounts are available at checkout (Phase 1B stubbed `applyCoupon` with "Coupons not yet supported")
- No flash sales or time-bound promotions
- No customer reviews or ratings on products (consumers can't see what others think)
- No reorder flow (consumers can't quickly re-order past purchases)
- No abandoned cart capture (consumers who add items but don't check out are lost)
- Support tickets aren't linked to orders (support agents can't see order context when helping)

This phase builds the growth layer: a full promotions engine (coupons, flash sales, segments, stacking rules), customer reviews + ratings, reorder flow, support ticket linkage, and abandoned cart capture. After this phase, consumers can use coupons, see reviews, reorder past purchases, and support agents have full order context.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §4.10** — Discounts + Promotions Engine (extend Promotion, coupon application, stacking rules)
2. **PRD §4.13.2** — Admin Panel (orders table, order detail — reviews integration)
3. **PRD §11** — Edge Cases (coupon stacking, expired coupons, max usage)
4. **Research §9** — Discounts + Promotions Engine (Shopify, Magento patterns)
5. **`/home/z/my-project/prisma/schema.prisma`** — existing `Promotion` model (~line 6454), `AssetPromotion` (paid promotions — separate), `CouponRedemption` (created in Phase 1B), `MarketplaceOrder` (Phase 1B), `SupportTicket` (existing admin model)
6. **`/home/z/my-project/src/lib/cart-service.ts`** — Phase 1B (applyCoupon + removeCoupon stubs — replace with real implementation)
7. **`/home/z/my-project/src/lib/checkout-service.ts`** — Phase 1B (incrementUsage on order placement)
8. **`/home/z/my-project/src/lib/admin/support-ticket-service.ts`** — existing support ticket service
9. **`/home/z/my-project/src/app/asset/[slug]/storefront-page-client.tsx`** — storefront UI (add reviews section)
10. **`/home/z/my-project/src/components/dashboard/tabs/asset-tab.tsx`** — merchant dashboard (add promotions + reviews sub-tabs)

---

## PREREQUISITES

- Phase 1A + 1B + 1C + 2 complete
- `CouponRedemption` model exists (Phase 1B)
- `MarketplaceOrder` with 3-track state machine (Phase 1B)
- Order return + refund workflow (Phase 2)
- Dev server running on port 3000
- All prior tests pass

```bash
cd /home/z/my-project
bun run lint
bun run db:push
# Verify Phase 1-2 tests pass
bun tests/order-service.test.ts && bun tests/returns-refunds.test.ts && bun tests/settlement-service.test.ts
```

---

## STEP 1 — New Prisma Models

### 1.1 OrderReview model

```prisma
model OrderReview {
  id              String   @id @default(cuid())
  orderId         String  @unique // one review per order
  consumerId      String
  tenantId        String
  listingId       String?  // for product-level reviews (nullable for order-level)
  rating          Int      // 1-5
  reviewText      String?
  reviewImageUrls String?  // JSON array
  isVerifiedPurchase Boolean @default(true) // always true — only delivered orders can be reviewed
  merchantReply   String?
  merchantReplyAt DateTime?
  status          String   @default("published") // published|hidden|flagged
  flagReason      String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  order           MarketplaceOrder @relation(fields: [orderId], references: [id], onDelete: Cascade)
  consumer        AssetConsumer    @relation(fields: [consumerId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([listingId])
  @@index([consumerId])
  @@index([status])
  @@index([createdAt])
}
```

### 1.2 AbandonedCart model

```prisma
model AbandonedCart {
  id              String   @id @default(cuid())
  consumerId      String
  tenantId        String
  storefrontId    String
  cartId          String
  itemsJson       String   // snapshot of cart items
  totalAmountPaise Int
  abandonedAt     DateTime @default(now())
  recoveredAt     DateTime?
  recoveryChannel String?  // whatsapp|push|email|none
  status          String   @default("active") // active|recovered|expired|cancelled
  createdAt       DateTime @default(now())

  @@index([consumerId])
  @@index([tenantId])
  @@index([status])
  @@index([abandonedAt])
}
```

Add reverse relations:
```prisma
// MarketplaceOrder
  review          OrderReview?

// AssetConsumer
  reviews         OrderReview[]
  abandonedCarts  AbandonedCart[]
```

Run: `bun run db:push`

---

## STEP 2 — Extend Promotion Model

Add 13 fields to existing `Promotion` model:

```prisma
  // ─── Phase 3: Coupon + segment + flash sale extensions ──────────────
  scope           String   @default("both") // pos|storefront|both
  couponCode      String?  // unique per tenant. NULL = automatic discount
  discountTypeNew String?  // buyxgety|percent|fixed|free_shipping|flash_sale|bundle (new field — keep existing `type` for backward compat)
  discountValue   Float    @default(0) // for percent: 10 = 10%. For fixed: ₹ amount
  minOrderValue   Float?   // minimum cart total to apply
  maxDiscountAmount Float? // cap for percent discounts
  applicableListingIds String? // JSON array. NULL = all listings
  applicableCategoryIds String? // JSON array. NULL = all categories
  applicableConsumerSegments String? // JSON: ["new_customer", "repeat_customer", "vip", "abandoned_cart"]
  maxUsageCount   Int?     // total usage cap. NULL = unlimited
  maxUsagePerConsumer Int? // per-consumer cap. Default 1
  usageCount      Int      @default(0)
  stackableWith   String?  // JSON: array of promotion IDs this can stack with
  flashSaleStartAt DateTime?
  flashSaleEndAt  DateTime?
  bundleListingIds String? // JSON: for bundle promos
```

Add unique constraint:
```prisma
  @@unique([tenantId, couponCode])
```

Run: `bun run db:push`

---

## STEP 3 — Promotions Service

**New file:** `src/lib/promo-service.ts`

### Functions:

```typescript
// Create a promotion with validation
export async function createPromotion(tenantId: string, data: {
  name: string
  type: string // existing field — buyxgety|percent|fixed (backward compat)
  scope: "pos" | "storefront" | "both"
  couponCode?: string
  discountType?: string // new field
  discountValue: number
  minOrderValue?: number
  maxDiscountAmount?: number
  applicableListingIds?: string[]
  applicableCategoryIds?: string[]
  applicableConsumerSegments?: string[]
  productBarcode?: string // existing field
  category?: string // existing field
  requiredQty?: number // existing field (for buyxgety)
  freeQty?: number // existing field
  discountPercent?: number // existing field
  discountAmount?: number // existing field
  maxUsageCount?: number
  maxUsagePerConsumer?: number
  stackableWith?: string[]
  flashSaleStartAt?: Date
  flashSaleEndAt?: Date
  bundleListingIds?: string[]
  startDate?: Date
  endDate?: Date
  isActive?: boolean
}): Promise<Promotion>

// List promotions for a tenant with usage stats
export async function listPromotions(tenantId: string, filters: {
  isActive?: boolean
  scope?: string
  isFlashSale?: boolean
}, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }>

// Get promotion detail with usage count
export async function getPromotion(tenantId: string, promotionId: string): Promise<any>

// Update promotion
export async function updatePromotion(tenantId: string, promotionId: string, patch: any): Promise<Promotion>

// Soft delete (isActive = false)
export async function deletePromotion(tenantId: string, promotionId: string): Promise<void>

// Validate a coupon against a cart
export async function validateCoupon(tenantId: string, couponCode: string, cartId: string): Promise<{
  valid: boolean
  reason?: string
  promotion?: Promotion
  discountAmountPaise?: number
}>

// Apply coupon to cart (update cart totals + record in appliedPromotionsJson)
export async function applyCouponToCart(cartId: string, promotionId: string): Promise<Cart>

// Remove coupon from cart
export async function removeCouponFromCart(cartId: string): Promise<Cart>

// Compute discount amount based on promotion type + cart
export async function computeDiscount(promotion: Promotion, cartSubtotalPaise: number, cartItems: any[]): Promise<{
  discountAmountPaise: number
  breakdown: { type: string; value: number; cap: number }
}>

// Check if 2 promotions can stack
export async function checkStackability(promotion1Id: string, promotion2Id: string): Promise<boolean>

// Increment usage count + create CouponRedemption (called on order placement)
export async function incrementUsage(promotionId: string, consumerId: string, orderId: string, discountAmountPaise: number): Promise<void>

// Get active flash sales for a tenant
export async function getActiveFlashSales(tenantId: string): Promise<Promotion[]>

// Get applicable promotions for a cart (for "Available offers" display)
export async function getApplicablePromotionsForCart(cartId: string): Promise<Array<{
  promotion: Promotion
  discountAmountPaise: number
  description: string
}>>

// Compute which segments a consumer belongs to
export async function getConsumerSegments(consumerId: string, tenantId?: string): Promise<string[]>
// Returns: ["new_customer"] if no past orders
//         ["repeat_customer"] if 2+ orders at this tenant
//         ["vip"] if 10+ orders OR total spent > ₹50,000 at this tenant
//         ["abandoned_cart"] if has active AbandonedCart
```

### Stacking rules (enforced in validateCoupon + applyCouponToCart):

- Max 2 promos per order (1 automatic + 1 coupon, or 2 coupons if both `stackableWith` each other)
- No stacking on already-discounted items (items with `discountPct > 0` from MRP)
- Free shipping doesn't stack with any other shipping promo
- Flash sale items can't use any other coupon

---

## STEP 4 — Replace Phase 1B Coupon Stubs

**Update:** `src/lib/cart-service.ts`

Replace the stub `applyCoupon`:
```typescript
export async function applyCoupon(consumerId: string, couponCode: string): Promise<Cart> {
  const cart = await getCart(consumerId)
  if (!cart) throw new Error("No active cart")

  const validation = await validateCoupon(cart.tenantId!, couponCode, cart.id)
  if (!validation.valid) throw new Error(validation.reason)
  if (!validation.promotion || !validation.discountAmountPaise) throw new Error("Invalid coupon")

  return applyCouponToCart(cart.id, validation.promotion.id)
}
```

Replace the stub `removeCoupon`:
```typescript
export async function removeCoupon(consumerId: string): Promise<Cart> {
  const cart = await getCart(consumerId)
  if (!cart) throw new Error("No active cart")
  return removeCouponFromCart(cart.id)
}
```

Update `computeCartTotals` to factor in `appliedPromotionsJson`:
- Parse `appliedPromotionsJson` → sum discount amounts
- Subtract from subtotal before computing GST

**Update:** `src/lib/checkout-service.ts`

In `initiateCheckout`, after order creation:
```typescript
// Increment usage for each applied promotion
if (cart.appliedPromotionsJson) {
  const promos = JSON.parse(cart.appliedPromotionsJson)
  for (const p of promos) {
    await incrementUsage(p.promotionId, consumerId, order.id, p.amountSavedPaise)
  }
}
// Snapshot applied promotions in the order
order.appliedPromotionsJson = cart.appliedPromotionsJson
```

---

## STEP 5 — Promotions API Routes (merchant)

**New files under `src/app/api/v1/promotions/`:**

```
GET    /                              — list tenant's promotions (with filters: scope, isActive, isFlashSale)
POST   /                              — create
GET    /:id                          — detail with usage stats
PATCH  /:id                          — update
DELETE /:id                          — soft delete
POST   /:id/activate                 — activate
POST   /:id/deactivate               — deactivate
GET    /active                       — list active promotions for storefront display
GET    /flash-sales                  — list active flash sales
```

---

## STEP 6 — Consumer Coupon API Routes

**Update existing files under `src/app/api/v1/asset/consumer/cart/`:**

- `POST /coupon` — apply coupon (body: { couponCode }) — replace Phase 1B stub
- `DELETE /coupon` — remove coupon — replace Phase 1B stub

**New file:** `src/app/api/v1/asset/consumer/cart/available-offers/route.ts`
- `GET` — list applicable promotions for current cart (for "Available offers" section in checkout UI)

---

## STEP 7 — Reviews Service

**New file:** `src/lib/reviews-service.ts`

### Functions:

```typescript
// Create a review (only after delivery, only 1 review per order)
export async function createReview(params: {
  consumerId: string
  orderId: string
  rating: number // 1-5
  reviewText?: string
  reviewImageUrls?: string[]
}): Promise<OrderReview>
// Validates: order is delivered, consumer owns the order, not already reviewed

// List reviews for a listing (public — for storefront display)
export async function listReviewsForListing(listingId: string, pagination: { limit: number; offset: number }): Promise<{ rows: OrderReview[]; total: number }>

// List reviews for a storefront (public)
export async function listReviewsForStorefront(storefrontId: string, pagination): Promise<{ rows: OrderReview[]; total: number }>

// List reviews for a tenant (merchant view — with filters)
export async function listReviewsForTenant(tenantId: string, filters: {
  rating?: number
  status?: string
  listingId?: string
}, pagination): Promise<{ rows: OrderReview[]; total: number }>

// Merchant replies to a review
export async function replyToReview(tenantId: string, reviewId: string, replyText: string): Promise<void>

// Merchant flags a review (inappropriate content)
export async function flagReview(tenantId: string, reviewId: string, reason: string): Promise<void>

// Merchant hides a review (with audit log)
export async function hideReview(tenantId: string, reviewId: string, reason: string): Promise<void>

// Get rating summary for a listing
export async function getListingRatingSummary(listingId: string): Promise<{
  avgRating: number
  totalReviews: number
  ratingDistribution: { 5: number; 4: number; 3: number; 2: number; 1: number }
}>

// Get rating summary for a storefront
export async function getStorefrontRatingSummary(storefrontId: string): Promise<{
  avgRating: number
  totalReviews: number
  ratingDistribution: { 5: number; 4: number; 3: number; 2: number; 1: number }
}>

// Check if an order is reviewable
export async function isReviewable(orderId: string): Promise<{ reviewable: boolean; reason?: string }>

// Auto-send review prompt 24h after delivery (cron job)
export async function autoSendReviewPrompt(): Promise<{ sent: number }>
```

---

## STEP 8 — Reviews API Routes

**Consumer routes under `src/app/api/v1/asset/consumer/orders/:id/`:**
- `POST /review` — create review (body: { rating, reviewText, reviewImageUrls })

**Public routes (no auth — for storefront display):**
- `GET /api/v1/asset/consumer/reviews/listing/:listingId` — list reviews for a product
- `GET /api/v1/asset/consumer/reviews/storefront/:slug` — list reviews for a store
- `GET /api/v1/asset/consumer/reviews/listing/:listingId/summary` — rating summary for a product
- `GET /api/v1/asset/consumer/reviews/storefront/:slug/summary` — rating summary for a store

**Merchant routes under `src/app/api/v1/reviews/`:**
- `GET /` — list tenant's reviews (with filters)
- `GET /:id` — detail
- `POST /:id/reply` — reply to review
- `POST /:id/flag` — flag review
- `POST /:id/hide` — hide review

---

## STEP 9 — Reorder Flow

**New file:** `src/lib/reorder-service.ts`

### Functions:

```typescript
// Check if all items from a past order are still in stock + still listed
export async function canReorder(orderId: string, consumerId: string): Promise<{
  canReorder: boolean
  unavailableItems: Array<{ listingId: string; title: string; reason: string }>
}>

// Create a new cart with the same items from a previous order
export async function reorder(orderId: string, consumerId: string): Promise<{ cartId: string }>

// List past orders that can be reordered (items still in stock)
export async function getReorderSuggestions(consumerId: string, pagination): Promise<{ rows: MarketplaceOrder[]; total: number }>
```

### reorder logic:

1. Fetch the original order + its items snapshot
2. For each item: check if the listing is still published + in stock
3. Create a new cart for the same storefront
4. Add each item to the new cart (via `addItemToCart`)
5. Return the new cart ID
6. Consumer can then review the cart + checkout

**API:** `POST /api/v1/asset/consumer/orders/:id/reorder` → returns `{ cartId }`

---

## STEP 10 — Support Ticket Linkage to Orders

**Update:** `prisma/schema.prisma` — extend `SupportTicket` model:

```prisma
  // ─── Phase 3: Order linkage ──────────────────────────────────────────
  marketplaceOrderId String? // FK to MarketplaceOrder (nullable — for non-order tickets)
```

Run: `bun run db:push`

**Update:** `src/lib/admin/support-ticket-service.ts`

- When creating a ticket from an order, link `marketplaceOrderId`
- When viewing a ticket, fetch + include linked order details (items, total, status, delivery tracking, refund history)
- New function: `createTicketFromOrder(adminUserId, orderId, subject, body, category)` — creates a support ticket linked to an order

**Update:** `src/app/admin/support/[id]/page.tsx` (or wherever ticket detail is rendered)

- If `ticket.marketplaceOrderId` is set, show an "Order context" panel:
  - Order number, consumer, items, total
  - 3-track status timeline
  - Delivery tracking (Porter)
  - Refund history
  - Quick actions: Refund, Cancel order, Escalate grievance

---

## STEP 11 — Abandoned Cart Capture

**New file:** `src/lib/abandoned-cart-service.ts`

### Functions:

```typescript
// Mark a cart as abandoned (called when cart not checked out within 30 min of last activity)
export async function markCartAbandoned(cartId: string): Promise<AbandonedCart>
// Move cart items to AbandonedCart table
// Set cart status = "expired"
// Release reserved stock

// List abandoned carts for a tenant (merchant view)
export async function listAbandonedCarts(tenantId: string, filters: { status?: string }, pagination): Promise<{ rows: AbandonedCart[]; total: number }>

// List abandoned carts for a consumer
export async function listAbandonedCartsForConsumer(consumerId: string): Promise<AbandonedCart[]>

// Recover an abandoned cart (mark as recovered — Phase 4 adds WhatsApp AI recovery)
export async function recoverAbandonedCart(abandonedCartId: string, channel: string): Promise<void>
```

### Cron job (add to scheduler):

Every 5 min: `markStaleCartsAsAbandoned()`
- Find carts with `status = "draft"` + `updatedAt < now - 30 min`
- For each: call `markCartAbandoned(cartId)`

---

## STEP 12 — Storefront Reviews UI

**Update:** `src/app/asset/[slug]/storefront-page-client.tsx`

### Product detail — add reviews section (after description, before similar products):

1. **Rating summary header:**
   - ⭐ 4.5 (234 reviews) — average + total count
   - Rating distribution bar: 5★ 60%, 4★ 25%, 3★ 10%, 2★ 3%, 1★ 2%
2. **Top 3 reviews:**
   - Consumer name (first name + last initial — "Priya S.")
   - Rating stars
   - Review text
   - Review images (thumbnails)
   - Date
   - Merchant reply (if any) — "Owner: Thanks for the review!"
3. **"View all reviews" link** → opens modal with paginated review list
4. **"Write a review" button** (only if consumer is authenticated + has a delivered order for this product)

### Storefront page — add store rating summary:

- ⭐ 4.5 (1,234 reviews) in the store header next to store name

---

## STEP 13 — Merchant Reviews UI

**Add to** `src/components/dashboard/tabs/asset-tab.tsx` (new "Reviews" sub-tab):

1. **Rating summary cards:**
   - Average rating (across all listings)
   - Total reviews
   - Rating distribution
2. **Reviews table:**
   - Columns: Listing, Consumer, Rating, Review text, Date, Status, Actions
   - Filters: rating (1-5), status (published/hidden/flagged), listing
3. **Review detail modal:**
   - Full review text + images
   - Reply form (textarea + submit)
   - Flag button (with reason)
   - Hide button (with reason)

---

## STEP 14 — Merchant Promotions UI

**Add to** `src/components/dashboard/tabs/asset-tab.tsx` (new "Promotions" sub-tab):

1. **Promotions table:**
   - Columns: Name, Code, Type, Discount, Usage count, Max usage, Status, Dates, Actions
   - Filters: scope (pos/storefront/both), isActive, isFlashSale
2. **Create/Edit dialog:**
   - Name, Scope (pos/storefront/both)
   - Coupon code (optional — auto-generate button)
   - Type (percent/fixed/buyxgety/free_shipping/flash_sale/bundle)
   - Discount value
   - Min order value, Max discount amount
   - Applicable listings (multi-select)
   - Applicable categories (multi-select)
   - Consumer segments (multi-select: new/repeat/vip/abandoned_cart)
   - Max usage count, Max per consumer
   - Stackable with (multi-select of other promotions)
   - Flash sale dates (if flash_sale type)
   - Bundle listing IDs (if bundle type)
   - Start/end dates
3. **Flash sales section:**
   - Active flash sales (with countdown timer)
   - Upcoming flash sales
   - Past flash sales
4. **Usage stats per coupon:**
   - Redemptions count, Revenue impact, Top consumers

---

## STEP 15 — Tests

**New file:** `tests/promo-service.test.ts` (~25 assertions)

1. `createPromotion` — happy path + validation (couponCode unique per tenant)
2. `listPromotions` — filters by scope, isActive, isFlashSale
3. `validateCoupon` — happy path + expired + min order not met + max usage exceeded + segment mismatch + not stackable
4. `applyCouponToCart` + `removeCouponFromCart` — cart totals updated
5. `computeDiscount` — percent (capped at maxDiscountAmount) + fixed + free_shipping
6. `checkStackability` — stackable + not stackable
7. `incrementUsage` + `CouponRedemption` deduplication (same consumer + order = error)
8. `getConsumerSegments` — new_customer (0 orders) + repeat_customer (2+ orders) + vip (10+ or ₹50k+) + abandoned_cart
9. `getActiveFlashSales` — returns flash sales active right now
10. `getApplicablePromotionsForCart` — returns promotions the cart qualifies for

**New file:** `tests/reviews-service.test.ts` (~15 assertions)

1. `createReview` — happy path (after delivery)
2. `createReview` — before delivery throws
3. `createReview` — duplicate review (same order) throws
4. `createReview` — consumer doesn't own the order throws
5. `listReviewsForListing` — only published reviews
6. `getListingRatingSummary` — avg rating + distribution
7. `replyToReview` — merchant reply added
8. `flagReview` — status = flagged
9. `hideReview` — status = hidden
10. `isReviewable` — delivered + not reviewed = true
11. `autoSendReviewPrompt` — sends to delivered orders without reviews > 24h

**New file:** `tests/reorder-service.test.ts` (~8 assertions)

1. `canReorder` — all items in stock = true
2. `canReorder` — some items out of stock = false + unavailableItems list
3. `reorder` — creates new cart with same items
4. `reorder` — wrong consumer throws
5. `getReorderSuggestions` — returns orders with items still in stock

**New file:** `tests/abandoned-cart.test.ts` (~8 assertions)

1. `markCartAbandoned` — moves items to AbandonedCart, releases stock
2. `listAbandonedCarts` — filters by status
3. `listAbandonedCartsForConsumer` — returns consumer's abandoned carts
4. `recoverAbandonedCart` — marks as recovered
5. Cron: `markStaleCartsAsAbandoned` — carts > 30 min old marked abandoned

---

## STEP 16 — Acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun tests/promo-service.test.ts
bun tests/reviews-service.test.ts
bun tests/reorder-service.test.ts
bun tests/abandoned-cart.test.ts
# All existing tests still pass (no regression)
# Dev server compiles
# E2E: create coupon → consumer applies at checkout → discount applied → order placed → usage count incremented
# E2E: flash sale → product shows flash sale badge → discount auto-applied
# E2E: order delivered → 24h later → review prompt → consumer rates → merchant replies → review visible on storefront
# E2E: reorder → new cart with same items → checkout
# E2E: cart abandoned for 30 min → marked abandoned → appears in merchant dashboard
# E2E: support ticket linked to order → admin sees order context
# Agent Browser: /asset/[slug] → reviews section on product detail
# Agent Browser: merchant dashboard → promotions + reviews sub-tabs
```

---

## CRITICAL — DO NOT

- DO NOT build the grievance SLA dashboard (that's Phase 4)
- DO NOT build the place-of-supply engine (that's Phase 4)
- DO NOT build the e-invoice IRN/QR (that's Phase 4)
- DO NOT build the AI WhatsApp abandoned cart recovery (that's Phase 4 — this phase only captures the abandoned carts)
- DO NOT modify the existing `AssetPromotion` model (that's for paid promotions — separate from discount coupons)
- DO NOT break the existing `Promotion` model's POS usage (only extend — add new fields, keep `type` for backward compat)
- DO NOT allow stacking on already-discounted items (items with `discountPct > 0` from MRP)
- DO NOT allow more than 2 promos per order (stacking rules)
- DO NOT allow review before delivery (only delivered orders can be reviewed)
- DO NOT allow duplicate reviews (one review per order)
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

Phase 4 will build the compliance + intelligence layer. It depends on:
- `MarketplaceOrder` (Phase 1B/1C) — for grievance linkage
- `OrderReturn` + `OrderRefund` (Phase 2) — for grievance categories
- `AbandonedCart` (this phase) — for WhatsApp AI recovery
- `OrderReview` (this phase) — for AI sentiment analysis (optional)

Phase 4 will add:
- `Grievance` model + service (file, acknowledge, resolve, escalate, SLA)
- Grievance SLA auto-escalation cron (24h ack / 25d resolve)
- Place-of-supply engine (per-vertical, full rules — replaces Phase 1C basic version)
- E-invoice (IRN + QR) for B2B orders ≥ ₹50,000
- Enhanced RTO risk scoring (history + account age + phone change)
- Abandoned cart recovery via WhatsApp AI (1h/24h/72h/7d schedule)
- AI-assisted grievance triage (category + priority + sentiment)
- Compliance dashboard (admin)

The next agent (Phase 4 implementer) should read this phase's worklog entry to understand what was built. The key artifacts:
- `src/lib/promo-service.ts` — coupon validation + application + stacking + segments
- `src/lib/reviews-service.ts` — reviews + ratings + merchant reply
- `src/lib/reorder-service.ts` — reorder flow
- `src/lib/abandoned-cart-service.ts` — abandoned cart capture
- Extended `Promotion` model (+13 fields for coupons, segments, flash sales)
- Storefront reviews UI + merchant promotions UI + merchant reviews UI

---

**END OF PHASE 3 PROMPT**
