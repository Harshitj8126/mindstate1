# MindStack ASSET — Enterprise Ordering Flow PRD
## Product Requirements Document v1.0

> **Document status:** Living document — single source of truth for the end-to-end ordering workflow on the MindStack ASSET marketplace.
> **Companion research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` (3,636 lines — 12 platform benchmarks, India compliance, refund policy engine, multi-tenant payment routing, Porter integration analysis, recommended data model).
> **Existing codebase:** `/home/z/my-project` (Next.js 16 + Prisma + SQLite, multi-tenant, Porter integration already present, `OrderEvent` with idempotency, `Cart` with stock reservation, `UniversalInvoice` family, `ReturnRecord`, `Promotion`, `DeliveryOrder`).
> **Scope of this PRD:** Define the end-to-end ordering flow that turns today's "inquiry-based ASSET catalog" into an enterprise-grade, multi-tenant, multi-vertical commerce engine — covering product discovery, discounts, refund policy display, cart, checkout, multi-tenant payment routing, payment verification, Porter delivery integration, fulfilment, returns/refunds, post-order experience, and admin oversight.
> **Out of scope for this PRD:** ASSET consumer mobile app UI (separate repo), AI chatbot order-taking logic (covered in PRD §10 of PROJECT_VISION.md), pure subscription billing (already shipped).

---

## 0. Mission Statement

> **A customer on ASSET (or WhatsApp or the business's website widget) discovers a product, sees its price, discount, refund policy, and delivery options, adds it to cart, checks out with UPI/COD/wallet, the payment is routed to the correct business's merchant account, the order is auto-confirmed, the business's inventory decrements, the business owner sees it on their phone, a Porter rider is auto-assigned for delivery, the customer gets live tracking + delivery confirmation, and the business owner gets settlement + GST-compliant invoice — all in one seamless loop, for all 10 verticals, with full refund + RTO + grievance compliance.**

This is the metric PROJECT_VISION.md calls "Success = Orders Flowing." Today that loop is **inquiry-only** — customers tap "Order" on a listing and the business gets an inquiry with no cart, no payment, no delivery, no invoice, no refund policy. This PRD defines the upgrade to **transactional commerce**.

---

## 1. Current State Assessment (What's Broken / Vague / Incomplete)

### 1.1 What ASSET does today

| Capability | State today | Severity |
|---|---|---|
| **Product discovery** — storefront pages at `/asset/[slug]` with listings | ✅ Working | — |
| **Product detail** — title, description, category, price, unit, images, tags, viewCount, inquiryCount | ⚠️ **No MRP, no discount, no HSN, no GST breakdown, no stock, no variants, no refund policy** | High |
| **Cart** — server-side cart with stock reservation (`Cart` model exists) | ⚠️ **Cart exists but is used by AI chatbot only, not surfaced in ASSET UI** | High |
| **Checkout** — payment method selection, address collection, order placement | ❌ **No checkout flow on ASSET storefront** | Critical |
| **Payment** — Razorpay per-tenant config (`TenantPaymentConfig`), UniversalPayment ledger | ⚠️ **Config exists but not used for ASSET orders — only for subscription billing + kirana POS** | Critical |
| **Multi-tenant payment routing** — split settlement to the correct merchant | ❌ **Not implemented — every order today is "inquiry" with no payment** | Critical |
| **Payment verification** — webhook-based confirmation, idempotency | ⚠️ **Idempotency exists on `OrderEvent.externalId`; webhook handler exists for subscription billing only** | High |
| **Order status state machine** — draft → placed → confirmed → packed → dispatched → delivered → returned → refunded | ⚠️ **`OrderEvent.orderState` exists but is POS-focused (draft/confirmed/paid/completed/cancelled/returned). No fulfilment track, no payment track separation** | High |
| **Porter delivery** — `porter-service.ts` (701 LOC) + `delivery-tracker.ts` (587 LOC) | ✅ **Working for kirana POS orders** — auto-triggered when address provided. **Not wired to ASSET orders** | Medium |
| **Refund policy per product** — Consumer Protection Act compliance | ❌ **Not implemented at all** — no `RefundPolicy` model, no per-product policy, no display to consumer** | Critical |
| **Returns / RMA workflow** — `ReturnRecord` exists for POS returns | ⚠️ **Used for in-store returns only — no pickup, no inspection, no auto-refund** | High |
| **GST invoice** — `UniversalInvoice` with per-line CGST/SGST/IGST | ✅ **Working for POS — not auto-generated for ASSET orders** | Medium |
| **Discounts / promotions** — `Promotion` model (buyxgety/percent/fixed) | ⚠️ **Used at POS checkout, not on ASSET storefront, no coupon codes, no flash sales** | High |
| **COD verification** — OTP, RTO risk scoring | ❌ **Not implemented** | High |
| **Grievance officer** — Consumer Protection (E-Commerce) Rules 2020 | ❌ **Not implemented — mandatory for online sellers in India** | Critical |
| **Post-order experience** — tracking, rating, review, reorder | ⚠️ **Tracking exists via Porter. No rating/review, no reorder flow** | Medium |

### 1.2 The 5 critical gaps

This PRD exists to close these 5 gaps:

1. **No transactional checkout** — ASSET today is a catalog with an "Order" button that creates an `AssetInquiry` of type `"order"` — the business is supposed to follow up manually. There is no cart, no payment, no automatic inventory decrement, no invoice, no automatic delivery.
2. **No refund policy engine** — Consumers cannot see the refund/return policy before buying. Different product categories have very different policies (perishable food: no refund; electronics: 7-day replacement only; services: non-refundable; custom-made: non-refundable). Today this is invisible.
3. **No multi-tenant payment routing** — When 5 different businesses list products on ASSET, the payment must go to the correct business's Razorpay account, not to MindStack's. Today's `TenantPaymentConfig` is configured but never used for marketplace orders.
4. **No order verification + lifecycle** — Payment webhooks, idempotency, the three-track state machine (order / payment / fulfilment), status history, partial fulfilment, split shipments — none of this exists for ASSET orders.
5. **No compliance layer** — Grievance officer (mandatory), Consumer Protection (E-Commerce) Rules 2020 disclosures (country of origin, total price breakdown, refund policy display, grievance contact), GST place-of-supply rules per vertical — none of this is implemented.

### 1.3 What we keep (do not rebuild)

- **Porter integration** — `porter-service.ts` (701 LOC) + `delivery-tracker.ts` (587 LOC) are correctly implemented. The PRD extends the trigger to ASSET orders, doesn't rebuild the integration.
- **`AssetStorefront` + `AssetListing` + `AssetConsumer` + `AssetInquiry` models** — keep as-is, extend with new fields.
- **`UniversalInvoice` family** — used to generate GST-compliant invoices automatically when an ASSET order is paid.
- **`OrderEvent`** — used for POS sales, kept as-is. ASSET orders get a new `MarketplaceOrder` model that links to `OrderEvent` (one-to-one) for unified reporting.
- **`TenantPaymentConfig`** — extended with `webhookSecret`, `settlementAccount`, `routeLinked` (for Razorpay Route split settlement).
- **`Promotion`** — extended with `scope: storefront | pos | both`, `couponCode`, `minOrderValue`, `maxDiscount`.
- **`ReturnRecord`** — extended with `returnReason`, `pickupTrackingId`, `inspectionStatus`, `refundGatewayReference`.

---

## 2. Goals + Non-Goals

### 2.1 Goals (what this PRD delivers)

1. **End-to-end ordering flow** from product discovery to delivery confirmation, working for all 10 verticals (kirana, pharmacy, restaurant, salon, electronics, real estate, auto service, travel, coaching, agency) with vertical-specific adaptations.

2. **Multi-tenant payment routing** — each business gets paid into its own Razorpay account. MindStack takes a platform fee (configurable per vertical + plan tier). Settlement is daily or T+2 per RBI norms.

3. **Refund policy engine** — per-product refund policy with 6 policy archetypes (no-refund, 7-day replacement, 7-day return, 14-day return, 30-day return, non-refundable services). Each listing displays its policy before purchase. Policy is snapshotted at order time so future policy changes don't affect in-flight orders.

4. **Payment verification + idempotency** — every order has an idempotency key (UUID generated client-side). Payment webhooks from Razorpay are signed + verified. Duplicate webhook deliveries are deduplicated via `WebhookEvent` table.

5. **Porter auto-delivery** — when an order is paid + has a drop address, a Porter delivery is auto-triggered. The customer sees live rider tracking. The business sees the delivery in their dashboard. Proof of delivery is captured (OTP or signature).

6. **Order lifecycle state machine** — three independent tracks (`orderState`, `paymentStatus`, `fulfillmentStatus`) — never collapsed. Status history is append-only.

7. **Returns + refunds workflow** — customer initiates return → business approves → Porter pickup → inspection → refund to source. Partial returns supported. Refund amount calculated per policy (full, partial, store-credit).

8. **Grievance officer + compliance** — every tenant designates a grievance officer (name, email, phone, response SLA). Grievances are tracked with 48-hour acknowledgement + 30-day resolution SLA. Auto-escalation at 24h / 25d.

9. **Discounts + promotions engine** — coupon codes, automatic discounts, BOGO, category-wide discounts, time-bound flash sales, customer-segment discounts. Stacking rules (max 2 promos per order, no stacking on already-discounted items).

10. **Admin oversight** — MindStack super_admin sees all orders across all tenants, can override/refund/force-cancel, sees settlement reports, grievance SLA dashboard, RTO rate per tenant.

### 2.2 Non-Goals (what this PRD does NOT deliver)

- **MindStack as a payment gateway** — we use Razorpay (and later Cashfree/Stripe) for payment processing. We are NOT a gateway. PROJECT_VISION.md is explicit: "We are NOT a payment gateway."
- **MindStack as a logistics company** — we use Porter for delivery. We do NOT operate our own rider fleet.
- **ONDC interoperability** — Phase 5 of the roadmap. Not in this PRD.
- **B2B bulk ordering** — out of scope. This PRD is B2C (consumer → business).
- **Cross-border commerce** — out of scope. India-only.
- **Cryptocurrency payments** — out of scope.
- **BNPL (Buy Now Pay Later)** — out of scope for v1. May add Razorpay Pay Later in v2.
- **Loyalty points as payment** — already supported via `UniversalPayment.method = "loyalty"` for in-store; not surfaced for ASSET in v1.

---

## 3. User Personas + Journeys

### 3.1 Personas

#### 3.1.1 Consumer ("Priya") — the buyer
- 28-year-old in Pune, installs ASSET mobile app
- Wants to order groceries from her nearby kirana, medicine from her nearby pharmacy, dinner from a restaurant
- Cares about: price, discount, delivery time, refund policy (will I get my money back?), tracking
- Pain today: has to call the shop, no tracking, no clear refund policy

#### 3.1.2 Business Owner ("Ramesh") — the seller
- 45-year-old kirana store owner in Pune, manages from his phone
- Already on MindStack (uses POS, AI chatbot on WhatsApp)
- Has listed 200 products on ASSET
- Cares about: getting paid, inventory accuracy, not losing money on refunds/RTO, GST compliance
- Pain today: ASSET orders come as "inquiries" he has to fulfil manually — no payment, no auto-delivery

#### 3.1.3 MindStack Admin ("Anita") — the platform operator
- MindStack super_admin
- Cares about: GMV, take rate, dispute rate, RTO rate, grievance SLA compliance, settlement reconciliation
- Pain today: no visibility into ASSET order flow (because it doesn't exist)

#### 3.1.4 Grievance Officer ("Suresh") — per-tenant compliance role
- Designated by each tenant as required by Consumer Protection (E-Commerce) Rules 2020
- Handles consumer complaints within 48h acknowledgement + 30d resolution
- Cares about: SLA dashboards, escalation alerts

#### 3.1.5 Porter Rider ("Bharat") — delivery partner
- Porter's rider, not MindStack's employee
- Picks up from the business, delivers to the consumer
- Captures proof of delivery (OTP or signature)

### 3.2 End-to-End Journey (Happy Path)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ 1. DISCOVERY                                                              │
│    Priya opens ASSET → searches "atta" → sees Sharma Kirana's listing    │
│    Listing shows: ₹45/kg, MRP ₹50, 10% off, "7-day return",              │
│    "Delivery in 30 min", GST 5%, HSN 1101, in stock: 50kg                 │
└───────────────────────────────────┬──────────────────────────────────────┘
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 2. PRODUCT DETAIL                                                        │
│    Priya taps the listing → sees full description, images, refund policy, │
│    delivery options (Porter 2-wheeler ₹30, 3-wheeler ₹80), reviews       │
└───────────────────────────────────┬──────────────────────────────────────┘
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 3. ADD TO CART                                                           │
│    Priya sets qty=2kg → "Add to Cart" → cart drawer shows                 │
│    "2kg Aashirvaad Atta — ₹90 (saved ₹10)"                               │
│    She adds 1 more item (rice ₹60) → cart total ₹150                     │
└───────────────────────────────────┬──────────────────────────────────────┘
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 4. CHECKOUT                                                              │
│    Priya taps "Checkout" → confirms address (auto-filled from profile)   │
│    Selects delivery: Porter 2-wheeler, ETA 30 min, ₹30                  │
│    Selects payment: UPI (GPay) → sees total: ₹150 items + ₹30 delivery   │
│    + ₹9 GST (5% on ₹150 atta, exempt on delivery) = ₹189                │
│    Sees refund policy: "7-day return, full refund"                       │
│    Taps "Place Order"                                                    │
└───────────────────────────┬─────────────────────────────────────────────┘
                            ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 5. PAYMENT                                                               │
│    Razorpay Magic Checkout opens → Priya pays via GPay UPI              │
│    Razorpay webhook hits /api/v1/orders/webhook → payment captured       │
│    Payment routed to Sharma Kirana's Razorpay account minus ₹1 platform │
│    fee (0.5% of ₹189) = ₹188 to Sharma, ₹1 to MindStack                 │
└───────────────────────────────────┬──────────────────────────────────────┘
                                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 6. ORDER CONFIRMED                                                       │
│    Order state: confirmed. Inventory: atta 50→48kg, rice 30→29kg         │
│    Priya gets push notification + WhatsApp message with order ID         │
│    Ramesh gets push notification + dashboard alert                       │
│    UniversalInvoice auto-generated (INV/2026-27/0001) with GST split     │
└───────────────────────────┬─────────────────────────────────────────────┘
                            ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 7. FULFILMENT + DELIVERY                                                 │
│    Ramesh taps "Accept + Pack" → packs the bag → taps "Ready for pickup" │
│    Porter auto-triggered (2-wheeler, pickup=Sharma Kirana, drop=Priya)   │
│    Porter rider assigned in 2 min → arrives at shop → picks up          │
│    Priya sees live rider tracking on ASSET + gets SMS                    │
│    Rider arrives at Priya's address → Priya enters OTP 4821 → delivered │
│    Porter webhook confirms delivery                                      │
└───────────────────────────┬─────────────────────────────────────────────┘
                            ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 8. POST-ORDER                                                            │
│    Order state: delivered. Settlement: ₹188 to Sharma T+1.              │
│    Priya gets "Rate your order" prompt → rates 5★ + review              │
│    After 24h, Priya gets "Reorder" suggestion                            │
└──────────────────────────────────────────────────────────────────────────┘
```

