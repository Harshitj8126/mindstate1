# R1 Receptionist — Enterprise-Grade AI Employee Planning Document
## Product Requirements & Architecture Plan v1.0

> **Document status:** Planning — no coding. This is the product manager's blueprint for making R1 a state-of-the-art AI employee.
> **Date:** 2026-10-18
> **Scope:** R1 Receptionist only — the "front door" AI employee that answers customer queries, books appointments, and accepts orders via WhatsApp/Instagram/website. This is the first of 7 AI Employees to be fully operationalized.
> **Companion research:** Competitive analysis of Intercom Fin, Zendesk AI, Ada, Tidio, Gupshup, Yellow.ai, Haptik + WhatsApp Business API patterns + AI agent architecture patterns + India-specific considerations.
> **Existing codebase:** MindStack AI — Next.js 16 + Prisma + SQLite, multi-tenant, ZAI SDK, Copilot agent loop (86+ tools), RAG pipeline, WhatsApp webhook, ASSET ordering flow (Phases 1-5 complete).

---

## 0. Executive Summary

R1 Receptionist is the most important AI Employee because it's the **front door** — every customer interaction starts with R1. Today, R1 is a **showpiece**: it's activated in the DB (AiEmployeeRoleConfig.isActive = true) but doesn't actually work. The Copilot says "I can't execute 'report.generate' automatically yet" because the tool executor generates plans but doesn't execute all tools. The chatbot uses a separate RAG pipeline (ragQuery) that's disconnected from the Copilot tool-calling system. The proactive ticks (scheduled cron runs) produce proposals that go to AiActionProposal but nobody sees them.

