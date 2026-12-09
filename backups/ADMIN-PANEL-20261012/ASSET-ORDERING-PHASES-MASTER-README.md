# ASSET Ordering Flow — Phase-Wise Implementation Prompts (Master README)

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` (1,801 lines)
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` (3,636 lines)
> **Purpose:** This directory contains 7 phase-wise implementation prompts that break the PRD into executable, self-contained chunks. Each prompt can be pasted to the assistant with "go with Phase X" and the assistant will implement that phase end-to-end.
> **Do NOT code from this README.** Pick a phase prompt, paste it, and let the assistant execute.

---

## Why 7 Phases?

The PRD defines 5 phases. Phase 1 is the largest (~14 weeks of work covering data models, refund policy, grievance officer, cart, checkout, Razorpay, COD, order APIs, merchant APIs, admin). To make each prompt self-contained + executable end-to-end, Phase 1 is split into 3 sub-phases (1A, 1B, 1C). Phases 2-5 remain as-is.

| Phase | Duration | Focus | LOC estimate | Tests |
|---|---|---|---|---|
| 1A | 2-3 weeks | Data models + Refund policy + Grievance officer + Listing extensions | ~1,500 | ~40 assertions |
| 1B | 3-4 weeks | Cart + Checkout + Razorpay + COD OTP + Webhooks | ~2,500 | ~55 assertions |
| 1C | 2-3 weeks | Order lifecycle + Merchant APIs + Admin marketplace orders + Invoice | ~2,000 | ~60 assertions |
| 2 | 4-6 weeks | Porter delivery + Returns/refunds + RTO + Settlements | ~3,000 | ~70 assertions |
| 3 | 4-6 weeks | Promotions engine + Reviews + Reorder + Support tickets | ~2,500 | ~56 assertions |
| 4 | 8-12 weeks | Grievance SLA + Place of supply + E-invoice + RTO scoring + AI recovery + AI triage | ~3,500 | ~71 assertions |
| 5 | Ongoing | ONDC + BNPL + Loyalty + Cross-vertical + B2B + Dynamic pricing + Wallet | ~4,000 | ~83 assertions |
| **Total** | **~30-40 weeks** | **End-to-end enterprise ordering** | **~19,000** | **~435 assertions** |

---

## Phase Interconnection Map