### 3.3 Unhappy Paths (Edge Cases)

| Scenario | Flow |
|---|---|
| Payment fails | Order stays in `payment_status: pending`. Razorpay retries 3x. After 15 min, order auto-cancelled. Inventory released. Consumer gets "Payment failed — try again" notification. |
| Payment captured but Razorpay webhook delayed | Order created in `payment_status: pending` on checkout. Webhook arrives within 5 min → state moves to `captured`. If webhook missing after 30 min, our reconciliation job polls Razorpay API directly. |
| Business rejects the order (out of stock) | Business taps "Reject" with reason → order state: `cancelled_by_merchant` → auto-refund initiated → consumer gets "Order cancelled + refund initiated" notification. |
| Business doesn't accept within 5 min | Auto-reject for perishable categories (food, medicine). For non-perishables, extend by 30 min then auto-cancel. |
| Customer cancels before delivery | If before rider assignment: full refund, no charge. If after rider assignment: refund minus Porter cancellation fee. |
| RTO (customer not available) | Porter attempts 3x → marks RTO → goods return to business. Refund: full for prepaid, none for COD (business loses COD fee). RTO charge to consumer: configurable per tenant. |
| Customer returns after delivery | Customer taps "Return" within policy window → business approves → Porter pickup → inspection → refund to source. |
| Customer raises grievance | Customer files grievance via ASSET → tenant grievance officer gets 48h SLA → escalation at 24h if not acknowledged → 30d resolution SLA → escalation at 25d. |
| Product damaged on delivery | Customer marks "damaged" with photo proof → business reviews → if approved, refund or replacement. |
| Wrong product delivered | Customer raises return with reason `wrong_item` → business reviews → refund + Porter return delivery. |
| Razorpay Route settlement fails | Order marked `settlement_pending`. MindStack admin investigates. Manual settlement via admin panel. |
| Porter unavailable in pincode | Fallback to "Click & Collect" mode. Customer picks up from store. No delivery charge. |
| GST mismatch (inter-state order) | Place-of-supply engine auto-determines: CGST+SGST for intra-state, IGST for inter-state. Invoice auto-generated correctly. |

---

## 4. Functional Requirements

### 4.1 Product Listing (extends `AssetListing`)

#### 4.1.1 New fields on `AssetListing`

| Field | Type | Purpose |
|---|---|---|
| `mrp` | Float? | Maximum Retail Price (printed on product). Required for kirana/electronics/medical. |
| `sellingPrice` | Float | The price the customer pays (after listing-level discount). Default = `price`. |
| `discountPct` | Float? | Auto-computed: `((mrp - sellingPrice) / mrp) * 100`. Display only. |
| `discountAmount` | Float? | Auto-computed: `mrp - sellingPrice`. |
| `hsnCode` | String? | HSN/SAC for GST. Inherited from linked `InventoryItem` if `sourceType = inventory_item`. |
| `gstRate` | Float? | GST % (0/5/12/18/28). Inherited from source. |
| `isInclusiveGst` | Boolean | `true` = MRP includes GST (kirana default). `false` = GST added at checkout (B2B). |
| `quantityInStock` | Float? | Live stock. NULL = unlimited/doesn't-track. Auto-synced from `InventoryItem.quantityInStock` when source is inventory. |
| `unitOfMeasure` | String? | piece/kg/litre/dozen/carton/box. |
| `minOrderQty` | Float | Default 1. |
| `maxOrderQty` | Float? | NULL = no cap. |
| `variantsJson` | String? | JSON: `[{name, value, priceDelta, sku, stock}]`. For electronics (color/storage), salon (size). |
| `refundPolicyId` | String? | FK to `RefundPolicy`. NULL = tenant default. |
| `fulfillmentModesJson` | String? | JSON: `["porter_delivery", "click_collect", "self_delivery"]`. Default all. |
| `deliveryRadiusKm` | Int? | NULL = national. For hyperlocal. |
| `preparationTimeMin` | Int? | Time to pack/prepare before rider pickup. Restaurant: 20, kirana: 5, electronics: 60. |
| `countryOfOrigin` | String? | Mandatory for Consumer Protection (E-Commerce) Rules 2020. Default "India". |
| `manufacturerName` | String? | Mandatory for electronics/medical. |
| `manufacturerAddress` | String? | Mandatory for electronics/medical. |
| `warrantyMonths` | Int? | For electronics. |
| `isReturnable` | Boolean | Computed from `RefundPolicy.isReturnable`. Display only. |
| `returnWindowDays` | Int? | Computed from `RefundPolicy.returnWindowDays`. Display only. |
| `restockingFeePct` | Float? | Computed from `RefundPolicy.restockingFeePct`. Display only. |
| `ingredientsJson` | String? | For food/medicine. Display "Ingredients" section. |
| `nutritionalInfoJson` | String? | For food. Display "Nutrition Facts" per 100g. |
| `storageInstructions` | String? | For perishables. |
| `batchNumber` | String? | For medical. |
| `expiryDate` | DateTime? | For medical/perishables. |

#### 4.1.2 Product detail page (ASSET mobile app)

Sections (in order):
1. **Image carousel** — all images, swipeable, zoom on tap
2. **Title + brand** — bold, 16sp
3. **Price block** — `sellingPrice` (bold), `mrp` strikethrough, `discountPct` badge (red), "You save ₹X"
4. **Rating** — ⭐ 4.5 (234 reviews) — tap to see reviews
5. **Stock + delivery** — "In stock: 50kg" + "Delivery in 30 min to 411001" (auto-detected from pincode)
6. **Quantity selector** — +/- buttons, unit display
7. **Add to Cart** button (primary CTA) + **Buy Now** (secondary, skips cart)
8. **Refund policy** box — "🔄 7-day return • Full refund • No restocking fee" with "View full policy" link
9. **Description** — full text + images + videos
10. **Variants** (if any) — color/size selector
11. **Specifications** — HSN, GST, country of origin, manufacturer, warranty
12. **Ingredients / Nutrition** (if food/medical)
13. **Reviews** — list with rating + comment + photo + date
14. **Similar products** — same category from same store
15. **Store info card** — name, rating, distance, "View store" CTA

### 4.2 Refund Policy Engine (NEW — `RefundPolicy` model)

#### 4.2.1 Model

