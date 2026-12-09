# MindStack AI — Project Vision (HARDCODED)

> **This file is the single source of truth for what MindStack AI is, why it exists, and where it's going. Every architectural decision must align with this vision.**

---

## The Mission

**Connect India's local businesses with customers in their nearby vicinity — through AI.**

MindStack AI is NOT just a SaaS for managing a business. It is the **digital infrastructure layer** that lets small businesses (kirana stores, pharmacies, restaurants, salons, electronics shops, real estate agents, auto service centers, travel agents, coaching institutes, agencies) connect with customers across 4 channels:

1. **ASSET App** — our consumer-facing hyperlocal marketplace where users discover + order from nearby businesses
2. **WhatsApp** — the primary chat channel where AI chatbots accept orders, answer queries, and run campaigns
3. **Instagram** — social commerce channel for product discovery + DM-based ordering
4. **Personal Website** — an embeddable chatbot widget for the business's own site

## The Architecture

```
                    ┌─────────────────────────────────────────────────┐
                    │              ASSET CONSUMER APP                  │
                    │  (hyperlocal marketplace — discover + order)     │
                    └───────────────────────┬─────────────────────────┘
                                            │
                    ┌───────────────────────┼───────────────────────┐
                    │                       │                       │
              ┌─────▼─────┐          ┌──────▼──────┐         ┌──────▼──────┐
              │ WHATSAPP  │          │  INSTAGRAM  │         │   WEBSITE   │
              │  Chatbot  │          │   Chatbot   │         │   Widget    │
              └─────┬─────┘          └──────┬──────┘         └──────┬──────┘
                    │                       │                       │
                    └───────────────────────┼───────────────────────┘
                                            │
                    ┌───────────────────────▼───────────────────────┐
                    │            MINDSTACK AI ENGINE                 │
                    │                                               │
                    │  ┌─────────┐  ┌──────────┐  ┌─────────────┐  │
                    │  │   AI    │  │ Inventory│  │  Order      │  │
                    │  │ Chatbot │←→│  + POS   │←→│  Engine     │  │
                    │  └────┬────┘  └────┬─────┘  └──────┬──────┘  │
                    │       │            │                │         │
                    │  ┌────▼────────────▼────────────────▼──────┐  │
                    │  │       Business Operations Layer         │  │
                    │  │  (customers, khaata, suppliers, bills,  │  │
                    │  │   expenses, reports, campaigns, AI)     │  │
                    │  └─────────────────────────────────────────┘  │
                    └───────────────────────┬───────────────────────┘
                                            │
                    ┌───────────────────────▼───────────────────────┐
                    │          BUSINESS OWNER DASHBOARD             │
                    │     (mobile-first — manage everything)        │
                    └───────────────────────────────────────────────┘
```

## The Chatbot Is the Front Door

The AI chatbot was designed FIRST — before the business operations layer — because **the chatbot is how customers interact with the business**. The chatbot:

- Lives on WhatsApp (primary), Instagram, and the business's website widget
- Answers customer queries using RAG over the business's knowledge base
- **Accepts orders** by querying live inventory, building carts, and creating real transactions
- Never hallucinates stock/price — always uses tool-calling against the live database
- Routes to human escalation when needed

The business operations layer (inventory, POS, customers, khaata, suppliers, expenses, reports) exists to **serve the chatbot** — so the chatbot has real data to work with.

## What This Means for Every Decision

1. **Mobile-first, always.** The business owner manages their shop from a phone. Every UI must work on a 375px screen. No desktop-only patterns.

2. **The chatbot must be able to accept orders.** Every business type must have: a product/inventory catalog the chatbot can query, a cart/order system the chatbot can create, and a checkout flow the chatbot can trigger. This is the primary integration point with ASSET.

3. **Multi-channel is non-negotiable.** A business's customers reach them via WhatsApp, Instagram, website, AND the ASSET app. The same inventory + order system serves all channels. Channel-specific adapters normalize messages.

4. **Enterprise-grade, not toy.** Small businesses need: atomic transactions, audit trails, idempotent operations, GST compliance, proper accounting, offline resilience. These are not "nice to haves" — they are the difference between a business trusting the system with their livelihood or not.

5. **10 industry verticals, ONE platform.** Restaurant, medical store, retail/kirana, electronics, salon, coaching, real estate, auto service, travel, agency. Each has industry-specific modules, but all share: the chatbot, the customer model, the order system, the AI employee vision, the billing/subscription layer.

## The AI Employee Vision

Each business gets AI Employees (R1 Receptionist → R7 Personal Assistant) that work 24/7:
- Answer customer queries on WhatsApp/Instagram/website
- Proactively send reminders, broadcasts, recommendations
- Generate daily insights + briefings
- Accept orders via natural language
- Manage inventory by scanning supplier bills
- All actions go through an approval workflow (Tier 0 auto, Tier 1 notify, Tier 2 approve)

## What We Are NOT

- We are NOT a payment gateway. We generate UPI deep links (zero commission) but don't sit in the payment flow.
- We are NOT an ERP. We don't do double-entry accounting (yet — deferred gap). We DO do GST-ready invoicing + khaata ledger + supplier bills.
- We are NOT a replacement for the business's existing POS. We integrate with Tally/Vyapar/Petpooja/Marg via POS connectors. We also have our own POS for businesses that don't have one.
- We are NOT a chatbot builder. The chatbot is pre-built per industry — the business just uploads their data + configures tone/language.

## Success = Orders Flowing

The ultimate metric: **a customer on ASSET/WhatsApp/Instagram places an order, the AI chatbot accepts it, the inventory decrements, the business owner sees it on their phone, and the customer gets a confirmation + UPI link.** If that loop works end-to-end for all 10 industries, we've succeeded.