```
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 1A — Data Foundation                                              │
│  • RefundPolicy + GrievanceOfficer + DeliveryAddress models              │
│  • Extend AssetListing (+26 fields) + AssetStorefront (+3)               │
│    + TenantPaymentConfig (+4)                                            │
│  • Refund policy engine + display                                         │
│  • Grievance officer config + storefront display                         │
│  • Listing UI extensions (MRP, discount, HSN, GST, stock, variants)     │
│  • Migration script (seed default policies for existing tenants)         │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 1B — Transactional Core                                            │
│  • MarketplaceOrder + OrderStatusHistory + WebhookEvent +                │
│    CouponRedemption + CodOtpVerification models                          │
│  • Extend Cart (+12 fields: consumer, storefront, delivery, GST, etc.)  │
│  • Cart service (create, add item, compute totals, reserve stock)        │
│  • Payment service (Razorpay order create, signature verify, webhook)    │
│  • Checkout service (initiate, confirm payment, COD OTP)                │
│  • COD OTP service + SMS service                                         │
│  • Consumer cart + checkout + order APIs (16 endpoints)                  │
│  • Razorpay webhook handler + Porter webhook (stub)                      │
│  • Basic merchant order list/detail APIs                                 │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 1C — Order Management                                              │
│  • Order service (accept, reject, pack, dispatch, cancel, auto-reject)   │
│  • Invoice auto-generation (UniversalInvoice with GST split)            │
│  • Merchant order APIs (accept/reject/pack/dispatch)                     │
│  • Admin marketplace-orders APIs (list, detail, force-cancel, dashboard) │
│  • "marketplace_orders" RBAC section + admin sidebar entry               │
│  • Admin marketplace-orders UI (dashboard + list + detail)                │
│  • Merchant order management UI (dashboard sub-tab)                      │
│  • Notification service (push + WhatsApp + SMS)                         │
│  • Cron jobs (auto-reject timeout, release stock, poll pending payments)│
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 2 — Fulfilment + Returns + Settlements                             │
│  • OrderReturn + OrderRefund + SettlementRun + SettlementItem models     │
│  • Extend MarketplaceOrder (deliveryOrderId, deliveryOtp, RTO fields)    │
│  • Extend DeliveryOrder (marketplaceOrderId, proof of delivery)          │
│  • Porter delivery for marketplace orders (extend delivery-tracker.ts)   │
│  • Porter webhook handler (8 events)                                     │
│  • Proof of delivery (OTP)                                               │
│  • Socket.io real-time tracking (extend port 3004 mini-service)         │
│  • Returns + refunds service (initiate, approve, inspect, refund)        │
│  • RTO service (handle RTO, score, auto-disable COD)                     │
│  • Settlement service (daily cron, Razorpay Payouts)                     │
│  • Merchant returns UI + admin settlements UI                             │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 3 — Promotions + Reviews + Reorder + Support                        │
│  • OrderReview + AbandonedCart models                                    │
│  • Extend Promotion (+13 fields: coupons, segments, flash sales)        │
│  • CouponRedemption deduplication (from Phase 1B)                       │
│  • Promo service (validate, apply, stack, flash sales, segments)        │
│  • Reviews service (create, list, reply, flag, rating summary)           │
│  • Reorder service (canReorder, reorder, suggestions)                    │
│  • Support ticket linkage to MarketplaceOrder                            │
│  • Abandoned cart capture (cron: mark abandoned after 30 min)            │
│  • Storefront reviews UI + merchant promotions UI + reviews UI          │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 4 — Compliance + Intelligence                                       │
│  • Grievance model                                                        │
│  • Grievance service (file, acknowledge, resolve, escalate, SLA)         │
│  • Grievance SLA auto-escalation cron (24h ack / 25d resolve)            │
│  • Grievance UI (merchant + admin)                                       │
│  • Place-of-supply engine (per-vertical, 10 verticals)                  │
│  • E-invoice (IRN + QR) for B2B orders ≥ ₹50,000                         │
│  • RTO risk scoring (enhanced: history + account age + phone change)     │
│  • Abandoned cart recovery via WhatsApp AI (1h/24h/72h/7d schedule)      │
│  • AI-assisted grievance triage (category + priority + sentiment)       │
│  • Compliance dashboard (admin)                                          │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 5 — Scale                                                           │
│  • ConsumerWallet + WalletTransaction + B2BOrder + OndcListingSync +    │
│    OndcOrder + DynamicPriceRule + TenantOndcConfig models                │
│  • Consumer wallet (store credit, refund to wallet, wallet payments)     │
│  • ONDC Seller NP adapter (Beckn protocol)                               │
│  • ONDC Buyer NP adapter (optional — ambitious)                          │
│  • Dynamic pricing engine (time/weather/demand/inventory/day/holiday)   │
│  • Loyalty integration (tier-based discounts, earn/redeem points)        │
│  • Cross-vertical intelligence (recommendations)                          │
│  • B2B bulk ordering (GSTIN, e-invoice, NET 30/60)                       │
│  • BNPL (Razorpay Pay Later)                                             │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## How to Use These Prompts

### Option 1 — Execute one phase at a time (recommended)
```
Paste: "Read /home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-PHASE-1A-PROMPT.md and execute every step end-to-end. Save the implementation report + append the worklog entry + commit to git when done."
```
Wait for completion, verify, then paste Phase 1B, then 1C, etc.

### Option 2 — Execute Phase 1 as a batch (1A → 1B → 1C sequentially)
```
Paste: "Read the three phase prompts PHASE-1A, PHASE-1B, PHASE-1C from /home/z/my-project/backups/ADMIN-PANEL-20261012/ and execute all three sequentially. Save report + worklog + commit to git after each sub-phase."
```

### Option 3 — Execute all phases (not recommended — too much for one session)
```
Paste: "Read all 7 phase prompts from /home/z/my-project/backups/ADMIN-PANEL-20261012/ and execute them in order (1A → 1B → 1C → 2 → 3 → 4 → 5). Save report + worklog + commit to git after each phase."
```

---

## Files in This Directory

| File | Lines | Purpose |
|---|---|---|
| `ASSET-ORDERING-PHASES-MASTER-README.md` | This file | Overview + phase interconnection map + usage instructions |
| `ASSET-ORDERING-PHASE-1A-PROMPT.md` | ~550 | Data models + Refund policy + Grievance officer + Listing extensions |
| `ASSET-ORDERING-PHASE-1B-PROMPT.md` | ~600 | Cart + Checkout + Razorpay + COD OTP + Webhooks |
| `ASSET-ORDERING-PHASE-1C-PROMPT.md` | ~550 | Order lifecycle + Merchant APIs + Admin + Invoice |
| `ASSET-ORDERING-PHASE-2-PROMPT.md` | ~600 | Porter delivery + Returns/Refunds + Settlements |
| `ASSET-ORDERING-PHASE-3-PROMPT.md` | ~550 | Promotions + Reviews + Reorder + Support |
| `ASSET-ORDERING-PHASE-4-PROMPT.md` | ~600 | Compliance + Grievance SLA + Place of supply + E-invoice + AI |
| `ASSET-ORDERING-PHASE-5-PROMPT.md` | ~600 | Scale (ONDC, BNPL, Loyalty, Cross-vertical, B2B, Pricing, Wallet) |

---

## What Each Phase Prompt Contains

Every phase prompt follows this structure:
1. **Mission** — what this phase delivers
2. **Context** — files to read first (PRD sections, Research sections, existing codebase)
3. **Prerequisites** — what must be done before starting (prior phases, env vars, packages)
4. **Step-by-step tasks** — with exact file paths, function signatures, API route paths, Prisma schema additions
5. **Tests** — exact test files + assertion counts
6. **Acceptance criteria** — what to verify after implementation
7. **Critical — Do Not** — rules to prevent breaking existing functionality
8. **Next phase handoff** — what the next phase depends on

---

## Global Rules (Apply to All Phases)

1. **Always read the PRD + Research before starting.** Each phase prompt references specific sections — read them.
2. **Always read the previous phase's worklog entry.** Use `bun run cat /home/z/my-project/worklog.md | grep -A 100 "Task ID: ASSET-ORDERING-PHASE-X"` to see what was done.
3. **Never break existing tests.** Run all existing admin tests after each phase — they must still pass.
4. **Never use `bun run build`.** Use `bun run dev` for dev server, `bun run lint` for linting, `bun tests/*.test.ts` for tests.
5. **Always run `bun run db:push` after schema changes.** Don't forget — Prisma client must be regenerated.
6. **Always run `bun run lint` before reporting completion.** 0 errors required.
7. **Always verify via Agent Browser.** Open the relevant admin pages + storefront pages to confirm UI renders correctly.
8. **Always save the implementation report + append worklog + commit to git.** Use the standard template.
9. **Never store plaintext API keys.** Use existing `integrations/credential-vault.ts` for encryption.
10. **Never skip idempotency.** Every order-creating API must accept an idempotency key to prevent duplicates.

---

## Phase Summary Table

| Phase | New Models | Extended Models | New APIs | New UI Pages | Tests |
|---|---|---|---|---|---|
| 1A | 5 (RefundPolicy, GrievanceOfficer, DeliveryAddress, ConsumerWallet*, WalletTransaction*) | 3 (AssetListing +26, AssetStorefront +3, TenantPaymentConfig +4) | 13 | 2 (admin refund policies, storefront detail extensions) | ~40 |
| 1B | 5 (MarketplaceOrder, OrderStatusHistory, WebhookEvent, CouponRedemption, CodOtpVerification) | 1 (Cart +12) | 16 | 0 (API-only) | ~55 |
| 1C | 0 | 1 (MarketplaceOrder — link to invoice) | 14 | 3 (admin marketplace-orders list, detail, merchant orders sub-tab) | ~60 |
| 2 | 4 (OrderReturn, OrderRefund, SettlementRun, SettlementItem) | 2 (MarketplaceOrder +6, DeliveryOrder +5) | 12 | 3 (admin settlements, merchant returns, consumer return flow) | ~70 |
| 3 | 2 (OrderReview, AbandonedCart) | 2 (Promotion +13, SupportTicket +1) | 18 | 4 (storefront reviews, merchant promotions, merchant reviews, consumer reviews API) | ~56 |
| 4 | 2 (Grievance, TenantEInvoiceConfig) | 0 | 14 | 3 (admin grievances, admin compliance, merchant grievances) | ~71 |
| 5 | 7 (ConsumerWallet*, WalletTransaction*, B2BOrder, OndcListingSync, OndcOrder, DynamicPriceRule, TenantOndcConfig) | 0 | 20 | 3 (admin B2B, ONDC config, dynamic pricing rules) | ~83 |
| **Total** | **25** | **9** | **107** | **18** | **~435** |

*Note: ConsumerWallet + WalletTransaction are created in Phase 1A (schema) but the wallet service is built in Phase 5 (the actual wallet functionality — store credit, refund to wallet, wallet payments). Phase 1A creates the models to avoid schema migrations later.*

---

## Acceptance Checklist (End-to-End, After All Phases)

- [ ] Consumer discovers product on ASSET → sees MRP, discount, refund policy, delivery options, GST, stock, country of origin, manufacturer
- [ ] Consumer adds to cart → cart shows subtotal, GST, delivery, platform fee, grand total
- [ ] Consumer applies coupon → discount applied, stacking rules enforced
- [ ] Consumer checks out → Razorpay Magic Checkout opens → pays via UPI
- [ ] Payment captured → webhook verified → order confirmed → inventory decremented → invoice generated
- [ ] Merchant notified → accepts order → packs → dispatches → Porter auto-triggered
- [ ] Porter rider assigned → picks up → live tracking on ASSET → delivers with OTP
- [ ] Consumer rates + reviews order → review visible on storefront
- [ ] Consumer reorders → cart recreated → checkout
- [ ] Consumer returns order → merchant approves → Porter pickup → inspection → refund to source
- [ ] RTO: 3 attempts fail → goods return to store → refund (prepaid) or charge (COD)
- [ ] Daily settlement: cron at 2 AM → Razorpay Payouts to merchant bank accounts
- [ ] Grievance: consumer files → officer acknowledges < 48h → resolves < 30d → auto-escalation if breach
- [ ] B2B order: GSTIN captured → e-invoice (IRN + QR) generated
- [ ] Admin: marketplace-orders dashboard + settlements + grievances + compliance
- [ ] All 22 existing admin tests still pass (no regression)
- [ ] All ~435 new assertions pass
- [ ] Lint: 0 errors

When all phases are complete, the ASSET ordering flow is enterprise-grade — the "Success = Orders Flowing" loop from PROJECT_VISION.md works end-to-end for all 10 verticals.

---

**END OF MASTER README**