```prisma
model RefundPolicy {
  id                 String   @id @default(cuid())
  tenantId           String
  name               String   // "7-day return", "No refund", "Replacement only"
  archetype          String   // no_refund|replacement_only|return_full|return_partial|store_credit|non_refundable_service
  returnWindowDays   Int      // 0 for no_refund/replacement_only/non_refundable_service
  restockingFeePct   Float    @default(0)
  refundMethod       String   // source|store_credit|wallet
  isReturnable       Boolean  @default(true)
  returnShippingFee  Float    @default(0) // who pays return shipping
  replacementOnly    Boolean  @default(false) // electronics often
  applicableCategories String? // JSON array of category names. NULL = all.
  description        String?  // shown to consumer
  isActive           Boolean  @default(true)
  isDefault          Boolean  @default(false) // one default per tenant
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  tenant   Tenant           @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  listings AssetListing[]   // listing-level override

  @@index([tenantId])
  @@index([tenantId, isDefault])
}
```

#### 4.2.2 Default policies per vertical (auto-seeded on signup)

| Vertical | Default archetype | Window | Restocking fee | Refund method |
|---|---|---|---|---|
| Kirana/Grocery (perishable) | `no_refund` for perishables, `return_full` for non-perishables | 7d for non-perishables | 0% | source |
| Restaurant food | `no_refund` (perishable) | 0 | 0% | — |
| Pharmacy (Rx) | `no_refund` (Schedule H/H1) | 0 | 0% | — |
| Pharmacy (OTC) | `replacement_only` (unopened) | 7d | 0% | source |
| Electronics | `replacement_only` (first 7d) → `return_full` (7-10d) → `no_refund` (after 10d) | 10d | 0% | source |
| Salon services | `non_refundable_service` (post-booking) → `return_full` (cancel 24h before) | 0 | 0% | source |
| Salon products | `return_full` (unopened) | 7d | 0% | source |
| Real estate | `non_refundable_service` (token non-refundable) | 0 | 0% | — |
| Auto service | `non_refundable_service` (parts installed non-refundable) | 0 | 0% | — |
| Travel | `non_refundable_service` (per airline policy) | 0 | 0% | — |
| Coaching | `return_full` (cancel 7d before), `no_refund` (after) | 7d | 0% | source |

#### 4.2.3 Display rules

- On product card: badge showing "🔄 7d" or "🚫 No refund" or "🔄 Replace only"
- On product detail: full policy box with all terms + "View full policy" link to `/policies/refund/<id>`
- At checkout: "Refund policy: 7-day return, full refund, no restocking fee"
- On order confirmation: snapshot of policy stored in `MarketplaceOrder.refundPolicySnapshotJson`
- On post-delivery: "Return window: 6d 23h remaining" countdown in the order detail

#### 4.2.4 Policy snapshot at order time

When an order is placed, the **effective policy at that moment** is snapshotted into the order. This is critical for Consumer Protection Act compliance — the merchant is bound to the policy the consumer saw at purchase time, not the current policy. If the merchant later tightens the policy, in-flight orders keep the original.

```typescript
refundPolicySnapshotJson: {
  policyId: "...",
  archetype: "return_full",
  returnWindowDays: 7,
  restockingFeePct: 0,
  refundMethod: "source",
  description: "7-day return, full refund, no restocking fee"
}
```

### 4.3 Cart (extends existing `Cart` model)

The existing `Cart` model (server-side, stock-reserving) is reused. Add fields:

| Field | Type | Purpose |
|---|---|---|
| `consumerId` | String? | FK to `AssetConsumer`. For ASSET carts. |
| `storefrontId` | String? | The storefront this cart belongs to. Carts are single-store (no cross-store checkout in v1 — see §4.12). |
| `itemsJson` | String | JSON: `[{listingId, variantId?, quantity, unitPrice, lineTotal, hsn, gstRate, refundPolicyId, refundPolicySnapshot}]` |
| `deliveryMode` | String? | `porter_delivery|click_collect|self_delivery` |
| `deliveryAddressJson` | String? | JSON: `{name, phone, line1, line2, city, state, pincode, lat, lng, instructions}` |
| `deliveryCharge` | Float | Computed from Porter quote or 0 for click_collect |
| `deliveryEtaMin` | Int? | From Porter quote |
| `appliedCouponCode` | String? | One coupon per cart (v1) |
| `appliedPromotionsJson` | String? | JSON: `[{promotionId, type, amountSaved}]` |
| `platformFeePaise` | Int | MindStack's take (e.g. 0.5% of subtotal + ₹1 fixed) |
| `gstBreakupJson` | String? | JSON: `{cgst, sgst, igst, totalTax}` |
| `grandTotalPaise` | Int | Total in paise (avoid float rounding) |
| `idempotencyKey` | String? | Client-generated UUID for the eventual order |

### 4.4 Checkout Flow

#### 4.4.1 Stages

```
Stage 1: Review cart
  - List items with images, qty, line totals
  - Show subtotal, delivery, GST, platform fee, grand total
  - Show applied coupon with "Remove" button
  - "Apply coupon" input

Stage 2: Delivery details
  - Auto-fill last used address
  - "Add new address" with autocomplete (Google Places API or OSM)
  - Select delivery mode:
    - Porter delivery (show fare + ETA) — default
    - Click & Collect (free, pick up from store, show store address + hours)
    - Self delivery (only if tenant offers it — rare)
  - Delivery instructions textarea

Stage 3: Payment
  - Show payment methods:
    - UPI (GPay/PhonePe/Paytm/BHIM) — Razorpay Magic Checkout
    - Cards (debit/credit)
    - Netbanking
    - COD (if tenant allows + pincode serviceable) — with OTP verification
    - Wallet (MindStack wallet — for refunds/store-credit)
  - Show "Place Order" button with grand total

Stage 4: Confirmation (post-payment)
  - Order ID (ORD-2026-0001)
  - Estimated delivery time
  - "Track order" button
  - "View invoice" button (PDF)
  - "Add review" button (after delivery)
  - "Need help? File a grievance" link
```

#### 4.4.2 Razorpay Magic Checkout integration

- Order created on our backend with `idempotencyKey` → calls Razorpay `orders.create` → returns `razorpayOrderId`
- Frontend opens Razorpay Magic Checkout with `razorpayOrderId` + amount + customer details
- Customer pays via UPI/card/netbanking
- Razorpay sends webhook to `/api/v1/orders/webhook` → we verify signature with `webhookSecret` → mark payment captured → trigger fulfilment

#### 4.4.3 COD OTP verification

For COD orders (configurable per tenant):
1. Customer enters phone number at checkout
2. We send OTP via SMS (MSG91/Gupshup)
3. Customer enters OTP → order placed with `paymentMethod: cod`, `paymentStatus: pending`
4. On delivery, rider collects cash → marks `paymentStatus: paid` + `paymentMethod: cod_collected`
5. RTO risk scoring: if customer has > 3 RTOs in 90 days → COD disabled, only prepaid

### 4.5 Order Lifecycle (NEW — `MarketplaceOrder` model)

#### 4.5.1 Three-track state machine

```
orderState:        draft → placed → confirmed → accepted → packed → ready_for_pickup → out_for_delivery → delivered → completed
                          → cancelled_by_customer / cancelled_by_merchant / cancelled_by_system
                          → returned → refunded

paymentStatus:    pending → authorized → captured → failed → refunded (full) / partially_refunded
                  (COD: pending → cod_pending → cod_collected → cod_failed)

fulfillmentStatus: not_required → preparing → ready → picked_up → in_transit → delivered → returned → rto
                  (for click_collect: not_required → ready → collected)
```

These three tracks are **independent** — a delivered order might still be `paymentStatus: pending` (COD), or a captured payment might be `orderState: cancelled` (refund needed).

#### 4.5.2 Model

```prisma
model MarketplaceOrder {
  id                  String   @id @default(cuid())
  tenantId            String
  storefrontId        String
  consumerId          String?
  orderNumber         String   // "ORD-2026-0001" — sequential per tenant per year
  cartId              String?  // link to source cart
  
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
  
  // Three-track state
  orderState              String  @default("placed") // placed|confirmed|accepted|packed|ready_for_pickup|out_for_delivery|delivered|completed|cancelled_by_customer|cancelled_by_merchant|cancelled_by_system|returned|refunded
  paymentStatus          String  @default("pending") // pending|authorized|captured|failed|refunded|partially_refunded|cod_pending|cod_collected|cod_failed
  fulfillmentStatus      String  @default("not_required") // not_required|preparing|ready|picked_up|in_transit|delivered|returned|rto
  
  // Payment gateway
  paymentMethod          String? // upi|card|netbanking|cod|wallet
  razorpayOrderId        String? @unique
  razorpayPaymentId      String?
  razorpaySignature      String?
  paymentGateway         String? // razorpay|cashfree|stripe
  
  // Settlement
  settlementStatus       String  @default("pending") // pending|settled|failed
  settlementDate         DateTime?
  settlementAmountPaise  Int  @default(0) // amount to merchant after platform fee
  platformFeeCollectedPaise Int @default(0)
  
  // Fulfilment
  deliveryOrderId        String? // FK to DeliveryOrder (Porter)
  invoiceId              String? // FK to UniversalInvoice
  preparationStartedAt   DateTime?
  readyAt                DateTime?
  pickedUpAt             DateTime?
  deliveredAt           DateTime?
  cancelledAt           DateTime?
  cancelReason          String?
  
  // Idempotency
  idempotencyKey         String? @unique
  
  // Grievance
  grievanceId            String? // FK to Grievance if raised
  
  // Reviews
  consumerRating         Int? // 1-5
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
  deliveryOrder           DeliveryOrder?          @relation(fields: [deliveryOrderId], references: [id])
  invoice                UniversalInvoice?       @relation(fields: [invoiceId], references: [id])
  statusHistory          OrderStatusHistory[]
  refunds                OrderRefund[]
  returns                OrderReturn[]
  webhooks               WebhookEvent[]
  grievance              Grievance?
  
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

#### 4.5.3 Order status history (append-only)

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

### 4.6 Multi-Tenant Payment Routing

#### 4.6.1 Architecture: "Collect-then-Payout" (v1) → "Razorpay Route Split Settlement" (v2)

**v1 (this PRD):**
- Customer pays to MindStack's Razorpay account (we are the marketplace)
- We record the order + split (merchant share vs platform fee)
- Daily settlement job pays out to the merchant's linked bank account via Razorpay Payouts (or UPI)

**v2 (next phase — Razorpay Route):**
- Customer pays to a Razorpay "Linked Account" for the merchant
- Razorpay auto-splits: merchant share to their Linked Account, platform fee to MindStack's account
- Settlement is T+1 directly by Razorpay
- Requires KYC + Razorpay Technology Partner approval

#### 4.6.2 Tenant onboarding for payments

```
1. Tenant signs up on MindStack
2. Tenant goes to Dashboard > Settings > Payment Gateway
3. Tenant enters:
   - Razorpay Key ID + Key Secret (test or live mode)
   - Webhook Secret (we generate, they paste into Razorpay webhook settings)
   - Settlement bank account (IFSC + account number) — for v1 payouts