**The plan**: Rebuild R1 as a **hybrid AI agent** (Ada's pattern: deterministic rules + LLM agent) that:
1. Answers customer queries via RAG (already exists — just needs wiring)
2. Handles booking/appointments via tool-calling (salon, clinic, coaching)
3. Accepts orders via natural language → ASSET ordering flow (new capability)
4. Proactively sends reminders, manages waitlists, scores no-show risk
5. Escalates to human when confidence is low or action requires approval

**Target**: 50% auto-resolution rate (MVP) → 75% (mature) — matching Intercom Fin's benchmarks.

---

## 1. Current State Assessment

### 1.1 What EXISTS (code-level)

| Component | Status | Quality |
|---|---|---|
| **7 AI Employee configs** (`configs.ts`) | ✅ Exists | Well-designed — persona, tools, autonomy, triggers, command template |
| **Employee loop** (`employee-loop.ts`) | ✅ Exists | Calls Copilot's runAgentLoop with role-specific tools/persona/autonomy |
| **Scheduler integration** | ✅ Exists | Scheduler route calls runScheduledTicks() for AI Employee ticks |
| **Copilot agent loop** (`copilot/agent-loop.ts`) | ✅ Exists | Plan→Act→Verify loop with 86+ tools |
| **Copilot tools** (10 files) | ✅ Exists | tool-catalogue, tool-executor, tool-handlers |
| **RAG pipeline** (`ai.ts: ragQuery()`) | ✅ Exists | Multi-query retrieval, groundedness check, paraphrase generation, LLM judge |
| **WhatsApp webhook** | ✅ Exists | Receives messages, extracts text (text/image/audio/document), runs ragQuery, sends rich response |
| **AI Employee admin service** | ✅ Exists | List, ROI, detail, config, toggle, learning loop, budget |
| **Proactive AI** | ✅ Exists | Responsive service, asset handlers, event bus, shared context |
| **Learning loop** | ✅ Exists | Approval rates, rejection patterns, learning pairs |

### 1.2 What's BROKEN / SHOWPIECE

| Issue | Root Cause | Impact |
|---|---|---|
| **Copilot can't execute tools** | The planner generates a plan but the executor returns "this feature needs to be done through the dashboard" for some tools (like `report.generate`) | AI Copilot is a chatbot, not an agent — it can plan but can't act |
| **AI Employees are "static"** | Ticks run via scheduler but produce proposals (AiActionProposal) that the owner never sees in the dashboard | Owner activates R1 but nothing happens — no visible output |
| **Chatbot ≠ AI Employee** | The WhatsApp chatbot uses ragQuery (RAG pipeline) — it's NOT connected to the AI Employee system or the Copilot tool-calling loop | R1's "answer customer queries" capability is a separate system from R1's "employee tick" capability |
| **No order acceptance via WhatsApp** | The chatbot answers questions but can't accept orders — it doesn't have tools for product lookup, cart building, or checkout | Customers can ask "do you have jeera rice?" but can't say "I want 2kg jeera rice" and get an order placed |
| **No booking via WhatsApp** | The chatbot can't book appointments — salon.book_appointment is in R1's tools array but the tool executor doesn't handle WhatsApp-triggered bookings | Customers can't say "book a haircut for tomorrow 3pm" and get it booked |
| **No proactive reminders** | R1's trigger is `cron: */5 9-21 * * *` but the tick produces proposals, not actual messages sent to customers | No-show risk scoring + reminder sending doesn't actually happen |
| **No waitlist management** | salon.add_to_waitlist is in R1's tools but there's no WhatsApp-triggered waitlist flow | When a slot is full, customers can't join a waitlist |
| **No human escalation** | The RAG pipeline has a "fallback message" but no structured escalation to the business owner | When the AI can't answer, the customer gets a generic "please contact us" instead of routing to the owner |

### 1.3 The Core Architecture Problem

The AI Employee system was built as a **declarative overlay** on top of the Copilot loop. The configs define what each employee CAN do, but:

1. **Two separate systems**: The WhatsApp chatbot (ragQuery) and the AI Employee (Copilot agent loop) are completely separate codepaths. The chatbot answers questions; the employee does "proactive ticks". They don't share context, tools, or conversation history.

2. **Tools don't execute**: The Copilot's tool executor generates plans but doesn't actually execute all tools. Some tools (like `report.generate`) return "please do this from the dashboard" instead of running the actual logic.

3. **Proposals go nowhere**: When the employee tick runs, it creates AiActionProposal entries. But the owner dashboard doesn't have a "Pending AI Proposals" panel where the owner can see, approve, or reject these proposals.

4. **No conversation context**: The RAG pipeline answers each message independently — it doesn't maintain conversation state (cart contents, booking in progress, customer identity) across turns.

---

## 2. Vision for R1 Receptionist

### 2.1 What R1 Should Be

R1 Receptionist is the **24/7 AI front desk** for every MindStack business. When a customer messages the business on WhatsApp, R1 is who they're talking to. R1:

1. **Answers questions** — "What are your hours?", "Do you have jeera rice?", "How much is a haircut?" → instant RAG-powered answer
2. **Books appointments** — "Book a haircut for tomorrow 3pm" → checks availability, books, sends confirmation
3. **Accepts orders** — "I want 2kg jeera rice and 1kg toor dal" → looks up products, builds cart, sends payment link
4. **Manages waitlist** — "Any slots for tomorrow?" → if full, adds to waitlist, notifies when slot opens
5. **Sends reminders** — proactively messages customers with upcoming appointments (no-show risk scoring)
6. **Escalates to human** — when confidence is low, routes to the owner with full context

### 2.2 What R1 Should NOT Be

- R1 is NOT a generic chatbot — it's a **business-specific** agent that knows the business's catalog, pricing, policies, and availability
- R1 is NOT a human replacement — it's a **first responder** that handles 50-75% of queries autonomously and escalates the rest
- R1 is NOT a separate system from the chatbot — it IS the chatbot, enhanced with tool-calling capabilities
- R1 is NOT static — it **learns** from every interaction (learning loop already exists) and improves over time

### 2.3 The Key Insight: Ada's Hybrid Pattern

The research found that **Ada (ada.cx)** uses a hybrid architecture: **deterministic rules + generative AI**. Rules handle structured flows (booking, ordering, refund) with 100% reliability. The AI handles unstructured queries (FAQ, recommendations) with RAG. The AI can invoke rules as tools.

**This is the right pattern for R1**:
- **Rules** (deterministic): Booking flow, order flow, waitlist flow, payment link generation, reminder sending — these are structured, multi-turn flows that need 100% reliability
- **AI** (generative): FAQ answering, product recommendations, general questions — these use RAG + LLM
- **AI invokes rules as tools**: When a customer says "book a haircut", the AI detects the intent → invokes the `salon.book_appointment` rule → the rule handles the multi-turn booking flow → AI confirms

---

## 3. Architecture

### 3.1 Unified R1 Architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│                         CUSTOMER (WhatsApp)                              │
│                    "I want 2kg jeera rice"                                │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                    WhatsApp Webhook Handler                               │
│  (existing: /api/v1/whatsapp/webhook)                                    │
│  → receives message, extracts text, finds tenant + chatbot               │
│  → passes to R1 Conversation Manager                                     │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                    R1 Conversation Manager (NEW)                          │
│                                                                           │
│  1. Load conversation context (short-term memory)                        │
│     - Customer identity (phone → Customer record)                         │
│     - Conversation history (last 10 messages)                             │
│     - Active flow (are we in the middle of a booking? an order?)          │
│     - Cart state (if order in progress)                                   │
│                                                                           │
│  2. Intent Detection                                                      │
│     - Is this a FAQ? → RAG pipeline (existing ragQuery)                   │
│     - Is this a booking request? → Booking Rule (new)                     │
│     - Is this an order request? → Order Rule (new)                        │
│     - Is this a waitlist request? → Waitlist Rule (new)                   │
│     - Is this a status check? → Status lookup (new)                       │
│     - Unclear? → Clarification or fallback to RAG                         │
│                                                                           │
│  3. Route to handler                                                      │
│     - RAG handler (existing) → answer from knowledge base                 │
│     - Rule handler (new) → deterministic multi-turn flow                  │
│     - Tool-calling handler (existing Copilot) → for complex queries       │
│                                                                           │
│  4. Response generation                                                   │
│     - RAG: LLM generates answer from retrieved context                    │
│     - Rules: structured response (buttons, lists, confirmation)        │
│     - Tools: Copilot generates + executes tool calls                     │
│                                                                           │
│  5. Send response via WhatsApp (existing sendRichResponse)               │
│                                                                           │
│  6. Update conversation context (short-term memory)                      │
│     - Save message + response to Conversation + Message                  │
│     - Update active flow state                                            │
│     - Update cart state                                                   │
└──────────────────────────┬───────────────────────────────────────────────┘
                           │
              ┌────────────┼────────────┐
              ▼            ▼            ▼
┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│  RAG Handler │ │  Rule Engine │ │  Copilot     │
│  (existing)  │ │  (NEW)       │ │  (existing)  │
│              │ │              │ │              │
│ ragQuery()   │ │ Booking Flow │ │ Tool calling │
│ Multi-query  │ │ Order Flow   │ │ for complex  │
│ retrieval    │ │ Waitlist     │ │ queries      │
│ Groundedness │ │ Reminders    │ │              │
│ LLM judge    │ │ Escalation   │ │              │
└──────────────┘ └──────┬───────┘ └──────────────┘
                        │
                        ▼
┌───────────────────────────────────────────────────────────┐
│                    Business Data Layer                     │
│                                                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐       │
│  │ Knowledge   │  │ Inventory   │  │ Appointments│       │
│  │ Base (RAG)  │  │ (ASSET)     │  │ (Salon/Clinic│       │
│  │             │  │             │  │  /Coaching) │       │
│  └─────────────┘  └─────────────┘  └─────────────┘       │
│                                                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐       │
│  │ Customers   │  │ Orders      │  │ Waitlist    │       │
│  │ (Customer)  │  │ (Marketplace│  │ (Waitlist)  │       │
│  │             │  │  Order)     │  │             │       │
│  └─────────────┘  └─────────────┘  └─────────────┘       │
└───────────────────────────────────────────────────────────┘
```

### 3.2 Key Architecture Decisions

1. **R1 IS the chatbot** — not a separate "employee tick" system. The WhatsApp chatbot gets enhanced with tool-calling + rule-based flows. The existing ragQuery pipeline stays for FAQ answering. New rule-based flows handle structured interactions (booking, ordering, waitlist).

2. **Conversation context (short-term memory)** — R1 maintains context across turns. "I want 2kg jeera rice" followed by "and 1kg toor dal" should add to the same cart, not start a new one. This requires a conversation state model (new Prisma model: `ConversationState`).

3. **Intent detection is AI-powered** — R1 uses the LLM (ZAI SDK) to detect intent from the customer's message. The intent determines which handler runs (RAG, booking rule, order rule, etc.). This is more flexible than keyword matching and handles Hinglish/code-mixing.

4. **Rules are deterministic** — Once the intent is detected, the rule flow is 100% deterministic. No LLM in the loop for booking confirmation, order placement, or payment link generation. This ensures reliability.

5. **Proactive ticks stay separate** — The scheduled ticks (no-show reminders, waitlist fill, daily briefing) remain as separate cron-triggered processes. They don't interfere with the real-time chatbot flow.

6. **Human escalation is structured** — When R1 can't handle a query, it creates a support ticket + notifies the owner via WhatsApp/push. The owner sees the full conversation context.

---

## 4. Feature Specification

### 4.1 FAQ Answering (RAG) — ENHANCE EXISTING

**What exists**: `ragQuery()` in `ai.ts` — multi-query retrieval, groundedness check, LLM judge, rich response formatting.

**What needs to change**:
1. **Wire conversation context** — pass the last 5 messages as context so R1 can answer "how much is it?" (referring to the product mentioned 2 messages ago)
2. **Industry-specific system prompts** — already exists (`industry-prompts.ts`) but needs to include R1's persona + the business's specific policies (refund, delivery, hours)
3. **Product catalog RAG** — index AssetListings in the RAG pipeline so "do you have jeera rice?" retrieves the actual product listing with price + stock
4. **Rich response formatting** — when RAG retrieves a product listing, format the response as a WhatsApp interactive message with "Add to Cart" button (not just plain text)
5. **Fallback to human** — when groundedness check fails (answer not in knowledge base), instead of a generic fallback message, create a support ticket + notify owner

### 4.2 Appointment Booking — NEW (Rule-Based Flow)

**Verticals**: Salon, Clinic, Coaching

**Flow**:
```
Customer: "Book a haircut for tomorrow 3pm"
R1: "I can help with that! Here are available slots for tomorrow:
     2:00 PM ✓ Available
     3:00 PM ✗ Booked
     3:30 PM ✓ Available
     4:00 PM ✓ Available
     Which slot would you prefer?"
Customer: "3:30 PM"
R1: "Great! Booking 3:30 PM tomorrow with [stylist name].
     Service: Haircut (₹300)
     Please confirm: Reply YES to confirm"
Customer: "YES"
R1: "✅ Booked! Your appointment is confirmed for tomorrow 3:30 PM.
     We'll send a reminder 2 hours before. See you then!"
     [Creates SalonAppointment + sends calendar invite]
```

**What needs to be built**:
1. **Intent detection** — LLM detects "booking" intent from customer message
2. **Availability lookup** — query salon/clinic/coaching schedule for requested date/time
3. **Slot presentation** — format available slots as WhatsApp interactive list
4. **Confirmation flow** — multi-turn: offer slots → customer picks → confirm → create appointment
5. **Reminder scheduling** — after booking, schedule a reminder 2h before appointment
6. **No-show risk scoring** — after booking, run the no-show risk model (existing in salon-service)
7. **High-risk handling** — if no-show risk > 0.6, send an additional reminder 24h before + add to monitoring

### 4.3 Order Acceptance — NEW (Rule-Based Flow)

**Verticals**: Kirana, Pharmacy, Restaurant, Electronics, all ASSET-enabled

**Flow**:
```
Customer: "I want 2kg jeera rice and 1kg toor dal"
R1: "I found these in our catalog:
     📦 Jeera Rice (India Gate) — ₹300/kg × 2kg = ₹600
     📦 Toor Dal (Tata Sampann) — ₹120/kg × 1kg = ₹120
     Subtotal: ₹720
     GST (5%): ₹36
     Delivery: ₹30 (Porter 2-wheeler)
     Total: ₹786
     Reply CONFIRM to place order, or EDIT to change quantities."
Customer: "CONFIRM"
R1: "✅ Order placed! Order #ORD-2026-0042
     Payment: ₹786
     [UPI Payment Link: upi://pay?pa=sharmakirana@upi&am=786]
     Pay now or choose Cash on Delivery."
Customer: [pays via UPI link]
R1: "Payment received! ✅
     Your order is confirmed. The shop has been notified.
     Expected delivery: 30-45 minutes.
     Track your order: [tracking link]"
```

**What needs to be built**:
1. **Product lookup** — parse customer's natural language order → match against AssetListings (using fuzzy matching + product name + unit)
2. **Cart building** — add items to a server-side cart (existing Cart model from ASSET Phase 1B)
3. **Total computation** — use existing computeCartTotals (subtotal + GST + delivery + platform fee)
4. **Confirmation flow** — multi-turn: show cart → confirm → place order → payment
5. **Payment link** — generate UPI deep link (existing in kirana-ai-tools) or Razorpay checkout link
6. **Order creation** — call existing initiateCheckout from checkout-service.ts
7. **Order confirmation** — send order number + tracking link via WhatsApp

### 4.4 Waitlist Management — NEW

**Verticals**: Salon, Clinic, Coaching, Restaurant (table waitlist)

**Flow**:
```
Customer: "Any slots for tomorrow?"
R1: "Tomorrow is fully booked. Would you like to join the waitlist?
     If a slot opens, I'll notify you immediately."
Customer: "Yes"
R1: "Added to waitlist for tomorrow. Position #3.
     I'll message you as soon as a slot opens."
     [Creates WaitlistEntry]
     ... later, when a cancellation happens ...
R1: "🎉 A slot just opened for tomorrow 3:30 PM!
     You have 15 minutes to claim it. Reply YES to book."
Customer: "YES"
R1: "✅ Booked for tomorrow 3:30 PM."
     [Creates appointment + removes from waitlist + notifies next person]
```

### 4.5 Proactive Reminders — ENHANCE EXISTING

**What exists**: R1's config has `triggers: [{ type: "schedule", cron: "*/5 9-21 * * *" }]` + `commandTemplate: "Check for upcoming bookings in the next 48 hours with high no-show risk..."`

**What needs to change**:
1. **Actually send reminders** — the tick produces proposals, but nobody converts them to actual WhatsApp messages. The tick should directly send reminders via WhatsApp when no-show risk > threshold.
2. **Reminder timing** — send 24h before (reduces no-show by 35%) + 2h before (reduces by additional 15%)
3. **Reminder content** — personalized: "Hi [name], reminder: your haircut is tomorrow at 3:30 PM. Reply C to confirm, R to reschedule, or X to cancel."
4. **Auto-fill on cancellation** — when a customer cancels (replies X), automatically offer the slot to the first waitlist person
5. **No-show scoring** — existing model in salon-service should run after every booking + update the customer's no-show risk score

### 4.6 Human Escalation — NEW

**Flow**:
```
Customer: "What's your return policy for electronics?"
R1: [RAG can't find a confident answer — groundedness check fails]
R1: "I'm not 100% sure about the return policy for electronics.
     Let me check with the owner and get back to you.
     [Creates support ticket + sends notification to owner]
     Ticket #TKT-2026-0123 created."
     ... owner responds ...
Owner: [receives WhatsApp notification: "Customer question: return policy for electronics. Reply to respond."]
Owner: "7-day replacement for electronics"
R1: "The owner confirmed: 7-day replacement for electronics.
     Is there anything specific you'd like to know about the return process?"
```

**What needs to be built**:
1. **Confidence threshold** — when RAG groundedness score < 0.6, escalate instead of answering
2. **Ticket creation** — create a SupportTicket linked to the conversation
3. **Owner notification** — send WhatsApp message to owner with customer's question
4. **Owner response routing** — when owner replies, R1 forwards the answer to the customer
5. **Escalation tracking** — track escalation rate, response time, resolution time

### 4.7 Customer Identification — NEW

**What needs to be built**:
1. **Phone → Customer mapping** — when a WhatsApp message comes in, look up Customer by phone. If not found, create a new Customer record.
2. **Returning customer greeting** — "Welcome back, [name]! How can I help you today?"
3. **Customer history in context** — pass last 3 orders + last appointment to R1 so it can personalize ("Your usual jeera rice?" for repeat customers)
4. **Customer preferences** — track preferred products, preferred appointment times, language preference

---

## 5. Competitive Analysis Summary

### 5.1 What we learn from each platform

| Platform | Key Insight for R1 |
|---|---|
| **Intercom Fin** | "Refuse over hallucinate" — R1 should say "I don't know" instead of making things up. 76% resolution rate is the benchmark. Per-resolution pricing ($0.99) is a good model. |
| **Zendesk AI** | Intent detection + sentiment analysis should be built into every message. Pre-trained intents per vertical (restaurant, salon, pharmacy) save customization time. |
| **Ada (ada.cx)** | **THE pattern**: hybrid AI + Rules. Rules handle structured flows (booking, order, refund) with 100% reliability. AI handles unstructured queries. AI invokes rules as tools. |
| **Tidio Lyro** | SMB-focused design — simple setup, no technical knowledge needed. The business owner just uploads their data + R1 works. |
| **Gupshup/Yellow.ai/Haptik** | India-specific: WhatsApp BSP integration, Hindi/Hinglish support, UPI payment links. Haptik's HINT3 benchmark for intent accuracy. |
| **LangChain/CrewAI** | ReAct loop (Reason→Act→Observe) for tool calling. STM (conversation memory) + LTM (facts about the business + customer). |

### 5.2 R1's Competitive Differentiators

1. **WhatsApp-native** — built for WhatsApp first (India's #1 channel), not web chat
2. **Industry-specific** — pre-built intents + KB templates per vertical (kirana, salon, pharmacy, restaurant, etc.)
3. **Order acceptance** — R1 can accept orders via natural language → ASSET ordering flow (no competitor does this)
4. **Indic language support** — Hinglish, Tamil-English, code-mixing via Sarvam/Bhashini integration
5. **UPI payment links** — seamless payment via UPI deep links (no web checkout needed)
6. **No-show prediction** — proactive reminders based on ML model (salon/clinic specific)
7. **Multi-tenant** — each business gets its own R1 with its own knowledge base, catalog, policies

---

## 6. Data Model Changes

### 6.1 New Prisma Models

```prisma
model ConversationState {
  id              String   @id @default(cuid())
  conversationId  String  @unique
  tenantId        String
  customerPhone   String
  activeFlow      String?  // "booking" | "order" | "waitlist" | "support" | null
  flowData        String?  // JSON: flow-specific state (selected slot, cart items, etc.)
  cartItemsJson   String?  // JSON: [{listingId, title, quantity, unitPrice, lineTotal}]
  lastIntent      String?  // "faq" | "booking" | "order" | "waitlist" | "status" | "escalation"
  confidenceScore Float?   // last RAG groundedness score
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  @@index([conversationId])
  @@index([tenantId, customerPhone])
}

model AiReminderLog {
  id              String   @id @default(cuid())
  tenantId        String
  appointmentId  String?
  customerPhone   String
  reminderType    String   // "appointment_24h" | "appointment_2h" | "waitlist_slot_open" | "order_confirmation"
  sentAt          DateTime @default(now())
  status          String   @default("sent") // sent | failed | delivered
  messageId       String?  // WhatsApp message ID
  responseAction  String?  // "confirmed" | "rescheduled" | "cancelled" | null

  @@index([tenantId, sentAt])
  @@index([appointmentId])
}

model AiEscalationLog {
  id              String   @id @default(cuid())
  tenantId        String
  conversationId  String
  customerPhone   String
  customerMessage String   // the message that triggered escalation
  aiConfidence    Float    // RAG groundedness score
  ticketId        String?  // FK to SupportTicket
  ownerNotifiedAt DateTime?
  ownerRespondedAt DateTime?
  ownerResponse   String?
  resolvedAt      DateTime?
  status          String   @default("open") // open | owner_notified | owner_responded | resolved
  createdAt       DateTime @default(now())

  @@index([tenantId, status])
  @@index([conversationId])
}
```

### 6.2 Extended Models

- **Conversation** — add `conversationStateId String?` to link to ConversationState
- **AiEmployeeRoleConfig** — add `configJson String?` for per-tenant R1 customization (business-specific FAQs, custom intents, preferred language)
- **Customer** — already has phone, name, LTV, churn risk — no changes needed

---

## 7. Integration Points

### 7.1 WhatsApp Business API (existing)
- **Inbound**: `/api/v1/whatsapp/webhook` → `receiveMessage()` → **R1 Conversation Manager** (new layer between webhook and ragQuery)
- **Outbound**: `sendRichResponse()` (existing) → WhatsApp API → customer

### 7.2 RAG Pipeline (existing)
- `ragQuery()` in `ai.ts` — stays as-is for FAQ answering
- **Enhancement**: pass conversation context (last 5 messages) + customer info (returning customer, last orders)
- **Enhancement**: index AssetListings in the RAG pipeline (product catalog RAG)
- **Enhancement**: when groundedness < 0.6, trigger escalation instead of fallback

### 7.3 ASSET Ordering Flow (Phases 1-5, existing)
- R1 calls `addItemToCart()`, `computeCartTotals()`, `initiateCheckout()` from cart-service + checkout-service
- R1 generates UPI deep links (existing in kirana-ai-tools)
- R1 creates MarketplaceOrder via the existing checkout flow

### 7.4 Salon/Clinic/Coaching Booking (existing)
- R1 calls `salon.check_availability`, `salon.book_appointment` (existing Copilot tools)
- But instead of going through the Copilot planner → executor, R1 calls these directly via the rule engine
- This ensures 100% reliability for booking (no LLM in the critical path)

### 7.5 Copilot Tool-Calling (existing, enhanced)
- For complex queries that need tool-calling (e.g., "what's my most popular product?"), R1 falls back to the Copilot agent loop
- The Copilot's tool executor needs to be fixed to actually execute all 86+ tools (not just generate plans)

### 7.6 Proactive AI (existing)
- R1's scheduled ticks (no-show reminders, waitlist fill) use the existing proactive AI infrastructure
- **Enhancement**: ticks should directly send WhatsApp messages, not just create proposals

### 7.7 Support Ticket System (existing)
- When R1 escalates, it creates a SupportTicket linked to the conversation
- Owner receives WhatsApp notification with the customer's question
- Owner's reply is routed back to the customer via R1

---

## 8. Implementation Phases

### Phase R1.1 — Core Chatbot Enhancement (3-4 weeks)
- Build R1 Conversation Manager (intent detection + routing)
- Add ConversationState model
- Enhance ragQuery with conversation context + customer identification
- Wire conversation state to the WhatsApp webhook handler
- Add product catalog RAG (index AssetListings)
- Add fallback-to-human escalation (create ticket + notify owner)

### Phase R1.2 — Booking Flow (3-4 weeks)
- Build booking rule engine (intent → availability lookup → slot presentation → confirmation → appointment creation)
- Wire to salon/clinic/coaching appointment systems
- Add WhatsApp interactive messages (list of available slots)
- Add reminder scheduling (24h + 2h before)
- Add no-show risk scoring integration

### Phase R1.3 — Order Flow (4-5 weeks)
- Build order rule engine (intent → product lookup → cart building → total computation → confirmation → payment link)
- Wire to ASSET ordering flow (cart-service, checkout-service)
- Add UPI deep link generation
- Add order confirmation message (order number + tracking)
- Handle COD flow (OTP verification via WhatsApp)

### Phase R1.4 — Waitlist + Proactive (2-3 weeks)
- Build waitlist rule engine
- Wire to salon/clinic/coaching waitlist systems
- Auto-fill on cancellation (notify next waitlist person)
- Fix proactive ticks to actually send WhatsApp messages (not just create proposals)

### Phase R1.5 — Admin Dashboard + Metrics (2-3 weeks)
- Add "AI Receptionist" panel to merchant dashboard
  - Show conversation log (today's conversations)
  - Show auto-resolution rate
  - Show escalation queue
  - Show pending proposals
  - Show customer satisfaction (CSAT)
- Add "Pending AI Proposals" panel to owner dashboard
- Add R1 configuration (persona customization, business-specific FAQs, preferred language)
- Add R1 metrics dashboard (resolution rate, avg response time, conversion rate)

### Phase R1.6 — Multilingual + Polish (2-3 weeks)
- Add Hinglish/Hindi support (Sarvam/Bhashini integration)
- Add industry-specific intent templates (per vertical)
- Add customer satisfaction survey (CSAT via WhatsApp reply buttons)
- Add A/B testing for response styles
- Add learning loop integration (learn from approved/rejected proposals)

**Total: ~16-22 weeks for full R1 Receptionist**

---

## 9. Success Metrics

| Metric | MVP Target (3 months) | Mature Target (6 months) | Benchmark |
|---|---|---|---|
| Auto-resolution rate | 50% | 75% | Intercom Fin: 76% |
| Avg response time | < 5s | < 3s | Intercom Fin: < 1s |
| Escalation rate | < 30% | < 15% | Zendesk: 40-60% auto-resolve |
| Booking conversion (query → booking) | 30% | 50% | Industry: 40-60% |
| Order conversion (query → order) | 15% | 25% | WhatsApp commerce: 20-30% |
| No-show reduction (with reminders) | 25% | 40% | Industry: 35% with 24h reminder |
| Customer satisfaction (CSAT) | 4.0/5 | 4.5/5 | Intercom Fin: 4.2/5 |
| Cost per resolution | ₹5 | ₹3 | Intercom Fin: $0.99 |

---

## 10. Edge Cases

| Scenario | Handling |
|---|---|
| Customer sends image/audio | Existing: VLM OCR for images, ASR for audio → text → R1 processes |
| Customer sends "hi" (no intent) | R1: "Hi! I'm [bot name], the AI assistant for [business]. I can help you with: product info, bookings, orders, and more. What can I do for you?" |
| Customer asks about competitor | R1: "I can only help with [business name]'s products and services. Is there something I can help you with?" |
| Customer sends multiple messages quickly | Queue messages, process in order, maintain conversation state |
| 24-hour WhatsApp window expired | Send template message: "Sorry we missed you! Reply to start a new conversation." |
| Business is closed | R1: "We're currently closed. Our hours are [hours]. I can still answer questions or you can leave a message for the owner." |
| Customer wants to talk to human | R1: "I'll connect you with the owner. [Creates escalation + notifies owner]" |
| R1 doesn't understand | R1: "I'm not sure I understood. Could you rephrase? Or type 'menu' to see what I can help with." |
| Customer starts order but doesn't confirm | After 10 min, R1: "Your cart is still active. Reply CONFIRM to place order or CANCEL to clear." After 30 min, clear cart. |
| Double booking (race condition) | Use Prisma transaction + optimistic locking on appointment slots |
| Customer asks for refund via WhatsApp | R1: "I've created a return request. The owner will review it. Ticket #TKT-XXXX." [Creates return request via returns-refunds-service] |
| Owner's WhatsApp number is the same as business number | Route owner messages differently (check if sender = owner phone → owner dashboard mode) |
| Customer speaks Hinglish | R1 detects language → uses Hinglish-capable LLM (Sarvam/Bhashini) → responds in same language |

---

## 11. Per-Vertical Configuration

| Vertical | R1 Specialization | Key Intents | Key Tools |
|---|---|---|---|
| **Kirana** | Product catalog + order acceptance | product_search, place_order, check_stock, price_inquiry | ASSET: addItemToCart, initiateCheckout |
| **Restaurant** | Menu + order + table booking | menu_search, place_order, book_table, special_requests | ASSET: addItemToCart, initiateCheckout |
| **Pharmacy** | Medicine search + Rx upload + order | medicine_search, upload_prescription, place_order, check_availability | ASSET: addItemToCart, initiateCheckout, prescription upload |
| **Salon** | Service menu + appointment booking | book_appointment, check_availability, cancel_appointment, join_waitlist | salon.check_availability, salon.book_appointment, salon.add_to_waitlist |
| **Electronics** | Product catalog + order + warranty | product_search, place_order, check_warranty, service_request | ASSET: addItemToCart, initiateCheckout, ElecServiceRequest |
| **Coaching** | Course info + admission + fee payment | course_info, admit_student, pay_fees, check_schedule | coaching.admit_student, coaching.send_fee_reminder |
| **Real Estate** | Property search + visit booking | property_search, book_visit, inquiry | RealEstateVisit booking |
| **Auto Service** | Service booking + status check | book_service, check_status, get_quote | AutoService booking |
| **Travel** | Itinerary search + booking | search_package, book_package, customize | TravelItinerary booking |
| **Agency** | Service inquiry + quote request | service_info, request_quote | Lead capture |

---

## 12. What Makes R1 "State of the Art"

1. **WhatsApp-native** — built for India's #1 messaging platform, not a web chat widget
2. **Hybrid AI + Rules** — Ada's pattern: deterministic rules for structured flows, LLM for unstructured queries
3. **Order acceptance via chat** — no competitor accepts orders via WhatsApp natural language
4. **Per-vertical intelligence** — pre-built intents, KB templates, and flows for 10 Indian verticals
5. **No-show prediction** — ML-based proactive reminders (salon/clinic specific)
6. **Indic language support** — Hinglish, Tamil-English code-mixing via Sarvam/Bhashini
7. **UPI payment links** — seamless payment without leaving WhatsApp
8. **Conversation memory** — short-term (cart state, booking in progress) + long-term (customer preferences, order history)
9. **Structured escalation** — not just "please contact us" but ticket creation + owner notification + response routing
10. **Learning loop** — learns from every interaction (existing infrastructure) to improve over time

---

## 13. Next Steps (After This Planning Document)

1. **Form implementation prompt** (like the ASSET Ordering Flow phases) — break R1 into implementable phases
2. **Execute Phase R1.1** (Core Chatbot Enhancement) first — this is the foundation
3. **Test on Sharma Kirana** — the user's test tenant — with real WhatsApp messages
4. **Iterate** — measure auto-resolution rate, adjust confidence thresholds, add missing intents

---

**END OF R1 RECEPTIONIST PLANNING DOCUMENT**

> This document is the product manager's blueprint for making R1 a state-of-the-art AI employee. It should be converted into implementation prompts (like the ASSET Ordering Flow phases) and executed incrementally. The key insight is: R1 IS the chatbot, enhanced with tool-calling + rule-based flows. The existing ragQuery pipeline stays for FAQ answering. New rule-based flows handle structured interactions (booking, ordering, waitlist). The Copilot agent loop handles complex queries that need tool-calling. All three paths share conversation context + customer identity.
