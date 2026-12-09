# MindStack ASSET — Enterprise E-Commerce Ordering Flow Research Report

**Author:** Research sub-agent
**Scope:** End-to-end ordering workflow for an India-focused hyperlocal marketplace serving kirana stores, pharmacies, restaurants, salons, electronics shops, real estate, auto service, travel, coaching, and agencies.
**Audience:** MindStack ASSET platform architects, backend engineers, product managers.
**Existing codebase reference:** `/home/z/my-project` (Next.js + Prisma + SQLite, multi-tenant by `Tenant`, Porter integration already present at `src/lib/porter-service.ts`).

---

## Table of Contents

0. [Executive Summary & Codebase Snapshot](#0-executive-summary--codebase-snapshot)
1. [Shopify India — Listings, Cart, Checkout, Payments, Refunds, Abandoned Cart, Order Timeline](#1-shopify-india)
2. [Razorpay Magic Checkout — One-click, Split Settlements, COD Verification, UPI Intent, Webhooks, Refunds](#2-razorpay-magic-checkout)
3. [Shopify vs WooCommerce vs Magento — Order Data Models Compared](#3-shopify-vs-woocommerce-vs-magento)
4. [Porter Delivery API — Already Integrated in MindStack ASSET](#4-porter-delivery-api)
5. [India-Specific Commerce Requirements (GST, RTO, COD, ONDC, Consumer Protection, Place of Supply)](#5-india-specific-commerce-requirements)
6. [Refund Policy Engine Patterns — Amazon, Flipkart, Swiggy, Zomato, Blinkit, Zepto](#6-refund-policy-engine-patterns)
7. [Multi-Tenant Payment Routing — Amazon, Flipkart, ONDC, Uber Eats, Swiggy](#7-multi-tenant-payment-routing)
8. [Order Verification Patterns — Webhooks, Idempotency, 3DS / RBI Mandate](#8-order-verification-patterns)
9. [Discounts + Promotions Engine](#9-discounts--promotions-engine)
10. [Order Fulfillment State Machine](#10-order-fulfillment-state-machine)
11. [Post-Order Experience — Tracking, Confirmation, Reviews, Support, Disputes](#11-post-order-experience)
12. [Returns + Refunds Workflow](#12-returns--refunds-workflow)
13. [Best-Practices Summary](#13-best-practices-summary)
14. [Recommended Unified Data Model for MindStack ASSET](#14-recommended-unified-data-model-for-mindstack-asset)
15. [References](#15-references)

---

## 0. Executive Summary & Codebase Snapshot

### 0.1 What MindStack ASSET already has

From the Prisma schema at `/home/z/my-project/prisma/schema.prisma` (12,491 lines) and a full read of the relevant models, the codebase already contains the **nucleus** of an ordering system. The pieces below are pre-existing:

| Model | Purpose | File location (line) |
|---|---|---|
| `Tenant` | Multi-tenant business (kirana/pharmacy/etc.) | `prisma/schema.prisma:15` |
| `InventoryItem` | Product catalog with `hsnCode`, `gstRate`, `mrp`, `barcode`, `reservedStock`, `supplierId`, `packSize` | `prisma/schema.prisma:768` |
| `SalonProduct` | Salon-specific retail/professional product split | `prisma/schema.prisma:4962` |
| `Customer` | Unified customer profile (segment, LTV, loyalty, khaata balance, churn risk) | `prisma/schema.prisma:5908` |
| `OrderEvent` | POS/channel sale record with `externalId` (idempotency), `promotionApplied` JSON, `paymentMode`, `splitPaymentDetails`, `orderState` | `prisma/schema.prisma:5955` |
| `Cart` | Server-side cart with stock reservation (`status: draft|confirmed|checked_out|expired|cancelled`) | `prisma/schema.prisma:5848` |
| `ReturnRecord` | Customer sales returns (returnType, refundMethod, items JSON, totalReturnAmount) | `prisma/schema.prisma:5814` |
| `Promotion` | Discounts — `buyxgety|percent|fixed`, optional product barcode/category scope, start/end dates | `prisma/schema.prisma:6454` |
| `DeliveryOrder` | Porter delivery record — `porterOrderId`, `status`, `fare`, `eta`, `pickupEta`, rider location, `statusHistory` JSON, `simulationState` JSON | `prisma/schema.prisma:6847` |
| `UniversalPayment` | Generic payment record | `prisma/schema.prisma:1516` |
| `UniversalInvoice` + `UniversalInvoiceItem` + `UniversalInvoiceTax` | GST-compliant invoice with line items + per-line tax breakdown | `prisma/schema.prisma:1370`+ |
| `AuditLog` | Hash-chained audit log | `prisma/schema.prisma:6479` |
| `KnowledgeQA`, `SelfLearningProposal`, `Conversation`, `Message` | AI + customer support backbone | various |
| `porter-service.ts` | Porter Enterprise API wrapper with dev-mode stateful simulator | `src/lib/porter-service.ts` |

### 0.2 What MindStack ASSET does NOT yet have (this report fills the gaps)

1. A **marketplace order model** distinct from the existing single-tenant `OrderEvent`. In a marketplace, one "consumer cart" can contain line items from multiple merchants — the existing `OrderEvent` is tied to a single `tenantId`. We need a parent `MarketplaceOrder` that fans out to per-merchant `MerchantOrder` children.
2. **Razorpay Route integration** for split-settlement payments to multiple merchants in a single checkout.
3. **Razorpay Magic Checkout** integration (one-click saved-address checkout, COD risk scoring, UPI intent).
4. **Refund policy engine** that surfaces per-product refund rules *before* purchase (per Consumer Protection (E-Commerce) Rules 2020).
5. **GST place-of-supply logic** (intra-state CGST+SGST vs inter-state IGST, e-way bill generation for inter-state goods movement over ₹50,000).
6. **RTO/NDR workflow** with re-attempt logic and RTO chargeback.
7. **3DS / e-Mandate handling** for recurring / saved-card payments (RBI mandate).
8. **Webhook idempotency ledger** to make webhook handlers safe under retries.
9. **Canonical order status state machine** (the existing `orderState` field on `OrderEvent` only has `draft|confirmed|paid|completed|cancelled|returned`).
10. **Post-order experience:** rating, review, reorder, support-ticket linkage, dispute.
11. **ONDC** protocol adapter (search/select/init/confirm/status/track/cancel) for interoperability with India's open network.
12. **Grievance officer** disclosure and 48-hour acknowledgment / 1-month resolution SLA tracking (mandatory under Consumer Protection (E-Commerce) Rules 2020).

### 0.3 Research methodology

This report is grounded in 47 web searches (raw results in `/tmp/research/*.json` on the agent's workspace) covering:
- Shopify India official docs, community threads, and engineering blog
- Razorpay Magic Checkout, Route, webhooks, COD verification
- WooCommerce HPOS schema, Magento 2 sales_order family of tables
- Porter.in Enterprise API, RTO articles, Indian e-commerce logistics
- Indian GST / e-way bill / Consumer Protection Rules / RBI 3DS / RBI TAT
- ONDC / Beckn protocol
- Amazon, Flipkart, Swiggy, Zomato, Blinkit, Zepto refund policies
- Marketplace split-payment architecture (Razorpay Route, Stripe Connect, ONDC)
- Idempotency patterns, webhook signature verification
- Promotion engine design (Talon.One, Crystallize, GoRules, BigCommerce, Shopify)
- Order state machines (TLA+, Adobe Commerce, BigCommerce, Pipe17)
- Returns/RMA workflow (AfterShip, ReturnGO, Omniful)

Each subsequent section cites the most authoritative source per claim and ends with **Actionable takeaways for MindStack ASSET**.

---

## 1. Shopify India

Source cluster: `shopify_01` … `shopify_06`, `shopify_order_api_01`.

### 1.1 Product listings (variants, inventory, pricing)

Shopify models a **Product** as a container for one or more **ProductVariants**. Each variant is the actual purchasable entity and carries its own:
- `price` (sell price)
- `compare_at_price` (MRP / strike-through)
- `sku`
- `barcode` (EAN/UPC)
- `grams` (weight)
- `inventory_quantity`
- `inventory_management` (whether Shopify tracks stock for this variant — "shopify" or null)
- `inventory_policy` (`deny` once stock hits zero, or `continue` to allow back-orders)
- `taxable` (boolean)
- `weight_unit` (`g`, `kg`, `oz`, `lb`)
- `option1`, `option2`, `option3` (the chosen values of the parent product's `Option` definitions, e.g. "Red" / "Large")

Critical pattern: **inventory is tracked at the variant level, not the product level**. If a kirana sells Parle-G in 100g, 200g, and 500g packs, those are three variants of one product, each with its own `inventory_quantity`, `price`, and `barcode`. The Shopify community confirms: "Shopify doesn't natively support tracking inventory at the product level instead of the variant level" (community.shopify.com, Oct 2025).

Each variant can also have **inventory at multiple locations** (Shopify Multi-Location Inventory), with a `InventoryLevel` per (variant, location). For hyperlocal marketplace where each store IS a location, this maps cleanly.

Pricing rules in Shopify:
- A variant can have a `price` (what customer pays) and a `compare_at_price` (the MRP). If `compare_at_price > price`, Shopify shows a "Sale" badge and strikes through the compare_at_price.
- Tiered pricing per variant is done either via Shopify Scripts (Plus only) or via Shopify Functions (newer, WebAssembly-based). For MindStack ASSET, where a kirana may offer different prices to walk-in vs WhatsApp vs online customers, this is achieved by reading `customer.segment` and overriding the line-item unit price at cart-build time.

### 1.2 Cart

Shopify's cart (`/cart.js`) is a **server-side cart** identified by a `cart_token` cookie. Each cart has:
- `items[]` — each with `variant_id`, `quantity`, `line_price`, `line_total`, `taxable`, `tax_lines`, `product_id`, `title`, `variant_title`, `properties` (custom key-value line-item attributes), `key` (a stable per-line identifier `${variant_id}:${line_index}`)
- `total_price`, `total_discount`, `total_tax`, `subtotal_price`
- `discounts[]` (cart-level discount applications)
- `currency`
- `note` (free-text customer note)
- `attributes{}` (cart-level custom attributes set by the storefront)
- `customer` (if logged in) — `id`, `email`, `default_address`, `addresses[]`

Crucially, Shopify does NOT hold cart stock — there is no "reservation" by default. Inventory is decremented only when an order is created (after checkout). For high-velocity items (e.g. Blinkit-style 10-min delivery) this is a problem: two carts can both contain the last unit and the second checkout fails. MindStack ASSET already has `Cart.status = draft|confirmed|checked_out` and `InventoryItem.reservedStock` — **this reservation logic is a strong differentiator vs. vanilla Shopify** and should be kept.

### 1.3 Checkout

Shopify checkout is a state machine:
1. **Cart** → customer clicks "Checkout"
2. **Checkout** object created with: `email`, `shipping_address`, `billing_address`, `line_items`, `shipping_rate`, `payment_due`
3. Customer selects **shipping method** (a `ShippingRate` object with `price`, `title`, `delivery_range`)
4. Customer pays — Shopify creates a **Transaction** (`kind: sale`, `gateway`, `amount`, `currency`, `status: pending|success|failure`)
5. On payment success, Shopify converts the checkout to an **Order**, decrements inventory, fires webhooks.

For India, Shopify Checkout is **not** the default because **Shopify Payments is not available in India** (confirmed across multiple sources: doola.com, xflowpay.com, enkash.com). Indian merchants must use a third-party gateway via Shopify's "Offsite Payment" integration. Razorpay, PayU, Cashfree, Stripe (via international entity), and Tazapay are the common choices. This is why Razorpay Magic Checkout's Shopify app embeds itself *inside* Shopify's native checkout via the Checkout Extensions API.

### 1.4 Payment routing to merchant accounts

In vanilla Shopify, all payments go to **one merchant account** (the store owner's). There is no native multi-merchant split. Marketplace sellers using Shopify Plus use one of:
- **Shopify Markets** (one payout per market, not per-merchant split)
- **Third-party split-payment apps** like Razorpay Route, Stripe Connect, or Multi Vendor Marketplace plugins (Webkul)
- **Custom Cart Transformations + Functions** to compute per-merchant totals, then settle externally

For MindStack ASSET, where each Tenant (kirana, salon, etc.) is a separate merchant, the natural fit is to use **Razorpay Route** with Linked Accounts per merchant (see Section 2.6 and Section 7).

### 1.5 Refund policies per product

Shopify supports **Return Rules** (Settings → Policies → Return and cancellation rules). Each rule can set (help.shopify.com):
- **Return window** (e.g. 7 days, 14 days, 30 days, no returns)
- **Return shipping cost** (paid by customer or by store)
- **Restocking fee** (flat ₹ or % — typically 10–15% per ringly.io)
- **Final-sale items** (non-returnable SKUs)
- **Return window overrides** per market (e.g. a longer window for VIP customers)

Refunds themselves are recorded as a `Refund` object with:
- `refund_line_items[]` — each with `line_item_id`, `quantity`, `restock_type` (`no_restock`, `cancel`, `return`, `revert`)
- `transactions[]` — each with `parent_transaction_id`, `amount`, `gateway`, `kind: refund`
- `order_adjustments[]` — for restocking fees or shipping refunds

Shopify also allows **refund calculation** via the API (`POST /admin/api/2024-10/orders/{order_id}/refunds/calculate.json`) which computes the correct refund amount given line items + shipping + restock, mirroring what the admin UI does.

### 1.6 Abandoned cart recovery

Shopify native abandoned checkout recovery:
1. **Abandoned checkout** is created when a customer enters their email (or has a Shopify account cookie) but does not complete payment.
2. Admin sees the abandoned checkout at **Orders → Abandoned checkouts** with a **Timeline** of cart events.
3. Default automation: send a recovery email **1 hour** after abandonment (zipchat.io, Shopify defaults). Configurable via **Shopify Email / Shopify Messaging automations**.
4. Best practice sequence (recapture.io, f22labs.com):
   - **Email 1** at +1 hour: "Did you forget something?" + cart link
   - **Email 2** at +24 hours: include a discount code
   - **Email 3** at +72 hours: "Last chance" + larger discount (or skip if no discount budget)
   - **SMS** (in India, via WhatsApp or RCS) at +30 min for hyperlocal orders
5. Recovery tracks a `recovered_at` timestamp and attributes recovered revenue to the original abandoned checkout.

Key Insight: For MindStack ASSET, abandoned-cart recovery on a 10-minute hyperlocal order has different dynamics. The recovery window is much shorter (30 min, not 72 hours) — the items may already be put back on the shelf. Recommended: WhatsApp abandon notification at +10 min and +25 min, then close cart.

### 1.7 Order status timeline

A Shopify Order has **three independent status tracks**:
- `financial_status`: `pending`, `authorized`, `partially_paid`, `paid`, `partially_refunded`, `refunded`, `voided`
- `fulfillment_status`: `null` (unfulfilled), `partial`, `fulfilled`
- `cancel_reason` (one of `customer`, `fraud`, `inventory`, `other`) + `cancelled_at`

The order also has an **order status** of `open`, `cancelled`, or `closed` (closed = archived, after 14+ days post-fulfillment by default).

The **Timeline** view in admin aggregates:
- Order creation event
- Each fulfillment event (with tracking number)
- Each payment event (authorization, capture, refund)
- Each refund event
- Customer notes / staff notes
- App events (custom via Timeline API)

The `Order` REST API returns:
```
{
  "id": 123456789,
  "order_number": 1001,
  "email": "buyer@example.com",
  "customer": { ... },
  "shipping_address": { ... },
  "billing_address": { ... },
  "line_items": [
    { "id": ..., "variant_id": ..., "title": ..., "quantity": 2, "price": "299.00", "tax_lines": [...], "properties": {...}, "requires_shipping": true, "taxable": true, "fulfillable_quantity": 2, "fulfillment_status": null }
  ],
  "fulfillments": [
    { "id": ..., "status": "success", "tracking_number": "TRK123", "tracking_url": "...", "line_items": [...], "shipment_status": "in_transit" }
  ],
  "transactions": [
    { "id": ..., "kind": "sale", "gateway": "razorpay", "status": "success", "amount": "598.00", "currency": "INR" }
  ],
  "refunds": [
    { "id": ..., "refund_line_items": [...], "transactions": [...], "order_adjustments": [...] }
  ],
  "financial_status": "paid",
  "fulfillment_status": null,
  "currency": "INR",
  "total_price": "598.00",
  "subtotal_price": "580.00",
  "total_tax": "18.00",
  "total_discounts": "0.00",
  "total_shipping_price_set": { "shop_money": { "amount": "0.00", "currency_code": "INR" } },
  "tax_lines": [ { "price": "18.00", "rate": 0.18, "title": "GST" } ],
  "closed_at": null,
  "cancelled_at": null,
  "cancel_reason": null,
  "created_at": "2026-...",
  "updated_at": "2026-..."
}
```

The `fulfillments` array is the **canonical partial-fulfillment handle**: each entry is one shipment of a subset of the order's line items. `fulfillable_quantity` on each line item = original quantity minus already-fulfilled quantity.

### 1.8 Actionable takeaways for MindStack ASSET

1. **Adopt the three-status-track pattern**: store `financial_status`, `fulfillment_status`, and a separate `order_state` (workflow state) on each order. Never collapse them into one field — Amazon, Magento, and Shopify all keep them independent because they advance at different times.
2. **Keep the cart-stock reservation already in your `Cart` + `InventoryItem.reservedStock`** — this is actually a competitive advantage over vanilla Shopify, which lacks it. Document this in your offering.
3. **Add per-product return rules** with the fields Shopify uses: `returnWindowDays`, `returnShippingPaidBy` (`merchant`/`customer`), `restockingFeePercent`, `isFinalSale` (bool), plus India-specific overrides (`isPerishable`, `isCustomMade`, `isService`). Surface these in the cart and on the product page (Section 6).
4. **Build abandoned-cart recovery as a scheduled job** keyed off `Cart.status = "draft"` and `updatedAt < NOW() - 10 min` for hyperlocal, and `+1 hour` for ship-to-home. Send WhatsApp-first notifications (no email) because the customer is on mobile.
5. **Multi-merchant split is a no-op on Shopify's native stack** — adopt Razorpay Route (Section 2.6) explicitly. Do NOT try to use Shopify's marketplace features; they don't exist natively.

---

## 2. Razorpay Magic Checkout

Source cluster: `razorpay_magic`, `razorpay_01` … `razorpay_05`.

### 2.1 One-click checkout — how it works

Razorpay Magic Checkout is a hosted/embedded checkout page (razorpay.com/docs/developer-tools/integrations/magic-checkout) that:
1. **Prefills saved customer details** — name, shipping address, billing address, payment instrument token (UPI ID, card-on-file token, etc.). Razorpay claims "200M+ saved addresses auto-filled at checkout" across its merchant network (apps.shopify.com/razorpay-checkout).
2. **QuickBuy** for returning customers — single-click purchase using saved preferences; auto-applies the best available discount (razorpay.com/blog/razorpay-one-click-checkout-2-0-magic).
3. **AI COD-risk model** — Razorpay's model scores each COD order and can block COD for high-risk users (controlf5.in, razorpay.com/blog/built-in-payment-gateway-fraud-detection-india). Risk reasons surfaced in the dashboard (razorpay.com/docs/payments/magic-checkout/order-settings/review-cod-orders).
4. **Coupon and discount integration** built in — pass the cart to Razorpay with discount lines; Magic Checkout displays and applies them.
5. **Accepts both prepaid and COD** — for COD, Magic Checkout orchestrates OTP verification automatically (Section 2.4).
6. **Mobile-optimized**: UPI Intent on mobile (auto-detects installed UPI apps and triggers them via Android intent), UPI Collect / Net-banking / Cards on desktop (razorpay.com/blog/upi-intent-vs-collect-success-rates, razorpay.com/blog/mobile-optimized-checkout-flows).

### 2.2 Multi-merchant split settlements — Razorpay Route

**Razorpay Route** (razorpay.com/route, razorpay.com/docs/payments/route) is the canonical marketplace split-settlement product in India. Key concepts:
- **Linked Account**: each merchant (sub-merchant in marketplace terms) has a Razorpay Linked Account. KYC, settlement cycle, and bank account are configured per Linked Account. Linked Accounts can self-serve (with login) or be operated by the platform on their behalf.
- **Split payments**: at order creation, the platform tells Razorpay to split a payment across N Linked Accounts with specified amounts (or percentages), plus hold a platform fee (commission).
- **Holding account**: Razorpay holds funds in the platform's main account until settlement; transfers to Linked Accounts happen on a defined cycle (T+1, T+2, T+7, weekly, monthly — configurable).
- **Refunds**: Route supports refunds either at the parent-payment level (Razorpay reverses the whole split) or per-Linked-Account (the platform initiates a refund from a specific Linked Account's balance).
- **Reconciliation**: Razorpay provides settlement reports, payout reports, and a webhook for `settlement.processed` and `payout.processed` events.

From razorpay.com/blog/effortlessly-split-and-transfer-your-payments-with-razorpay-route (2017, still canonical):
> "Mplace.com can collect the payment from the customer and then split the payment between Seller A and Seller B after taking a commission."

And from r/indianstartups:
> "Razorpay Route is only unlocked after you have real revenue + risk checks. Basically: one gateway → your ledger → split later, instead of multi-gateway."

**Important caveat**: Razorpay Route approval is gated on KYC + revenue + risk. For an early-stage marketplace, the pragmatic pattern is: **collect the full payment to the platform's main Razorpay account, then do payouts to merchants via RazorpayX or UPI bank transfers**, and migrate to Route when KYC + volume is high enough. This is also what ONDC effectively mandates via its reconciliation service (livemint.com — Razorpay joined ONDC in April 2023 to offer payment reconciliation for buyer/seller apps).

### 2.3 COD verification + OTP

For COD orders, Razorpay Magic Checkout offers:
1. **OTP verification at checkout** — customer must verify phone via SMS/WhatsApp OTP before the COD order is accepted (this kills "most fake COD" per r/StartUpIndia).
2. **Manual review queue** — orders with high RTO risk are surfaced for manual review. The dashboard shows Razorpay Order ID, Receipt (your external id), Date placed, RTO risk level. Clicking shows Risk Reasons (e.g. "device fingerprint flagged", "address partial", "RTO history for this phone").
3. **Device fingerprinting** — Razorpay's risk engine fingerprints the device; if it matches a previously-flagged device (chargebacks, fake COD, account takeovers), the order is auto-flagged or blocked (razorpay.com/blog/device-fingerprinting-payments-india).
4. **Smart COD** (third-party equivalent: shiprath.com, fixmystore.com) — automated order validation: send WhatsApp OTP, auto-cancel unverified orders in 30 min, reduce RTO by ~95%.

For MindStack ASSET, the safest pattern is:
- Force OTP for ALL COD orders (no exceptions, even for repeat customers, unless they have an explicit verified-customer flag).
- Integrate with Razorpay's risk-reason payload via webhook — store `riskReasons[]` and `rtoRiskScore` (0-100) on each order; auto-cancel orders above a configurable threshold (default 70) unless the merchant overrides.
- Maintain a per-customer RTO history: `Customer.codRtoCount` and `Customer.codTotalOrders` — block COD automatically if RTO rate exceeds 40%.

### 2.4 UPI intent flows

UPI has two main flows (razorpay.com/blog/upi-intent-vs-collect-success-rates):
- **UPI Intent** (mobile only): Razorpay returns a list of installed UPI apps (GPay, PhonePe, Paytm, BHIM, etc.) as a JSON array. The checkout SDK shows them as buttons. Tapping one fires an Android Intent that opens the UPI app pre-filled with payee VPA + amount + note. Customer approves in the UPI app and returns to the merchant. Razorpay's webhook fires `payment.captured`. **Success rate ~85-90% on Intent** (vs ~70-75% for Collect).
- **UPI Collect** (any device): Merchant collects customer's UPI ID (VPA) and sends a collect request to NPCI. Customer sees a notification in their UPI app and approves. Razorpay's webhook fires `payment.captured` or `payment.failed`. Collect has a longer wait window (NPCI typically auto-expires a collect request in 5 minutes) and lower success rate because the customer may ignore the notification.

For mobile-first India (which MindStack ASSET is), **always prefer UPI Intent** and fall back to Collect only when no UPI app is detected (e.g. desktop browser, iOS without UPI app installed). Razorpay's checkout does this auto-routing.

UPI AutoPay (recurring, RBI e-Mandate):
- Customer creates an e-mandate once via UPI app (one-time AFA via 3DS-equivalent UPI PIN).
- Mandate has an upper limit (default ₹1 lakh per debit, ₹15,000 for the first setup; raised to ₹1 lakh in 2023 update; ₹10 lakh cap per NACH e-mandate).
- Subsequent automatic debits up to the cap require no customer intervention.
- For MindStack ASSET, this enables "subscribe-and-save" for kirana (milk, groceries) and "memberships" for salons/coaching.

### 2.5 Payment verification via webhooks

Razorpay sends signed webhooks for events like:
- `payment.authorized` — payment authorized but not captured (for 2-stage flows)
- `payment.captured` — payment captured to your account
- `payment.failed` — payment failed
- `payment.refunded` — refund processed
- `refund.processed` — same as above
- `order.paid` — order is fully paid
- `settlement.processed` — funds settled to your bank account (for reconciliation)
- `payout.processed` — funds transferred to a Linked Account (Route)
- `virtual_account.credited` — funds credited to a virtual account

Signature verification (razorpay.com/docs/webhooks/best-practices):
1. Razorpay includes an `X-Razorpay-Signature` header (HMAC-SHA256 of the raw request body, hex-encoded, using the webhook secret configured in dashboard).
2. The merchant computes `expected = hmac_sha256(rawBody, webhookSecret)` and compares to the header (constant-time comparison).
3. If they match, process the event; else, drop the request (do not log the body in plain to avoid leaking it on a misconfigured log).
4. Always respond with HTTP 200 quickly (within 5 seconds) — Razorpay retries on non-2xx with exponential backoff.
5. Make the handler **idempotent**: store the `event_id` (Razorpay includes a unique `event_id` per webhook); before processing, check if you've already processed it. Razorpay may retry because of network issues on their side or because your response timed out (Section 8).

### 2.6 Refund processing

Razorpay supports:
- **Full refund**: `POST /v1/payments/{payment_id}/refund` with `amount` omitted → refunds the full payment.
- **Partial refund**: same endpoint with `amount` (in paise) and optional `notes`.
- **Refund to specific Linked Account** (Route): pass `transfers` array to specify which splits to reverse.
- **Speed**: refunds to UPI are instant (NPCI Real-Time Refund), refunds to cards are 5-7 business days (RBI T+5 mandate — banks that delay beyond T+5 owe ₹100/day penalty to the customer).
- **Webhooks**: `payment.refunded` fires when the refund is initiated; `refund.processed` fires when the refund is settled to the customer's source.
- **Notes**: refund `notes` is a JSON object — use it to record `reason`, `originalOrderId`, `rmaId`, `merchantRefundPolicyId` for audit and reconciliation.

### 2.7 Actionable takeaways for MindStack ASSET

1. **Build a Razorpay Magic Checkout integration** as the primary checkout for the consumer app — it gives you prefill, COD risk, and UPI intent in one integration.
2. **Plan for Razorpay Route** from day one but expect to launch with "collect-then-payout" first. Schema-design the `MerchantOrder` table with `settlementStatus` (`pending_split`, `split_initiated`, `split_settled`, `reconciled`) and a `LinkedAccountId` nullable field that's empty until Route is approved.
3. **Always verify webhook signatures** with HMAC-SHA256. Never log raw webhook bodies in production logs — they contain PII (customer name, address, phone).
4. **Make every webhook handler idempotent** using a `WebhookEvent` table keyed on `provider` + `eventId` (Section 8.4).
5. **Force OTP for all COD orders** and surface `rtoRiskScore` to the merchant in the dashboard with a "Cancel this order" button.
6. **Use UPI AutoPay** for kirana subscriptions (milk/newspaper/vegetables weekly) and salon memberships. Schema: `CustomerUpiMandate` table with `mandateId`, `upiId`, `amountLimit`, `frequency`, `status`, `createdAt`.

---

## 3. Shopify vs WooCommerce vs Magento — Order Data Models Compared

Source cluster: `compare_01`, `woo_01`, `magento_01`, `shopify_order_api_01`.

### 3.1 Shopify's order model (recap)

Shopify stores the order in a hosted database. Via REST/GraphQL, an order is one JSON object with embedded arrays:
- `line_items[]`
- `fulfillments[]` (each fulfillment has its own `line_items[]` referencing the parent order's line items by id + a `quantity`)
- `transactions[]` (each is an authorization, capture, refund, or void)
- `refunds[]` (each refund has `refund_line_items[]`, `transactions[]`, `order_adjustments[]`)
- `shipping_lines[]`
- `tax_lines[]`
- `discount_applications[]` and `discount_codes[]`
- `customer` (snapshot, not just FK)
- `shipping_address` and `billing_address` (snapshots)

This "denormalized JSON document" approach is great for API consumers but masks a normalized underlying schema. Shopify does not publish its internal schema, but the GraphQL Admin API exposes ~30 types around Order.

### 3.2 WooCommerce's order model (post-HPOS)

Before WooCommerce 8.2, orders were stored as WordPress `posts` + `postmeta` rows (the "postmeta sprawl" anti-pattern). Since 8.2, WooCommerce offers **High-Performance Order Storage (HPOS)** — dedicated tables (developer.woocommerce.com/2022/09/15/high-performance-order-storage-database-schema):

| Table | Purpose |
|---|---|
| `wp_wc_orders` | Order header — id, status, currency, date_created, total_amount, customer_id, billing_email, payment_method, etc. |
| `wp_wc_orders_meta` | Order meta (KV) for non-hot columns |
| `wp_wc_order_addresses` | Shipping + billing addresses (one row each per order) |
| `wp_wc_order_operational_data` | Hot operational columns — `woocommerce_stock_reduced`, `woocommerce_order_lock`, etc. |
| `wp_woocommerce_order_items` | Order line items (id, order_id, order_item_name, order_item_type: 'line_item', 'shipping', 'fee', 'coupon', 'tax') |
| `wp_woocommerce_order_itemmeta` | Meta for each order item (e.g. `_product_id`, `_variation_id`, `_qty`, `_line_total`, `_line_tax`, `_tax_class`, `_line_subtotal`) |
| `wp_woocommerce_tax_rate_locations` | Tax-rate location mapping for GST-by-state |

WooCommerce has no native "shipment" or "fulfillment" entity — each order is one shipment by default. Split shipments need plugins (e.g. WooCommerce Shipment Tracking, ShipStation). Refunds are stored as a child `shop_order_refund` post type (legacy) — a separate order-like entity with negative totals — that links back to the parent order. This is one of WooCommerce's messier areas.

### 3.3 Magento 2's order model

Magento 2 is the most rigorous of the three. The Sales module (m-docs.bonlineco.com/sales.php, github.com/magento/magento2/app/code/Magento/Sales/etc/db_schema.xml) uses a normalized family of tables:

| Table | Purpose |
|---|---|
| `sales_order` | Order header — entity_id, increment_id (human-readable order #), store_id, customer_id, base_grand_total, grand_total, base_subtotal, subtotal, base_tax_amount, tax_amount, base_shipping_amount, shipping_amount, discount_amount, status, state, total_qty_ordered, base_currency_code, order_currency_code, created_at |
| `sales_order_item` | Line items — item_id, order_id, product_id, sku, name, qty_ordered, qty_invoiced, qty_shipped, qty_refunded, qty_canceled, base_price, price, base_row_total, row_total, base_tax_amount, tax_amount, base_discount_amount, discount_amount, product_type (simple/configurable/bundle/grouped), `product_options` (serialized JSON for chosen variant attributes) |
| `sales_order_address` | Shipping + billing addresses (one row each, `address_type: 'shipping'|'billing'`) |
| `sales_order_payment` | Payment record — method (e.g. `razorpay`), additional_information (serialized), amount_paid, amount_authorized, base_amount_ordered, last_trans_id |
| `sales_order_status_history` | Status-history entries — status, comment, is_customer_notified, is_visible_on_front, created_at. This is the canonical timeline / status audit trail. |
| `sales_order_tax` and `sales_order_tax_item` | Tax breakdown per order and per line item — code, percent, amount, base_amount, base_real_amount — supports GST split into CGST/SGST/IGST as separate rows |
| `sales_invoice` | Invoice header (Magento invoices are formal "demand for payment" — an order can have multiple invoices for partial payments) |
| `sales_invoice_item` | Line items per invoice, referencing `sales_order_item` |
| `sales_shipment` | Shipment header — an order can have multiple shipments (split-shipment support native) |
| `sales_shipment_item` | Items per shipment, with `qty` |
| `sales_shipment_track` | Tracking numbers per shipment (carrier, track_number, track_url) |
| `sales_creditmemo` | Credit memo header (refund document) — adjusts an invoice |
| `sales_creditmemo_item` | Line items per credit memo |
| `sales_creditmemo_comment` | Refund comments |

Magento's key design principle: **order → invoice → shipment → creditmemo** is a four-document flow, each document referencing the original order. An order can be:
- Invoiced in full or in part (one or more `sales_invoice` rows)
- Shipped in full or in part (one or more `sales_shipment` rows)
- Refunded in full or in part (one or more `sales_creditmemo` rows, each linked to an invoice)
- Each document is independently numbered (`increment_id`) for accounting

Magento's **state vs status** distinction is critical:
- **State** = the workflow position (new, pending_payment, processing, complete, closed, canceled, holded, payment_review) — system-controlled
- **Status** = the human-readable label (one state can have multiple statuses — e.g. "Processing" state can have "With Warehouse" or "Packed" statuses configured by the merchant)

### 3.4 Field-by-field comparison of essential order fields

| Concept | Shopify (JSON) | WooCommerce (HPOS) | Magento 2 (SQL) |
|---|---|---|---|
| Order header id | `id` (int) + `order_number` (int) | `id` (BIGINT) + `order_key` (uuid) | `entity_id` (int) + `increment_id` (varchar) |
| Customer FK | `customer.id` | `customer_id` (BIGINT, nullable) | `customer_id` (int) |
| Customer email | `email` | `billing_email` (in `wp_wc_orders`) | `customer_email` (in `sales_order`) |
| Currency | `currency` | `currency` | `order_currency_code` + `base_currency_code` (multi-currency native) |
| Subtotal | `subtotal_price` | `_order_total` meta or `total_amount` in HPOS | `subtotal` + `base_subtotal` |
| Tax total | `total_tax` + `tax_lines[]` | `_order_tax` meta | `tax_amount` + `base_tax_amount` + `sales_order_tax` rows |
| Shipping total | `total_shipping_price_set` | `_order_shipping` meta | `shipping_amount` + `base_shipping_amount` |
| Discount total | `total_discounts` + `discount_applications[]` | `_order_discount` meta + `woocommerce_order_items` rows of type `coupon` | `discount_amount` + `base_discount_amount` |
| Grand total | `total_price` | `total_amount` (HPOS) | `grand_total` + `base_grand_total` |
| Line items | `line_items[]` (embedded) | `wp_woocommerce_order_items` + `wp_woocommerce_order_itemmeta` | `sales_order_item` rows |
| Per line: qty | `quantity` | `_qty` meta | `qty_ordered` + `qty_invoiced` + `qty_shipped` + `qty_refunded` + `qty_canceled` |
| Per line: price | `price` (per unit) | `_line_total`/`_qty` | `price` + `base_price` + `row_total` + `base_row_total` |
| Per line: tax | `tax_lines[]` per item | `_line_tax_data` (serialized) | `tax_amount` + `sales_order_tax_item` rows |
| Per line: discount | `discount_allocations[]` | `_discounted_tax` | `discount_amount` + `base_discount_amount` |
| Shipping address | `shipping_address` (embedded) | `wp_wc_order_addresses` WHERE `address_type='shipping'` | `sales_order_address` WHERE `address_type='shipping'` |
| Billing address | `billing_address` (embedded) | `wp_wc_order_addresses` WHERE `address_type='billing'` | `sales_order_address` WHERE `address_type='billing'` |
| Payment record | `transactions[]` (embedded) | `wp_postmeta` of the order, or via payment plugin | `sales_order_payment` row |
| Refund record | `refunds[]` (embedded) with `refund_line_items[]` | `shop_order_refund` child post | `sales_creditmemo` + `sales_creditmemo_item` |
| Shipment record | `fulfillments[]` (embedded) | (no native — via plugin) | `sales_shipment` + `sales_shipment_item` + `sales_shipment_track` |
| Status history / timeline | `timeline` (Timeline API) | `wp_comments` with `comment_type='order_note'` | `sales_order_status_history` rows |
| Notes | `note` + `staff_notes` | customer note + internal note | `sales_order_status_history.comment` |

### 3.5 Essential fields every enterprise order schema must have

From the comparison, the **irreducible** fields for MindStack ASSET:

**Order header** (`MarketplaceOrder`):
- `id`, `orderNumber` (human-readable), `consumerId`, `consumerEmail`, `consumerPhone`
- `currency` (always INR for v1)
- `subtotal`, `discountTotal`, `shippingTotal`, `taxTotal`, `codFee`, `grandTotal`
- `taxBreakdown` (JSON: `[{type: "CGST"|"SGST"|"IGST"|"Cess", rate, amount, lineItemIds}]`)
- `paymentStatus` (pending/paid/partially_paid/refunded/voided)
- `fulfillmentStatus` (unfulfilled/partial/fulfilled)
- `orderState` (draft/placed/confirmed/processing/packed/dispatched/delivered/completed/cancelled/returned)
- `paymentMethod` (upi/card/cod/wallet/emi)
- `paymentGateway` (razorpay/stripe/payu/manual)
- `paymentGatewayOrderId` (Razorpay Order ID)
- `paymentGatewayPaymentId` (Razorpay Payment ID)
- `shippingAddress` (JSON snapshot — never mutate after order is placed)
- `billingAddress` (JSON snapshot)
- `notes` (customer), `internalNotes` (staff)
- `idempotencyKey` (UNIQUE)
- `abandonedCartId` (FK to recovered cart, nullable)
- `createdAt`, `updatedAt`, `placedAt`, `confirmedAt`, `dispatchedAt`, `deliveredAt`, `cancelledAt`, `closedAt`

**Order line item** (`MarketplaceOrderItem`):
- `id`, `orderId`, `merchantId` (which tenant fulfills this line), `productId`, `productVariantId`
- `sku`, `name` (snapshot — don't rely on Product.name as it can change), `imageUrl` (snapshot)
- `quantity` (ordered), `quantityFulfilled` (shipped), `quantityRefunded`
- `unitPrice` (per-unit sell price at time of order), `mrp`, `unitCostPrice`
- `taxRate` (snapshot of GST %), `taxAmount`, `taxBreakdown` (JSON: CGST/SGST/IGST split)
- `discountAmount`, `lineTotal` (unit price * qty - discount + tax)
- `hsnCode` (snapshot — for invoice)
- `refundPolicyId` (snapshot of the refund policy that applied — refund windows can change later)
- `refundPolicySnapshot` (JSON — full snapshot for legal audit)
- `fulfillmentId` (nullable — once a fulfillment is created, this links to it; for split-shipment, multiple line items can have different fulfillments)

**Payment record** (`OrderPayment`):
- `id`, `orderId`, `gateway`, `gatewayOrderId`, `gatewayPaymentId`, `gatewayRefundId`
- `amount`, `currency`, `method` (upi/card/cod/wallet)
- `status` (authorized/captured/failed/refunded/partially_refunded/voided)
- `riskScore` (Razorpay RTO risk 0-100)
- `riskReasons` (JSON array)
- `paymentMethodToken` (for recurring — UPI AutoPay mandate id)
- `capturedAt`, `refundedAt`
- `webhookEvents[]` (related — see Section 8)

**Refund record** (`OrderRefund`):
- `id`, `orderId`, `paymentId`, `merchantId` (for marketplace split — which merchant is refunding)
- `amount`, `currency`
- `reason` (per Consumer Protection Act: defective/damaged/wrong_item/changed_mind/not_as_described/other)
- `type` (full/partial)
- `refundTo` (source/wallet/store_credit)
- `gatewayRefundId`, `gatewayRefundStatus`
- `restockingFee`, `shippingDeducted`
- `rmaId` (FK to `ReturnRequest`)
- `approvedBy`, `approvedAt`, `processedAt`, `creditedAt`
- `webhookEventId` (idempotency on the refund webhook)

**Fulfillment record** (`OrderFulfillment`):
- `id`, `orderId`, `merchantId`, `deliveryProvider` (porter/dunzo/shiprocket/self/in-store_pickup)
- `deliveryProviderOrderId` (e.g. Porter Order ID)
- `status` (created/assigned/picked_up/en_route/delivered/cancelled/rto)
- `trackingUrl`, `trackingNumber`
- `fare`, `vehicleType`, `eta`, `pickupEta`
- `lineItems` (JSON: `[{itemId, quantity}]` — only items in THIS shipment)
- `rider` (JSON snapshot), `pickupAt`, `deliveredAt`, `cancelledAt`
- `otpCode`, `otpVerifiedAt` (Section 11.2)
- `podUrl` (proof of delivery — photo / signature URL)
- `rtoInitiatedAt`, `rtoReason`, `rtoCharge` (Section 5.4)

**Status history** (`OrderStatusHistory`):
- `id`, `orderId`, `fromState`, `toState`, `timestamp`, `actorType` (system/consumer/merchant/support/ai), `actorId`, `note`, `metadata` (JSON)

### 3.6 Actionable takeaways for MindStack ASSET

1. **Adopt Magento's four-document flow** (Order → Invoice → Shipment → Credit Memo) at the data model level even if you only have one of each per order in v1. This makes partial invoicing, split shipments, and partial refunds straightforward to add later.
2. **Snapshot everything at order creation time** — product name, price, tax rate, HSN code, refund policy, customer address. Do not rely on live lookups. The Consumer Protection Act holds the merchant to the policy that was in force at purchase time, not the current policy.
3. **Keep `state` and `status` distinct** — system-driven state transitions + human-readable status labels. Use Magento's pattern: define a fixed set of states (`NEW`, `PENDING_PAYMENT`, `PROCESSING`, `COMPLETE`, `CLOSED`, `CANCELED`, `HOLD`) and let merchants configure custom statuses within each state via UI.
4. **Don't replicate WooCommerce's `wp_postmeta` anti-pattern** — keep hot columns in the main table, only use a KV meta table for genuinely-optional fields. You already do this well in `OrderEvent`.
5. **Use a single source of truth for tax breakdown** — store the GST split per line item (`taxBreakdown` JSON with `cgst`, `sgst`, `igst`, `cess` keys) and aggregate up to the order level via SQL or materialized view. Never recompute on read.

---

## 4. Porter Delivery API

Source cluster: `porter_01`, `porter_02`, plus existing `src/lib/porter-service.ts`.

### 4.1 What's already integrated

The codebase has a production-grade Porter wrapper at `src/lib/porter-service.ts`. A read of the file shows:

- **API base**: `https://api.porter.in` (configurable via `PORTER_API_BASE`)
- **Auth**: Bearer token + `x-api-key` header (`PORTER_API_KEY`)
- **Endpoints wrapped**:
  - `POST /v1/quotes` → `getQuote(request)` → returns `PorterQuote[]` (one per vehicle type)
  - `POST /v1/orders` → `createOrder(request)` → returns `PorterOrderResponse`
  - `GET /v1/orders/{id}/track` → `trackOrder(orderId)` → returns `PorterTrackingResponse`
  - `POST /v1/orders/{id}/cancel` → `cancelOrder(orderId)` → returns `{success, message}`
  - Webhook signature verification via `verifyWebhookSignature(payload, signature)` using `PORTER_WEBHOOK_SECRET` and HMAC-SHA256
- **Vehicle types** supported: `two_wheeler`, `three_wheeler`, `tempo` (with realistic speeds 30/22/18 km/h in city traffic and base fares ₹25/₹40/₹80 + ₹12/₹18/₹25 per km)
- **Dev mode** (when `PORTER_API_KEY` is unset): a realistic stateful simulator that animates a rider along a real geographic path (origin → store → customer), persists simulation state to DB (`DeliveryOrder.simulationState`), and is accelerated by `PORTER_SIM_SPEED_MULT` (default 5x) for fast demos
- **Force-advance** helper (`forceAdvanceSimulation(orderId, toStatus)`) for e2e tests to skip wall-clock wait
- **External reference** (`externalReference` on `PorterOrderRequest`) for idempotency — Porter can deduplicate order creation if the same `external_reference` is sent twice

### 4.2 Order creation flow (Porter Enterprise)

Production flow (dev.porter.in):
1. **Quote** (`POST /v1/quotes` with pickup + drop lat/lng + vehicle_type): returns `estimatedPrice`, `estimatedTime`, `estimatedDistance`, `pickupEta`. Customer sees this on the checkout page.
2. **Create order** (`POST /v1/orders` with `pickup_details`, `drop_details`, `vehicle_type`, `package_info`, `external_reference`): returns `order_id`, `status: created`, `fare`, `eta_minutes`, `pickup_eta_minutes`, `rider: {name, phone, lat, lng}` if immediately assigned.
3. **Track** (`GET /v1/orders/{id}/track`): returns live rider position + `status` progression (`created → assigned → picked_up → en_route → delivered`) + `eta_minutes` + `pickup_eta_minutes`.
4. **Webhook** (Porter calls your URL): events like `order.assigned`, `order.picked_up`, `order.en_route`, `order.delivered`, `order.cancelled`, `order.rto_initiated`.
5. **Cancel** (`POST /v1/orders/{id}/cancel`): possible only before pickup; cancellation fee applies based on Porter's tariff sheet (typically free within 60s of creation, then ₹25-₹50).
6. **Proof of delivery** (POD): Porter rider collects an OTP from the customer at delivery; the OTP is verified in the Porter system, then Porter sends a `order.delivered` webhook with the verified OTP and (optionally) a photo of the package at the doorstep. The POD is downloadable from the Porter dashboard under "My Bookings" → specific order → POD (clickpost.ai).

### 4.3 Fare calculation

Porter's fare is dynamic and includes:
- **Base fare** per vehicle type (two_wheeler ~₹25, three_wheeler ~₹40, tempo ~₹80)
- **Per-km rate** (two_wheeler ₹12, three_wheeler ₹18, tempo ₹25)
- **Pickup distance** is included — Porter charges for the total rider distance (rider origin → store → customer), not just store → customer
- **Surge pricing** during high-demand windows (visible in `quote` response as a surge multiplier)
- **Toll, parking, wait-time fees** added on the final invoice (visible after delivery)
- **Night charges** (10pm-5am) — typically 1.5x base fare

For MindStack ASSET, the merchant should see the **quote at checkout** (passed through to consumer as "Delivery: ₹XX"), and the **final fare** (which may differ from quote due to tolls/wait-time) should be reconciled post-delivery. The delta is typically small (<5%) but should be charged to the merchant or consumer per your marketplace policy.

### 4.4 Vehicle type selection

For MindStack ASSET verticals:
- **Kirana / quick-commerce / pharmacy**: two_wheeler (most common, fastest, cheapest)
- **Restaurant food**: two_wheeler (with thermal bag)
- **Salon (home service)**: two_wheeler for the stylist + small kit
- **Electronics (large appliances)**: three_wheeler (for AC, washing machine) or tempo (for fridge, TV >55")
- **Auto service (parts delivery)**: two_wheeler or three_wheeler depending on part size
- **Real estate (documents / keys)**: two_wheeler

The choice should be auto-selected based on cart weight/volume if the merchant has provided it, with override available. The merchant configures default vehicle per vertical in `Tenant.deliveryConfig`.

### 4.5 Cancellation

Porter cancellation rules (porter.in/terms-of-service):
- **Before rider assignment**: free cancellation
- **After assignment, before pickup**: ₹25-₹50 cancellation fee (depending on vehicle type)
- **After pickup**: not cancellable — the order proceeds; if customer refuses delivery, it becomes an **RTO**

### 4.6 RTO (Return to Origin)

RTO is Porter's flow for failed deliveries (porter.in/terms-of-service):
- Customer not reachable on phone after 3 attempts over 24h
- Customer refuses delivery at doorstep
- Address invalid / out of service area (rare)
- Customer not at home after waiting 15 min

When RTO is triggered:
1. Porter marks the order `status: rto_initiated`.
2. Rider returns the package to the pickup address (store).
3. Porter charges the **RTO charge** — typically the **full fare (forward + return)** plus a small RTO fee. This can be 1.5x to 2x the original fare.
4. Merchant decides: re-dispatch (new order, new fare), refund customer (minus RTO fee if COD), or absorb the loss.

From shipping.amazon.in (June 2026): "RTO costs ₹180–₹240 per shipment on average" for traditional courier RTO. Porter's RTO is typically cheaper (₹80-₹150 for two_wheeler) because it's same-day, but still adds up across the marketplace.

For COD specifically, RTO is the **largest cost center** — RTO rates in India are 20-40% for unmanaged COD (clickpost.ai), 40-50% for COD in rural areas (r/StartUpIndia), and well-managed merchants get down to 10-15%. The NDR (Non-Delivery Report) flow is the in-between step:
- NDR raised by rider after first failed attempt
- 24-72 hour window for re-attempt (clickpost.ai)
- Customer contacted via WhatsApp/SMS to confirm availability
- If customer confirms, re-attempt next day; if no response, RTO

### 4.7 Actionable takeaways for MindStack ASSET

1. **Keep the existing `porter-service.ts`** — it's well-built and the dev simulator is genuinely useful for demos and e2e tests. Do not rewrite.
2. **Add an `OrderFulfillment` table** that wraps `DeliveryOrder` (which you already have). The new table generalizes across providers (Porter, Dunzo, Shadowfax, Shiprocket, self-pickup, in-store). `DeliveryOrder` becomes the Porter-specific child table.
3. **Track `rtoCount` on `Customer`** — increment on each RTO event; auto-disable COD after 3 RTOs in 90 days.
4. **Charge RTO transparently** — show the consumer "COD delivery fee ₹XX includes ₹YY RTO insurance" or charge COD orders a small surcharge that covers expected RTO cost. Swiggy/Zomato do this implicitly via inflated platform fees.
5. **Implement NDR auto-recovery** — when Porter webhook fires `order.ndr_raised`, automatically send WhatsApp to consumer: "Your order from {merchant} couldn't be delivered. Reply YES to re-attempt tomorrow or CANCEL to cancel." Auto-cancel if no response in 6h.
6. **POD storage** — store the `podUrl` (Porter's photo/signature URL) on `OrderFulfillment.podUrl`. Make this the legal proof in case of consumer disputes under Consumer Protection Act.

---

## 5. India-Specific Commerce Requirements

Source cluster: `india_gst_01`, `india_gst_02`, `india_consumer_01`, `india_consumer_02`, `india_rto_01`, `india_cod_01`, `india_3ds_01`, `india_ondc_01`, `ondc_02`, `ondc_03`, `ondc_04`, `india_refund_tat_01`.

### 5.1 GST per product (HSN, GST slab, intra-state vs inter-state)

**HSN codes**: Every product in India has an HSN (Harmonised System of Nomenclature) code — a 2/4/6/8 digit code that classifies the goods for GST. Services use SAC (Services Accounting Code). For most retail kirana items, 4-digit HSN is sufficient; for inter-state trade over ₹50,000, 6-8 digit HSN is required on the e-way bill.

Examples:
- `2101.10` — Coffee extracts (12% GST)
- `1905.31` — Sweet biscuits (18% GST)
- `3004.90` — Pharmaceutical formulations (12% GST)
- `8517.62` — Smartphones (18% GST)
- `8418.10` — Refrigerators (28% GST)
- `0401.10` — Milk (exempt — 0% GST)
- `2710.12` — Petrol (exempt from GST — has its own VAT/cess regime)

The codebase already has `InventoryItem.hsnCode` (string) and `InventoryItem.gstRate` (Float) — keep these as the canonical source.

**GST rate slabs** in India: 0%, 0.25% (gold/silver special), 3% (gold jewellery), 5%, 12%, 18%, 28%. Most consumer goods are 5%, 12%, or 18%. Luxury / sin goods (tobacco, aerated drinks, large cars) attract 28% + cess.

**Intra-state vs inter-state** (piceapp.com, stripe.com, taxsummaries.pwc.com, tallysolutions.com):
- **Intra-state** (supplier state == consumer state): split GST as **CGST (half) + SGST (half)** of the GST rate. E.g. 18% GST intra-state = 9% CGST + 9% SGST.
- **Inter-state** (supplier state != consumer state): charge **IGST (full GST rate)**. E.g. 18% GST inter-state = 18% IGST.
- The "state" is determined by the **GST state code** (first 2 digits of GSTIN — e.g. 27 = Maharashtra). The codebase already has `Tenant.city` but not `Tenant.gstin` or `Tenant.stateCode` — these are essential additions.
- For the consumer, the relevant state is the **shipping address state** for goods, or **billing address state** for services.

**Place of Supply rules** (gstcouncil.gov.in, bangaloreicai.org):
- **Goods**: place of supply is where the goods are delivered (i.e. the shipping address state).
- **Services (default)**: place of supply is the location of the service recipient (consumer's billing address).
- **Services (restaurant, salon, gym, coaching)**: place of supply is where the service is performed (the merchant's location).
- **Restaurant delivery via Swiggy/Zomato**: place of supply is the restaurant's location (where the food was prepared), NOT the customer's delivery address. This is a quirk that platform-level tax engines must implement.

For MindStack ASSET, this means:
- Kirana / electronics / pharmacy / grocery: GST split based on **shipping address state**
- Salon at-home service: GST split based on **merchant location state**
- Salon in-salon service: GST split based on **merchant location state**
- Coaching online: GST split based on **student's billing address state**
- Coaching in-person: GST split based on **coaching center location state**

**Bill-to vs Ship-to** (new e-way bill rule from June 15, 2025 — linkedin.com Whitebooks): When the billing GSTIN and shipping GSTIN differ (e.g. a corporate buying for an employee), the e-way bill must include both GSTINs. For B2B orders on MindStack ASSET, support `billingGstin` and `shippingGstin` separately on the order.

### 5.2 E-way bill

For movement of goods where the consignment value exceeds ₹50,000, an **e-way bill** must be generated on the GST portal before the goods are dispatched. Required fields:
- Consignor GSTIN + address
- Consignee GSTIN + address
- Invoice number + date + value
- HSN code + tax rate + tax amount
- Transporter ID (Porter's GSTIN — Porter generates the e-way bill on your behalf in production)
- Vehicle number (auto-filled by Porter)
- Distance (km)

E-way bill is valid for 1 day per 200 km (e.g. 1000 km = 5 days). For hyperlocal Porter delivery (typically <20 km), 1-day validity is fine.

For MindStack ASSET, e-way bill generation is needed only for:
- Inter-state goods movement > ₹50,000 (rare for kirana, common for electronics)
- B2B sales

Skip for v1 if all merchants are intra-city Porter delivery. Add a flag `Tenant.ewbEnabled` and `InventoryItem.ewbRequired` (computed: `value > 50000 && isInterState`).

### 5.3 Refund policies per category (Consumer Protection Act 2019 + Rules 2020)

The Consumer Protection (E-Commerce) Rules 2020 (thc.nic.in, lexology.com, pib.gov.in, contractshield.in) require:

1. **Country-of-origin disclosure** on every product listing.
2. **Grievance officer**: every e-commerce entity must appoint a grievance officer, publish their name + contact on the platform, acknowledge complaints within **48 hours**, and resolve within **1 month**.
3. **Refunds**: "Every e-commerce entity shall effect all payments towards accepted refund requests of the consumers as prescribed by the Reserve Bank of India" — i.e. within RBI TAT (T+5 days for digital refunds).
4. **No cancellation fees for "free" cancellation** if the merchant cannot fulfill the order.
5. **Product liability** (Consumer Protection Act 2019): manufacturer, seller, and service provider are jointly liable for harm caused by defective products. For MindStack ASSET as a marketplace, this means contracts must clearly delineate that the **merchant** (not MindStack ASSET) is the seller of record, but MindStack ASSET must still facilitate the consumer's grievance.
6. **Display refund / exchange / return policy** clearly on every product page.

**Per-category refund rules** (Amazon.in, Flipkart, Swiggy, Zomato, Blinkit, Zepto — see Section 6 for full details):

| Category | Default rule (India) | Statutory basis |
|---|---|---|
| Perishable food (vegetables, milk, prepared food) | No refund unless damaged/contaminated on delivery; refund-on-spot | FSSAI + Consumer Protection (defective goods) |
| Restaurant food | Refund only if not delivered, spilled, wrong item, or quality issue reported within 30 min of delivery | Swiggy/Zomato policies |
| Pharmacy (Rx drugs) | Non-returnable per Drugs & Cosmetics Act; refund only for damaged/expired delivered wrong | Statutory |
| Pharmacy (OTC, FMCG) | 7-day return if unopened + sealed | Consumer Protection Rules 2020 |
| Electronics | 7-day replacement only (not refund) if delivered defective; brand warranty for post-7-day | Flipkart/Amazon policy + Consumer Protection Act 2019 |
| Apparel | 7-30 day return; original tags + unworn | Amazon India: 30 days; Flipkart: 30 days; Myntra: 14 days |
| Groceries (non-perishable) | Non-returnable for "change of mind"; refund for damaged/expired | Consumer Protection Rules 2020 |
| Services (salon, coaching, travel) | Non-refundable for "change of mind"; pro-rata refund if merchant cancels; refund if service deficient | Consumer Protection Act 2019 |
| Custom-made (engagement ring, custom cake) | Non-refundable | Consumer Protection Rules 2020 — custom goods |
| Digital products (gift cards, vouchers, online courses) | Non-refundable once delivered/accessed | Zepto terms of use; Consumer Protection Rules 2020 |
| Real estate | Refund per RERA rules — typically booking amount non-refundable if buyer backs out | RERA 2016 |

For MindStack ASSET, define a `RefundPolicy` table (Section 6.4) that captures these per vertical, with merchant-overridable defaults.

### 5.4 RTO (Return to Origin) for COD orders — NDR flow, re-attempt, charges

From dispatchsolutions.in, amazon.in shipping blog, gokwik.co, clickpost.ai, eshipz.com:

**NDR (Non-Delivery Report) flow**:
1. Rider attempts delivery. Customer not reachable / refuses / not at home.
2. Courier/Porter raises NDR with reason code (`customer_not_reachable`, `customer_refused`, `address_incomplete`, `out_of_coverage`, `customer_rescheduled`).
3. Platform auto-sends WhatsApp to consumer: "Your {merchant} order couldn't be delivered. Reason: {reason}. Reply 1 to re-attempt tomorrow, 2 to cancel, 3 to provide alternate address."
4. Re-attempt window: typically 24-72 hours. If customer confirms, schedule re-attempt for next day. If customer asks to cancel, refund (minus any applicable COD fee).
5. If no response within 72 hours, mark RTO.
6. Rider returns package to merchant; merchant receives it and confirms condition.

**RTO charges**:
- Porter two_wheeler RTO: ~₹80-150 (forward + return fare)
- Porter three_wheeler RTO: ~₹150-250
- Traditional courier RTO: ₹180-240 per shipment (shipping.amazon.in)
- Plus packaging cost (~₹15), working capital cost (1.5%/month), cash-handling fee (1-2% of COD amount)

**RTO prevention tactics**:
1. **OTP verification at checkout** — kills 80% of fake COD orders.
2. **Address validation** — call customer service if address is partial or has landmark-only.
3. **COD risk scoring** — Razorpay Magic Checkout's model or in-house model based on customer RTO history, address type, pin-code RTO rate.
4. **Prepaid discount** — offer 5-10% off on prepaid orders to convert COD to prepaid.
5. **Order confirmation call** — for high-value COD orders (>₹5000), have the merchant confirm via call before dispatch.
6. **Pin-code blocking** — block COD for pin-codes with >50% historical RTO.

### 5.5 COD risk management, OTP verification, fake-order prevention

From shiprath.com, fixmystore.com, razorpay.com blogs, metaport.in:

**Mandatory for COD orders**:
- OTP verification on phone number via SMS or WhatsApp (WhatsApp preferred — 90% delivery rate vs 60% for SMS in India).
- Auto-cancel unverified orders in 30 min.
- Store `otpVerifiedAt` + `otpMethod` on each order.

**Risk scoring** (per order):
- `customerRtoRate` (their historical RTO rate)
- `addressCompletenessScore` (full street + landmark + pincode = high; landmark only = low)
- `deviceFingerprintMatch` (matches a previously-flagged device?)
- `orderValueRiskScore` (very high or very low values are riskier)
- `paymentVelocityRisk` (3+ COD orders in 24h from same phone = high)
- Combine into `rtoRiskScore` (0-100). Block COD if > 70; require manual merchant approval if 40-70.

**Customer-level COD ban**:
- Track `Customer.codSuccessCount`, `Customer.codRtoCount`, `Customer.codRefusedCount`.
- Auto-ban COD if `codRtoCount >= 3 in last 90 days` OR `codRefusedCount >= 2`.
- Surface as `Customer.codEligible: boolean`.

### 5.6 ONDC / Beckn protocols for interoperability

ONDC (ondc.org, ibm.com, beckn.io, dev.to/kaustubhyerkade, github.com/ONDC-Official, dev-workbench.ondc.tech) is built on the **Beckn Protocol** — an open, decentralized commerce protocol. Key concepts:

**Network participants**:
- **Buyer NP** (Network Participant) — consumer-facing app (e.g. Paytm, PhonePe, Magicpin)
- **Seller NP** — merchant-facing app (e.g. Growthfiniti, e-Samudaay, SellerApp)
- **Gateway NP** — discovery layer that broadcasts search requests to all seller NPs
- **Logistics NP** — delivery provider (Porter, Shadowfax, Dunzo)
- **Payment NP** — payment provider (Razorpay, PayU, Cashfree)

**Canonical transaction flow** (Beckn APIs):
1. `search` (Buyer → Gateway) — "Find me {product} in {location}"
2. `on_search` (Seller → Buyer, via Gateway) — catalog results
3. `select` (Buyer → Seller) — "I want to buy this item"
4. `on_select` (Seller → Buyer) — quote with price, taxes, delivery
5. `init` (Buyer → Seller) — "Initialize this order with my billing + shipping"
6. `on_init` (Seller → Buyer) — order initialization confirmed, payment details
7. `confirm` (Buyer → Seller) — "Confirm and place the order; here's my payment"
8. `on_confirm` (Seller → Buyer) — order placed, order ID assigned
9. `status` (Buyer → Seller) — "What's the status?"
10. `on_status` (Seller → Buyer) — current state
11. `track` (Buyer → Seller) — "Give me tracking URL"
12. `on_track` (Seller → Buyer) — tracking URL
13. `cancel` (Buyer → Seller) — "Cancel this order"
14. `on_cancel` (Seller → Buyer) — cancellation confirmed
15. `update` (Buyer → Seller) — "Update this order"
16. `on_update` (Seller → Buyer) — update confirmed
17. `support` (Buyer → Seller) — "I need help"
18. `on_support` (Seller → Buyer) — contact info
19. `rating` (Buyer → Seller) — "Rate this order/product"
20. `on_rating` (Seller → Buyer) — rating acknowledged

The Beckn APIs are **asynchronous** — each `action` from the buyer is followed by an `on_action` callback from the seller (or via the gateway).

**ONDC payment and settlement** (costbo.com, livemint.com, ondc.org):
- ONDC does NOT mandate a single payment gateway. Buyer pays via the Buyer NP's chosen payment method (could be Razorpay, PayU, UPI direct).
- Settlement is **T+1 or T+2** to the Seller NP's ledger.
- Razorpay provides a payment reconciliation service for ONDC NPs (livemint.com April 2023).
- For split settlement (Seller + Logistics + Platform fee), the Buyer NP can use Razorpay Route or equivalent.
- ONDC requires **order-level reconciliation** — every order matches a payment, every payment matches a settlement, every settlement matches a payout.

For MindStack ASSET, the strategic question is: do you become a **Seller NP** (list your merchants on ONDC) or a **Buyer NP** (let consumers order from any ONDC seller through your app)? The right answer for a hyperlocal marketplace is **both**:
- **As Seller NP**: list your kirana/pharmacy/restaurant merchants on ONDC. Consumers using Paytm, PhonePe, Magicpin can order from them.
- **As Buyer NP**: let your consumers discover ONDC-listed merchants (electronics, travel) that you don't have in your direct network.

The technical cost is significant — Beckn protocol implementation, ONDC compliance certification, payment reconciliation. Phase this as a v2+ initiative.

### 5.7 Consumer Protection (E-Commerce) Rules 2020 — mandatory 14-day return

The Rule 4(5) of Consumer Protection (E-Commerce) Rules 2020 (thc.nic.in PDF) requires e-commerce entities to "effect all payments towards accepted refund requests of the consumers as prescribed by the Reserve Bank of India." Combined with the Consumer Protection Act 2019 (which the rules operationalize):

- **Mandatory return window**: while the Rules don't explicitly mandate "14 days", the **CCPA (Central Consumer Protection Authority)** has issued advisories and the **Unfair Trade Practices** definition implies that no-return policies for non-perishable, non-custom goods are unfair. Practically, Amazon/Flipkart offer 7-30 day returns; you should default to **14 days** for general merchandise, **7 days** for electronics (replacement-only), **0 days** for perishables (refund-on-spot only).
- **Grievance officer** must be displayed on every page footer with name + email + phone + turnaround time (48h ack / 30 days resolution).
- **Country of origin**: "Made in India" / "Made in China" / "Country of Origin: USA" — must be displayed on every product detail page.
- **Sellers' legal name + address** must be displayed on the product page.
- **All-inclusive price** — no hidden charges; the displayed price must include all taxes and duties.
- **No unfair trade practices** — no bait-and-switch, no fake reviews, no fake discounts (MRP-inflated "compare-at" prices).

### 5.8 Place of Supply rules — recap with MindStack ASSET implications

| Vertical | Place of supply | GST split |
|---|---|---|
| Kirana / grocery / pharmacy (goods) | Shipping address state | CGST+SGST if intra-state; IGST if inter-state |
| Electronics (goods) | Shipping address state | Same as above |
| Restaurant food (goods + service) | Restaurant location state | Always CGST+SGST of restaurant's state |
| Salon at-home service | Service performed at consumer's location state | CGST+SGST of consumer's state |
| Salon in-salon service | Salon location state | CGST+SGST of salon's state |
| Real estate (services) | Property location state | CGST+SGST of property's state |
| Auto service at service center | Service center location state | CGST+SGST of service center's state |
| Auto service at home | Customer location state | CGST+SGST of customer's state |
| Coaching online | Student's billing address state | CGST+SGST of student's state |
| Coaching in-person | Coaching center location state | CGST+SGST of coaching's state |
| Travel (services) | Place of service consumption (e.g. hotel location for hotels; flight's origin state for flights) | Varies |
| Agency (services) | Agency's location state | CGST+SGST of agency's state |

For MindStack ASSET, the tax engine computes:
1. Identify the supplier state (merchant's `Tenant.stateCode`).
2. Identify the consumer state (consumer's `shippingAddress.stateCode` for goods, or `billingAddress.stateCode` for services).
3. Identify the place-of-supply rule for the vertical (per the table above).
4. If the place of supply state == supplier state → CGST+SGST split.
5. If different → IGST.

This must be computed per line item, because a single order can contain a kirana good (place of supply = shipping state) and a salon service (place of supply = salon state) — even if the consumer is in one state.

### 5.9 RBI TAT (Turn Around Time) for refunds

From rbi.org.in (Sep 20, 2019 master circular), technofino.in, ujjivansfb.bank.in:

- For failed ATM / UPI / card transactions where the customer's account is debited but the transaction fails, the bank must **auto-reverse within T+5 business days** (T = transaction date).
- If the bank delays beyond T+5, customer is owed **₹100 per day** of delay as compensation.
- For e-commerce refunds, the merchant (or payment gateway) initiates the refund; the bank must settle it to the customer's source within **T+5** of initiation.
- For UPI refunds, the settlement is typically instant (Real-Time Refund via NPCI); for cards, 5-7 business days.

For MindStack ASSET, this means:
- Once a refund is approved (or a failed transaction is detected), initiate the refund to the gateway within **1 business day**.
- Track `refundedInitiatedAt` and `refundedCreditedAt`. If `refundedCreditedAt - refundedInitiatedAt > 5 days`, flag for compensation.
- Notify the consumer with the expected credit date ("Refund initiated. Expected in your account by DD-MM-YYYY").

### 5.10 RBI 3DS / e-Mandate

From gpayments.com, stripe.com/docs/india-recurring-payments, shopify.engineering, vegaah.com, recurly.com:

**Mandatory 3DS for all card payments** (RBI mandate, since Oct 2021):
- Every online card payment in India must go through 3D Secure 2.0 (OTP-based or biometric via issuing bank's app).
- Saved cards (Card-on-File, CoF) must be **tokenized** — the actual card number is replaced with a network-issued token.
- For first-time CoF, customer must go through 3DS at the time of saving.
- For subsequent CoF transactions: 
  - **Below ₹5,000**: CoF token + 3DS not strictly required for the transaction itself, but the issuing bank may still require AFA (Additional Factor Authentication).
  - **₹5,000 and above**: mandatory AFA on every transaction (3DS or biometric).

**RBI e-Mandate for recurring payments** (effective Oct 2021):
- Customer must register an e-mandate via AFA (3DS or UPI PIN) — one-time setup.
- First recurring debit can be up to ₹5,000 (raised to ₹15,000 in 2023) without additional authentication.
- Subsequent debits up to the cap: auto-debit without AFA.
- Above the cap: customer must approve via notification (sent by the bank).
- Customer can pause / cancel the mandate at any time via the bank.

**UPI AutoPay** (introduced 2020, popularized 2022+):
- Customer approves a mandate via UPI app (one-time AFA via UPI PIN).
- Subsequent auto-debits up to ₹15,000 (raised from ₹2,000 to ₹15,000 in 2023) require no AFA.
- Above ₹15,000: customer gets notification in UPI app to approve.
- Recurring frequency: daily, weekly, fortnightly, monthly, bi-monthly, quarterly, half-yearly, yearly, on-demand (AS presents).

For MindStack ASSET:
- For one-time orders: 3DS via Razorpay is automatic — no code needed beyond Razorpay integration.
- For recurring (kirana subscriptions, salon memberships, coaching EMIs): use UPI AutoPay via Razorpay's `subscriptions` API or `mandates` API. Store `CustomerUpiMandate` with `mandateId`, `upiId`, `customerId`, `amountLimit`, `frequency`, `status`, `nextDebitAt`.
- For "save card" flow: use Razorpay's `tokens` API (tokenization) — customer goes through 3DS at first save; subsequent payments use the token.

### 5.11 Actionable takeaways for MindStack ASSET

1. **Add `Tenant.gstin`, `Tenant.stateCode`, `Tenant.countryOfOrigin`** (default "India") to the schema. Compute GST split per line item at order time.
2. **Build a `GstConfig` table** keyed on `(hsnCode, supplierStateCode, consumerStateCode)` → `cgstRate`, `sgstRate`, `igstRate`. Cache the GST rate lookup (it changes only at Union Budget).
3. **Add `Order.placeOfSupplyStateCode` and `Order.supplierStateCode`** to each order; compute and store the GST split at order creation time.
4. **Implement the per-vertical refund policy defaults** as a `RefundPolicy` table (Section 6.4) — never hard-code "perishable=no refund".
5. **Mandatory grievance officer UI** — every page footer shows the MindStack ASSET grievance officer name + email + phone + 48h/30day SLA. Maintain a `GrievanceTicket` table linked to `Order` with `acknowledgedAt` (must be < 48h) and `resolvedAt` (must be < 30 days).
6. **COD risk scoring** — implement a `CodRiskEngine` service that combines Razorpay's `riskScore` with your own per-customer history (Sections 5.5 and 8).
7. **RTO auto-recovery via NDR webhook** — listen for Porter's `order.ndr_raised` webhook and auto-WhatsApp the consumer.
8. **3DS / e-Mandate** — Razorpay handles this; for MindStack ASSET, just ensure you use Razorpay's subscription/mandate APIs for recurring flows.
9. **ONDC integration** — phase as v2+. Start with a thin Beckn adapter that exposes your merchants' catalogs as `on_search` responses and consumes `confirm` requests. Don't try to be a Buyer NP in v1.
10. **Country-of-origin** — add `InventoryItem.countryOfOrigin` (default "India") and display on every product page. Many kirana products don't have COO labels; default to "India" but let merchant override.

---

## 6. Refund Policy Engine Patterns

Source cluster: `refund_01`, `refund_02`, `refund_03`, `returns_01`, `returns_02`.

### 6.1 How Amazon India handles refunds

From amazon.com/in return policies:
- **Most items**: 30-day return for refund or replacement (extended to 14-day for Amazon India; reduced from 30 to 14 in 2024 for many categories per r/india).
- **Electronics (mobiles, laptops)**: 7-day replacement-only (no refund). Brand service center verification required for some brands.
- **Non-returnable items** (marked on product page): food, personal care, perfumes, jewelry, intimate items, custom-made. Damaged/defective/wrong items still refundable.
- **Restocking fee**: Amazon US charges 20% if the return is past the return-by date or the item is in worse condition than shipped. Amazon India does NOT charge restocking for returns within window, but charges for late returns.
- **Refund processing time**: 2 business days for Amazon to initiate; 5-7 business days to credit.
- **Refund to source** by default; "instant refund" (to Amazon Pay wallet) offered for some categories for faster credit.
- **Refund for COD orders**: to Amazon Pay wallet or to UPI (via BHIM UPI ID); not to original cash (since it was cash).
- **Settlement audit**: Amazon's claim window for sellers is 60 days (linkedin.com); unprocessed return reimbursements hit electronics brands especially hard (~2.3% average revenue leakage per settlement audit).

### 6.2 How Flipkart handles refunds

From flipkart.com/pages/reseller-return-policy-may21, thegstco.com:
- **General**: 7-day free replacement for defective/damaged/wrong item; 7-day return for "change of mind" for most categories.
- **Electronics**: 7-day replacement-only (no refund); brand service center for post-7-day.
- **No-return categories**: innerwear, perfumes, cosmetics, food, books, electronics accessories, customized products.
- **Flipkart Smart Buy / Assured products**: longer return windows (10-14 days).
- **Refund processing**: 2 business days to initiate, 5-7 business days to credit to source.
- **Refund to UPI**: instant for UPI payments.
- **Refund to COD orders**: to Flipkart wallet or bank account via NEFT (customer must provide bank details).

### 6.3 How Swiggy, Zomato, Blinkit, Zepto handle refunds

From linkedin.com (Swiggy Instamart FSSAI flag), reddit.com (Zepto photo trick), zomato.com terms, zepto.com terms of use:

**Swiggy**:
- Refund only if food not delivered, spilled, wrong order, or quality issue reported within 30 min of delivery.
- Refund to source for prepaid; for COD, no refund (cash was already collected — Swiggy offers a voucher instead).
- Customer can request replacement instead of refund for damaged items.
- Swiggy uses a "no-questions-asked" refund for high-trust customers; manual review for new customers.

**Zomato**:
- Similar to Swiggy. Refund processing time varies — Quora and Facebook user reports indicate 2 weeks to a month for complex cases.
- "Online / Dining-out / Live" — different policies per mode.
- For Zomato Live (events): non-refundable unless event canceled.

**Blinkit**:
- Groceries: refund only for damaged, expired, or wrong-item delivered. No "change of mind" refund for groceries.
- Refund typically to source within 24 hours; to Blinkit wallet for instant credit.
- Photo-mandatory for refund claims (customer must upload a photo of the damaged/wrong item).
- Customer can refuse delivery at doorstep for visibly damaged items — refund processed automatically.

**Zepto**:
- Photo-mandatory for all refund claims — and per the Reddit thread, the upload flow sometimes breaks (suspicious customers think this is intentional to avoid refunds).
- No returns for digital products (gift cards, vouchers).
- Refund to source within 1-3 business days.
- For perishables: refund-on-spot (rider can refund and take the item back) for spoiled items.

### 6.4 Recommended data model — RefundPolicy + RefundPolicyOverride

A robust refund policy engine needs:

```prisma
model RefundPolicy {
  id              String   @id @default(cuid())
  tenantId        String   // null = global default; tenant-specific override
  vertical        String   // kirana|pharmacy|restaurant|salon|electronics|realestate|autoservice|travel|coaching|agency|general
  category        String?  // optional: only applies to a specific category within vertical
  productId       String?  // optional: only applies to a specific product (override)
  
  // Policy
  returnWindowDays     Int       // 0 = no return; 7, 14, 30 = days
  refundType           String    // "refund" | "replacement_only" | "store_credit" | "none"
  refundMethod         String    // "source" | "wallet" | "either"
  restockingFeePercent Float     @default(0)  // 0-100
  restockingFeeFlat    Float     @default(0)  // INR
  returnShippingPaidBy String    @default("merchant")  // "merchant" | "customer" | "split"
  
  // Allowed return reasons (if "change of mind" is NOT allowed, exclude it here)
  allowedReasons       String    // JSON: ["defective", "damaged", "wrong_item", "not_as_described", "expired", "quality_issue"] (no "change_of_mind" → cannot return for change of mind)
  
  // Special flags
  isPerishable         Boolean   @default(false)
  isCustomMade         Boolean   @default(false)
  isService            Boolean   @default(false)  // services are non-refundable for change-of-mind
  isDigital            Boolean   @default(false)  // digital products non-refundable once delivered
  isFinalSale          Boolean   @default(false)
  isPrescriptionDrug   Boolean   @default(false)  // non-returnable per Drugs & Cosmetics Act
  
  // Display
  policyTitle          String    // "7-Day Replacement Only"
  policyDescription    String    // "Free replacement within 7 days for defective items..."
  displayOnProductPage Boolean   @default(true)
  
  isActive            Boolean   @default(true)
  createdAt           DateTime  @default(now())
  updatedAt          DateTime  @updatedAt
  
  @@index([tenantId, vertical, category, productId])
  @@index([isActive])
}
```

**Per-product snapshot** at order time:

```prisma
model OrderItemRefundPolicySnapshot {
  id            String   @id @default(cuid())
  orderItemId   String   @unique  // 1:1 with OrderItem
  refundPolicyId String  // FK to RefundPolicy
  returnWindowDays Int
  refundType       String
  restockingFeePercent Float
  restockingFeeFlat Float
  allowedReasonsJson String  // JSON snapshot
  policyTitle       String
  policyDescription String
  // Snapshot the full policy as JSON for legal audit
  fullPolicySnapshot String  // JSON
  
  createdAt DateTime @default(now())
}
```

This snapshot is critical: if the merchant changes the refund policy next week, the consumer's right to return per the policy at purchase time is preserved (Consumer Protection Act requires honoring the policy at purchase).

### 6.5 How refund policy is shown to consumers before purchase

From Amazon / Flipkart product pages:

- **Product page**: "Returns: 7 days Replacement Only" badge near the price
- **Cart**: line-item-level policy summary in the cart ("This item is non-returnable", "This item has 7-day replacement only")
- **Checkout**: full policy text in a collapsible section under each line item
- **Order confirmation email/SMS**: restated policy
- **Post-delivery**: in the order history page, a "Last day to return: DD-MM-YYYY" badge on each returnable item

For MindStack ASSET, replicate this exactly. The UI logic:
1. Look up `RefundPolicy` for the (tenant, vertical, category, product) tuple, falling back to vertical defaults, falling back to global default.
2. If `returnWindowDays == 0` → display "Non-returnable" badge.
3. If `refundType == "replacement_only"` → display "7-Day Replacement Only" badge.
4. If `refundType == "store_credit"` → display "Returns for Store Credit Only".
5. On the cart line, show a one-line summary ("Eligible for return until DD-MM-YYYY" computed from estimated delivery date + window).
6. On checkout, show the full policy text in a collapsible "Return Policy" section per line item.

### 6.6 Actionable takeaways for MindStack ASSET

1. **Build the `RefundPolicy` table** as above. Seed with the per-vertical defaults from Section 5.3.
2. **Always snapshot the policy at order time** in `OrderItemRefundPolicySnapshot`. The snapshot is the legally binding policy.
3. **Display refund policy on every product page, cart line, and order confirmation** — Consumer Protection Rules 2020 mandate this.
4. **For COD orders**: when a refund is approved, refund to UPI (ask customer for UPI ID) or wallet; do NOT attempt to mail cash back.
5. **For perishables** (kirana groceries, restaurant food): implement a "return-on-spot" flow where the rider can refund and take the item back at the doorstep, with photo evidence.
6. **For services** (salon, coaching, travel): make the refund policy ultra-clear at booking — services are non-refundable for change-of-mind, but pro-rata refund if merchant cancels.
7. **Refund to wallet vs source**: default to source (per RBI guidelines); offer wallet as "instant refund" option for faster credit (Amazon does this and it boosts NPS).
8. **Refund TAT tracking**: dashboard card showing "Refunds past T+5" — must auto-alert ops team.

---

## 7. Multi-Tenant Payment Routing

Source cluster: `multi_tenant_01`, `multi_tenant_02`, `multi_tenant_03`, `ondc_04`, `razorpay_02`, `razorpay_05`.

### 7.1 Two canonical patterns

Marketplace payment routing has two patterns:

**Pattern A: Platform collects, then splits (escrow / Route model)**
- Customer pays the platform's gateway account (e.g. Razorpay main account).
- Platform holds the funds until settlement cycle (T+1, T+2, weekly).
- Platform triggers split settlements to each merchant's Linked Account via Route API.
- Platform takes its commission (platform fee, payment fee) at split time.
- Used by: Amazon, Flipkart, Uber Eats, Swiggy, ONDC buyer NPs, Razorpay Route marketplaces.

**Pattern B: Direct-to-merchant (PayPal Here / Stripe Connect Direct model)**
- Customer pays directly to the merchant's gateway account.
- Platform charges a separate platform fee to the merchant (monthly or per-transaction).
- Platform does NOT handle the consumer's payment flow.
- Used by: Shopify (each store has its own gateway), WordPress + WooCommerce with each merchant's own gateway, Etsy (for direct checkout).

For India, **Pattern A is the only practical choice** because:
- RBI requires marketplace entities to NOT hold consumer funds for > T+? days (regulatory burden).
- Razorpay Route, Stripe Connect (via international entity), and PayU splitted are the only mature split-settlement APIs.
- ONDC mandates Pattern A with reconciliation.
- Customer trust: a single checkout (Razorpay) is higher-conversion than per-merchant checkouts.

### 7.2 Razorpay Route in detail

**Setup**:
1. Platform has a Razorpay main account (KYC done, enabled for Route).
2. For each merchant (Tenant), create a **Linked Account** via Razorpay API:
   - `POST /v1/accounts` — create account
   - Submit KYC docs for the linked account (merchant's PAN, GST, bank account, business proof).
   - Razorpay approves (1-3 business days).
3. Linked account gets `linked_account_id` — store on `Tenant.razorpayLinkedAccountId`.
4. At checkout, when an order has items from multiple merchants:
   - Create a Razorpay Order on the platform's main account for the **full amount**.
   - Customer pays → payment captured to platform's main account.
   - Immediately (or on settlement cycle), call `POST /v1/payments/{payment_id}/transfers` with a `transfers[]` array:
     ```json
     {
       "transfers": [
         { "account": "acc_L_1_merchantA", "amount": 50000, "currency": "INR", "notes": { "orderId": "...", "merchantOrderItemId": "..." } },
         { "account": "acc_L_1_merchantB", "amount": 30000, "currency": "INR", "notes": { "orderId": "...", "merchantOrderItemId": "..." } },
         { "account": "self", "amount": 2000, "currency": "INR", "notes": { "type": "platform_fee" } }
       ]
     }
     ```
   - Razorpay splits the payment: ₹500 to Merchant A's Linked Account, ₹300 to Merchant B's Linked Account, ₹20 to the platform as commission.
5. Razorpay settles each Linked Account to its bank account per its own settlement cycle (T+1, T+2, etc.) — Razorpay sends `settlement.processed` webhook per Linked Account.
6. For refunds: refund either at the parent level (Razorpay reverses the whole split, each Linked Account is debited back) or per-Linked-Account (one merchant refunds their portion).

**Reconciliation**:
- Daily settlement report from Razorpay matches the transfers you initiated.
- Match each `transfer_id` against your `MerchantOrder` table; mark `settlementStatus = "settled"`.
- Razorpay's Agentic Dashboard (razorpay.com/blog, Oct 2026) auto-reconciles with bank statements — useful for finance team.
- Discrepancies (missing transfer, wrong amount) surface in a "Reconciliation Issues" queue.

### 7.3 How Amazon / Flipkart / Uber Eats / Swiggy do it

**Amazon India**:
- Customer pays Amazon Pay (Amazon's PG).
- Amazon holds the funds; settles to sellers per the seller's settlement cycle (typically T+7 to T+14).
- Amazon takes a commission (5-15% per category) + closing fee + payment fee at settlement time.
- Reconciliation via Seller Central's settlement reports.
- Refunds: Amazon can refund from its escrow before settlement to seller; after settlement, Amazon debits the seller's account on the next settlement.

**Flipkart**:
- Similar to Amazon. Customer pays Flipkart; Flipkart settles to sellers per cycle.
- Flipkart's commission structure is more granular per category.
- "Marketplace fee" charged at the listing level.

**Uber Eats (historical, now part of Zomato in India)**:
- Customer pays Uber (or COD).
- Uber takes ~25-30% commission + delivery fee.
- Restaurant paid weekly via bank transfer.
- Refunds: Uber issues refund to customer, deducts from restaurant's next payout.

**Swiggy**:
- Customer pays Swiggy (or COD).
- Swiggy takes ~18-25% commission + delivery fee + taxes.
- Restaurant paid weekly via bank transfer (T+7 to T+14).
- For COD: Swiggy collects the cash, then in the next settlement, restaurant receives (food value - commission - taxes - Swiggy's COD handling fee); restaurant pays Swiggy the difference if cash > food value.

**ONDC**:
- No central escrow. Buyer NP collects payment, settles to Seller NP per their bilateral agreement (typically T+1 to T+3).
- Buyer NP takes a "convenience fee" (per transaction).
- Logistics NP and Payment NP get their cut via separate settlement.
- Razorpay provides payment reconciliation service for ONDC NPs (livemint.com April 2023).

### 7.4 Reconciliation

**Per-order reconciliation** (3-way match):
1. `MarketplaceOrder.grandTotal` (what customer should pay)
2. `OrderPayment.amount` (what gateway captured)
3. Sum of `MerchantOrder.merchantSettlementAmount` + `PlatformFee` + `PaymentFee` + `LogisticsFee` (how it should split)

If (1) == (2) == (3) → reconciled. Else, flag for manual review.

**Per-settlement reconciliation**:
1. Razorpay settlement report shows: total settled to platform account, minus platform fees, minus refunds, = net credit to bank.
2. Compare against internal ledger: sum of all `OrderPayment.captured` - sum of all `OrderRefund.processed` - sum of all `PlatformFee` - sum of all `GatewayFee` = expected bank credit.
3. If they match → reconcile. Else, drill into per-transaction discrepancies.

**Per-merchant payout reconciliation**:
1. Sum of `MerchantOrder.merchantSettlementAmount` for merchant X in date range D.
2. Razorpay payout report shows: amount debited to merchant X's Linked Account.
3. If they match → payout reconciled. Else, dispute with Razorpay.

### 7.5 Actionable takeaways for MindStack ASSET

1. **Adopt Pattern A (collect-then-split)** with Razorpay Route. Plan for the Linked-Account KYC flow as part of merchant onboarding.
2. **Schema-design for split settlement from day one**: `MerchantOrder` table per-merchant child of `MarketplaceOrder` with `merchantSettlementAmount`, `platformFeeAmount`, `gatewayFeeAmount`, `logisticsFeeAmount`, `settlementStatus`, `settledAt`, `razorpayTransferId`.
3. **Build a 3-way reconciliation job** that runs daily and flags discrepancies to the finance team.
4. **Payout schedule**: default T+2 to merchants (Razorpay's default for Linked Accounts). Allow merchants to upgrade to T+1 (lower fee, faster payout) or weekly (higher fee, slower payout) based on their tier.
5. **COD handling**: for COD orders, the merchant receives cash at delivery; the platform's commission must be collected from the merchant on the next settlement cycle. Track `MerchantOrder.codCollectedByMerchant` and net it against the next prepaid payout.
6. **Don't sit on consumer funds** beyond the regulatory limit. RBI's Payment Aggregator guidelines require settlement to merchants within T+1 of receiving funds (some categories T+2). Configure Razorpay accordingly.

---

## 8. Order Verification Patterns

Source cluster: `verify_01`, `verify_02`, `verify_03`, `webhook_01`, `razorpay_04`.

### 8.1 Webhook signature verification — canonical pattern

Every payment gateway signs webhooks with HMAC-SHA256. The verification flow:

```typescript
// 1. Get the raw request body (NOT parsed JSON)
const rawBody = await request.text()  // Next.js: use `request.text()` not `request.json()`

// 2. Extract the signature header
const signature = request.headers.get("X-Razorpay-Signature")

// 3. Compute expected signature
import { createHmac } from "node:crypto"
const expected = createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex")

// 4. Constant-time compare (avoid timing attacks)
const isValid = crypto.timingSafeEqual(
  Buffer.from(expected, "hex"),
  Buffer.from(signature, "hex")
)

if (!isValid) {
  return new Response("Invalid signature", { status: 400 })
}

// 5. Parse the body now that signature is verified
const event = JSON.parse(rawBody)
```

Critical implementation notes:
- **Use the raw body, not `request.json()`** — `request.json()` consumes the stream, and signature is over the raw bytes.
- **Compare in constant time** — `===` is a timing-attack vector.
- **Configure the webhook secret in the gateway dashboard** — never hard-code it.
- **Rotate the webhook secret** periodically; support multiple secrets during rotation (check against all).
- **Never log the raw body** in production — it contains PII and the secret-derived signature is a credential equivalent.

### 8.2 Idempotency keys — order-idempotency pattern

The pattern: the client generates a unique idempotency key (UUID) per logical operation. The server uses this key to deduplicate.

**Order creation idempotency**:

Client sends:
```http
POST /api/v1/orders
Idempotency-Key: 7f8e9d3c-2b1a-4f5e-9c8d-7a6b5c4d3e2f
Content-Type: application/json

{ "cartId": "cart_abc", "paymentMethod": "upi" }
```

Server logic:
1. Hash the Idempotency-Key (or use it directly) as the `externalId` on the order.
2. `INSERT INTO MarketplaceOrder (externalId, ...) VALUES (...) ON CONFLICT (externalId) DO NOTHING` — your existing `OrderEvent` already has `@@unique([tenantId, externalId])` which is exactly this.
3. If insert succeeds: this is a new order; proceed with payment creation, etc.
4. If insert fails with unique-violation: the order already exists; return the existing order's status to the client.

```typescript
async function createOrder(req: CreateOrderRequest, idempotencyKey: string): Promise<Order> {
  return await prisma.$transaction(async (tx) => {
    try {
      const order = await tx.marketplaceOrder.create({
        data: {
          externalId: idempotencyKey,  // UNIQUE constraint
          // ... other fields
        }
      })
      // New order: create Razorpay Order, attach to marketplaceOrder.razorpayOrderId
      const razorpayOrder = await createRazorpayOrder(order.grandTotal, idempotencyKey)
      await tx.marketplaceOrder.update({
        where: { id: order.id },
        data: { razorpayOrderId: razorpayOrder.id }
      })
      return order
    } catch (err) {
      if (err.code === "P2002" /* unique constraint */) {
        // Existing order — return it
        return await tx.marketplaceOrder.findUniqueOrThrow({
          where: { externalId: idempotencyKey }
        })
      }
      throw err
    }
  })
}
```

**Webhook idempotency**:

```typescript
async function handleWebhook(event: RazorpayEvent): Promise<void> {
  return await prisma.$transaction(async (tx) => {
    try {
      await tx.webhookEvent.create({
        data: {
          provider: "razorpay",
          eventId: event.event_id,  // UNIQUE
          eventType: event.event,
          payload: event,
          processedAt: null,
        }
      })
      // First time seeing this event — process it
      await processEvent(event, tx)
      await tx.webhookEvent.update({
        where: { eventId: event.event_id },
        data: { processedAt: new Date() }
      })
    } catch (err) {
      if (err.code === "P2002") {
        // Already processed — return success (gateway expects 200)
        return
      }
      throw err
    }
  })
}
```

The `WebhookEvent` table is your idempotency ledger:
```prisma
model WebhookEvent {
  id          String   @id @default(cuid())
  provider    String   // razorpay | porter | shiprocket
  eventId     String   // unique per provider
  eventType   String
  payload     String   // JSON
  processedAt DateTime?
  error       String?
  
  createdAt   DateTime @default(now())
  
  @@unique([provider, eventId])
  @@index([provider, eventType])
  @@index([createdAt])
}
```

### 8.3 Order-idempotency — best practices from Stripe

From docs.stripe.com, hookdeck.com, enigmametaverse.com:

1. **Client generates the key** — server-generated keys defeat the purpose because the client may retry a request that the server has never seen.
2. **Send via `Idempotency-Key` HTTP header** (Stripe convention) or in the request body (Razorpay convention with `notes.idempotency_key`).
3. **Store the key as a UNIQUE column** — database is the source of truth; the application cache is not.
4. **The same key returns the same response** — if the client retries, return the original response (status code, body, headers). Don't return a "duplicate" error.
5. **Key lifetime**: 24h to 7d typically. Stripe keeps keys for 24h; you can keep indefinitely via DB unique constraint.
6. **Lock during processing**: to handle two concurrent requests with the same key, acquire a row-level lock on the order row before processing payment; the second request waits for the first to complete and then returns the existing order.

### 8.4 3DS / RBI mandate

Covered in Section 5.10. Recap:
- All online card payments in India require 3DS 2.0.
- Razorpay / Stripe / PayU all handle this automatically — you do not need to build 3DS yourself.
- For Card-on-File, use the gateway's tokenization API (Razorpay Tokens).
- For recurring (subscriptions), use UPI AutoPay via Razorpay's `mandates` API; bank e-mandate for cards.

### 8.5 Idempotency in the existing codebase

The existing `OrderEvent` already has:
```prisma
externalId          String? // idempotency key (prevents duplicate orders on retry)
@@unique([tenantId, externalId])
```

This is good. For the new marketplace order model, replicate this on `MarketplaceOrder`:
```prisma
externalId          String   @unique  // idempotency key from client
@@unique([externalId])
```

Make `externalId` non-nullable to force clients to always send one. Generate server-side as a fallback if the client didn't send one (but log this case — clients should always send).

### 8.6 Actionable takeaways for MindStack ASSET

1. **Always verify webhook signatures** using the raw body and constant-time compare.
2. **Build the `WebhookEvent` idempotency ledger table** and route all webhook handlers through it.
3. **Force clients to send an `Idempotency-Key` header** on all order-creating endpoints; reject with 400 if missing (or auto-generate server-side and log).
4. **Use DB unique constraint as the last line of defense** — even if your application logic is buggy, the DB prevents duplicates.
5. **Acquire row-level locks** during payment processing to handle concurrent retries safely.
6. **Use Razorpay's 3DS / mandate APIs**; don't roll your own.

---

## 9. Discounts + Promotions Engine

Source cluster: `promo_01`, `promo_02`, `shopify_06`.

### 9.1 Discount types

From Shopify, BigCommerce, Talon.One, Crystallize, GoRules:

1. **Coupon code** — customer enters a code at checkout (`WELCOME10` for 10% off). One per customer typically.
2. **Automatic discount** — applies automatically when conditions met (no code needed). Examples: "Buy 2 Get 1 Free on all soaps", "10% off on orders above ₹999".
3. **BOGO** (Buy X Get Y) — Buy 2 shirts, get 1 free; or Buy 2 shirts, get 1 shirt at 50% off.
4. **Percent off** — 10%, 20%, 50% off the cart or specific items.
5. **Fixed off** — ₹100 off orders above ₹500.
6. **Free shipping** — waive the shipping fee.
7. **Tiered discount** — 5% off ₹500+, 10% off ₹1000+, 15% off ₹2000+.
8. **Bundle discount** — buy a specific set of items together, get a discount.
9. **Customer-segment discount** — VIP customers get 15% off everything; first-time customers get 20% off first order.
10. **Time-bound flash sale** — 50% off for 2 hours on Friday.
11. **Category-wide discount** — 20% off all electronics.
12. **Free gift with purchase** — buy above ₹1500, get a free tote bag.
13. **Loyalty points redemption** — redeem loyalty points (₹1 = 1 point) for ₹100 off.

The codebase already has a basic `Promotion` model with `buyxgety|percent|fixed` types. Extend it to cover all the above.

### 9.2 Stacking rules — Shopify's pattern

From help.shopify.com/en/manual/discounts/discount-combinations, regiostech.com, skailama.com, bogs.io:

Shopify's rules (a well-tested reference):
- A customer can apply **max 5 product/order discount codes + 1 shipping discount code** to a single order.
- **Each line item can only have ONE product discount applied.** If a line item already has an automatic discount applied, a coupon code that would also apply to that line item is rejected.
- Discounts must be marked **combinable** (per discount type) to stack. By default, automatic discounts are NOT combinable with coupon codes.
- **Product discounts** (apply to specific products) and **order discounts** (apply to cart total) are different stacking classes.
- **Shipping discounts** are a third class.
- Within a class, only one discount per line item; across classes, up to 5 product + 5 order + 1 shipping = 11 max in Shopify (or 5 + 5 + 1 with current rules; the 25-active-discounts limit is per store, not per cart).

The rationale: stacking can cause margin disasters. A 20% off automatic + 20% off coupon + 20% off loyalty = 48.8% off (compounding), not 60% off. Without strict stacking rules, merchants lose money.

### 9.3 Recommended data model

```prisma
model Promotion {
  id              String   @id @default(cuid())
  tenantId        String?  // null = platform-wide
  
  // Type
  type            String   // coupon|automatic|flash_sale|bundle|loyalty_redemption|free_gift
  discountClass   String   // product|order|shipping
  discountMethod String   // percent|fixed|bogo|free_shipping|free_gift
  
  // Targeting
  appliesTo       String   // "all" | "category" | "product" | "variant" | "collection"
  targetIds       String?  // JSON array of product/category IDs if scoped
  
  // Discount value
  percentOff      Float?
  fixedAmountOff  Float?
  buyQty          Int?     // for BOGO
  getQty          Int?     // for BOGO
  getPercentOff   Float?  // for BOGO (% off the "get" items)
  freeGiftProductId String?
  freeGiftQty     Int?
  
  // Conditions
  minOrderSubtotal Float?
  minQty          Int?
  minWeightKg     Float?
  customerSegments String? // JSON: ["vip", "first_time", "loyalty_gold"]
  minLoyaltyPoints Int?
  
  // Stacking
  isCombinable    Boolean  @default(false)  // can combine with other discounts
  stacksWith      String?  // JSON: ["shipping", "other_product", "other_order"] — which classes it can stack with
  maxStackCount   Int      @default(1)  // max number of this discount per cart
  
  // Time
  startsAt        DateTime
  endsAt          DateTime?
  
  // Usage limits
  maxTotalUses    Int?     // total across all customers
  maxUsesPerCustomer Int?
  maxUsesPerDay   Int?
  
  // Code (for coupon type)
  code            String?  @unique  // e.g. "WELCOME10"
  
  // Flash sale
  isFlashSale     Boolean  @default(false)
  flashSaleStartsAt DateTime?
  flashSaleEndsAt   DateTime?
  flashSaleOriginalPrice Float?
  flashSaleSalePrice    Float?
  
  // Tracking
  currentTotalUses Int    @default(0)
  currentDayUses   Int    @default(0)
  revenueImpact    Float  @default(0)  // total ₹ discounted
  
  isActive        Boolean  @default(true)
  createdBy       String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  @@index([tenantId, isActive, startsAt, endsAt])
  @@index([code])
  @@index([type, appliesTo, targetIds])
}

model PromotionRedemption {
  id              String   @id @default(cuid())
  promotionId     String
  orderId         String
  orderItemId     String?  // if applied at line-item level
  customerId      String?
  
  // What was saved
  discountAmount  Float
  discountPercent  Float?
  
  // Audit
  appliedAt       DateTime @default(now())
  code            String?  // snapshot of the coupon code used
  
  promotion Promotion @relation(fields: [promotionId], references: [id])
  
  @@index([promotionId])
  @@index([orderId])
  @@index([customerId])
  @@unique([promotionId, orderId, orderItemId])  // one redemption per promotion per line item
}
```

### 9.4 Application at checkout

```typescript
async function applyPromotions(cart: Cart, customer: Customer): Promise<AppliedDiscounts> {
  // 1. Load all active promotions for this tenant
  const promotions = await prisma.promotion.findMany({
    where: {
      tenantId: { in: [cart.tenantId, null] },
      isActive: true,
      startsAt: { lte: new Date() },
      OR: [{ endsAt: null }, { endsAt: { gte: new Date() } }],
    }
  })
  
  // 2. Filter by eligibility (customer segment, min order, time window, etc.)
  const eligible = promotions.filter(p => isEligible(p, cart, customer))
  
  // 3. Apply automatic + flash_sale + bundle first (no code needed)
  const automatic = eligible.filter(p => ["automatic", "flash_sale", "bundle", "loyalty_redemption"].includes(p.type))
  const appliedAutomatic = applyAutomaticDiscounts(automatic, cart)
  
  // 4. Apply coupon codes from cart (customer-entered)
  const codes = cart.couponCodes || []
  for (const code of codes) {
    const promo = eligible.find(p => p.type === "coupon" && p.code === code)
    if (!promo) continue
    
    // Check stacking rules
    if (!canStack(promo, appliedAutomatic)) continue
    
    // Check per-customer usage limits
    const usage = await prisma.promotionRedemption.count({
      where: { promotionId: promo.id, customerId: customer.id }
    })
    if (promo.maxUsesPerCustomer && usage >= promo.maxUsesPerCustomer) continue
    
    // Apply
    applyDiscount(promo, cart)
  }
  
  // 5. Apply shipping discounts last
  // 6. Return final cart with applied discounts
}

function canStack(newPromo: Promotion, existing: AppliedDiscount[]): boolean {
  if (!newPromo.isCombinable) return false
  if (!newPromo.stacksWith) return true
  const stacksWith = JSON.parse(newPromo.stacksWith)
  for (const existingDisc of existing) {
    if (!stacksWith.includes(existingDisc.discountClass)) return false
    // Each line item can only have one product discount
    if (newPromo.discountClass === "product" && existingDisc.discountClass === "product") {
      if (newPromo.appliesTo === "product" && existingDisc.appliesTo === "product") {
        if (targetIdsOverlap(newPromo.targetIds, existingDisc.targetIds)) return false
      }
    }
  }
  return true
}
```

### 9.5 Actionable takeaways for MindStack ASSET

1. **Extend the existing `Promotion` model** with the fields above. Keep the existing `buyxgety|percent|fixed` types and add `coupon|automatic|flash_sale|bundle|loyalty_redemption|free_gift`.
2. **Implement Shopify's stacking rule**: each line item gets only one product discount; cart can have up to 5 product + 1 order + 1 shipping discounts. Make this configurable per tenant.
3. **Always snapshot the discount applied at order time** in `PromotionRedemption` — never recompute on read (the promotion's percentage could change later).
4. **Per-customer usage tracking**: enforce via `PromotionRedemption` count grouped by `customerId + promotionId`. Lock during checkout to handle concurrent cart-checkouts.
5. **Flash sales need atomic stock reservation** — when a flash sale goes live, lock the inventory for the duration of the sale; release on timeout or order completion. The existing `InventoryItem.reservedStock` supports this.
6. **Display savings clearly** — "You saved ₹450 (15% off + ₹50 coupon)" on the cart and order confirmation.
7. **Don't allow discount-on-discount** — a 20% coupon should not apply to an already-discounted sale price unless explicitly configured to (Shopify default: coupons apply to the sale price, not the original MRP).

---

## 10. Order Fulfillment State Machine

Source cluster: `fulfillment_01`, `fulfillment_02`.

### 10.1 Canonical state machine

The canonical order state machine for an India hyperlocal marketplace, synthesized from Shopify, Magento, BigCommerce, and the wal.sh TLA+ spec:

```
                          ┌─────────────────────────────┐
                          │                             │
        cart              │   draft                     │
       (created) ───────► │   placed                    │
                          │   confirmed                 │
                          │   processing                 │
                          │   packed                    │
                          │   ready_for_dispatch         │
                          │   dispatched                 │
                          │   in_transit                 │
                          │   out_for_delivery           │
                          │   delivered                  │
                          │   completed                  │
                          │   cancelled                  │
                          │   returned                   │
                          │   rto_initiated              │
                          │   rto_completed              │
                          │   partially_refunded          │
                          │   refunded                   │
                          │   on_hold                    │
                          │   disputed                   │
                          └─────────────────────────────┘
```

**States** (one `orderState` enum at a time):

| State | Meaning | Triggered by |
|---|---|---|
| `draft` | Cart created but not submitted | Cart created by consumer |
| `placed` | Order submitted to platform (consumer clicked "Place Order") | POST /orders |
| `confirmed` | All merchants in the order confirmed they can fulfill | Merchant app or auto-confirm for low-value orders |
| `processing` | Merchant is preparing the order (packing, picking) | Merchant marks in their app |
| `packed` | Order is packed and ready for pickup | Merchant marks in their app |
| `ready_for_dispatch` | Order is at the pickup point, awaiting rider | Merchant marks |
| `dispatched` | Rider assigned and on the way to pickup | Porter webhook `order.assigned` |
| `in_transit` | Rider has picked up and is en route to consumer | Porter webhook `order.picked_up` |
| `out_for_delivery` | Rider is approaching the drop location | Porter webhook `order.en_route` |
| `delivered` | Order delivered to consumer (OTP verified) | Porter webhook `order.delivered` |
| `completed` | Order closed (post-delivery window passed, no disputes) | Cron job after delivery + 7d |
| `cancelled` | Order cancelled (before dispatch) | Consumer, merchant, or system |
| `returned` | Consumer returned the item(s) after delivery | RMA workflow completed |
| `rto_initiated` | Rider couldn't deliver, returning to merchant | Porter webhook `order.rto_initiated` |
| `rto_completed` | Item back at merchant's store | Porter webhook `order.rto_completed` |
| `partially_refunded` | Partial refund processed | Refund workflow |
| `refunded` | Full refund processed | Refund workflow |
| `on_hold` | Order paused (e.g. payment review, fraud check) | Manual or risk engine |
| `disputed` | Consumer raised a dispute (under grievance officer review) | Grievance ticket created |

**Allowed transitions** (state machine edges):
- `draft → placed, cancelled`
- `placed → confirmed, cancelled, on_hold`
- `confirmed → processing, cancelled`
- `processing → packed, cancelled` (only if items not yet packed)
- `packed → ready_for_dispatch`
- `ready_for_dispatch → dispatched`
- `dispatched → in_transit, cancelled` (cancellation fee applies)
- `in_transit → out_for_delivery, rto_initiated`
- `out_for_delivery → delivered, rto_initiated`
- `delivered → completed, returned, disputed, partially_refunded, refunded`
- `completed → returned, disputed, partially_refunded, refunded` (reopen window)
- `returned → partially_refunded, refunded`
- `rto_initiated → rto_completed, delivered` (if customer finally accepts re-attempt)
- `rto_completed → refunded, cancelled`
- `on_hold → placed, cancelled` (release or cancel)
- `disputed → completed, returned, partially_refunded, refunded, cancelled` (grievance resolution)

Enforce these transitions in code:
```typescript
const ALLOWED_TRANSITIONS: Record<OrderState, OrderState[]> = {
  draft: ["placed", "cancelled"],
  placed: ["confirmed", "cancelled", "on_hold"],
  confirmed: ["processing", "cancelled"],
  // ...
}

function assertTransition(from: OrderState, to: OrderState): void {
  if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
    throw new Error(`Invalid transition ${from} → ${to}`)
  }
}
```

### 10.2 Three independent status tracks (recap)

In addition to `orderState`, keep:
- `paymentStatus` (`pending|authorized|paid|partially_refunded|refunded|voided`) — driven by payment webhooks
- `fulfillmentStatus` (`unfulfilled|partial|fulfilled`) — derived from `OrderFulfillment` rows; `partial` if any line item has `quantityFulfilled < quantity`

These can advance independently:
- An order can be `paymentStatus: paid` + `orderState: confirmed` + `fulfillmentStatus: unfulfilled` (paid, merchant is packing).
- An order can be `paymentStatus: paid` + `orderState: delivered` + `fulfillmentStatus: fulfilled` (delivered).
- An order can be `paymentStatus: refunded` + `orderState: cancelled` + `fulfillmentStatus: unfulfilled` (cancelled before dispatch).

### 10.3 Partial fulfillments + split shipments

For a marketplace where one consumer order contains items from 3 merchants (kirana A, kirana B, pharmacy C), each merchant has their own `MerchantOrder` and their own `OrderFulfillment`. The parent `MarketplaceOrder` aggregates status:

- `MarketplaceOrder.fulfillmentStatus = "unfulfilled"` while all `MerchantOrder.fulfillmentStatus = "unfulfilled"`
- → `partial` when some (but not all) `MerchantOrder.fulfillmentStatus = "fulfilled"`
- → `fulfilled` when ALL `MerchantOrder.fulfillmentStatus = "fulfilled"`

Even within a single `MerchantOrder`, split shipments are possible (e.g. the merchant has 8 of 10 items ready now, 2 will be ready in 2 hours):

```prisma
model MerchantOrderFulfillment {
  id              String   @id @default(cuid())
  merchantOrderId String
  deliveryProvider String
  deliveryOrderId  String?  // Porter Order ID
  
  lineItems       String   // JSON: [{orderItemId, quantity}]
  
  status          String   // created|assigned|picked_up|en_route|delivered|cancelled|rto_initiated|rto_completed
  
  // ... (similar to DeliveryOrder fields)
  
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  @@index([merchantOrderId])
  @@index([status])
}
```

For each `MerchantOrder`, the `fulfillmentStatus` is derived:
- `unfulfilled` if no `MerchantOrderFulfillment` exists
- `partial` if at least one exists but `sum(lineItems.quantity) < total quantity ordered`
- `fulfilled` if `sum(lineItems.quantity) == total quantity ordered` AND all fulfillments are `delivered`

### 10.4 Actionable takeaways for MindStack ASSET

1. **Store `orderState` as a string enum** on `MarketplaceOrder` and `MerchantOrder`. Enforce the state machine in a service layer (`OrderStateMachine`).
2. **Every state transition writes a row to `OrderStatusHistory`** with `fromState`, `toState`, `actorType`, `actorId`, `note`, `metadata` (JSON). This is the audit trail; never mutate state without a history row.
3. **Three independent tracks** (`orderState`, `paymentStatus`, `fulfillmentStatus`) — keep them separate.
4. **Partial fulfillment is the default** for marketplace orders; design the UI and merchant app to handle it.
5. **Idempotent state transitions**: a webhook that fires `order.delivered` twice should be a no-op the second time (the order is already in `delivered` state). Implement as: `assertTransition(currentState, "delivered")` — if already in `delivered`, the transition is `delivered → delivered` which is a no-op (allowed as same-state).
6. **Compute derived `fulfillmentStatus`** in a SQL view or a denormalized column updated via trigger/service. Don't recompute on every read.

---

## 11. Post-Order Experience

Source cluster: `postorder_01`, `postorder_02`.

### 11.1 Delivery tracking

Real-time tracking is a table-stakes feature. The codebase already has Porter real-time tracking via `porter-service.ts` and `trackOrder()`.

For the consumer app, expose:
- `GET /api/v1/orders/{id}/track` → returns `{ status, eta, riderLocation, currentLeg, timeline }`
- `timeline` is an array of `{ status, at, note }` from `OrderStatusHistory`
- WebSocket / SSE for live updates (the codebase has `mini-services/delivery-realtime` already)
- Map view with the rider position, store location, and consumer location (already in the codebase per the backups/porter-delivery-20260917 directory)

### 11.2 Delivery confirmation (OTP or signature)

**OTP-based confirmation** (Swiggy / Zomato pattern):
1. When the order is `out_for_delivery`, the system generates a 4-digit OTP and sends it to the consumer via SMS + WhatsApp + in-app notification.
2. Rider arrives, asks consumer for the OTP, enters it in the rider app.
3. System verifies the OTP — if correct, marks `delivered` and triggers the `order.delivered` webhook to Porter (or whatever delivery provider).
4. If wrong OTP entered 3 times, rider can request a "manual override" with a phone call to support.

For Porter specifically: Porter's rider collects the OTP at delivery (from the consumer, who received it from Porter directly or from the marketplace). The marketplace must ensure the consumer knows the OTP — either via the marketplace's app/WhatsApp OR via Porter's own notifications (Porter does send OTP to the consumer directly).

**Signature-based confirmation** (Amazon / Flipkart pattern):
- Used for high-value items (electronics, jewelry).
- Rider takes a photo of the package at the doorstep + signature on the rider app's screen.
- POD stored in the order record.

**Photo confirmation** (Blinkit / Zepto pattern):
- Rider takes a photo of the delivered package at the doorstep.
- The photo is shared with the consumer in the app.

For MindStack ASSET, implement all three:
- OTP for hyperlocal kirana / pharmacy / restaurant / salon at-home (default).
- Signature for electronics > ₹10,000.
- Photo for all (default; lightweight and cheap).

### 11.3 Rating + review

After delivery:
- Send a push notification + WhatsApp after 2h (kirana/restaurant) or 24h (electronics/coaching) asking for a rating.
- Rating: 1-5 stars (overall) + optional sub-ratings (product quality, delivery speed, packaging, merchant behavior).
- Review: free-text, with optional photos.
- Display on product page after moderation (auto-approve for 4-5 stars with no flagged words; manual review for 1-3 stars or flagged content).

Schema:
```prisma
model ProductReview {
  id           String   @id @default(cuid())
  productId    String
  orderItemId  String   // 1 review per order item
  customerId   String
  rating       Int      // 1-5
  title        String?
  body         String?
  photos       String?  // JSON array of URLs
  isVerifiedPurchase Boolean @default(true)  // always true since linked to order
  
  merchantResponse String?  // merchant can reply
  merchantRespondedAt DateTime?
  
  moderationStatus String @default("pending")  // pending|approved|rejected
  moderationReason String?
  moderatedBy   String?
  moderatedAt   DateTime?
  
  helpfulCount  Int @default(0)
  reportedCount Int @default(0)
  
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  
  @@unique([orderItemId])
  @@index([productId, moderationStatus, rating])
}
```

### 11.4 Reorder

"Buy it again" feature:
- For each completed order, show a "Reorder" button in the order history page.
- Clicking it creates a new cart with the same items (if still in stock) and same quantities, then redirects to checkout.
- For subscriptions (milk, groceries), offer "Subscribe" instead — recurring weekly / monthly via UPI AutoPay.

Schema: no new table needed — query `MarketplaceOrderItem` for the source order, copy items to a new `Cart`.

### 11.5 Customer support tickets linked to orders

From gorgias.com, happyfox.com, freshworks.com:

Modern e-commerce customer support links each ticket to:
- The order(s) involved (1 ticket ↔ N orders)
- The customer
- The product(s) in question
- The merchant(s)

Schema (the codebase already has `SupportTicket` from the admin support routes):
```prisma
model SupportTicket {
  id              String   @id @default(cuid())
  tenantId        String?  // merchant's tenant (null = platform-level ticket)
  customerId      String?
  customerPhone   String?
  customerEmail   String?
  subject         String
  description     String
  category        String   // order_issue|refund_request|product_quality|delivery|payment|account|other
  priority        String   @default("normal")  // low|normal|high|urgent
  status          String   @default("open")  // open|in_progress|pending_customer|resolved|closed|escalated
  
  relatedOrderIds String   // JSON array of order IDs
  
  // Grievance officer (Consumer Protection Rules 2020)
  isGrievance     Boolean  @default(false)  // escalated to grievance officer
  grievanceOfficerId String?
  grievanceAckAt  DateTime?  // must be < 48h of creation
  grievanceResolvedAt DateTime?  // must be < 30 days of creation
  
  assignedTo      String?  // user ID
  slaDueAt        DateTime?
  
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  @@index([tenantId, status])
  @@index([customerId])
  @@index([isGrievance])
}

model SupportMessage {
  id          String   @id @default(cuid())
  ticketId    String
  senderType  String   // customer|agent|ai|merchant|system
  senderId    String?
  body        String
  attachments String?  // JSON array of URLs
  
  createdAt   DateTime @default(now())
  
  @@index([ticketId])
}
```

For MindStack ASSET, the existing `src/app/api/v1/admin/support/*` routes already have this; extend to allow consumer-side tickets too and link to orders.

### 11.6 Dispute resolution

Per Consumer Protection Act 2019:
1. Consumer raises complaint via in-app or grievance officer email.
2. Grievance officer acknowledges within 48 hours.
3. Resolution attempted within 30 days.
4. If unresolved, consumer can escalate to:
   - **Consumer Forum (District / State / National)** — adjudication
   - **CCPA (Central Consumer Protection Authority)** — for unfair trade practices
   - **NCDRC (National Consumer Disputes Redressal Commission)** — for high-value disputes
   - **RBI Ombudsman** — for payment-related issues (failed refunds, etc.)

For MindStack ASSET:
- Track `GrievanceTicket.acknowledgedAt` (must be < 48h) and `resolvedAt` (must be < 30d).
- Auto-escalate to the grievance officer if ack not done within 24h (50% of SLA).
- Provide the consumer with a "Escalate to CCPA" link if unresolved after 30 days — link to the CCPA complaint portal.

### 11.7 Actionable takeaways for MindStack ASSET

1. **OTP-based delivery confirmation for all hyperlocal orders**; signature + photo for high-value.
2. **Build a `ProductReview` table** with moderation workflow (auto-approve 4-5 stars, manual for 1-3).
3. **Reorder feature** — simple but high-impact; one-click reorder from order history.
4. **Link support tickets to orders** via a JSON array `relatedOrderIds`. The existing `SupportTicket` model already exists; just extend.
5. **Grievance officer SLA tracking** — auto-escalate if ack not within 24h or resolution not within 25 days (5-day buffer before 30-day statutory limit).
6. **In-app chat support** with order context — when a consumer starts a chat about an order, the support agent sees the order details, delivery tracking, payment records, and prior messages all in one view (like Gorgias / Zendesk e-commerce widgets).
7. **AI-assisted first response** — the existing AI infrastructure can auto-respond to common queries ("Where is my order?", "Refund my order") with order-context-aware answers; escalate to human if confidence < 0.7.

---

## 12. Returns + Refunds Workflow

Source cluster: `returns_01`, `returns_02`, `refund_01`, `refund_02`, `refund_03`.

### 12.1 End-to-end returns workflow

```
[Consumer initiates return]
       │
       ▼
[Validate eligibility]
  - Within return window? (check OrderItemRefundPolicySnapshot.returnWindowDays)
  - Reason in allowedReasons?
  - Already returned? (check existing RMA)
       │
       ▼ (eligible)
[Create ReturnRequest (RMA)]
  - status: pending_review
  - Generate RMA number (RMA-2026-00001)
  - Notify merchant
       │
       ▼
[Merchant review]
  - Auto-approve for low-value (<₹500) and high-trust customers
  - Manual review for >₹500 or low-trust
  - Merchant can: approve / reject / request_more_info
       │
       ▼ (approved)
[Schedule pickup]
  - For hyperlocal: Porter pickup (two_wheeler) at consumer's address
  - For ship-to-home: courier pickup (Shiprocket)
  - For in-store: consumer brings item to store
       │
       ▼
[Rider picks up]
  - Photo of item condition
  - OTP from consumer confirming pickup
  - Status: picked_up
       │
       ▼
[Merchant inspects]
  - Within 24h of pickup
  - Verify item matches original
  - Check for damage / use
  - Approve / reject / partial_refund
       │
       ▼ (approved)
[Calculate refund amount]
  - Full refund: item price + proportional tax + shipping (if applicable)
  - Partial refund: deduct restocking fee, return shipping fee, used portion (for services)
  - Reverse any applied promotions (pro-rata)
       │
       ▼
[Execute refund]
  - To source (original payment method) — default
  - To wallet (instant refund option)
  - To store credit (if refund type = "store_credit")
  - For COD: refund to UPI (ask consumer for UPI ID) or wallet
       │
       ▼
[Update order]
  - OrderItem.quantityRefunded += returned_qty
  - OrderItem.refundedAmount += refund_amount
  - OrderState → "returned" (if all items returned) or "partially_refunded"
  - PaymentStatus → "partially_refunded" or "refunded"
  - Trigger settlement adjustment (reverse the merchant payout)
       │
       ▼
[Notify consumer]
  - WhatsApp + email + in-app notification
  - "Refund of ₹XXX initiated. Expected in your account by DD-MM-YYYY (T+5)"
       │
       ▼
[Refund settled]
  - Razorpay webhook `refund.processed`
  - Update RefundRecord.status = "credited"
  - Record creditedAt
```

### 12.2 Data model

```prisma
model ReturnRequest {
  id              String   @id @default(cuid())
  rmaNumber       String   @unique  // RMA-2026-00001
  orderId         String
  merchantOrderId String?
  customerId      String
  merchantId      String
  
  // Items being returned
  items           String   // JSON: [{orderItemId, quantity, reason, photoUrls, conditionNotes}]
  
  // Status
  status          String   @default("pending_review")
  // pending_review|approved|rejected|pickup_scheduled|picked_up|inspecting|refunded|cancelled
  
  // Refund
  refundAmount    Float?
  refundMethod    String?  // source|wallet|store_credit
  restockingFee   Float    @default(0)
  returnShippingFee Float @default(0)
  
  // Pickup
  pickupFulfillmentId String?  // FK to OrderFulfillment for the return pickup
  pickupScheduledAt   DateTime?
  pickedUpAt          DateTime?
  
  // Inspection
  inspectedBy    String?
  inspectedAt     DateTime?
  inspectionNotes String?
  inspectionPhotos String?  // JSON array
  
  // Refund execution
  refundInitiatedAt DateTime?
  refundCreditedAt  DateTime?
  razorpayRefundId String?
  
  // Audit
  approvedBy      String?
  approvedAt      DateTime?
  rejectedReason  String?
  rejectedAt      DateTime?
  
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  @@index([orderId])
  @@index([merchantId, status])
  @@index([customerId, status])
  @@index([status, createdAt])
}
```

### 12.3 Refund amount calculation

For a line item with:
- `unitPrice = ₹100`
- `quantity = 2`
- `taxRate = 18%` (so tax = ₹36 for 2 units)
- `discountAmount = ₹10` (a 5% coupon applied)
- `lineTotal = ₹200 + ₹36 - ₹10 = ₹226`

If the consumer returns 1 unit:
- `refundableSubtotal = (unitPrice × returned_qty) - (discountAmount × returned_qty / original_qty)`
- `= (100 × 1) - (10 × 1 / 2) = ₹100 - ₹5 = ₹95`
- `refundableTax = taxRate × refundableSubtotal = 18% × ₹95 = ₹17.10`
- `refundableShipping = 0` (shipping is order-level, not per-item; if entire order is returned, refund shipping pro-rata)
- `restockingFee = (refundableSubtotal + refundableTax) × restockingFeePercent = (95 + 17.10) × 10% = ₹11.21`
- `finalRefund = refundableSubtotal + refundableTax - restockingFee - returnShippingFee = ₹95 + ₹17.10 - ₹11.21 - ₹0 = ₹100.89`

For promotion reversal:
- If a `BOGO` (Buy 2 Get 1 Free) was applied and the consumer returns 1 of the paid items, the "free" item is no longer free — the refund becomes complicated.
- Industry pattern (Amazon): if the consumer returns 1 of 3 items in a BOGO, they get back 1/3 of the original price paid for the 2 paid items, and they keep the "free" item but it's no longer free (charged at full price for the unreturned items, refund = 0).
- Simplification: for BOGO returns, require return of all items in the BOGO set; otherwise refund = 0 for the partial return.

### 12.4 Refund execution — to source vs wallet vs store credit

- **To source (default)**: refund to the original payment method (UPI, card, netbanking). Razorpay API: `POST /v1/payments/{payment_id}/refund` with `amount` and `notes`. Takes T+1 to T+5 days depending on the source.
- **To wallet (instant)**: refund to MindStack ASSET wallet (consumer's prepaid balance). Instant. Offer this as an option with a small bonus ("Get ₹105 wallet credit instead of ₹100 source refund").
- **To store credit**: refund as a credit note at the specific merchant — consumer can use it for future purchases at that merchant only. Useful for merchants with low cash flow; they don't have to refund real money immediately.
- **For COD**: refund to UPI (ask consumer for UPI ID) or wallet. Never attempt to mail cash back.

### 12.5 Refund failure handling

Refunds can fail if:
- The original payment was too long ago (banks typically allow refunds within 90 days for cards, 6 months for UPI).
- The original card is closed / expired.
- The customer's bank rejects the credit.

For these:
- Retry to wallet automatically.
- Notify consumer: "Refund of ₹XXX to your card failed. We've credited it to your MindStack ASSET wallet instead. Reply with your UPI ID to receive it to UPI."
- After 7 days with no consumer action, the wallet credit is finalized.

### 12.6 Actionable takeaways for MindStack ASSET

1. **Build the `ReturnRequest` (RMA) table** with the full lifecycle (`pending_review → approved → pickup_scheduled → picked_up → inspecting → refunded`).
2. **Auto-approve returns** for low-value (< ₹500) and high-trust customers (no prior RTO abuse); manual review for > ₹500 or new customers.
3. **Always snapshot the refund policy at order time** — the consumer's right to return is per the policy at purchase.
4. **Implement promotion reversal** — when an item that had a discount applied is returned, reverse the discount pro-rata.
5. **For COD refunds**: refund to UPI (ask for UPI ID via WhatsApp) or wallet; do NOT attempt bank transfer (NEFT/IMPS takes 24h and requires bank details).
6. **Refund TAT monitoring**: dashboard showing "Refunds past T+5" — must auto-alert ops team and trigger compensation workflow (₹100/day penalty if bank delays).
7. **Settlement reversal**: when a refund is processed, reverse the merchant's payout. If already settled to the merchant, debit on the next settlement cycle. Track `MerchantOrder.refundAdjustmentAmount`.
8. **Inspect within 24h** of pickup — store inspection photos and notes; this is the legal evidence in case of dispute.

---

## 13. Best-Practices Summary

Synthesizing all 12 sections, here are the design principles for MindStack ASSET's enterprise-grade ordering flow:

### 13.1 Data model principles

1. **Snapshot everything at order time** — product name, price, tax rate, HSN code, refund policy, customer address, payment method. Do not rely on live lookups. The Consumer Protection Act binds the merchant to the policy in force at purchase time, not the current policy.
2. **Four-document flow** (Order → Invoice → Shipment → Credit Memo) even if you only have one of each per order in v1. This makes partial invoicing, split shipments, and partial refunds straightforward later (Magento pattern).
3. **Three independent status tracks** — `orderState`, `paymentStatus`, `fulfillmentStatus`. They advance at different times. Never collapse into one.
4. **State vs status** — system-driven state transitions (`NEW`, `PROCESSING`, `COMPLETE`) + human-readable status labels (configurable per merchant, like Magento).
5. **Multi-tenant marketplace order**: parent `MarketplaceOrder` with child `MerchantOrder` per merchant. Each `MerchantOrder` has its own `MerchantOrderFulfillment` and `MerchantOrderRefund`.
6. **Per-line tax breakdown** stored as JSON (`taxBreakdown: { cgst, sgst, igst, cess }`) on each order item; aggregate to order level via SQL.
7. **Idempotency via UNIQUE constraint** — `externalId` UNIQUE on `MarketplaceOrder`, `(provider, eventId)` UNIQUE on `WebhookEvent`. DB is the last line of defense against duplicates.
8. **Webhook event ledger** — every webhook writes a row before processing; the unique constraint deduplicates retries.
9. **Hash-chained audit log** — every state transition, payment, refund, fulfillment event writes to a hash-chained `AuditLog` (already exists in the codebase). This is the legal evidence trail.
10. **Soft delete + status flag** — never hard-delete orders, refunds, returns. Mark as `isDeleted` and exclude from default queries.

### 13.2 API design principles

1. **REST for CRUD, GraphQL for read-heavy consumer app** — the consumer app needs flexible queries (order with items + fulfillments + tracking + reviews in one request); the merchant app and admin can use REST.
2. **Idempotency-Key header** on all POST endpoints that create side effects (orders, payments, refunds).
3. **Webhook signature verification** before any processing; constant-time compare; never log raw bodies.
4. **Versioned API** (`/api/v1/`) — break changes via `/api/v2/` with deprecation windows.
5. **Bulk endpoints** for merchant ops (bulk mark shipped, bulk approve returns) — merchants have hundreds of orders and need bulk actions.
6. **Cursor pagination** (not offset) for order lists — offset pagination is slow on large tables.
7. **Field selection** — let clients request only the fields they need (GraphQL `_definitions` or REST `?fields=id,status,items`).
8. **Rate limiting** per tenant + per IP — protect against scraping and abuse.
9. **Async via webhooks** — never block API responses on long-running ops (e.g. Razorpay settlement). Return 202 Accepted + a `requestId`; notify via webhook when done.
10. **Always return the canonical resource** in the response of POST/PATCH — clients shouldn't need a follow-up GET.

### 13.3 Security principles

1. **PCI DSS scope minimization** — never touch raw card numbers; use Razorpay's tokenization and iframe checkout.
2. **PII encryption at rest** — phone, email, address encrypted with envelope encryption (KMS-managed key).
3. **Webhook secret rotation** — support multiple active secrets; rotate every 90 days.
4. **3DS mandatory** — Razorpay handles this; never bypass.
5. **COD OTP verification** — mandatory for all COD orders, no exceptions (kills 80% of fake COD).
6. **Risk scoring** — combine Razorpay's `rtoRiskScore` with your own per-customer history; auto-cancel orders above threshold.
7. **Grievance officer SLA** — 48h ack, 30d resolution; auto-escalate at 24h and 25d respectively.
8. **Audit log hash-chaining** — every mutation writes a hash of (previous hash + action + entity + timestamp); tampering is detectable.
9. **RBAC** — merchants see only their own orders; consumers see only their own; support agents see assigned; grievance officer sees all escalated.
10. **Tenant isolation** — every query filters by `tenantId` from the session; never trust client-supplied tenant ID.

### 13.4 Operational principles

1. **Daily reconciliation job** — match gateway settlements against internal ledger; flag discrepancies.
2. **Weekly payout run** — settle to merchants on T+2 by default; allow per-merchant override.
3. **Refund TAT monitoring** — auto-alert on refunds past T+5; track RBI's ₹100/day compensation liability.
4. **RTO monitoring** — per-merchant RTO rate; per-customer RTO rate; auto-flag above thresholds.
5. **Abandoned cart recovery** — WhatsApp at +10 min for hyperlocal; email at +1h and +24h for ship-to-home.
6. **NDR auto-recovery** — when Porter raises NDR, auto-WhatsApp consumer with re-attempt / cancel options.
7. **Stock reservation** — keep the existing `Cart.status + InventoryItem.reservedStock` pattern (competitive advantage over Shopify).
8. **Grievance ticket SLA dashboard** — tickets approaching 48h / 30d limits highlighted in red.
9. **Performance SLAs** — order creation < 500ms p99; tracking API < 100ms p99; checkout < 2s p99.
10. **Disaster recovery** — daily DB backups, weekly disaster recovery drills, RTO < 4h, RPO < 1h.

### 13.5 Compliance principles

1. **Country of origin** on every product page (mandatory under Consumer Protection Rules 2020).
2. **Grievance officer** name + email + phone on every page footer.
3. **Refund policy** displayed on every product page, cart, and order confirmation.
4. **All-inclusive price** — display final price including all taxes and fees.
5. **GST registration** — collect merchant's GSTIN at onboarding; cannot transact without it (unless exempt).
6. **HSN code** — required on every product; verified against the GST portal's HSN master.
7. **E-way bill** — auto-generate for inter-state goods movement > ₹50,000.
8. **3DS / e-Mandate** — Razorpay handles; document in your terms of service.
9. **Data localization** — all consumer PII stored in India (AWS ap-south-1 / GCP asia-south1 / Azure Central India).
10. **DPDP Act 2023 (when notified)** — Data Protection Bill — appoint a Data Protection Officer, register with the Data Protection Board, support data-subject rights (access, correction, deletion, portability).

### 13.6 Conversion & UX principles

1. **One-click checkout** for returning customers — Razorpay Magic Checkout gives this for free.
2. **UPI Intent** on mobile (default); Collect as fallback.
3. **Prefilled addresses** — Razorpay's 200M+ saved addresses; your own for repeat customers.
4. **WhatsApp-first** notifications — SMS is unreliable; WhatsApp has 90%+ delivery in India.
5. **Real-time tracking** — map view with rider position; refresh every 15s; WebSocket for instant updates.
6. **OTP-based delivery confirmation** — consumer trusts the delivery moment; reduces disputes.
7. **Refund policy visible BEFORE purchase** — reduces post-purchase dissonance and chargebacks.
8. **Multiple payment options** — UPI, cards, netbanking, wallets, COD, EMI. Razorpay gives all of these in one integration.
9. **Cart persistence** — cart survives across sessions and devices (server-side, identified by login or device token).
10. **Discount stacking transparency** — show "You saved ₹X (Y% off + Z coupon)" clearly.

### 13.7 Anti-patterns to avoid

1. **Don't collapse `orderState`, `paymentStatus`, `fulfillmentStatus`** into one field — they advance at different times.
2. **Don't rely on live lookups** for product name, price, tax rate — snapshot at order time.
3. **Don't use `wp_postmeta`-style EAV tables** for hot columns — use proper columns.
4. **Don't hard-delete orders / refunds / returns** — soft delete + status flag.
5. **Don't attempt to build 3DS / payment gateway from scratch** — use Razorpay / PayU / Cashfree.
6. **Don't hold consumer funds beyond RBI T+1** for marketplace settlements.
7. **Don't allow unlimited discount stacking** — leads to margin disasters.
8. **Don't skip webhook signature verification** even in dev — makes production launches safer.
9. **Don't ignore NDR** — every NDR is a chance to recover the order before RTO.
10. **Don't display "no returns"** without context — Consumer Protection Rules 2020 implies 14-day for non-perishables.

---

## 14. Recommended Unified Data Model for MindStack ASSET

The following schema additions and changes are recommended for `/home/z/my-project/prisma/schema.prisma`. They build on the existing models (Tenant, InventoryItem, OrderEvent, Cart, DeliveryOrder, ReturnRecord, Promotion, Customer, UniversalInvoice, UniversalPayment, AuditLog) and add the marketplace ordering layer on top.

### 14.1 New models to add

```prisma
// ─── Marketplace Order (parent) — one consumer's checkout ──────────────────
model MarketplaceOrder {
  id                  String   @id @default(cuid())
  orderNumber         String   @unique  // MS-2026-00001 (atomic counter)
  externalId          String   @unique  // idempotency key from client
  
  // Consumer snapshot
  consumerId          String?  // nullable for guest checkout
  consumerName        String
  consumerPhone       String
  consumerEmail       String?
  
  // Addresses (snapshots)
  shippingAddress     String   // JSON snapshot
  billingAddress      String   // JSON snapshot
  
  // Money
  currency            String   @default("INR")
  subtotal            Float    @default(0)
  discountTotal       Float    @default(0)
  shippingTotal       Float    @default(0)
  codFee              Float    @default(0)
  taxTotal            Float    @default(0)
  grandTotal          Float    @default(0)
  
  // Tax breakdown
  taxBreakdown        String   @default("[]")  // JSON: [{type, rate, amount, lineItemIds}]
  
  // GST
  placeOfSupplyStateCode String?  // 27 = MH
  supplierStateCode      String?
  isInterState            Boolean  @default(false)
  
  // Three independent status tracks
  orderState          String   @default("draft")
  // draft|placed|confirmed|processing|packed|ready_for_dispatch|dispatched|
  // in_transit|out_for_delivery|delivered|completed|cancelled|returned|
  // rto_initiated|rto_completed|partially_refunded|refunded|on_hold|disputed
  
  paymentStatus       String   @default("pending")
  // pending|authorized|paid|partially_refunded|refunded|voided
  
  fulfillmentStatus   String   @default("unfulfilled")
  // unfulfilled|partial|fulfilled
  
  // Payment
  paymentMethod       String   // upi|card|cod|wallet|emi|bank_transfer
  paymentGateway      String   // razorpay|payu|cashfree|manual
  gatewayOrderId      String?
  gatewayPaymentId    String?
  
  // COD-specific
  isCodOrder          Boolean  @default(false)
  codOtpCode          String?
  codOtpVerifiedAt    DateTime?
  codRiskScore        Int?     // 0-100
  codRiskReasons      String?  // JSON array
  
  // Cart link
  cartId              String?  // recovered cart reference
  
  // Source channel
  channel             String   @default("consumer_app")
  // consumer_app|whatsapp|widget|ondc|manual|recurring
  
  // Notes
  customerNote        String?
  internalNotes       String?
  
  // Lifecycle timestamps
  placedAt            DateTime?
  confirmedAt         DateTime?
  dispatchedAt        DateTime?
  deliveredAt         DateTime?
  completedAt         DateTime?
  cancelledAt         DateTime?
  cancelReason        String?
  closedAt            DateTime?  // archived
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  // Relations
  merchantOrders      MerchantOrder[]
  payments            OrderPayment[]
  fulfillments        OrderFulfillment[]
  refunds             OrderRefund[]
  returns             ReturnRequest[]
  statusHistory       OrderStatusHistory[]
  webhookEvents       WebhookEvent[]
  
  @@index([consumerId, createdAt])
  @@index([orderState])
  @@index([paymentStatus])
  @@index([placedAt])
  @@index([channel])
}

// ─── Merchant Order (child) — one merchant's portion of a marketplace order ──
model MerchantOrder {
  id                  String   @id @default(cuid())
  marketplaceOrderId  String
  tenantId            String
  
  merchantOrderNumber String   @unique  // MS-M-2026-00001 (atomic counter per tenant)
  
  // Money (this merchant's portion)
  subtotal            Float    @default(0)
  discountTotal       Float    @default(0)
  taxTotal            Float    @default(0)
  shippingTotal       Float    @default(0)
  merchantTotal       Float    @default(0)
  
  // Settlement
  platformFeeAmount   Float    @default(0)  // commission
  gatewayFeeAmount    Float    @default(0)
  logisticsFeeAmount  Float    @default(0)
  merchantSettlementAmount Float @default(0)  // what merchant gets after fees
  
  settlementStatus    String   @default("pending_split")
  // pending_split|split_initiated|split_settled|reconciled|adjusted|disputed
  razorpayTransferId  String?
  razorpayLinkedAccountId String?
  settledAt           DateTime?
  
  // COD handling
  codCollectedByMerchant Float @default(0)  // cash collected by merchant/rider for COD
  codNetAdjustment       Float @default(0)  // net amount owed to/from merchant for COD
  
  // Status (mirrors marketplace order but per-merchant)
  merchantState        String   @default("pending_merchant_confirmation")
  // pending_merchant_confirmation|confirmed|processing|packed|ready_for_dispatch|
  // dispatched|delivered|cancelled|returned|rto_initiated|rto_completed|refunded
  
  items              String   // JSON: [{orderItemId, productId, name, qty, unitPrice, taxRate, taxAmount, discountAmount, lineTotal, hsnCode, refundPolicyId, refundPolicySnapshot}]
  
  confirmedAt         DateTime?
  cancelledAt         DateTime?
  cancelReason        String?
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  marketplaceOrder    MarketplaceOrder @relation(fields: [marketplaceOrderId], references: [id], onDelete: Cascade)
  tenant              Tenant          @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  fulfillments        MerchantOrderFulfillment[]
  refunds             OrderRefund[]
  returns             ReturnRequest[]
  
  @@index([marketplaceOrderId])
  @@index([tenantId, merchantState])
  @@index([settlementStatus])
}

// ─── Payment record ───────────────────────────────────────────────────────
model OrderPayment {
  id                  String   @id @default(cuid())
  marketplaceOrderId  String
  
  gateway             String   // razorpay|payu|cashfree|manual
  gatewayOrderId      String?
  gatewayPaymentId    String?
  gatewayRefundId     String?
  
  amount              Float
  currency            String   @default("INR")
  method              String   // upi|card|netbanking|wallet|emi|cod
  
  status              String   @default("pending")
  // pending|authorized|captured|failed|refunded|partially_refunded|voided
  
  riskScore           Int?
  riskReasons         String?  // JSON
  
  // For recurring
  mandateId           String?  // UPI AutoPay / e-Mandate ID
  tokenizedCardId     String?  // for saved cards
  
  capturedAt          DateTime?
  refundedAt          DateTime?
  
  metadata            String?  // JSON: gateway response raw
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  marketplaceOrder    MarketplaceOrder @relation(fields: [marketplaceOrderId], references: [id], onDelete: Cascade)
  
  @@index([marketplaceOrderId])
  @@index([gateway, status])
  @@index([gatewayPaymentId])
}

// ─── Fulfillment (delivery) ───────────────────────────────────────────────
model OrderFulfillment {
  id                  String   @id @default(cuid())
  marketplaceOrderId  String
  merchantOrderId     String
  
  deliveryProvider     String   // porter|dunzo|shadowfax|shiprocket|self|in_store_pickup
  deliveryOrderId     String?  // Porter Order ID
  
  status              String   @default("created")
  // created|assigned|picked_up|en_route|out_for_delivery|delivered|
  // cancelled|rto_initiated|rto_completed
  
  // Items in THIS fulfillment (for partial fulfillment)
  lineItems           String   // JSON: [{orderItemId, quantity}]
  
  // Tracking
  trackingUrl         String?
  trackingNumber      String?
  
  // Rider
  riderName           String?
  riderPhone          String?
  riderLat            Float?
  riderLng            Float?
  
  // Fare
  fare                Float    @default(0)
  vehicleType         String?
  eta                 Int?
  pickupEta           Int?
  
  // OTP + POD
  otpCode             String?
  otpVerifiedAt       DateTime?
  podUrl              String?  // proof of delivery photo/signature
  
  // RTO
  rtoInitiatedAt      DateTime?
  rtoReason           String?
  rtoCharge           Float?
  
  // Timeline (same as DeliveryOrder.statusHistory)
  statusHistory       String   @default("[]")  // JSON
  simulationState     String   @default("{}")  // for dev mode (Porter simulator)
  
  // Timestamps
  pickupLat           Float?
  pickupLng           Float?
  pickupAddress       String?
  dropLat             Float?
  dropLng             Float?
  dropAddress         String?
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  marketplaceOrder    MarketplaceOrder @relation(fields: [marketplaceOrderId], references: [id], onDelete: Cascade)
  
  @@index([marketplaceOrderId])
  @@index([merchantOrderId])
  @@index([deliveryOrderId])
  @@index([status])
}

// ─── Refund ───────────────────────────────────────────────────────────────
model OrderRefund {
  id                  String   @id @default(cuid())
  refundNumber        String   @unique  // REF-2026-00001
  marketplaceOrderId  String
  merchantOrderId     String?
  paymentId           String
  
  amount              Float
  currency            String   @default("INR")
  
  reason              String   // defective|damaged|wrong_item|not_as_described|expired|quality_issue|change_of_mind|rto|other
  type                String   // full|partial
  refundTo            String   // source|wallet|store_credit
  
  gatewayRefundId     String?
  gatewayRefundStatus String?
  
  restockingFee       Float    @default(0)
  shippingDeducted   Float    @default(0)
  
  returnRequestId    String?
  
  approvedBy          String?
  approvedAt          DateTime?
  processedAt         DateTime?
  creditedAt          DateTime?
  
  webhookEventId      String?  // idempotency on the refund webhook
  
  notes               String?  // JSON
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  marketplaceOrder    MarketplaceOrder @relation(fields: [marketplaceOrderId], references: [id], onDelete: Cascade)
  
  @@index([marketplaceOrderId])
  @@index([paymentId])
  @@index([gatewayRefundId])
}

// ─── Status History (audit trail) ────────────────────────────────────────
model OrderStatusHistory {
  id                  String   @id @default(cuid())
  marketplaceOrderId  String
  
  fromState           String?
  toState             String
  
  actorType           String   // system|consumer|merchant|support|ai|gateway
  actorId             String?
  
  note                String?
  metadata            String?  // JSON
  
  createdAt           DateTime @default(now())
  
  marketplaceOrder    MarketplaceOrder @relation(fields: [marketplaceOrderId], references: [id], onDelete: Cascade)
  
  @@index([marketplaceOrderId, createdAt])
}

// ─── Webhook Event (idempotency ledger) ──────────────────────────────────
model WebhookEvent {
  id                  String   @id @default(cuid())
  provider            String   // razorpay|porter|shiprocket
  eventId             String   // unique per provider
  eventType           String
  
  payload             String   // JSON
  
  processedAt         DateTime?
  error               String?
  
  createdAt           DateTime @default(now())
  
  @@unique([provider, eventId])
  @@index([provider, eventType])
  @@index([createdAt])
}

// ─── Refund Policy ───────────────────────────────────────────────────────
model RefundPolicy {
  id                  String   @id @default(cuid())
  tenantId            String?  // null = global default
  vertical            String   // kirana|pharmacy|restaurant|salon|electronics|realestate|autoservice|travel|coaching|agency|general
  category            String?
  productId           String?
  
  returnWindowDays    Int      @default(14)  // 0 = no return
  refundType          String   @default("refund")  // refund|replacement_only|store_credit|none
  refundMethod        String   @default("source")  // source|wallet|either
  restockingFeePercent Float  @default(0)
  restockingFeeFlat   Float   @default(0)
  returnShippingPaidBy String @default("merchant")
  
  allowedReasons      String   @default("[]")  // JSON
  isPerishable        Boolean  @default(false)
  isCustomMade        Boolean  @default(false)
  isService           Boolean  @default(false)
  isDigital           Boolean  @default(false)
  isFinalSale         Boolean  @default(false)
  isPrescriptionDrug  Boolean  @default(false)
  
  policyTitle         String
  policyDescription   String
  displayOnProductPage Boolean @default(true)
  
  isActive            Boolean  @default(true)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  @@index([tenantId, vertical, category, productId])
  @@index([isActive])
}

// ─── RMA / Return Request ────────────────────────────────────────────────
model ReturnRequest {
  id                  String   @id @default(cuid())
  rmaNumber           String   @unique  // RMA-2026-00001
  marketplaceOrderId  String
  merchantOrderId     String?
  customerId          String?
  merchantId          String
  
  items               String   // JSON: [{orderItemId, quantity, reason, photoUrls, conditionNotes}]
  
  status              String   @default("pending_review")
  // pending_review|approved|rejected|pickup_scheduled|picked_up|inspecting|refunded|cancelled
  
  refundAmount        Float?
  refundMethod        String?
  restockingFee       Float    @default(0)
  returnShippingFee   Float    @default(0)
  
  pickupFulfillmentId String?
  pickupScheduledAt   DateTime?
  pickedUpAt          DateTime?
  
  inspectedBy         String?
  inspectedAt         DateTime?
  inspectionNotes     String?
  inspectionPhotos    String?
  
  refundInitiatedAt   DateTime?
  refundCreditedAt    DateTime?
  razorpayRefundId    String?
  
  approvedBy          String?
  approvedAt          DateTime?
  rejectedReason      String?
  rejectedAt          DateTime?
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  @@index([marketplaceOrderId])
  @@index([merchantId, status])
  @@index([status, createdAt])
}

// ─── Product Review ──────────────────────────────────────────────────────
model ProductReview {
  id                  String   @id @default(cuid())
  productId           String
  tenantId            String
  orderItemId         String   @unique  // 1 review per order item
  customerId          String
  
  rating              Int      // 1-5
  title               String?
  body                String?
  photos              String?  // JSON array
  
  isVerifiedPurchase  Boolean  @default(true)
  merchantResponse    String?
  merchantRespondedAt DateTime?
  
  moderationStatus    String   @default("pending")
  moderationReason    String?
  moderatedBy        String?
  moderatedAt        DateTime?
  
  helpfulCount        Int      @default(0)
  reportedCount       Int      @default(0)
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  @@index([productId, moderationStatus, rating])
  @@index([tenantId, moderationStatus])
}

// ─── MerchantOrderFulfillment (per-merchant shipment, for split shipments) ─
model MerchantOrderFulfillment {
  id                  String   @id @default(cuid())
  merchantOrderId     String
  orderFulfillmentId  String?  // links to the marketplace-level fulfillment
  
  lineItems           String   // JSON: [{orderItemId, quantity}]
  
  status              String   @default("created")
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  merchantOrder       MerchantOrder @relation(fields: [merchantOrderId], references: [id], onDelete: Cascade)
  
  @@index([merchantOrderId])
}

// ─── UPI Mandate (for recurring / subscriptions) ─────────────────────────
model CustomerUpiMandate {
  id                  String   @id @default(cuid())
  customerId          String
  mandateId           String   @unique  // Razorpay mandate ID
  upiId               String
  
  amountLimit         Float    // max per debit
  frequency           String   // daily|weekly|fortnightly|monthly|bimonthly|quarterly|halfyearly|yearly|as_presented
  status              String   @default("active")  // active|paused|revoked|expired
  nextDebitAt         DateTime?
  
  // Linked subscription
  subscriptionType    String?  // kirana_milk|salon_membership|coaching_emi|generic
  subscriptionReference String?  // free-form ref (cart template, merchant ID)
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  @@index([customerId, status])
}

// ─── Grievance Ticket (Consumer Protection Rules 2020 compliance) ────────
model GrievanceTicket {
  id                  String   @id @default(cuid())
  ticketNumber        String   @unique  // GRV-2026-00001
  
  consumerId          String?
  consumerPhone       String
  consumerEmail       String?
  
  subject             String
  description          String
  category            String   // order_issue|refund_request|product_quality|delivery|payment|rto|other
  
  priority            String   @default("normal")  // low|normal|high|urgent
  
  relatedOrderIds     String   // JSON array
  
  status              String   @default("open")
  // open|acknowledged|in_progress|pending_consumer|resolved|closed|escalated
  
  grievanceOfficerId  String?
  acknowledgedAt      DateTime?  // must be < 48h of createdAt
  resolvedAt          DateTime?  // must be < 30d of createdAt
  
  assignedTo          String?
  slaDueAt            DateTime?
  
  // Escalation
  escalatedTo         String?  // ccpa|ncdrc|rbi_ombudsman|consumer_forum
  escalatedAt         DateTime?
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  @@index([status, createdAt])
  @@index([consumerId])
  @@index([escalatedTo])
}

// ─── Merchant GST config ────────────────────────────────────────────────
model MerchantGstConfig {
  id                  String   @id @default(cuid())
  tenantId            String   @unique
  
  gstin               String   @unique  // 15-digit GSTIN
  stateCode           String   // first 2 digits of GSTIN
  legalName           String
  tradeName           String?
  businessType        String   // sole_proprietor|partnership|pvt_ltd|llp|public_ltd|huf
  pan                 String
  
  // Place of business
  registeredAddress   String
  registeredCity      String
  registeredState     String
  registeredPincode   String
  
  // Bank
  bankAccountNumber   String?
  bankIfsc            String?
  bankName            String?
  bankAccountHolderName String?
  
  // Razorpay Linked Account
  razorpayLinkedAccountId String?
  razorpayKycStatus    String?  // pending|submitted|approved|rejected
  razorpayKycSubmittedAt DateTime?
  
  // E-way bill config
  ewbEnabled          Boolean  @default(false)
  ewbGstin            String?  // sometimes different from billing GSTIN
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  
  @@index([stateCode])
}

// ─── HSN master (lookup) ────────────────────────────────────────────────
model HsnCode {
  id                  String   @id @default(cuid())
  code                String   @unique  // 8-digit HSN
  description         String
  gstRate             Float    // 0, 5, 12, 18, 28
  cessRate            Float    @default(0)
  
  isService           Boolean  @default(false)  // SAC vs HSN
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
}

// ─── Promotion (extended from existing) ──────────────────────────────────
// (See Section 9.3 for full schema)
```

### 14.2 Existing models to extend

```prisma
// Tenant — add:
model Tenant {
  // ... existing fields
  gstConfigId         String?  @unique  // FK to MerchantGstConfig
  grievanceOfficerName String?
  grievanceOfficerEmail String?
  grievanceOfficerPhone String?
  
  // Default delivery config
  defaultVehicleType  String   @default("two_wheeler")
  
  // ONDC config (v2+)
  ondcSellerAppId     String?
  ondcBuyerAppId      String?
  
  // Refund policy default
  defaultRefundPolicyId String?
  
  // COD eligibility
  codEnabled          Boolean  @default(true)
  codRiskThreshold    Int      @default(70)  // auto-cancel if > this
}

// InventoryItem — add:
model InventoryItem {
  // ... existing fields
  countryOfOrigin     String   @default("India")
  isPerishable        Boolean  @default(false)
  isCustomMade        Boolean  @default(false)
  isPrescriptionRequired Boolean @default(false)
  isDigital           Boolean  @default(false)
  
  // Refund policy link
  refundPolicyId      String?
  
  // E-way bill
  ewbRequired         Boolean  @default(false)  // computed: isInterState && value > 50000
  
  // Weight + dimensions for shipping
  weightGrams         Int?
  dimensions          String?  // "LxBxH cm"
}

// Customer — add:
model Customer {
  // ... existing fields
  codEligible         Boolean  @default(true)
  codSuccessCount     Int      @default(0)
  codRtoCount         Int      @default(0)
  codRefusedCount     Int      @default(0)
  codLastOrderAt      DateTime?
  
  // Risk
  riskScore           Int      @default(0)  // 0-100
  riskReasons         String?  // JSON
  
  // Wallet
  walletBalance       Float    @default(0)
  
  // Saved addresses
  savedAddresses      String?  // JSON array
  
  // UPI mandates
  upiMandates         CustomerUpiMandate[]
}

// Cart — add (already mostly there):
model Cart {
  // ... existing fields
  couponCodes         String?  // JSON array of applied coupon codes
  promotionApplied    String?  // JSON: [{promotionId, type, amountSaved, lineItemId}]
  
  // Marketplace — cart can span multiple merchants
  merchantBreakdown   String?  // JSON: [{tenantId, subtotal, taxTotal, shippingTotal, total}]
}
```

### 14.3 Migration strategy

Phase 1 (v1) — Build the marketplace order layer on top of existing POS:
1. Add `MarketplaceOrder`, `MerchantOrder`, `OrderPayment`, `OrderFulfillment`, `OrderRefund`, `OrderStatusHistory`, `WebhookEvent` tables.
2. Keep existing `OrderEvent` for POS-driven orders (in-store) and add a new `MarketplaceOrder` for consumer-app orders.
3. Build Razorpay Magic Checkout integration (consumer app).
4. Build Razorpay Route integration (merchant payouts).
5. Build refund policy engine + display.
6. Build RMA workflow.
7. Build COD risk scoring + OTP.

Phase 2 (v2) — ONDC integration:
1. Add ONDC adapter (Beckn protocol).
2. Become Seller NP first (list merchants on ONDC).
3. Add Buyer NP later (let consumers discover ONDC sellers).

Phase 3 (v3) — Advanced:
1. UPI AutoPay subscriptions.
2. AI-assisted customer support.
3. Dynamic pricing engine.
4. Loyalty + rewards integration.

---

## 15. References

### Shopify India
- Shopify product variants: https://www.shopify.com/in/blog/product-variant (Jun 2024)
- Shopify return rules: https://help.shopify.com/en/manual/fulfillment/managing-orders/returns/return-rules
- Shopify return policy template: https://www.shopify.com/blog/return-policy
- Shopify abandoned checkouts: https://help.shopify.com/en/manual/promoting-marketing/create-marketing/abandoned-checkouts
- Shopify one-click checkout migration: https://help.shopify.com/en/manual/promoting-marketing/create-marketing/migrate-abandoned-checkout
- Shopify discount combinations: https://help.shopify.com/en/manual/discounts/discount-combinations
- Shopify Order REST API: https://shopify.dev/docs/api/admin-rest/latest/resources/order
- Shopify Refund REST API: https://shopify.dev/docs/api/admin-rest/latest/resources/refund
- Shopify Payments not available in India: https://www.doola.com/blog/which-shopify-payment-gateways-can-indians-use
- Shopify payment gateways for India: https://www.xflowpay.com/blog/shopify-payment-gateway-india, https://www.enkash.com/resources/blog/shopify-payment-gateway-india
- Shopify engineering — recurring payments India: https://shopify.engineering/technology-behind-navigating-recurring-payments-india
- Shopify commerce payments protocol: https://shopify.engineering/commerce-payments-protocol

### Razorpay
- Razorpay Magic Checkout integration: https://razorpay.com/docs/developer-tools/integrations/magic-checkout
- Razorpay One-Click Checkout 2.0: https://razorpay.com/blog/razorpay-one-click-checkout-2-0-magic
- Razorpay Route: https://razorpay.com/route
- Razorpay Route docs: https://razorpay.com/docs/payments/route
- Razorpay Route Linked Accounts: https://razorpay.com/docs/payments/route/linked-account
- Razorpay Route for payment split: https://dev.to/vjygour/razorpay-route-for-payment-split-3d72
- Razorpay webhooks best practices: https://razorpay.com/docs/webhooks/best-practices
- Razorpay webhook validate and test: https://razorpay.com/docs/webhooks/validate-test
- Razorpay built-in fraud detection: https://razorpay.com/blog/built-in-payment-gateway-fraud-detection-india
- Razorpay device fingerprinting: https://razorpay.com/blog/device-fingerprinting-payments-india
- Razorpay COD manual review: https://razorpay.com/docs/payments/magic-checkout/order-settings/review-cod-orders
- Razorpay UPI Intent vs Collect: https://razorpay.com/blog/upi-intent-vs-collect-success-rates
- Razorpay mobile-optimized checkout: https://razorpay.com/blog/mobile-optimized-checkout-flows
- Razorpay logistics payment support: https://razorpay.com/blog/payment-gateway-support-for-logistics-and-delivery-businesses
- Razorpay joins ONDC: https://www.livemint.com/companies/news/razorpay-joins-ondc-to-offer-payment-reconciliation-service-for-buyer-seller-apps-11682695651620.html
- Razorpay Shopify app: https://apps.shopify.com/razorpay-checkout
- COD fraud detection (Metaport): https://metaport.in/cod-fraud-detection-prevention-ecommerce
- COD OTP verification (Shiprath): https://shiprath.com/all-service/smart-cod-verification
- COD-Verify Shopify app: https://apps.shopify.com/cod-verify

### WooCommerce
- WooCommerce HPOS docs: https://woocommerce.com/document/high-performance-order-storage
- WooCommerce HPOS database schema: https://developer.woocommerce.com/2022/09/15/high-performance-order-storage-database-schema
- WooCommerce order meta with HPOS: https://www.businessbloomer.com/woocommerce-order-meta-with-hpos-and-api
- WooCommerce HPOS feature: https://developer.woocommerce.com/docs/features/orders/high-performance-order-storage

### Magento
- Magento 2 sales & orders tables: https://m-docs.bonlineco.com/sales.php
- sales_order_item table: https://experienceleague.adobe.com/en/docs/commerce-business-intelligence/mbi/analyze/tables/sales-flat-order-item-table
- Magento 2 sales order db_schema.xml: https://github.com/magento/magento2/blob/2.4-develop/app/code/Magento/Sales/etc/db_schema.xml
- Magento order status: https://experienceleague.adobe.com/en/docs/commerce-admin/stores-sales/order-management/orders/order-status
- Magento 2 sales order performance: https://dev.to/magevanta/magento-2-sales-order-performance-grid-indexing-order-loading-bulk-operations-ka1
- Magento vs Shopify: https://www.atwix.com/magento-vs-shopify

### Porter
- Porter.in: https://porter.in
- Porter Enterprise: https://porter.in/enterprise
- Porter API tracking (ClickPost): https://www.clickpost.ai/carrier-integration/porter
- Porter Express API docs (AfterShip): https://www.aftership.com/carriers/porter-express/api
- Porter Terms of Service (RTO): https://porter.in/terms-of-service
- Porter logistics app development cost: https://www.arkasoftwares.com/blog/how-to-develop-a-logistics-app-like-porter-cost-and-features

### India GST + e-way bill
- GST Council e-commerce FAQ: https://gstcouncil.gov.in/sites/default/files/2024-02/faq-e-commerc.pdf
- GST Council e-way bill: https://www.gstcouncil.gov.in/sites/default/files/2024-02/electronic-way-bill-050819.pdf
- GST state codes (Tally): https://tallysolutions.com/gst/gst-state-code-list/
- GST for e-commerce (Pice): https://piceapp.com/blogs/gst-for-e-commerce
- India VAT Tax GST (Stripe): https://stripe.com/resources/more/india-vat-tax
- IGST vs CGST+SGST (PwC): https://taxsummaries.pwc.com/india/corporate/other-taxes
- Bill-to Ship-to in GST (Pice): https://piceapp.com/blogs/bill-to-ship-to-in-gst
- E-way bill rule change June 2025: https://www.linkedin.com/posts/whitebooksofficial_ewaybill-gstcompliance-gst-activity-7468923975692103681-hfcy
- Tax invoice for e-commerce (DDInvoices): https://dddinvoices.com/learn/e-commerce-tax-invoicing-vat-gst

### India Consumer Protection
- Consumer Protection (E-Commerce) Rules 2020 (full text): https://thc.nic.in/Central%20Governmental%20Rules/Consumer%20Protection%20(E-Commerce)%20Rules,%202020.pdf
- Consumer Protection (E-Commerce) Amendment Rules 2026 (PIB): https://www.pib.gov.in/PressReleasePage.aspx?PRID=2308759
- Consumer Protection Act 2019 e-commerce liability (Lexology): https://www.lexology.com/library/detail.aspx?g=88018b31-3e34-4650-803b-cbfdef2adede
- E-commerce refund rights 2026 (SansaLegal): https://www.sansalegal.com/post/e-commerce-refund-rights-2026-consumer-protection-act-compliance
- Consumer Protection Act 2019 e-commerce (ContractShield): https://contractshield.in/blog/consumer-protection-act-ecommerce.html
- Consumer Protection Act 2019 for foreign brands (BeaconFiling): https://beaconfiling.com/blog/consumer-protection-act-2019-foreign-brands

### India RTO + NDR
- RTO in e-commerce (DispatchSolutions): https://www.dispatchsolutions.in/blog/rto-ecommerce-cost-reduction-guide
- RTO explained for SMBs (Amazon Shipping): https://shipping.amazon.in/blog/what-is-rto-how-to-reduce-return-to-origin
- NDR and RTO in e-commerce (ClickPost): https://www.clickpost.ai/blog/what-is-ndr-rto-in-ecommerce
- What is RTO in e-commerce (GoKwik): https://www.gokwik.co/blog/what-is-return-to-origin-rto-in-ecommerce
- Common mistakes to avoid RTO (iThinkLogistics): https://www.ithinklogistics.com/blog/common-mistakes-to-avoid-rto
- RTO charges calculator (Shiplystic): https://shiplystic.com/resources/rto-rate-calculator

### RBI 3DS + e-Mandate
- 3DS in India (GPayments): https://www.gpayments.com/blog/article/the-secure-future-of-digital-india-3d-secure-as-growth-catalyst
- RBI e-mandate FAQ (Stripe): https://support.stripe.com/questions/rbi-e-mandate-regulations-faqs
- India recurring payments (Stripe docs): https://docs.stripe.com/india-recurring-payments
- RBI e-mandate framework (Vegaah): https://vegaah.com/rbi-e-mandate-framework
- RBI Authentication Mandate (LexisNexis): https://risk.lexisnexis.com/insights-resources/article/rbi-auth-mandate
- Shopify engineering recurring payments India: https://shopify.engineering/technology-behind-navigating-recurring-payments-india
- RBI e-Mandate (PayProGlobal): https://payproglobal.com/answers/what-is-indias-rbi-e-mandate
- UPI AutoPay India (Prove): https://www.prove.com/blog/indian-recurring-payments-landscape-tapping-into-upi-autopay-potential

### RBI TAT (Refund Turn Around Time)
- RBI Harmonisation of TAT (Sep 20, 2019): https://www.rbi.org.in/Commonperson/english/Scripts/Notification.aspx?Id=3074
- RBI T+5 compensation rules (Ujjivan SFB): https://www.ujjivansfb.bank.in
- RBI TAT rules (TechnoFino): https://technofino.in

### ONDC / Beckn
- ONDC official: https://ondc.org
- ONDC tech quickstart (GitHub): https://github.com/ONDC-Official/ONDC-Protocol-Specs/blob/master/protocol-specifications/docs/draft/Tech%20Quickstart%20Guide.md
- ONDC developer guide: https://dev-workbench.ondc.tech/developer-guide
- ONDC mobility spec (asynchronous APIs): https://ondc-official.github.io/mobility-specification/
- ONDC Buyer Network Participants: https://www.ondc.org/pages/buyer-network-participants.html
- ONDC network policy: https://resources.ondc.org/ondc-network-policy
- What is ONDC (IBM): https://www.ibm.com/think/topics/ondc
- Building blocks of ONDC (LinkedIn): https://www.linkedin.com/pulse/building-blocks-ondc-detailed-guide-indias-open-digital-commerce-y6fgc
- Beckn vs ONDC: https://beckn.io/blog/beckn-vs-ondc-whats-the-difference-2
- Beckn protocol overview (Dev.to): https://dev.to/kaustubhyerkade/beckn-protocol-6bd
- ONDC seller payments & settlements (Costbo): https://www.costbo.com/post/how-do-ondc-seller-platforms-handle-payments-and-settlements
- ONDC order reconciliation (Petpooja): https://blog.petpooja.com/industry-business-guides/ondc-order-reconciliation-restaurants-guide
- How to sell on ONDC (Fretron): https://www.fretron.com/guides/sell-on-ondc
- Selling on ONDC (Varadanexus): https://www.varadanexus.com/blog/post.html?slug=selling-on-ondc-a-practical-guide-for-indian-sellers-20260708

### Refund policies (Amazon, Flipkart, Swiggy, Zomato, Blinkit, Zepto)
- Amazon US Return Policy: https://www.amazon.com/gp/help/customer/display.html?nodeId=GKM69DUUYKQWKWX7
- Amazon US Refund Timelines: https://www.amazon.com/gp/help/customer/display.html?nodeId=GKQNFKFK5CF3C54B
- Amazon India Returns Policy: https://www.amazon.in/gp/help/customer/display.html?nodeId=202111910
- Flipkart Returns Policy: https://www.flipkart.com/pages/reseller-return-policy-may21
- Flipkart No-Return Products (TheGSTCo): https://thegstco.com/ta/blogs/ecommerce/flipkart-no-return-products-complete-guide-on-return-rules-categories-and-buyer-tips
- Amazon & Flipkart settlement audit (LinkedIn): https://www.linkedin.com/posts/shereef-mohammed-673377116_we-ran-settlement-audits-for-50-d2c-brands-activity-7435211322235109376-wR79
- Amazon India return pickup guidelines: https://www.amazon.in/gp/help/customer/display.html?nodeId=202111950
- Zepto Terms of Use (no digital refund): https://www.zepto.com/s/terms-of-service
- E-commerce returns as retention: https://www.digitalapplied.com/blog/ecommerce-returns-exchange-experience-2026-retention-playbook
- E-commerce return policy strategies (ClaimLane): https://www.claimlane.com/resources/blog/ecommerce-return-policy-strategies
- E-commerce returns management guide (Redo): https://redo.com/blogs/ecommerce-returns-management-guide
- Database design for order/return/refund/exchange (SO): https://stackoverflow.com/questions/18604678/how-to-design-database-that-handle-order-orderitem-return-refund-exchange
- E-commerce return policy best practices (Signifyd): https://www.signifyd.com/blog/ecommerce-return-policy

### Multi-tenant payment routing
- Split payments & commission settlements (Decentro): https://decentro.tech/blog/split-payments-commission-settlements-for-businesses
- ONDC seller platform payments (Costbo): https://www.costbo.com/post/how-do-ondc-seller-platforms-handle-payments-and-settlements
- Razorpay joins ONDC (LiveMint): https://www.livemint.com/companies/news/razorpay-joins-ondc-to-offer-payment-reconciliation-service-for-buyer-seller-apps-11682695651620.html
- Payment reconciliation for D2C India (Base): https://base.com/en-IN/blog/payment-reconciliation-for-d2c-brands-in-india
- Split payments in e-commerce (CS-Cart): https://www.cs-cart.com/blog/split-payments
- Marketplace split payments (Reddit): https://www.reddit.com/r/indianstartups/comments/1p8mllf/how_to_split_payment_using_razorpay_to_different
- ONDC payment and settlement (Scribd): https://www.scribd.com/document/914432478/ONDC-s-Open-Network-Model-and-Architecture

### Webhook + idempotency
- Stripe webhook signatures: https://docs.stripe.com/webhooks
- Razorpay webhook signature verification: https://razorpay.com/docs/webhooks/best-practices
- SHA256 webhook signature verification (Hookdeck): https://hookdeck.com/webhooks/guides/how-to-implement-sha256-webhook-signature-verification
- Webhook security: HMAC, retries, idempotency (Didit): https://didit.me/blog/webhook-security-patterns
- Implementing webhook idempotency (Hookdeck): https://hookdeck.com/webhooks/guides/implement-webhook-idempotency
- Idempotency in APIs (EnigmaMetaverse): https://enigmametaverse.com/idempotency-in-apis-prevent-duplicate-operations
- Idempotency in system design (AlgoMaster): https://algomaster.io/learn/system-design/idempotency
- Idempotency keys in Node.js (Medium): https://medium.com/@aliaftabk/idempotency-keys-how-to-stop-duplicate-payments-and-double-orders-in-distributed-systems-a34f1ac87140
- The idempotency pattern (Dev.to): https://dev.to/ankitdevcode/the-idempotency-pattern-making-retries-safe-in-distributed-systems-hn8
- Idempotency in distributed architectures (RisingWave): https://risingwave.com/blog/how-idempotency-prevents-failures-in-modern-distributed-architectures
- Idempotency explained (Allahabadi.dev): https://allahabadi.dev/backend-system-design/patterns/idempotency
- Mastering idempotency (ByteByteGo): https://blog.bytebytego.com/p/mastering-idempotency-building-reliable
- How Stripe prevents double payment (Reddit): https://www.reddit.com/r/programming/comments/1cnvy7y/how_stripe_prevents_double_payment_using

### Promotions engine
- Promotion engine (Crystallize): https://crystallize.com/blog/promotion-engine
- Automatic and coupon promotions (BigCommerce): https://support.bigcommerce.com/s/article/Automatic-and-Coupon-Promotions-Standard-Editor
- Promotion engine for discounts (GoRules): https://gorules.io/use-cases/promotion-engine
- Top 6 promotion engine software (Talon.One): https://www.talon.one/blog/promotion-engine-software
- Kibo Commerce Promotions: https://docs.kibocommerce.com/concept-guides/promotions
- Shopify discount combinations: https://help.shopify.com/en/manual/discounts/discount-combinations
- Shopify automatic discounts: https://help.shopify.com/en/manual/discounts/discount-methods/automatic-discounts
- Shopify discount stacking 2025 (RegiosTech): https://regiostech.com/2025/12/04/shopify-discount-stacking-in-2025-what-actually-works-and-how-to-combine-discounts-properly.html
- Shopify discount stacking issues (SkaiLama): https://www.skailama.com/blog/shopify-discount-stacking-issues
- Stack multiple discount codes (Bogos): https://bogos.io/shopify-multiple-discount-codes

### Order fulfillment state machine
- Order statuses (BigCommerce): https://support.bigcommerce.com/s/article/Order-Statuses
- Order status (Adobe Commerce): https://experienceleague.adobe.com/en/docs/commerce-admin/stores-sales/order-management/orders/order-status
- Order status types (Munbyn): https://munbyn.com/blogs/news/order-status-types-and-meanings
- Order status (Everstox): https://www.everstox.com/resources/insights/glossary/order-status
- E-commerce order state machine in TLA+: https://wal.sh/research/tla-plus-system-design/ecommerce-order-states
- Fulfillment status (eFulfillmentService): https://www.efulfillmentservice.com/2024/01/fulfillment-status-what-does-it-mean
- Order fulfillment process (Pipe17): https://pipe17.com/learn/order-fulfillment
- Data model for partial deliveries (StackOverflow): https://stackoverflow.com/questions/37173925/datamodel-for-partial-deliveries-over-quantities-of-product
- Managing split shipments (KiboCommerce): https://kibocommerce.com/blog/how-to-effectively-manage-split-shipments
- Split orders and partial shipping in India (Base): https://base.com/en-IN/blog/what-are-the-key-oms-workflows-for-managing-split-orders-and-partial-shipping-in-india

### Post-order experience
- Swiggy's OTP verification (LinkedIn): https://www.linkedin.com/posts/jaya-batra-6a30b2193_productmanagement-productdesign-uxdesign-activity-7503732695315808257-6ht6
- Zomato live order flow: https://www.zomato.com/developer/integration/docs/getting-started/development-for-integration/live-order-flow/restaurant-confirms-order/zomato-logistics
- eCommerce customer service (Freshworks): https://www.freshworks.com/customer-service/ecommerce
- Best customer support software for ecommerce (Gorgias): https://www.gorgias.com/blog/customer-support-software
- Asking for reviews in ecommerce (Yotpo): https://www.yotpo.com/blog/asking-for-reviews-in-ecommerce
- eCommerce customer support software (HappyFox): https://www.happyfox.com/helpdesk/solutions/ecommerce

### Returns + refunds workflow
- Crypto refunds (Coinflow): https://docs.coinflow.cash/guides/checkout/payment-scenarios/refunds/crypto-refunds
- Refund workflow management (OpenWay): https://openwaygroup.com/way4-release-news-blog/2021/3/29/refund-workflow-management-in-way4-merchant-wallet
- Mastering refund management workflows (Omniful): https://www.omniful.ai/blog/refund-management-workflows-full-partial-refunds
- Custom return workflows (AfterShip): https://support.aftership.com/en/returns/articles/15653210-how-to-set-up-custom-return-workflows
- Process return requests RMA workflow (ReturnGo): https://support.returngo.ai/process-return-requests
- Refunds workflow (Marketplacer): https://api.marketplacer.com/docs/seller-api/examples/refunds/howto_sellerinitrefunds
- Amazon refund calculation (BQool): https://blog.bqool.com/how-to-calculate-refund-and-return-cost-step-by-step-volume-ii

### Hyperlocal / quick-commerce (context)
- Zepto & Blinkit impact on kirana (LinkedIn): https://www.linkedin.com/posts/aakarjain-themarketplaceguru_zepto-and-blinkit-killed-200000-kirana-stores-activity-7384914292116156418-S_4U
- Quick commerce analysis (Scribd): https://www.scribd.com/document/969909262/Blinkit-and-Zepto-Comparative-Study-Research-word-Document-5
- Quick commerce companies (Binmile): https://binmile.com/blog/quick-commerce-companies-and-business-model
- Redefining quick commerce with kirana (Medium): https://deepakravindran.medium.com/redefining-quick-commerce-with-local-kirana-stores-for-ultra-fast-deliveries-and-sustainability-be8d17f23d60
- JioMart hyperlocal (LinkedIn): https://www.linkedin.com/posts/raghunath-l-a3260518_what-is-in-store-for-blinkitzepto-and-instamart-activity-7446439813584609282-Gmpa
- Quick commerce impact on kirana (IJRAR): https://ijrar.org/papers/IJRAR25C2067.pdf

### Existing codebase references (MindStack ASSET)
- Porter service (already integrated): `/home/z/my-project/src/lib/porter-service.ts`
- Prisma schema: `/home/z/my-project/prisma/schema.prisma`
- Existing `OrderEvent`: `prisma/schema.prisma:5955`
- Existing `Cart`: `prisma/schema.prisma:5848`
- Existing `ReturnRecord`: `prisma/schema.prisma:5814`
- Existing `Promotion`: `prisma/schema.prisma:6454`
- Existing `DeliveryOrder`: `prisma/schema.prisma:6847`
- Existing `InventoryItem` (with HSN + GST): `prisma/schema.prisma:768`
- Existing `SalonProduct` (with HSN + GST): `prisma/schema.prisma:4962`
- Existing `Customer` (unified profile): `prisma/schema.prisma:5908`
- Existing `UniversalInvoice` + `UniversalInvoiceItem` + `UniversalInvoiceTax`: `prisma/schema.prisma:1370+`
- Existing `UniversalPayment`: `prisma/schema.prisma:1516`
- Existing `AuditLog` (hash-chained): `prisma/schema.prisma:6479`
- Existing delivery routes: `/home/z/my-project/src/app/api/v1/delivery/*`
- Existing admin support routes: `/home/z/my-project/src/app/api/v1/admin/support/*`
- Delivery realtime mini-service: `/home/z/my-project/mini-services/delivery-realtime/`

---

## Appendix A: Critical Implementation Snippets

### A.1 Razorpay webhook signature verification (Next.js 14 App Router)

```typescript
// /home/z/my-project/src/app/api/v1/webhooks/razorpay/route.ts

import { createHmac, timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/db"

const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET!

export async function POST(request: Request) {
  const rawBody = await request.text()
  const signature = request.headers.get("X-Razorpay-Signature")
  
  if (!signature) {
    return new Response("Missing signature", { status: 400 })
  }
  
  const expected = createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex")
  
  // Constant-time compare
  let isValid = false
  try {
    const a = Buffer.from(expected, "hex")
    const b = Buffer.from(signature, "hex")
    isValid = a.length === b.length && timingSafeEqual(a, b)
  } catch {
    isValid = false
  }
  
  if (!isValid) {
    return new Response("Invalid signature", { status: 400 })
  }
  
  const event = JSON.parse(rawBody)
  const eventId = event.event_id  // Razorpay's unique event ID
  
  // Idempotency: insert into WebhookEvent; if unique violation, already processed
  try {
    await prisma.webhookEvent.create({
      data: {
        provider: "razorpay",
        eventId,
        eventType: event.event,
        payload: rawBody,
        processedAt: null,
      }
    })
  } catch (err: any) {
    if (err.code === "P2002") {
      // Already processed — return 200 (gateway expects ack)
      return new Response("OK", { status: 200 })
    }
    throw err
  }
  
  // Process the event
  try {
    await processRazorpayEvent(event)
    await prisma.webhookEvent.update({
      where: { provider_eventId: { provider: "razorpay", eventId } },
      data: { processedAt: new Date() }
    })
  } catch (err: any) {
    await prisma.webhookEvent.update({
      where: { provider_eventId: { provider: "razorpay", eventId } },
      data: { error: err.message }
    })
    // Return 500 so Razorpay retries
    return new Response("Processing failed", { status: 500 })
  }
  
  return new Response("OK", { status: 200 })
}

async function processRazorpayEvent(event: any) {
  switch (event.event) {
    case "payment.captured":
      await handlePaymentCaptured(event.payload.payment.entity)
      break
    case "payment.failed":
      await handlePaymentFailed(event.payload.payment.entity)
      break
    case "payment.refunded":
    case "refund.processed":
      await handleRefundProcessed(event.payload.refund.entity)
      break
    case "order.paid":
      await handleOrderPaid(event.payload.order.entity)
      break
    case "settlement.processed":
      await handleSettlementProcessed(event.payload.settlement.entity)
      break
    case "payout.processed":
      await handlePayoutProcessed(event.payload.payout.entity)
      break
    default:
      console.log(`[razorpay] Unhandled event: ${event.event}`)
  }
}
```

### A.2 GST place-of-supply computation

```typescript
// /home/z/my-project/src/lib/gst-engine.ts

import { prisma } from "@/lib/db"

export interface GstBreakdown {
  cgstRate: number
  sgstRate: number
  igstRate: number
  cessRate: number
  placeOfSupplyStateCode: string
  isInterState: boolean
}

export async function computeGstBreakdown(
  hsnCode: string,
  supplierStateCode: string,
  consumerStateCode: string,
  vertical: string,
  merchantStateCode: string  // for services where place of supply = merchant location
): Promise<GstBreakdown> {
  // 1. Look up HSN code → GST rate
  const hsn = await prisma.hsnCode.findUnique({ where: { code: hsnCode } })
  if (!hsn) throw new Error(`Unknown HSN code: ${hsnCode}`)
  
  // 2. Determine place of supply state per vertical
  let placeOfSupplyState: string
  switch (vertical) {
    case "kirana":
    case "pharmacy":
    case "electronics":
    case "grocery":
      // Goods — place of supply = where goods are delivered
      placeOfSupplyState = consumerStateCode
      break
    case "restaurant":
      // Restaurant food — place of supply = restaurant's location
      placeOfSupplyState = merchantStateCode
      break
    case "salon":
      // Salon at-home = consumer's location; in-salon = salon's location
      // (must be determined per service, not per vertical — handled by caller)
      placeOfSupplyState = consumerStateCode  // default for at-home
      break
    case "coaching":
      // Online coaching = student's billing state; in-person = coaching center state
      placeOfSupplyState = consumerStateCode
      break
    case "realestate":
    case "autoservice":
      placeOfSupplyState = merchantStateCode
      break
    case "travel":
      placeOfSupplyState = consumerStateCode  // simplified
      break
    case "agency":
      placeOfSupplyState = merchantStateCode
      break
    default:
      placeOfSupplyState = consumerStateCode
  }
  
  // 3. Determine CGST+SGST vs IGST
  const isInterState = supplierStateCode !== placeOfSupplyState
  
  return {
    cgstRate: isInterState ? 0 : hsn.gstRate / 2,
    sgstRate: isInterState ? 0 : hsn.gstRate / 2,
    igstRate: isInterState ? hsn.gstRate : 0,
    cessRate: hsn.cessRate,
    placeOfSupplyStateCode: placeOfSupplyState,
    isInterState,
  }
}

export function computeLineItemTax(
  unitPrice: number,
  quantity: number,
  gstBreakdown: GstBreakdown
): {
  taxableAmount: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  cessAmount: number
  totalTax: number
  lineTotal: number
} {
  const taxableAmount = unitPrice * quantity
  const cgstAmount = (taxableAmount * gstBreakdown.cgstRate) / 100
  const sgstAmount = (taxableAmount * gstBreakdown.sgstRate) / 100
  const igstAmount = (taxableAmount * gstBreakdown.igstRate) / 100
  const cessAmount = (taxableAmount * gstBreakdown.cessRate) / 100
  const totalTax = cgstAmount + sgstAmount + igstAmount + cessAmount
  const lineTotal = taxableAmount + totalTax
  return {
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    cessAmount,
    totalTax,
    lineTotal,
  }
}
```

### A.3 Order state machine

```typescript
// /home/z/my-project/src/lib/order-state-machine.ts

export type OrderState =
  | "draft"
  | "placed"
  | "confirmed"
  | "processing"
  | "packed"
  | "ready_for_dispatch"
  | "dispatched"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "completed"
  | "cancelled"
  | "returned"
  | "rto_initiated"
  | "rto_completed"
  | "partially_refunded"
  | "refunded"
  | "on_hold"
  | "disputed"

const ALLOWED_TRANSITIONS: Record<OrderState, OrderState[]> = {
  draft: ["placed", "cancelled"],
  placed: ["confirmed", "cancelled", "on_hold"],
  confirmed: ["processing", "cancelled", "on_hold"],
  processing: ["packed", "cancelled", "on_hold"],
  packed: ["ready_for_dispatch", "cancelled"],
  ready_for_dispatch: ["dispatched", "cancelled"],
  dispatched: ["in_transit", "cancelled", "rto_initiated"],
  in_transit: ["out_for_delivery", "rto_initiated"],
  out_for_delivery: ["delivered", "rto_initiated"],
  delivered: ["completed", "returned", "disputed", "partially_refunded", "refunded"],
  completed: ["returned", "disputed", "partially_refunded", "refunded"],
  cancelled: [],
  returned: ["partially_refunded", "refunded"],
  rto_initiated: ["rto_completed", "delivered"],
  rto_completed: ["refunded", "cancelled"],
  partially_refunded: ["refunded", "completed"],
  refunded: [],
  on_hold: ["placed", "confirmed", "cancelled"],
  disputed: ["completed", "returned", "partially_refunded", "refunded", "cancelled"],
}

export function assertTransition(from: OrderState, to: OrderState): void {
  if (from === to) return  // same-state is a no-op (idempotent)
  const allowed = ALLOWED_TRANSITIONS[from]
  if (!allowed || !allowed.includes(to)) {
    throw new Error(`Invalid order state transition: ${from} → ${to}`)
  }
}

export async function transitionOrderState(
  orderId: string,
  toState: OrderState,
  actorType: string,
  actorId: string | null,
  note?: string,
  metadata?: Record<string, any>
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const order = await tx.marketplaceOrder.findUniqueOrThrow({ where: { id: orderId } })
    const fromState = order.orderState as OrderState
    
    try {
      assertTransition(fromState, toState)
    } catch (err) {
      throw new Error(`Order ${orderId}: ${err.message}`)
    }
    
    await tx.marketplaceOrder.update({
      where: { id: orderId },
      data: {
        orderState: toState,
        // Update lifecycle timestamps
        placedAt: toState === "placed" ? new Date() : order.placedAt,
        confirmedAt: toState === "confirmed" ? new Date() : order.confirmedAt,
        dispatchedAt: toState === "dispatched" ? new Date() : order.dispatchedAt,
        deliveredAt: toState === "delivered" ? new Date() : order.deliveredAt,
        completedAt: toState === "completed" ? new Date() : order.completedAt,
        cancelledAt: toState === "cancelled" ? new Date() : order.cancelledAt,
      }
    })
    
    await tx.orderStatusHistory.create({
      data: {
        marketplaceOrderId: orderId,
        fromState,
        toState,
        actorType,
        actorId,
        note,
        metadata: metadata ? JSON.stringify(metadata) : null,
      }
    })
    
    // Write hash-chained audit log (existing pattern)
    await tx.auditLog.create({
      data: {
        tenantId: order.tenantId,
        action: `ORDER_STATE_${toState.toUpperCase()}`,
        entityType: "MarketplaceOrder",
        entityId: orderId,
        beforeSnapshot: JSON.stringify({ orderState: fromState }),
        afterSnapshot: JSON.stringify({ orderState: toState }),
        // hash chaining handled by existing AuditLog logic
        metadata: metadata ? JSON.stringify(metadata) : null,
      }
    })
  })
}
```

### A.4 Idempotent order creation

```typescript
// /home/z/my-project/src/app/api/v1/orders/route.ts

import { randomUUID } from "node:crypto"

export async function POST(request: Request) {
  const idempotencyKey = request.headers.get("Idempotency-Key") || randomUUID()
  const body = await request.json()
  
  // Validate
  if (!body.cartId) return Response.json({ error: "cartId required" }, { status: 400 })
  
  const cart = await prisma.cart.findUniqueOrThrow({ where: { id: body.cartId } })
  
  // Build order from cart (with marketplace split per merchant)
  const order = await createOrderFromCart(cart, idempotencyKey, body)
  
  return Response.json(order, { status: 201 })
}

async function createOrderFromCart(cart: Cart, idempotencyKey: string, body: any) {
  return await prisma.$transaction(async (tx) => {
    let order: MarketplaceOrder
    try {
      // Create the parent marketplace order with idempotency key
      order = await tx.marketplaceOrder.create({
        data: {
          externalId: idempotencyKey,
          orderNumber: await generateOrderNumber(tx),
          // ... all the fields
        }
      })
    } catch (err: any) {
      if (err.code === "P2002" /* unique constraint on externalId */) {
        // Already created — return the existing order
        return await tx.marketplaceOrder.findUniqueOrThrow({
          where: { externalId: idempotencyKey },
          include: { merchantOrders: true, payments: true, fulfillments: true }
        })
      }
      throw err
    }
    
    // Build per-merchant child orders
    const merchantBreakdown = JSON.parse(cart.merchantBreakdown || "[]")
    for (const mb of merchantBreakdown) {
      await tx.merchantOrder.create({
        data: {
          marketplaceOrderId: order.id,
          tenantId: mb.tenantId,
          merchantOrderNumber: await generateMerchantOrderNumber(tx, mb.tenantId),
          subtotal: mb.subtotal,
          taxTotal: mb.taxTotal,
          shippingTotal: mb.shippingTotal,
          merchantTotal: mb.merchantTotal,
          platformFeeAmount: mb.platformFee,
          gatewayFeeAmount: mb.gatewayFee,
          logisticsFeeAmount: mb.logisticsFee,
          merchantSettlementAmount: mb.merchantSettlement,
          items: JSON.stringify(mb.items),
          // ...
        }
      })
    }
    
    // Create Razorpay Order
    const razorpayOrder = await createRazorpayOrder({
      amount: order.grandTotal * 100,  // paise
      currency: "INR",
      receipt: order.orderNumber,
      notes: { idempotencyKey, marketplaceOrderId: order.id }
    })
    
    await tx.orderPayment.create({
      data: {
        marketplaceOrderId: order.id,
        gateway: "razorpay",
        gatewayOrderId: razorpayOrder.id,
        amount: order.grandTotal,
        method: body.paymentMethod,
        status: "pending",
      }
    })
    
    await tx.marketplaceOrder.update({
      where: { id: order.id },
      data: {
        gatewayOrderId: razorpayOrder.id,
        placedAt: new Date(),
        orderState: "placed",
      }
    })
    
    await tx.orderStatusHistory.create({
      data: {
        marketplaceOrderId: order.id,
        fromState: null,
        toState: "placed",
        actorType: "consumer",
        actorId: cart.customerId,
        note: "Order placed",
      }
    })
    
    return await tx.marketplaceOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { merchantOrders: true, payments: true }
    })
  })
}
```

### A.5 COD risk scoring

```typescript
// /home/z/my-project/src/lib/cod-risk-engine.ts

export interface CodRiskAssessment {
  riskScore: number  // 0-100
  riskReasons: string[]
  decision: "allow" | "manual_review" | "block"
}

export async function assessCodRisk(
  consumerId: string,
  consumerPhone: string,
  shippingAddress: any,
  cartTotal: number,
  razorpayRiskScore?: number,
  razorpayRiskReasons?: string[]
): Promise<CodRiskAssessment> {
  const reasons: string[] = []
  let score = 0
  
  // 1. Customer RTO history
  const customer = await prisma.customer.findUnique({ where: { id: consumerId } })
  if (customer) {
    const totalCod = customer.codSuccessCount + customer.codRtoCount + customer.codRefusedCount
    if (totalCod > 0) {
      const rtoRate = customer.codRtoCount / totalCod
      if (rtoRate > 0.4) { score += 50; reasons.push(`High RTO rate ${(rtoRate * 100).toFixed(0)}%`) }
      else if (rtoRate > 0.25) { score += 25; reasons.push(`Moderate RTO rate ${(rtoRate * 100).toFixed(0)}%`) }
    }
    
    if (customer.codRtoCount >= 3) { score += 30; reasons.push(`${customer.codRtoCount} RTO orders`) }
    if (customer.codRefusedCount >= 2) { score += 20; reasons.push(`${customer.codRefusedCount} refused COD deliveries`) }
  }
  
  // 2. Razorpay risk score (0-100, higher = riskier)
  if (razorpayRiskScore !== undefined) {
    score = Math.max(score, razorpayRiskScore)
    if (razorpayRiskReasons) reasons.push(...razorpayRiskReasons)
  }
  
  // 3. Address completeness
  if (!shippingAddress.streetAddress || shippingAddress.streetAddress.length < 10) {
    score += 10; reasons.push("Address incomplete")
  }
  if (!shippingAddress.pincode) { score += 15; reasons.push("No pincode") }
  if (!shippingAddress.landmark && !shippingAddress.streetAddress.includes("Flat")) {
    score += 5; reasons.push("No landmark")
  }
  
  // 4. Order value (very high or very low)
  if (cartTotal > 10000) { score += 15; reasons.push(`High-value COD ₹${cartTotal}`) }
  if (cartTotal < 50) { score += 10; reasons.push("Very low order value") }
  
  // 5. Order velocity (3+ COD orders in 24h from same phone)
  const recentCodCount = await prisma.marketplaceOrder.count({
    where: {
      consumerPhone,
      isCodOrder: true,
      placedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
    }
  })
  if (recentCodCount >= 3) { score += 25; reasons.push(`${recentCodCount} COD orders in 24h`) }
  
  score = Math.min(100, score)
  
  let decision: "allow" | "manual_review" | "block"
  if (score >= 70) decision = "block"
  else if (score >= 40) decision = "manual_review"
  else decision = "allow"
  
  return { riskScore: score, riskReasons: reasons, decision }
}
```

---

## End of Report

This report is grounded in 47 web searches (raw results preserved in `/tmp/research/*.json` on the agent's workspace) plus a full read of the existing codebase models in `/home/z/my-project/prisma/schema.prisma` (12,491 lines) and the existing Porter integration at `/home/z/my-project/src/lib/porter-service.ts` (702 lines).

The key strategic conclusion: **MindStack ASSET's existing codebase has the foundations (multi-tenant, Porter integration, OrderEvent with idempotency, Cart with reservation, InventoryItem with HSN/GST, UniversalInvoice, AuditLog) — the work is to add the marketplace order layer on top, integrate Razorpay Magic Checkout + Route, build the refund policy engine, and operationalize the India compliance requirements (grievance officer, COD risk, RTO recovery, e-way bill, ONDC).**

Recommended execution order:
1. **Phase 1 (4-6 weeks)**: Marketplace order layer + Razorpay Magic Checkout + per-product refund policy display + COD OTP + grievance officer UI.
2. **Phase 2 (4-6 weeks)**: Razorpay Route split-settlement + RMA workflow + Porter webhook integration + reconciliation jobs.
3. **Phase 3 (4-6 weeks)**: UPI AutoPay subscriptions + product reviews + reorder + support ticket linkage + NDR auto-recovery.
4. **Phase 4 (8-12 weeks)**: ONDC Seller NP adapter + promotions engine v2 (flash sales, customer segments) + AI-assisted support.
5. **Phase 5 (ongoing)**: ONDC Buyer NP + advanced pricing engine + loyalty integration + cross-vertical intelligence.

Each phase is independently shippable and generates measurable customer / merchant value.