4. Tenant clicks "Verify" → we make a test API call to Razorpay → mark config as "verified"
5. Tenant's listings become "buyable" on ASSET
```

#### 4.6.3 Per-order payment flow (v1)

```
1. Customer taps "Place Order" → backend creates MarketplaceOrder with orderState="placed", paymentStatus="pending"
2. Backend calls Razorpay orders.create(amount=grandTotalPaise, currency=INR, notes={orderId, tenantId, platformFeePaise})
3. Razorpay returns razorpayOrderId
4. Frontend opens Razorpay Magic Checkout with razorpayOrderId
5. Customer pays → Razorpay sends payment.authorized webhook → /api/v1/orders/webhook
6. Backend verifies signature → updates paymentStatus="captured"
7. Backend triggers fulfilment: notifies merchant, decrements inventory, generates UniversalInvoice
8. Daily settlement job (cron at 2 AM):
   - For each captured order: compute merchantShare = grandTotal - platformFee
   - Call Razorpay Payouts API: create payout to merchant's bank account
   - Mark settlementStatus="settled"
```

#### 4.6.4 Platform fee model

| Plan tier | Platform fee | Notes |
|---|---|---|
| Student | ₹0 (free) | MindStack subsidizes |
| Starter | 0.5% + ₹1 | min ₹2, max ₹20 |
| Growth | 0.5% + ₹1 | min ₹2, max ₹20 |
| Professional | 0.4% + ₹1 | min ₹2, max ₹15 |
| Business | 0.3% + ₹1 | min ₹2, max ₹10 |
| Enterprise | Custom | Negotiated |

Platform fee is shown transparently at checkout as "Platform fee" line item (per Consumer Protection Rules — no hidden charges).

### 4.7 Payment Verification + Webhooks

#### 4.7.1 Webhook endpoint

`POST /api/v1/orders/webhook` — receives Razorpay webhooks.

#### 4.7.2 Webhook events we handle

| Event | Action |
|---|---|
| `payment.authorized` | Mark `paymentStatus = authorized` (money not yet captured) |
| `payment.captured` | Mark `paymentStatus = captured` → trigger fulfilment |
| `payment.failed` | Mark `paymentStatus = failed`, `orderState = cancelled_by_system` → release inventory |
| `payment.refunded` | Mark refund as completed |
| `payment.dispute.created` | Alert admin + tenant |
| `order.paid` | Equivalent to payment.captured (we use either) |
| `refund.processed` | Update OrderRefund status |

#### 4.7.3 Webhook signature verification

```typescript
const body = req.body
const signature = req.headers['x-razorpay-signature']
const expectedSignature = crypto.createHmac('sha256', webhookSecret).update(JSON.stringify(body)).digest('hex')
if (signature !== expectedSignature) return res.status(400).json({ error: 'Invalid signature' })
```

#### 4.7.4 Webhook deduplication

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
  
  orderId         String?  // FK to MarketplaceOrder (if applicable)
  order           MarketplaceOrder? @relation(fields: [orderId], references: [id])
  
  @@index([webhookSource, eventId])
  @@index([processedAt])
}
```

Webhook handler:
1. Compute signature, verify
2. Insert into `WebhookEvent` with `eventId` unique constraint — if insert fails (duplicate), return 200 (idempotent)
3. Process event → update order
4. Mark `processedAt`

### 4.8 Porter Delivery Integration

#### 4.8.1 When to trigger

Auto-trigger when **all** are true:
- `orderState = accepted` (merchant accepted the order)
- `paymentStatus = captured` OR `paymentMethod = cod`
- `fulfillmentMode = porter_delivery`
- `deliveryAddress` is present with lat/lng
- Porter is configured (system-wide) + pincode is serviceable

If Porter is unavailable (system down or pincode not serviceable):
- Fall back to `self_delivery` (merchant delivers)
- Mark order with `deliveryMode = self_delivery`
- Notify merchant: "Porter unavailable — please self-deliver or contact customer"

#### 4.8.2 Porter order creation (existing `delivery-tracker.ts`)

```typescript
// Reuse existing createDeliveryFromOrder() from delivery-tracker.ts
// New: add a wrapper that takes a MarketplaceOrder instead of a KiranaOrderEvent
async function createPorterDeliveryForMarketplaceOrder(orderId: string) {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    include: { tenant: { include: { assetStorefront: true } } }
  })
  if (!order) throw new Error('Order not found')
  
  const storeLat = order.tenant.assetStorefront?.latitude
  const storeLng = order.tenant.assetStorefront?.longitude
  // ... build CreateDeliveryParams
  // ... call createDelivery (existing function)
  // ... link DeliveryOrder to MarketplaceOrder.deliveryOrderId
  // ... update order.fulfillmentStatus = 'preparing'
}
```

#### 4.8.3 Live tracking

- Porter webhook updates `DeliveryOrder.status`, `riderLat`, `riderLng`, `eta`
- We push to ASSET consumer via socket.io (mini-service on port 3004 — already exists for kirana)
- ASSET mobile app subscribes to `order:<orderId>` room → receives live updates
- Display: map with rider position, ETA, "Rider 5 min away" banner

#### 4.8.4 Proof of delivery

- Porter rider collects OTP from customer at delivery
- OTP is 4 digits, generated at order confirmation, sent to customer via SMS + push
- Customer tells rider the OTP → rider enters in Porter app → Porter webhook confirms delivery
- We mark `orderState = delivered`, `fulfillmentStatus = delivered`, `deliveredAt = now()`

#### 4.8.5 RTO (Return to Origin)

If customer not available after 3 Porter attempts:
- Porter marks RTO → goods return to merchant
- For prepaid orders: full refund (minus Porter RTO charge if applicable)
- For COD orders: no refund (business loses COD fee) + customer RTO score +1
- After 3 RTOs in 90 days: COD auto-disabled for that customer

### 4.9 Returns + Refunds Workflow

#### 4.9.1 Models

```prisma
model OrderReturn {
  id              String   @id @default(cuid())
  orderId         String
  tenantId        String
  returnNumber    String   // "RET-2026-0001" — sequential per tenant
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

model OrderRefund {
  id              String   @id @default(cuid())
  orderId         String
  tenantId        String
  returnId        String?  // if refund is for a return
  refundNumber    String  // "REF-2026-0001"
  refundType      String  // full|partial|store_credit|platform_concession
  amountPaise      Int
  reason          String  // customer_request|merchant_approval|rto|damaged|wrong_item|system_error|platform_goodwill
  refundMethod    String  // source|store_credit|wallet
  razorpayRefundId String?
  status          String  @default("initiated") // initiated|processed|failed|pending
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

#### 4.9.2 Return flow

```
1. Customer taps "Return" on order (within return window)
   → OrderReturn created with status=initiated
   → Items + reason + photos captured
   → Merchant notified

2. Merchant reviews (24h SLA)
   → Approve: status=approved, Porter pickup scheduled
   → Reject: status=rejected, customer can escalate to grievance
   → Partial approve: status=approved with reduced refund amount

3. Porter pickup (if approved)
   → Rider picks up from customer
   → Returns to merchant
   → Merchant inspects

4. Merchant inspection (24h SLA)
   → Approved: OrderRefund created, refund processed to source
   → Rejected (item not as claimed): refund denied, item returned to customer
   → Partial: partial refund

5. Refund processing
   → Razorpay Refunds API called for source refunds
   → Store credit added to customer wallet for store_credit
   → Webhook updates OrderRefund.status = processed
   → MarketplaceOrder.paymentStatus = refunded (full) or partially_refunded
```

#### 4.9.3 Refund amount calculation

- **Full refund**: `amountPaise = grandTotalPaise` (no restocking fee, no return shipping)
- **Partial refund**: `amountPaise = (itemSubtotal - restockingFee) + proportionalGst - returnShippingFee`
- **Store credit**: `amountPaise = (refundAmount * 1.1)` — 10% bonus for choosing store credit (encourages retention)
- **Platform concession**: MindStack eats the cost (rare — used for goodwill gestures)

### 4.10 Discounts + Promotions Engine

#### 4.10.1 Extend `Promotion` model

| Field | Type | Purpose |
|---|---|---|
| `scope` | String | `pos|storefront|both` — where it applies |
| `couponCode` | String? | Unique per tenant. NULL = automatic discount. |
| `discountType` | String | `buyxgety|percent|fixed|free_shipping|flash_sale|bundle` |
| `discountValue` | Float | For percent: 10 = 10%. For fixed: ₹ amount. For buyxgety: free qty. |
| `minOrderValue` | Float? | Minimum cart total to apply |
| `maxDiscountAmount` | Float? | Cap for percent discounts |
| `applicableListingIds` | String? | JSON array. NULL = all listings. |
| `applicableCategoryIds` | String? | JSON array. NULL = all categories. |
| `applicableConsumerSegments` | String? | JSON: `["new_customer", "repeat_customer", "vip", "abandoned_cart"]` |
| `maxUsageCount` | Int? | Total usage cap. NULL = unlimited. |
| `maxUsagePerConsumer` | Int? | Per-consumer cap. Default 1. |
| `usageCount` | Int | Current usage. |
| `stackableWith` | String? | JSON: array of promotion IDs this can stack with. Default: none. |
| `flashSaleStartAt` | DateTime? | For flash sales |
| `flashSaleEndAt` | DateTime? | For flash sales |
| `bundleListingIds` | String? | JSON: for bundle promos |

#### 4.10.2 Coupon application at checkout

```
1. Customer enters coupon code in cart
2. Backend validates:
   - Coupon exists + is active
   - Within start/end date
   - Cart meets minOrderValue
   - Cart has applicable listings/categories
   - Customer is in applicable segment
   - Customer hasn't exceeded maxUsagePerConsumer
   - Coupon hasn't exceeded maxUsageCount
3. Compute discount: percent (capped at maxDiscountAmount) or fixed
4. Apply to cart: discountAmount, appliedPromotionsJson
5. Show updated totals
6. On order placement: increment usageCount, record in MarketplaceOrder
```

#### 4.10.3 Stacking rules

- Max 2 promos per order (1 automatic + 1 coupon, or 2 coupons if both `stackableWith` each other)
- No stacking on already-discounted items (items with `discountPct > 0` from MRP)
- Free shipping doesn't stack with any other shipping promo
- Flash sale items can't use any other coupon

### 4.11 Grievance Officer + Compliance

#### 4.11.1 Model

```prisma
model Grievance {
  id              String   @id @default(cuid())
  tenantId        String
  consumerId      String?
  consumerName    String
  consumerPhone   String
  consumerEmail   String?
  orderId         String?  // if related to an order
  category        String   // product_quality|delivery_delay|refund_dispute|rude_staff|wrong_product|damaged|other
  description     String
  attachmentUrls  String?  // JSON array
  status          String   @default("open") // open|acknowledged|in_progress|resolved|rejected|escalated
  grievanceOfficerId String? // AdminUser.id of the tenant's grievance officer
  acknowledgedAt  DateTime?
  acknowledgedBy  String?
  resolutionNotes String?
  resolvedAt      DateTime?
  escalatedAt     DateTime? // auto-escalate at 24h if not acknowledged, 25d if not resolved
  escalationReason String?
  slaBreachAcknowledged Boolean @default(false) // 48h SLA
  slaBreachResolved Boolean @default(false) // 30d SLA
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  order           MarketplaceOrder? @relation(fields: [orderId], references: [id])
  
  @@index([tenantId])
  @@index([status])
  @@index([createdAt])
}

model GrievanceOfficer {
  id              String   @id @default(cuid())
  tenantId        String  @unique
  adminUserId     String?  // AdminUser.id (if internal)
  name            String
  email           String
  phone           String
  designation     String  @default("Grievance Officer")
  responseSLAHours Int    @default(48) // 48h ack per Rules 2020
  resolutionSLADays Int  @default(30) // 30d per Rules 2020
  isActive        Boolean @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}
```

#### 4.11.2 Display rules (Consumer Protection Rules 2020)

Every storefront page must display:
1. Grievance officer name + email + phone + designation (footer of every page)
2. Total price breakdown (item + delivery + GST + platform fee) — at checkout, on invoice, on order confirmation
3. Refund policy (on product detail + checkout + invoice)
4. Country of origin (on product detail)
5. Manufacturer name + address (for electronics/medical — on product detail)
6. Expiry date (for medical/perishables — on product detail)
7. "Returns and refunds" link in footer → `/policies/refund`
8. "Terms of service" link → `/policies/terms`
9. "Privacy policy" link → `/policies/privacy`

### 4.12 Vertical-Specific Adaptations

The same `MarketplaceOrder` model serves all 10 verticals, but each has different defaults + flows:

#### 4.12.1 Kirana/Grocery
- **Default refund policy**: 7-day return for non-perishables, no refund for perishables (defined by `isPerishable` flag on listing)
- **Delivery**: Porter 2-wheeler default. Min order ₹100 for delivery, else click_collect only.
- **GST**: 5% on most food items, 0% on unbranded, 12% on packaged. Place of supply = delivery address.
- **Preparation time**: 5-10 min
- **Cart**: Multi-item from same store. Cross-store checkout not supported in v1.

#### 4.12.2 Restaurant
- **Default refund policy**: No refund once order accepted (food is perishable + made-to-order)
- **Delivery**: Porter 2-wheeler default. Optional "self delivery" for restaurants with own riders.
- **GST**: 5% on food (if restaurant < ₹50L turnover — composition), 18% with ITC otherwise. Place of supply = restaurant location (NOT delivery address — important!).
- **Preparation time**: 15-30 min
- **Cart**: Multi-item, supports "instructions" per item ("less spicy")
- **Special**: Auto-reject if not accepted in 5 min (food goes bad)
- **KDS integration**: Order flows to existing RestKdsTicket system

#### 4.12.3 Pharmacy
- **Default refund policy**: No refund for Rx (Schedule H/H1), replacement-only for OTC (unopened, 7 days)
- **Delivery**: Porter 2-wheeler. Cold chain for vaccines/insulin (special vehicle type — not in v1).
- **GST**: 12% on most medicines, 5% on some. Place of supply = delivery address.
- **Preparation time**: 5-15 min
- **Rx upload**: Required for Rx orders — customer uploads prescription, pharmacist verifies before dispatch
- **Special**: Schedule H drugs cannot be ordered without valid Rx + pharmacist verification

#### 4.12.4 Salon
- **Two product types**: Services (booked as appointments) + Products (ordered for delivery)
- **Services**: Use existing salon appointment system. Non-refundable after booking; 24h cancellation = full refund.
- **Products**: 7-day return on unopened products. Porter delivery.
- **GST**: 18% on services (SAC 9936), 18% on products. Place of supply = service location (salon or at-home).
- **At-home service**: Place of supply = customer address. Porter may be used for stylist transport (not in v1).

#### 4.12.5 Electronics
- **Default refund policy**: 7-day replacement only (brand policy), 7-10 day return (with restocking fee 5-10%), no return after 10 days
- **Delivery**: Porter 2-wheeler (small items) / 3-wheeler (large appliances) / tempo (ACs, fridges)
- **GST**: 18% on most electronics. Place of supply = delivery address.
- **Preparation time**: 30-60 min (testing + packing)
- **Special**: Serial number capture at fulfilment. Warranty registration post-delivery. BIS certificate verification (existing `ElecBisCert`).
- **Installation**: For large appliances, book installation slot post-delivery (existing `ElecServiceRequest`).

#### 4.12.6 Real Estate
- **Product type**: Property listings (not delivered) — uses "inquiry" flow, not "order" flow
- **Refund policy**: N/A (no product sold on ASSET; lead forms only)
- **Special**: This vertical doesn't use the ordering flow. Stays inquiry-based.

#### 4.12.7 Auto Service
- **Product type**: Services (oil change, repair) — booked as appointments, not delivered
- **Refund policy**: Non-refundable once parts installed; refundable if cancelled before work starts
- **Special**: Hybrid — parts can be ordered (uses ASSET order), services booked (uses appointments)

#### 4.12.8 Travel
- **Product type**: Itineraries/packages — uses "booking" flow with deposit + final payment
- **Refund policy**: Per airline/hotel policy. Typically non-refundable, or 50% refund if cancelled 7+ days before.
- **Special**: Booking flow (deposit + confirmation + final payment) — not in v1 of ordering PRD. Stays inquiry-based.

#### 4.12.9 Coaching
- **Product type**: Courses (booked) + study material (delivered)
- **Refund policy**: 7-day return for study material, non-refundable for course enrollment after 7 days
- **Special**: Course enrollment uses booking flow; study material uses order flow

#### 4.12.10 Agency
- **Product type**: Services (logo design, marketing) — custom-quoted, not bought via ASSET
- **Refund policy**: Non-refundable (custom work)
- **Special**: Stays inquiry-based

### 4.13 Admin Panel — Marketplace Orders

New admin section: `/admin/marketplace-orders`

#### 4.13.1 Dashboard cards

- GMV today / this week / this month (sum of `grandTotalPaise` for `orderState IN (delivered, completed)`)
- Order count today / this week / this month
- Average order value
- Refund rate (% of orders with refund)
- RTO rate (% of delivered orders that RTO'd)
- Grievance SLA compliance (% acknowledged within 48h)
- Settlement pending (count + total amount)
- Take rate realization (sum of `platformFeeCollectedPaise`)

#### 4.13.2 Orders table

Columns: Order #, Tenant, Consumer, Total, Items, Payment status, Order state, Fulfillment, Placed at, Actions

Filters: tenant, orderState, paymentStatus, fulfillmentStatus, date range, search by order #/consumer phone

Per-row actions: View detail, Force cancel, Force refund, Mark as settled, Escalate grievance

#### 4.13.3 Order detail page

- All snapshot data (customer, items, delivery, refund policy)
- Three-track status timeline (order / payment / fulfilment) with all transitions
- Payment details (gateway, razorpay IDs, settlement status)
- Delivery details (Porter order, rider, tracking URL, proof of delivery)
- Invoice (link to UniversalInvoice PDF)
- Refunds + returns history
- Webhook events log
- Grievance (if any)
- Admin actions: refund, cancel, mark settled, override

#### 4.13.4 Settlements report

- Daily settlement runs (cron at 2 AM)
- Per-tenant settlement: total orders, total GMV, total platform fee, total merchant payout
- Settlement status: pending / settled / failed
- Manual settlement trigger (admin)
- Failed settlement investigation

#### 4.13.5 Grievance SLA dashboard

- Open grievances per tenant
- SLA breach alerts (red: breached, amber: < 4h to breach)
- Average acknowledgement time
- Average resolution time
- Escalation queue (24h unacknowledged / 25d unresolved)

### 4.14 Consumer Mobile App APIs (NEW — `/api/v1/asset/consumer/orders/*`)

All endpoints require `Authorization: Bearer <firebase_id_token>` (AssetConsumer auth).

#### 4.14.1 Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/asset/consumer/cart` | Create cart |
| `GET` | `/api/v1/asset/consumer/cart` | Get current cart |
| `POST` | `/api/v1/asset/consumer/cart/items` | Add item to cart |
| `PATCH` | `/api/v1/asset/consumer/cart/items/:listingId` | Update item qty |
| `DELETE` | `/api/v1/asset/consumer/cart/items/:listingId` | Remove item from cart |
| `POST` | `/api/v1/asset/consumer/cart/coupon` | Apply coupon |
| `DELETE` | `/api/v1/asset/consumer/cart/coupon` | Remove coupon |
| `POST` | `/api/v1/asset/consumer/cart/checkout` | Validate cart, create MarketplaceOrder, return Razorpay order ID |
| `POST` | `/api/v1/asset/consumer/orders` | Place order (after payment authorization) |
| `GET` | `/api/v1/asset/consumer/orders` | List my orders |
| `GET` | `/api/v1/asset/consumer/orders/:id` | Order detail + tracking |
| `POST` | `/api/v1/asset/consumer/orders/:id/cancel` | Cancel order (pre-acceptance) |
| `POST` | `/api/v1/asset/consumer/orders/:id/return` | Initiate return |
| `POST` | `/api/v1/asset/consumer/orders/:id/review` | Rate + review |
| `POST` | `/api/v1/asset/consumer/orders/:id/grievance` | File grievance |

#### 4.14.2 Merchant endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/orders` | List tenant's orders |
| `GET` | `/api/v1/orders/:id` | Order detail |
| `POST` | `/api/v1/orders/:id/accept` | Accept order (triggers fulfilment + Porter) |
| `POST` | `/api/v1/orders/:id/reject` | Reject order (auto-refund) |
| `POST` | `/api/v1/orders/:id/pack` | Mark as packed (ready for pickup) |
| `POST` | `/api/v1/orders/:id/dispatch` | Trigger Porter pickup |
| `POST` | `/api/v1/orders/:id/return/:returnId/approve` | Approve return |
| `POST` | `/api/v1/orders/:id/return/:returnId/reject` | Reject return |
| `POST` | `/api/v1/orders/:id/return/:returnId/inspect` | Mark inspection result |

#### 4.14.3 Webhook endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/orders/webhook/razorpay` | Razorpay webhook |
| `POST` | `/api/v1/orders/webhook/porter` | Porter webhook |

### 4.15 Compliance Checklist (per Consumer Protection E-Commerce Rules 2020)

- [ ] Display grievance officer contact on every storefront page
- [ ] Display total price breakdown (no hidden charges) at checkout + on invoice
- [ ] Display refund + return policy on product detail + checkout + invoice
- [ ] Display country of origin on product detail
- [ ] Display manufacturer name + address for electronics + medical
- [ ] Display expiry date for medical + perishables
- [ ] Maintain grievance log with 48h ack + 30d resolution SLA
- [ ] Auto-escalate grievances at 24h (ack) + 25d (resolve)
- [ ] Refund policy snapshot at order time (immutable)
- [ ] GST-compliant invoice (UniversalInvoice) for every captured payment
- [ ] Place-of-supply engine for intra-state vs inter-state GST
- [ ] HSN code on every taxable product
- [ ] E-invoice (IRN + QR) for B2B orders ≥ ₹50,000 (existing — extend to ASSET)
- [ ] 14-day return window for most categories (per Consumer Protection Act 2019) — implemented per category
- [ ] No fake "MRP" display — must match printed MRP
- [ ] No fake "discount" — discount must be from real MRP, not inflated
- [ ] No "limited time" pressure tactics without genuine end time

---

## 5. Data Model Summary (New + Extended Models)

### 5.1 New models (16)

1. `RefundPolicy` — per-tenant refund policy library + per-listing override
2. `MarketplaceOrder` — the order itself (3-track state machine)
3. `OrderStatusHistory` — append-only status transition log
4. `OrderReturn` — return request (RMA)
5. `OrderRefund` — refund record
6. `WebhookEvent` — webhook deduplication + audit
7. `Grievance` — consumer grievance case
8. `GrievanceOfficer` — per-tenant compliance officer config
9. `OrderReview` — consumer rating + review (separate from `AssetListing` view count)
10. `OrderFulfillmentSnapshot` — for partial fulfilments (v2)
11. `CouponRedemption` — coupon usage log (prevents double-use)
12. `SettlementRun` — daily settlement job record
13. `SettlementItem` — per-order settlement detail
14. `DeliveryAddress` — consumer's saved addresses (for fast checkout)
15. `ConsumerWallet` — store credit / refund wallet per consumer
16. `WalletTransaction` — wallet ledger

### 5.2 Extended models (5)

1. `AssetListing` — +20 fields (mrp, discountPct, hsn, gstRate, quantityInStock, variantsJson, refundPolicyId, fulfillmentModesJson, etc.)
2. `AssetStorefront` — +latitude, +longitude (for Porter pickup), +grievanceOfficerId
3. `Promotion` — +scope, +couponCode, +minOrderValue, +maxDiscountAmount, +applicableListingIds, +applicableConsumerSegments, +maxUsageCount, +stackableWith, +flashSaleStartAt/EndAt, +bundleListingIds
4. `Cart` — +consumerId, +storefrontId, +deliveryMode, +deliveryAddressJson, +deliveryCharge, +appliedCouponCode, +appliedPromotionsJson, +platformFeePaise, +gstBreakupJson, +grandTotalPaise, +idempotencyKey
5. `TenantPaymentConfig` — +webhookSecret, +settlementBankAccount, +settlementIfsc, +routeLinked (bool for Razorpay Route v2)

### 5.3 Reused models (existing, do not modify)

- `AssetConsumer` — consumer identity
- `AssetInquiry` — kept for non-order inquiries (call/whatsapp/message)
- `DeliveryOrder` — Porter delivery record (existing `delivery-tracker.ts` extended to take MarketplaceOrder)
- `UniversalInvoice` + `UniversalInvoiceItem` + `UniversalInvoiceTax` — GST invoice
- `UniversalPayment` — payment ledger (linked to MarketplaceOrder)
- `InventoryItem` — inventory source for `quantityInStock` sync
- `AuditLog` — hash-chained audit
- `Tenant` — multi-tenant root
- `AssetPromotion` — paid promotions (separate from discount coupons)

---

## 6. API Specification (high-level — full spec in implementation phase)

### 6.1 Consumer Cart APIs

```
POST   /api/v1/asset/consumer/cart
  body: { storefrontId }
  → { cartId, items: [], subtotal, discountAmount, deliveryCharge, gstAmount, grandTotal }

GET    /api/v1/asset/consumer/cart
  → current cart with computed totals

POST   /api/v1/asset/consumer/cart/items
  body: { listingId, variantId?, quantity }
  → updated cart

PATCH  /api/v1/asset/consumer/cart/items/:listingId
  body: { quantity }
  → updated cart (quantity 0 = remove)

DELETE /api/v1/asset/consumer/cart/items/:listingId
  → updated cart

POST   /api/v1/asset/consumer/cart/coupon
  body: { couponCode }
  → updated cart with discount applied (or 422 if invalid)

DELETE /api/v1/asset/consumer/cart/coupon
  → updated cart with discount removed

POST   /api/v1/asset/consumer/cart/quote
  body: { deliveryMode, deliveryAddress }
  → { deliveryCharge, deliveryEtaMin, porterQuoteId }
```

### 6.2 Consumer Order APIs

```
POST   /api/v1/asset/consumer/cart/checkout
  body: { idempotencyKey, deliveryMode, deliveryAddress, paymentMethod, appliedCouponCode? }
  → creates MarketplaceOrder (orderState=placed, paymentStatus=pending)
  → creates Razorpay order
  → returns { orderId, orderNumber, razorpayOrderId, razorpayAmount, razorpayKey }

POST   /api/v1/asset/consumer/orders/:id/confirm-payment
  body: { razorpayPaymentId, razorpaySignature }
  → verifies signature
  → updates paymentStatus=captured (webhook may also fire)
  → triggers fulfilment
  → returns { ok: true, orderState: "confirmed" }

GET    /api/v1/asset/consumer/orders
  query: ?status=active|completed|cancelled&page=1
  → paginated list

GET    /api/v1/asset/consumer/orders/:id
  → full detail with tracking

POST   /api/v1/asset/consumer/orders/:id/cancel
  body: { reason }
  → if before acceptance: full refund, no charge
  → if after rider assignment: refund minus Porter cancellation fee

POST   /api/v1/asset/consumer/orders/:id/return
  body: { items: [{listingId, quantity, reason}], returnNotes, imageUrls }
  → creates OrderReturn

POST   /api/v1/asset/consumer/orders/:id/review
  body: { rating (1-5), reviewText }
  → creates OrderReview

POST   /api/v1/asset/consumer/orders/:id/grievance
  body: { category, description, attachmentUrls }
  → creates Grievance
```

### 6.3 Merchant Order APIs

```
GET    /api/v1/orders
  query: ?status=active|completed|cancelled&page=1
  → paginated list (tenant-scoped)

GET    /api/v1/orders/:id
  → full detail

POST   /api/v1/orders/:id/accept
  → orderState=accepted → trigger Porter delivery (if applicable)

POST   /api/v1/orders/:id/reject
  body: { reason }
  → orderState=cancelled_by_merchant → auto-refund

POST   /api/v1/orders/:id/pack
  → orderState=packed, fulfillmentStatus=ready

POST   /api/v1/orders/:id/dispatch
  → trigger Porter pickup (manual override if auto failed)

POST   /api/v1/orders/:id/return/:returnId/approve
  body: { refundAmountPaise, notes }
  → schedules Porter return pickup

POST   /api/v1/orders/:id/return/:returnId/reject
  body: { reason }
  → consumer can escalate to grievance

POST   /api/v1/orders/:id/return/:returnId/inspect
  body: { status: approved|rejected|partial_approved, notes, refundAmountPaise }
  → triggers OrderRefund
```

### 6.4 Webhook APIs

```
POST   /api/v1/orders/webhook/razorpay
  headers: X-Razorpay-Signature
  body: raw JSON from Razorpay
  → verify signature
  → deduplicate via WebhookEvent
  → process event:
    - payment.captured → trigger fulfilment
    - payment.failed → cancel order, release inventory
    - payment.refunded → mark refund processed
    - refund.processed → mark refund processed
    - payment.dispute.created → alert admin

POST   /api/v1/orders/webhook/porter
  headers: X-Porter-Signature
  body: raw JSON from Porter
  → verify signature
  → process event:
    - order.assigned → update rider info
    - order.picked_up → update fulfillmentStatus=picked_up
    - order.delivered → update orderState=delivered
    - order.cancelled → handle RTO
    - order.rto → trigger RTO refund
```

### 6.5 Admin APIs

```
GET    /api/v1/admin/marketplace-orders
  query: ?tenantId&status&page
  → all orders across all tenants

GET    /api/v1/admin/marketplace-orders/:id
  → full detail

POST   /api/v1/admin/marketplace-orders/:id/force-cancel
POST   /api/v1/admin/marketplace-orders/:id/force-refund
POST   /api/v1/admin/marketplace-orders/:id/mark-settled

GET    /api/v1/admin/marketplace-orders/dashboard
  → GMV, order count, refund rate, RTO rate, settlement pending, take rate

GET    /api/v1/admin/settlements
  → list of SettlementRun with per-tenant breakdown

POST   /api/v1/admin/settlements/:id/retry
  → retry failed settlement

GET    /api/v1/admin/grievances
  → all grievances with SLA status

POST   /api/v1/admin/grievances/:id/escalate
  → manual escalation
```

---

## 7. State Machines (Detailed)

### 7.1 Order state machine

```
                                ┌─────────────────────────────────────────┐
                                │                                          │
   placed ──→ confirmed ──→ accepted ──→ packed ──→ ready_for_pickup ──→ out_for_delivery ──→ delivered ──→ completed
     │           │              │           │             │                     │                  │
     │           │              │           │             │                     │                  ▼
     │           │              │           │             │                  cancelled_by_customer (post-rider)
     │           │              │           │             ▼
     │           │              │           │       cancelled_by_merchant
     │           │              │           │             │
     │           │              ▼           ▼             │
     │           │     cancelled_by_system (timeout)      │
     │           │                                      ▼
     │           ▼                           ┌──────── refunded ◄──── return flow
     │   cancelled_by_customer (pre-confirm)  │
     │                                        │
     ▼                                        │
   cancelled_by_system (payment failed) ─────┘
```

### 7.2 Payment state machine

```
   pending ──→ authorized ──→ captured ──→ refunded (full)
     │                          │
     │                          ▼
     ▼                       partially_refunded
   failed

   COD: pending ──→ cod_pending ──→ cod_collected ──→ refunded (rare)
                                  ──→ cod_failed (RTO)
```

### 7.3 Fulfilment state machine

```
   not_required ──→ preparing ──→ ready ──→ picked_up ──→ in_transit ──→ delivered
                       │             │           │              │             │
                       ▼             ▼           ▼              ▼             ▼
                    cancelled    cancelled   cancelled       rto         returned (post-delivery return)

   Click & Collect: not_required ──→ ready ──→ collected
```

### 7.4 Return state machine

```
   initiated ──→ approved ──→ pickup_scheduled ──→ picked_up ──→ inspected ──→ refunded
        │             │                                              │
        ▼             ▼                                              ▼
     rejected    rejected_by_customer                          partially_refunded
```

### 7.5 Grievance state machine

```
   open ──→ acknowledged (48h SLA) ──→ in_progress ──→ resolved (30d SLA)
                                          │
                                          ▼
                                       rejected
   (auto-escalate at 24h if not acknowledged, 25d if not resolved)
```

---

## 8. Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         ASSET CONSUMER MOBILE APP                       │
│  (separate repo — React Native)                                         │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────┐ │
│  │ Discover │ │ Product  │ │  Cart    │ │ Checkout │ │ Order Track  │ │
│  │  Page    │ │ Detail   │ │ Drawer  │ │ (Rzpay)  │ │ + Returns    │ │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └────┬─────┘ └──────┬───────┘ │
└───────┼────────────┼────────────┼────────────┼──────────────┼─────────┘
        │            │            │            │              │
        ▼            ▼            ▼            ▼              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                MINDSTACK BACKEND (Next.js API Routes)                   │
│                                                                          │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │           /api/v1/asset/consumer/* (consumer APIs)                │  │
│  │   cart, checkout, orders, returns, reviews, grievances           │  │
│  └────────────────────────────┬─────────────────────────────────────┘  │
│                               │                                          │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │              /api/v1/orders/* (merchant APIs)                     │  │
│  │   list, accept, reject, pack, dispatch, returns, inspect          │  │
│  └────────────────────────────┬─────────────────────────────────────┘  │
│                               │                                          │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │           /api/v1/orders/webhook/* (webhook handlers)              │  │
│  │   razorpay → verify signature → deduplicate → update order       │  │
│  │   porter → verify signature → update rider/location → emit       │  │
│  └────────────────────────────┬─────────────────────────────────────┘  │
│                               │                                          │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │           /api/v1/admin/marketplace-orders/* (admin APIs)        │  │
│  │   dashboard, list, detail, force-refund, settlements, grievances │  │
│  └────────────────────────────┬─────────────────────────────────────┘  │
└───────────────────────────────┼──────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        SERVICE LAYER (lib/)                              │
│  ┌─────────────┐  ┌──────────────┐  ┌──────────────┐  ┌─────────────┐ │
│  │  order-     │  │  payment-    │  │  refund-     │  │  grievance- │ │
│  │  service.ts │  │  service.ts  │  │  service.ts  │  │  service.ts │ │
│  └──────┬──────┘  └──────┬───────┘  └──────┬───────┘  └──────┬──────┘ │
│         │                │                 │                 │         │
│  ┌──────▼──────┐  ┌──────▼───────┐  ┌──────▼───────┐  ┌──────▼──────┐ │
│  │  promo-     │  │  razorpay-   │  │  delivery-   │  │  settlement-│ │
│  │  service.ts │  │  service.ts  │  │  tracker.ts  │  │  service.ts │ │
│  │  (existing) │  │  (extend)   │  │  (existing)  │  │  (new)      │ │
│  └──────┬──────┘  └──────┬───────┘  └──────┬───────┘  └──────┬──────┘ │
│         │                │                 │                 │         │
│         └────────────────┴─────────────────┴─────────────────┘         │
│                                  │                                       │
│                                  ▼                                       │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │                          Prisma (SQLite)                         │  │
│  │  MarketplaceOrder, OrderReturn, OrderRefund, RefundPolicy,       │  │
│  │  Grievance, WebhookEvent, OrderStatusHistory, SettlementRun,    │  │
│  │  UniversalInvoice (existing), DeliveryOrder (existing),        │  │
│  │  AssetListing (extended), Cart (extended), Promotion (extended)│ │
│  └──────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        EXTERNAL SERVICES                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌─────────────┐ │
│  │  Razorpay    │  │  Porter API  │  │  MSG91 SMS   │  │  Google     │ │
│  │  (payments + │  │  (deliveries)│  │  (OTP)       │  │  Places API │ │
│  │   payouts)   │  │              │  │              │  │  (addresses) │ │
│  └──────────────┘  └──────────────┘  └──────────────┘  └─────────────┘ │
└─────────────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                  REAL-TIME UPDATES (socket.io mini-service port 3004)   │
│  ┌──────────────────────┐  ┌──────────────────────────────────────┐    │
│  │  order:<orderId>      │  │  ASSET consumer app subscribes       │    │
│  │  (rider location,    │  │  → live tracking updates              │    │
│  │   status changes)    │  │                                      │    │
│  └──────────────────────┘  └──────────────────────────────────────┘    │
│  ┌──────────────────────┐  ┌──────────────────────────────────────┐    │
│  │  merchant:<tenantId> │  │  Business owner dashboard subscribes │    │
│  │  (new order, status) │  │  → new order + status notifications  │    │
│  └──────────────────────┘  └──────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 9. Implementation Phases

### Phase 1 — Foundation (4-6 weeks)
- Data models: `RefundPolicy`, `MarketplaceOrder`, `OrderStatusHistory`, `WebhookEvent`
- Extend `AssetListing` with commerce fields
- Extend `Cart` with consumer + checkout fields
- Razorpay Magic Checkout integration (v1 — collect-then-payout)
- Per-tenant `TenantPaymentConfig` extension
- Refund policy engine + display on product detail
- COD OTP verification
- Grievance officer config + display
- Consumer cart + checkout + order APIs
- Merchant order list + accept/reject APIs
- Admin marketplace-orders dashboard + list + detail

### Phase 2 — Fulfilment + Returns (4-6 weeks)
- Wire Porter auto-delivery to MarketplaceOrder (extend `delivery-tracker.ts`)
- Porter webhook handler
- Live tracking via socket.io (existing mini-service)
- Proof of delivery (OTP)
- Returns + refunds workflow (OrderReturn, OrderRefund models)
- RTO handling
- Razorpay Route split settlement (v2)
- Daily settlement job (cron)
- Settlement reports

### Phase 3 — Promotions + Reviews (4-6 weeks)
- Extend `Promotion` with coupon codes + segments
- Coupon application at checkout + deduplication
- Flash sales
- Customer reviews + ratings
- Reorder flow
- Support ticket linkage to orders

### Phase 4 — Compliance + Intelligence (8-12 weeks)
- Grievance SLA dashboard + auto-escalation
- Place-of-supply engine (per-vertical)
- E-invoice (IRN + QR) for B2B ASSET orders
- RTO risk scoring (per-customer)
- Abandoned cart recovery (WhatsApp AI)
- AI-assisted support (grievance triage)
- ONDC Seller NP adapter (out of scope for this PRD — flagged for Phase 5)

### Phase 5 — Scale (ongoing)
- ONDC Buyer NP
- Advanced pricing engine (time-of-day, weather, demand)
- Loyalty integration (existing customer loyalty → ASSET)
- Cross-vertical intelligence (e.g. "your salon customer also orders from this kirana")
- B2B bulk ordering
- Razorpay Pay Later (BNPL)

---

## 10. Success Metrics (KPIs)

### 10.1 Platform-level (MindStack admin)

| Metric | Target (Year 1) | Target (Year 2) |
|---|---|---|
| GMV (monthly) | ₹1 Cr | ₹50 Cr |
| Orders / day | 1,000 | 25,000 |
| Take rate realization | 95% (of expected platform fee) | 98% |
| Settlement success rate | 99% | 99.5% |
| Refund rate | < 5% | < 3% |
| RTO rate | < 8% (COD) | < 5% |
| Grievance SLA compliance (ack < 48h) | 95% | 99% |
| Grievance SLA compliance (resolve < 30d) | 90% | 95% |
| Avg. delivery time | 35 min | 25 min |

### 10.2 Per-tenant (business owner dashboard)

- Orders today / week / month
- GMV today / week / month
- Avg. order value
- Refund rate
- RTO rate (COD)
- Customer repeat rate
- Top-selling products
- Settlement status (pending / settled)

### 10.3 Per-consumer (ASSET mobile app)

- Orders placed
- Total spent
- Active returns
- Saved addresses
- Wallet balance (store credit)
- Loyalty status (if linked)

---

## 11. Edge Cases + Failure Modes

| Scenario | Handling |
|---|---|
| **Payment captured but webhook never arrives** | Reconciliation job (every 30 min) polls Razorpay API for orders with `paymentStatus=pending` older than 30 min. Updates status from Razorpay's API response. |
| **Webhook arrives twice** | `WebhookEvent.eventId` unique constraint → second insert fails → return 200 (idempotent). |
| **Webhook signature invalid** | Log to `WebhookEvent` with error, return 400, alert admin. |
| **Inventory decremented but order payment fails** | Compensation job (every 5 min): for orders with `paymentStatus=failed` older than 15 min, restore inventory. |
| **Porter order creation fails** | Fallback to `self_delivery`. Notify merchant. Mark order with `deliveryMode=self_delivery`. |
| **Porter webhook delayed** | Polling job (every 15s for active deliveries) calls `trackOrder` to update status. |
| **Customer cancels after rider pickup** | Refund minus Porter cancellation fee + return-to-store delivery fee. |
| **Customer unavailable at delivery (RTO)** | 3 attempts → RTO → refund (prepaid) or charge (COD) → RTO score update. |
| **Damaged product delivered** | Customer raises return with photo proof → merchant reviews → if approved, refund + Porter return → inspection. |
| **Wrong product delivered** | Same as damaged. Refund + return shipping covered by merchant. |
| **Refund policy changes after order** | Order keeps snapshot — original policy applies. |
| **Merchant goes offline mid-acceptance** | 5-min auto-reject for perishables, 30-min for non-perishables. |
| **Razorpay downtime** | Show "Payment gateway temporarily unavailable" + retry option. Orders in `paymentStatus=pending` auto-cancel after 15 min. |
| **Porter unavailable in pincode** | Fallback to click_collect or self_delivery. |
| **GST rate changes (govt notification)** | Snapshot at order time → old orders keep old rate. New orders use new rate. |
| **Consumer wallet refund fails** | Retry 3x over 24h. If still failing, escalate to admin. |
| **Settlement to merchant bank account fails** | Retry 3x. If still failing, alert admin for manual settlement. Mark as `settlementStatus=failed`. |
| **Tenant revokes Razorpay access mid-order** | Existing orders continue (payment already captured). New orders blocked. |
| **Grievance officer resigns + tenant doesn't replace** | Auto-escalate to MindStack admin after 24h of unacknowledged grievance. Notify tenant. |
| **COD customer has fake phone number** | OTP verification at checkout prevents this. If still fake (OTP-bypassed), RTO + ban COD for that phone. |
| **Same product listed by 2 tenants** | Each listing is independent. Consumer sees both. No deduplication in v1. |

---

## 12. Security + Privacy

### 12.1 PII handling
- Customer phone + address: encrypted at rest (AES-256-GCM via existing `integrations/credential-vault.ts`)
- Razorpay keys: encrypted (existing `TenantPaymentConfig` uses `keyIdEncrypted` / `keySecretEncrypted`)
- Customer data never sold. Used only for order fulfilment + notifications.

### 12.2 DPDP Act 2023 compliance
- Consent at signup (existing)
- Data deletion request (existing `DataDeletionRequest` model)
- Data portability (export via existing `DataExportRequest`)
- Grievance officer (this PRD)

### 12.3 Payment security
- Never store card numbers (Razorpay handles PCI-DSS)
- UPI IDs not stored (Razorpay handles)
- Webhook signatures verified
- Idempotency keys prevent double-charging
- 3DS (RBI mandate) — Razorpay handles

### 12.4 Anti-fraud
- Rate limiting: 5 orders / hour / consumer
- Velocity check: > ₹50,000 in 1 hour → manual review
- RTO scoring: > 3 RTOs in 90 days → COD disabled
- IP + device fingerprint (v2)
- Phone OTP verification for COD

---

## 13. Testing Strategy

### 13.1 Unit tests
- `order-service.ts` — state machine transitions, idempotency, snapshot creation
- `payment-service.ts` — Razorpay order creation, signature verification, webhook dedup
- `refund-service.ts` — refund amount calculation, policy snapshot, partial refunds
- `delivery-tracker.ts` — Porter integration (existing tests + new MarketplaceOrder wiring)
- `grievance-service.ts` — SLA computation, escalation logic
- `promo-service.ts` — coupon validation, stacking rules, usage limits

### 13.2 Integration tests
- End-to-end: cart → checkout → Razorpay test mode → webhook → fulfilment → delivery → delivery confirmation
- Returns flow: return initiation → merchant approval → Porter pickup → inspection → refund
- Grievance: file → 24h escalation → 48h ack breach → 25d resolution breach
- Settlement: cron job → payout → mark settled

### 13.3 Load tests
- 1000 concurrent checkouts
- 100 concurrent webhook deliveries (deduplication)
- Porter webhook flood (1000 events / min)

### 13.4 E2E (Agent Browser)
- Consumer: discover → cart → checkout → pay → track → review
- Merchant: receive → accept → pack → dispatch → confirm delivery
- Admin: dashboard → list → detail → force refund → settlement

---

## 14. Open Questions (to resolve before implementation)

1. **Cross-store checkout** — v1 is single-store only (one order = one storefront). When do we add multi-store cart + split orders? Phase 5+?

2. **Self-delivery for restaurants** — many restaurants have own riders (Swiggy/Zomato don't allow that for aggregators, but ASSET is a marketplace, not an aggregator). Should we support `deliveryMode = self_delivery` from day 1?

3. **Real estate / travel / coaching / agency** — these verticals don't fit the order flow (no physical delivery). Should they:
   a. Stay inquiry-only (current state)?
   b. Use "booking flow" with deposit + final payment (Phase 4)?
   c. Be excluded from ASSET entirely (listed only on the business's own storefront via MindStack widget)?

4. **B2B orders** — if a kirana orders wholesale from another kirana on ASSET, do we support B2B invoices (with GSTIN)? Phase 4+?

5. **Pharmacy Rx verification** — pharmacist must verify prescription before dispatch. How do we surface this in the merchant UI? Photo upload from customer → pharmacist taps "Verified" / "Rejected" → if rejected, refund.

6. **Cold chain delivery** — vaccines, insulin need temperature-controlled delivery. Porter doesn't support this. v1: exclude cold-chain items from ASSET. v2: integrate with specialized cold-chain logistics.

7. **Subscription orders** — "milk every morning" type orders. Existing `Subscription` model is for SaaS. Need a separate `ConsumerSubscription` model? Phase 5+.

8. **Tip to rider** — optional. Do we support tipping the Porter rider? Razorpay doesn't have a tip API. Manual cash tip? Skip in v1.

9. **Multi-language invoices** — Hindi, Marathi, Tamil, etc. for invoices? GST requires English. Consumer-facing can be multi-language. v2.

10. **Carbon footprint display** — consumer asks "how green is this delivery?". Nice-to-have. Phase 5+.

---

## 15. References

- **PROJECT_VISION.md** — `/home/z/my-project/PROJECT_VISION.md`
- **Research report** — `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` (3,636 lines)
- **Prisma schema** — `/home/z/my-project/prisma/schema.prisma`
- **Porter service** — `/home/z/my-project/src/lib/porter-service.ts`
- **Delivery tracker** — `/home/z/my-project/src/lib/delivery-tracker.ts`
- **Existing ASSET storefront** — `/home/z/my-project/src/app/asset/[slug]/`
- **Existing dashboard ASSET tab** — `/home/z/my-project/src/components/dashboard/tabs/asset-tab.tsx`
- **Consumer Protection (E-Commerce) Rules 2020** — Government of India
- **Consumer Protection Act 2019** — India
- **GST place-of-supply rules** — CBIC
- **RBI 3DS mandate** — Reserve Bank of India
- **Razorpay Magic Checkout docs** — razorpay.com/docs
- **Razorpay Route (split settlement)** — razorpay.com/docs/route
- **Porter Enterprise API** — porter.in/business/api
- **ONDC / Beckn protocol** — ondc.org
- **Shopify order data model** — shopify.dev/docs/api
- **Magento sales model** — devdocs.magento.com

---

## Appendix A — Default Refund Policies per Vertical (Quick Reference)

| Vertical | Product subtype | Default policy | Window | Restocking fee | Refund method |
|---|---|---|---|---|---|
| Kirana | Perishable (milk, veg) | `no_refund` | 0 | 0% | — |
| Kirana | Non-perishable (atta, rice) | `return_full` | 7d | 0% | source |
| Kirana | Packaged (biscuits) | `return_full` | 7d | 0% | source |
| Restaurant | All food | `no_refund` (once accepted) | 0 | 0% | — |
| Restaurant | Cancel before acceptance | `return_full` | 0 | 0% | source |
| Pharmacy | Schedule H/H1 (Rx) | `no_refund` | 0 | 0% | — |
| Pharmacy | OTC | `replacement_only` (unopened) | 7d | 0% | source |
| Salon | Service | `non_refundable_service` (post-booking) | 0 | 0% | — |
| Salon | Service (cancel 24h+) | `return_full` | 0 | 0% | source |
| Salon | Product (unopened) | `return_full` | 7d | 0% | source |
| Electronics | All | `replacement_only` (7d) → `return_full` (8-10d) → `no_refund` | 10d | 5-10% | source |
| Real Estate | All | N/A (inquiry only) | — | — | — |
| Auto Service | Parts installed | `non_refundable_service` | 0 | 0% | — |
| Auto Service | Parts not installed | `return_full` | 7d | 0% | source |
| Travel | All | Per airline/hotel policy | — | — | — |
| Coaching | Course enrollment | `non_refundable_service` (after 7d) | 7d | 0% | source |
| Coaching | Study material | `return_full` (unopened) | 7d | 0% | source |
| Agency | All | `non_refundable_service` | 0 | 0% | — |

---

## Appendix B — GST Place of Supply Rules per Vertical

| Vertical | Place of supply | GST rate | Intra-state split | Inter-state |
|---|---|---|---|---|
| Kirana (food) | Delivery address | 5% (most), 0% (unbranded) | CGST 2.5% + SGST 2.5% | IGST 5% |
| Kirana (packaged) | Delivery address | 12% | CGST 6% + SGST 6% | IGST 12% |
| Restaurant | Restaurant location | 5% (< ₹50L, composition) / 18% (with ITC) | CGST 2.5% + SGST 2.5% / CGST 9% + SGST 9% | IGST 5% / IGST 18% |
| Pharmacy | Delivery address | 12% (most), 5% (some) | CGST 6% + SGST 6% / CGST 2.5% + SGST 2.5% | IGST 12% / IGST 5% |
| Salon (service) | Service location (salon or at-home) | 18% (SAC 9936) | CGST 9% + SGST 9% | IGST 18% |
| Salon (product) | Delivery address | 18% | CGST 9% + SGST 9% | IGST 18% |
| Electronics | Delivery address | 18% | CGST 9% + SGST 9% | IGST 18% |
| Real Estate | Property location | RERA + stamp duty | — | — |
| Auto Service | Service location | 18% (SAC 9987) | CGST 9% + SGST 9% | IGST 18% |
| Travel | Journey start (for tickets) / Service location | 18% (SAC 9985) / 5% (some) | CGST 9% + SGST 9% / CGST 2.5% + SGST 2.5% | IGST 18% / IGST 5% |
| Coaching | Student billing location | 18% (SAC 999296) | CGST 9% + SGST 9% | IGST 18% |
| Agency | Service location | 18% (SAC 9983) | CGST 9% + SGST 9% | IGST 18% |

---

## Appendix C — Razorpay Webhook Events to Handle

| Event | When | Action |
|---|---|---|
| `payment.authorized` | Payment authorized but not captured | Set `paymentStatus=authorized` |
| `payment.captured` | Payment captured (money in) | Set `paymentStatus=captured` → trigger fulfilment |
| `payment.failed` | Payment failed | Set `paymentStatus=failed` → cancel order → release inventory |
| `payment.refunded` | Refund processed | Update `OrderRefund.status=processed` |
| `payment.dispute.created` | Customer disputes charge | Alert admin + tenant |
| `payment.dispute.won` | Dispute resolved in our favour | Close dispute |
| `payment.dispute.lost` | Dispute resolved against us | Process refund if not already |
| `refund.processed` | Refund completed | Update `OrderRefund.status=processed` |
| `refund.failed` | Refund failed | Alert admin + retry |
| `order.paid` | Alternative to `payment.captured` | Same as `payment.captured` |
| `virtual_account.credited` | For UPI Collect (v2) | Update order |
| `payout.processed` | Settlement payout done (v1) | Mark `settlementStatus=settled` |
| `payout.failed` | Settlement payout failed | Mark `settlementStatus=failed` + retry |
| `payout.initiated` | Settlement payout initiated | Mark `settlementStatus=processing` |

---

## Appendix D — Porter Webhook Events to Handle

| Event | When | Action |
|---|---|---|
| `order.assigned` | Rider assigned to delivery | Update `DeliveryOrder.riderName`, `riderPhone`, `riderLat`, `riderLng` |
| `order.picked_up` | Rider picked up from store | Set `fulfillmentStatus=picked_up` |
| `order.en_route` | Rider en route to customer | Set `fulfillmentStatus=in_transit` |
| `order.delivered` | Customer received | Set `orderState=delivered`, `fulfillmentStatus=delivered` |
| `order.cancelled` | Delivery cancelled | If customer-initiated: refund minus fee. If system: refund full. |
| `order.rto` | Return to origin | Set `fulfillmentStatus=rto`. Refund (prepaid) or charge (COD). |
| `order.eta_updated` | ETA recalculated | Update `DeliveryOrder.eta`. Push to consumer via socket.io. |
| `order.location_updated` | Rider location changed | Update `riderLat`, `riderLng`. Push to consumer via socket.io. |

---

**END OF PRD v1.0**

> This PRD is the single source of truth for the MindStack ASSET enterprise ordering flow. Implementation phases will deliver the features described here. All future changes should update this document first, then code.
