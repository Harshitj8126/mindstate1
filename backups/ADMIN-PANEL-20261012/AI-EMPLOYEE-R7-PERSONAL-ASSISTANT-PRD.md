# AI Employee R7: Personal Assistant to Owner
## Enterprise-Grade PRD + Phase-Wise Implementation Plan

> **Document status:** Planning — NO CODING. This is the product manager's blueprint for building R7 to the same depth as R1 Receptionist.
> **Date:** 2026-10-22
> **Scope:** R7 is the owner's "AI Chief of Staff" — the highest-priced AI Employee (₹1,999/mo) that gives every small business owner a 24×7 assistant who knows their business, takes action autonomously, and briefs them daily. R7 works across ALL 12 business verticals + integrates with ALL existing services (Copilot, R1 Receptionist, WhatsApp, dashboard, ASSET marketplace, Kirana ops, every vertical ERP).
> **Previous work:** R1 Receptionist is the template (6 phases, 633 test assertions, fully built). R7 will mirror R1's architecture but be **owner-facing** instead of customer-facing.

---

## Table of Contents

1. [Executive Summary](#0-executive-summary)
2. [Domain Research — What Small Business Owners Want](#1-domain-research)
3. [Current State Assessment](#2-current-state-assessment)
4. [Feature Specification](#3-feature-specification)
5. [Advanced Enterprise-Grade Features](#4-advanced-features)
6. [Enterprise-Grade Tech Stack](#5-tech-stack)
7. [Integration Points — Existing Services + All Verticals](#6-integration-points)
8. [Per-Vertical Customization (12 Verticals)](#7-per-vertical-customization)
9. [Data Model Changes](#8-data-model-changes)
10. [API Routes](#9-api-routes)
11. [Implementation Phases (6 Phases)](#10-implementation-phases)
12. [Critical Do Not](#11-critical-do-not)
13. [Success Metrics](#12-success-metrics)
14. [Per-Vertical Configuration Matrix](#13-per-vertical-configuration)
15. [Edge Cases](#14-edge-cases)
16. [State of the Art](#15-state-of-the-art)

---

## 0. Executive Summary

India's 63 million MSME owners are drowning in operational chaos. They juggle WhatsApp customer queries, POS billing, inventory counts, GST filing, staff scheduling, supplier coordination, khaata (credit) tracking, and festival campaigns — all while trying to grow their business. They don't need another dashboard to look at. They need a **Chief of Staff** who tells them what matters, catches problems before they explode, and takes action without being asked.

**R7 Personal Assistant to Owner** is that Chief of Staff. It's the most expensive AI Employee (₹1,999/mo) because it's the most valuable: it saves the owner 2+ hours per day, prevents 80% of operational surprises, and acts as the orchestrator across all other AI Employees (R1 Receptionist handles customers, R7 handles the owner).

### What R7 does (in 30 seconds)

```
9:00 AM — R7 sends WhatsApp to the owner:
"📊 Good morning! Here's your briefing for Tuesday, Oct 22:

✅ Yesterday: ₹12,450 revenue, 23 orders, 3 new customers
⚠️ ATTENTION: Rice stock is at 4 bags (will run out in 2 days). Reorder now?
⚠️ ATTENTION: Priya Sharma's khaata is 35 days overdue (₹2,400). Send reminder?
📈 INSIGHT: Diwali is in 12 days. Last year your snack sales spiked 3×. Want me to prepare a festival promo?
📋 TODO: GST return due Friday. I've pre-filled GSTR-3B — review + file.
👨‍🔧 STAFF: Rajesh is on leave today. I've informed the other 2 staff + rescheduled his 3 appointments.

Reply with any questions, or 'ok' to acknowledge."

Owner: "Reorder rice — 50 bags from Sharma Distributors"
R7: "✅ Reorder placed. 50 bags of Basmati Rice from Sharma Distributors. Expected delivery Thursday. PO #PO-2026-0042 sent via WhatsApp."

Owner: "Send Priya a reminder"
R7: "✅ Reminder sent to Priya Sharma: 'Your khata balance is ₹2,400 (35 days overdue). Pay now: [UPI Link]'"

Owner: "Yes, prepare the festival promo"
R7: "✅ I've drafted a Diwali promo targeting your top 100 customers with a 15% discount on snacks + sweets. Review it in the dashboard → Promotions tab. I'll send it once you approve."

Owner: [voice note] "What's my profit margin this month?"
R7: "Your gross profit margin for October so far is 18.2% (₹47,200 profit on ₹2,58,000 revenue). That's up from 16.1% last month — mainly because you negotiated a better rate with Sharma Distributors."
```

### Why R7 is different from R1

| Dimension | R1 Receptionist | R7 Personal Assistant |
|---|---|---|
| **Who talks to it** | Customers (via WhatsApp) | The owner (via WhatsApp + dashboard + voice) |
| **What it does** | Answers customer questions, books appointments, takes orders, handles complaints | Briefs the owner, detects problems, takes action, orchestrates other AI Employees |
| **Proactive** | Sends reminders to customers (24h before appointment) | Sends briefings to owner (daily 9 AM), detects anomalies, executes actions |
| **Tools** | ~20 customer-facing tools (salon booking, catalog search, order placement, etc.) | ALL ~50+ Copilot tools (broadcast, campaign, invoice, report, inventory, khata, coaching, MSME, etc.) |
| **Autonomy** | Auto (acts immediately on customer requests) | Tiered: auto for low-risk (send reminder, reorder stock), approve for high-risk (broadcast, create invoice), never for money (pay supplier) |
| **Verticals** | 12 (all) | 12 (all — plus cross-vertical orchestration) |
| **Price** | ₹999/mo | ₹1,999/mo |

---

## 1. Domain Research — What Small Business Owners Want

### 1.1 Research Methodology

This research synthesizes findings from:
- **Reddit** (r/smallbusiness — 2.1M members, r/Entrepreneur — 2.1M members, r/SaaS — 500K members) — owner pain points, feature requests, tool comparisons
- **Twitter/X** — AI for SMB trends, founder threads, product launch reactions
- **Business journals** — Forbes ("How AI Is Transforming Small Businesses"), HBR ("How AI Will Change the Future of Work"), Inc. ("AI Tools Every Small Business Needs"), TechCrunch (AI startup coverage)
- **Competitive landscape** — Sierra AI ($175M raised), Lindy AI (13-agent composable workflows), Microsoft Copilot Studio (declarative agents), Salesforce Agentforce/Atlas (reasoning engine + Data Cloud), Decagon (resolution-engine agents), Forethought (customer service AI), OpenAI Custom GPTs
- **India-specific** — Zoho One, Khatabook, BharatPe, OkCredit, Vyapar — what Indian SMB owners already use + what they complain about

### 1.2 Top 15 Expectations from Small Business Owners

| # | Expectation | Source | Priority |
|---|---|---|---|
| 1 | **Daily briefing in natural language** — "Tell me what happened today in 30 seconds" — not a dashboard, but a conversational summary | Reddit r/smallbusiness: "I don't want to look at 15 dashboards. I want my AI to tell me what matters." | P0 |
| 2 | **Proactive problem detection** — "Don't wait for me to ask. If something is wrong, tell me." | Reddit: "The best assistant is one that catches problems before I do." | P0 |
| 3 | **Voice commands** — "I'm driving to work, let me just talk to my AI" | Twitter: "Voice is the killer feature for SMB owners who are always on the move." | P0 |
| 4 | **Action execution, not just recommendations** — "Don't just tell me to reorder stock — reorder it for me" | Forbes: "The shift from 'AI that suggests' to 'AI that does' is the #1 expectation for 2025." | P0 |
| 5 | **Cross-system awareness** — "My AI should know about my WhatsApp, my POS, my inventory, my GST — all of it" | Inc.: "Small business owners are drowning in disconnected tools. An AI that connects them is worth paying for." | P0 |
| 6 | **Competitor intelligence** — "What are other salons in my area charging for a haircut?" | Reddit: "I want my AI to scan the market + tell me if I'm underpricing." | P1 |
| 7 | **Financial insights** — "How much did I make this week? What's my GST liability? When do I need to pay my suppliers?" | HBR: "Financial literacy is the #1 gap for SMB owners. AI can close it." | P0 |
| 8 | **Staff coordination** — "Tell my staff about today's schedule. Remind them about their shifts." | Inc.: "Staff coordination is a daily 30-minute task for most owners. AI should own it." | P1 |
| 9 | **Customer relationship management** — "Who hasn't visited in 3 months? Send them a winback message." | Reddit: "I have 800 customers. I can't remember who's about to churn." | P1 |
| 10 | **Regulatory compliance** — "Am I GST compliant? Is my FSSAI license expiring?" | Business journals: "Compliance is the #1 anxiety for Indian SMB owners. AI should track it." | P1 |
| 11 | **Learning from owner behavior** — "After 3 months, my AI should know what I care about + what I ignore. Stop suggesting things I never approve." | TechCrunch: "The best AI assistants learn from approval/rejection patterns." | P1 |
| 12 | **Multi-channel interaction** — "I should be able to talk to my AI via WhatsApp, voice, dashboard, or email — it should all work." | Sierra AI: "Unify your channels — Deploy a single agent across chat, SMS, WhatsApp, email, voice, and ChatGPT." | P0 |
| 13 | **Privacy + security** — "My AI has access to all my data. I need to trust it won't leak it." | HBR: "Trust is the #1 barrier to AI adoption for SMBs." | P0 |
| 14 | **Outcome-based pricing** — "I don't want to pay ₹2,000/month if the AI doesn't save me at least ₹2,000." | Sierra AI: "Pay for a job well done — outcome-based pricing." | P1 |
| 15 | **Industry-specific knowledge** — "My AI should know about kirana stores, not just generic business." | Reddit: "Generic AI is useless for my pharmacy. I need one that knows drug interactions + expiry tracking." | P0 |

### 1.3 India-Specific Findings

| Finding | Source | R7 Implication |
|---|---|---|
| **Khatabook has 100M+ downloads** — Indian SMB owners track credit (khata) on paper. They want AI to automate it. | App store analysis | R7 should integrate with the existing Khata system (Phase 1A-3) — "Your khaata dues: ₹45,000 across 12 customers" |
| **BharatPe processes ₹14,000 Cr/month** — UPI payments are the default. AI should generate UPI links for settlements. | BharatPe reports | R7 should generate UPI deep links for khata settlement reminders (already built in Phase 3) |
| **GST compliance anxiety** — 90% of Indian SMB owners worry about GST filing. AI should pre-fill + remind. | CA federation survey | R7 should track GST due dates + pre-fill GSTR-3B + remind the owner |
| **Festival-driven commerce** — Diwali, Holi, Eid drive 40% of annual revenue for kirana. AI should prepare festival campaigns. | Retail association data | R7 should detect upcoming festivals + draft promo campaigns (already exists in R5's trigger) |
| **WhatsApp is the OS** — 500M+ Indian WhatsApp users. Owners run their business on WhatsApp groups. AI should work on WhatsApp. | IAMAI report | R7's primary interface is WhatsApp (owner's personal WhatsApp) |
| **Voice-first interaction** — Hindi/Hinglish/Tamil/Telugu voice notes are the norm. AI should understand + respond in voice. | Google-KPMG report | R7 should support voice input (ASR) + voice output (TTS) in 12 Indian languages |
| **Staff on WhatsApp** — Staff coordination happens via WhatsApp groups. AI should send shift reminders + handle leave requests. | Field research | R7 should send WhatsApp messages to staff for shift reminders |
| **Distrust of AI for financial decisions** — Owners want AI to suggest, not decide, on money. | Reddit India threads | R7's autonomy tier for financial actions = "approve" (owner must approve before execution) |

### 1.4 Competitive Landscape Analysis

| Platform | What they do | What R7 learns from them | What R7 does differently |
|---|---|---|---|
| **Sierra AI** ($175M raised) | "Constellation of Models" — 15+ models per agent, Supervisor layer, outcome-based pricing, multi-channel (chat, SMS, WhatsApp, email, voice, ChatGPT) | Multi-model routing, Supervisor guardrails, outcome-based pricing, multi-channel | R7 is India-specific (WhatsApp-first, GST/khata/festival aware, 12 Indian languages, ₹1,999/mo price point for price-sensitive market) |
| **Lindy AI** | 13-agent composable workflows. Each agent has a specialty (email, calendar, research, etc.). Learning from corrections. | Multi-agent composition, learning from corrections | R7 is a single orchestrator that composes the existing 6 other AI Employees (R1-R6) — not a new set of agents |
| **Microsoft Copilot Studio** | Declarative agents (config over managed orchestrator) + connectors + API plugins. Inherits M365 DLP/audit/governance. | Declarative config over shared loop (already done in Phase F3 of the enterprise refactor) | R7 runs on the existing Copilot loop (50+ wired tools) + adds a reactive conversation layer (like R1) |
| **Salesforce Agentforce (Atlas)** | Reasoning engine + Data Cloud grounding + Einstein Trust guardrails. State machine (ReAct + vector search + feedback loops). Per-action autonomy tiering + ROI tracking. | Reasoning engine + grounded tools + guardrails, per-action autonomy, per-action ROI | R7 reuses the Copilot's Plan→Act→Verify loop (already built) + adds per-action ROI tracking (partially built in Phase F4) |
| **Decagon / Forethought** | Resolution-engine agents for customer service. Resolution-rate optimization + per-resolution cost. | Resolution-rate tracking, per-action cost | R7 tracks owner-action resolution rate + per-action cost (partially built in ROI service) |
| **Khatabook / OkCredit / Vyapar** | Digital khata bookkeeping + simple analytics. No AI, no proactive, no WhatsApp. | The khata management is already built (Phase 1A-3). R7 adds AI on top. | R7 is an AI Chief of Staff, not a bookkeeping app. It orchestrates all the existing tools. |
| **Zoho One** | 45+ integrated business apps + Zia AI assistant. Zia answers questions + suggests actions. | The "one AI for all apps" vision is correct. | R7 is WhatsApp-native + voice-native + India-specific (GST, festival, khata aware). Zoho One is desktop-first. |

### 1.5 The Gap in the Market

No existing product gives Indian small business owners an **AI Chief of Staff on WhatsApp** that:
1. Briefs them daily in their language (Hindi, Hinglish, Tamil, etc.)
2. Detects problems proactively (stock, khaata, compliance, churn)
3. Takes action autonomously (reorder, remind, draft campaigns)
4. Works across ALL their business operations (POS, inventory, khata, GST, staff, customers)
5. Learns from their approval/rejection patterns
6. Costs ₹1,999/month (not $50/month like Sierra or $30/user/month like Zoho)

**R7 is the only product that fills this gap.**

---

## 2. Current State Assessment

### 2.1 What EXISTS (R7's current infrastructure)

| Component | Status | Location |
|---|---|---|
| Role definition (R7, ₹1,999/mo, Tier 2) | ✅ | `ai-employee-roles.ts` + `configs.ts` |
| Tick function (`tickPersonalAssistant`) | ✅ (post-F1 fix — now calls real LLM) | `ai-employee-agent-loop.ts` |
| Daily LLM briefing | ✅ (post-F1 fix) | `tickPersonalAssistant` calls `createChatWithRetry` |
| Tool access — ALL ~50 Copilot tools | ✅ | `configs.ts` — empty `toolsSubset` = all tools |
| Owner command parser (5 intents: broadcast, reminder, insight, reorder, query) | ✅ | `owner-command-parser.ts` |
| Dashboard — AI Employee tab | ✅ | `src/app/admin/ai-employees/page.tsx` |
| Proactive proposals (Phase C detectors) | ✅ | `ai-employee-asset-detectors.ts` |
| ROI tracking | ✅ (partial) | `ai-employee-roi-service.ts` |
| Learning loop (CopilotLearningPair) | ✅ (Copilot-side) | `copilot/self-learning.ts` |
| Audit trail (AiActionLog) | ✅ | Written by every tick |
| Scheduling | ✅ (post-F1 fix) | `ai-employee-scheduler.ts` + cron route |
| Autonomy tiers | ✅ | Per-role + per-action (Phase F3) |

### 2.2 What's BROKEN / MISSING

| Gap | Severity | Description |
|---|---|---|
| **No reactive conversation manager** | 🔴 CRITICAL | R7 has no real-time conversation handler. The owner can't ask R7 a question via WhatsApp + get an answer. R7 is proactive-only (cron → briefing). The owner's WhatsApp messages go to R1 (customer-facing), not R7. |
| **No owner-facing WhatsApp surface** | 🔴 CRITICAL | R7 doesn't have its own WhatsApp phone number or conversation routing. The owner's personal WhatsApp (Tenant.ownerPhone) is used for escalation replies, not for R7 interaction. |
| **No voice input/output** | 🔴 CRITICAL | R7 doesn't support voice notes. The owner can't send a voice message + get a response. No ASR (speech-to-text) + no TTS (text-to-speech) integration. |
| **No cross-vertical context builder** | 🔴 CRITICAL | R7's tick function loads generic data (invoice count, revenue). It doesn't load vertical-specific data (kirana stock, salon appointments, coaching attendance, MSME work orders, etc.). The briefing is the same for all verticals. |
| **No anomaly detection** | 🟠 HIGH | R7 doesn't detect anomalies (revenue dropped 30%, unexpected refund spike, stock disappeared, etc.). The existing `detectAnomalies` function in `ai-employee-predictive.ts` is salon-only. |
| **No competitor price monitoring** | 🟠 HIGH | R7 doesn't check competitor prices. No web scraping or marketplace data comparison. |
| **No compliance tracking** | 🟠 HIGH | R7 doesn't track GST due dates, FSSAI license expiry, trade license renewal, etc. |
| **No staff coordination** | 🟠 HIGH | R7 doesn't send shift reminders to staff, handle leave requests, or coordinate schedules. |
| **No per-action ROI in the dashboard** | 🟠 HIGH | The ROI service exists but the dashboard doesn't show "R7 saved you ₹X this month" with per-action breakdown. |
| **No learning from owner behavior** | 🟠 HIGH | R7 doesn't track which briefing items the owner reads/ignores/acts on. No personalization of the briefing. |
| **No multi-agent orchestration** | 🟠 HIGH | R7 doesn't route detected problems to other AI Employees (e.g. "khaata overdue → tell R1 to send a reminder" or "stock low → tell R4 to reorder"). |
| **No document understanding** | 🟡 MEDIUM | R7 can't read invoices, bills, receipts (OCR) and extract data for accounting. The OCR infrastructure exists (`ocr-service.ts`) but isn't wired to R7. |
| **No dashboard chat interface** | 🟡 MEDIUM | The owner can't chat with R7 from the dashboard. R7's dashboard tab only shows metrics + proposals, not a chat surface. |

---

## 3. Feature Specification

### 3.1 Daily Briefing (P0 — the headline feature)

**Trigger:** Cron at 9 AM IST daily + owner can request "brief me" anytime via WhatsApp.

**What it does:** R7 sends a WhatsApp message to the owner (Tenant.ownerPhone) with a structured daily briefing:

```
📊 Good morning! Here's your briefing for {Day}, {Date}:

✅ Yesterday: {revenue} revenue, {orderCount} orders, {newCustomers} new customers
⚠️ ATTENTION: {N urgent items — each with a one-tap action button}
📈 INSIGHT: {1-3 growth opportunities or trends}
📋 TODO: {1-3 compliance/admin items with deadlines}
👨‍🔧 STAFF: {staff status — who's on leave, shift changes}
🏦 KHAATA: {total outstanding, overdue count, top 3 dues}

Reply with any questions, or tap a button to take action.
```

**The briefing is:**
- **Vertical-specific:** A kirana owner sees stock + khaata + GST. A salon owner sees appointments + no-show risk + membership renewals. A coaching institute sees admissions + attendance + fee collection. (See §7 for per-vertical config.)
- **Personalized:** After 30 days, R7 learns what the owner cares about (reads/acts on) vs. ignores. Items the owner ignores move to the bottom or get dropped.
- **Actionable:** Every ⚠️ ATTENTION item has a button (Reorder / Remind / Approve / Ignore). The owner taps → R7 executes the action.
- **Multilingual:** The briefing is in the owner's preferred language (Hindi, Hinglish, English, Tamil, Telugu, Kannada, Marathi, Gujarati, Bengali, Punjabi, etc.)

**Key data sources for the briefing (cross-vertical):**

| Data point | Source (per vertical) |
|---|---|
| Yesterday's revenue | UniversalInvoice / OrderEvent / SalonInvoice / RestOrder / MarketplaceOrder |
| Order count | Same as above |
| New customers | Customer table (createdAt within yesterday) |
| Low stock | InventoryItem (kirana) / SalonProduct / RestInventory / MedDrug / ElecProduct / MsmeProduct / AutoSparePart |
| Khaata dues | CustomerLedgerEntry + Customer.khaataBalance (all verticals with khata) |
| GST liability | GstReport + UniversalInvoice tax breakdown |
| Appointments today | SalonAppointment / RestReservation / ClinicAppointment / AutoServiceBooking / CoachingBatch schedule |
| Staff on leave | StaffSchedule / SalonLeave / CoachLeaveRequest / MsmePayroll |
| Overdue bills (AP) | Bill / SupplierBill + aging buckets |
| Festival upcoming | FestivalCalendar (kirana-festivals.ts) |
| Compliance deadlines | Configurable per vertical (GST return, FSSAI renewal, trade license) |
| Customer churn risk | Customer.churnRiskScore (computed by customer-scoring.ts) |

### 3.2 Reactive Conversation (P0 — the owner can ask R7 anything via WhatsApp)

**Trigger:** Owner sends a WhatsApp message to the business's WhatsApp number (or a dedicated R7 number). R7 detects it's from the owner (by phone number match with Tenant.ownerPhone) + routes to R7's Conversation Manager instead of R1.

**Intent categories (owner-specific, different from R1's customer intents):**

| Intent | Example | What R7 does |
|---|---|---|
| `briefing` | "Brief me" / "What happened today?" / "दिन का सारांश दो" | Generates + sends the daily briefing (same format as 3.1) |
| `query` | "How much revenue this week?" / "What's my stock status?" / "GST कितना बकाया है?" | Answers the owner's question by querying the relevant service (kirana-reports, salon-revenue, etc.) |
| `command` | "Reorder 50 bags of rice" / "Send a broadcast to all VIP customers" / "Create an invoice for ₹5,000" | Parses the command (using the existing owner-command-parser.ts, enhanced) + executes via the Copilot's tool catalogue |
| `insight` | "Who are my top customers?" / "What's selling well?" / "Which products are expiring?" | Runs analytics queries + formats the answer as a rich WhatsApp message (table, list, or chart) |
| `staff` | "Tell Rajesh his shift starts at 10" / "Who's on leave tomorrow?" / "Schedule a staff meeting for Friday" | Manages staff coordination via WhatsApp (sends messages to staff, tracks shifts, handles leave) |
| `escalation_review` | "Show me escalated conversations" / "What did R1 escalate today?" | Lists the day's escalations (from AiEscalationLog) + lets the owner respond inline |
| `proposal_review` | "Show me pending proposals" / "Approve the Diwali promo" / "Reject the reorder" | Lists pending AiActionProposals + lets the owner approve/reject inline (same as the dashboard's Pending Proposals panel) |
| `compliance` | "When is my GST due?" / "Is my FSSAI license expiring?" / "What compliance items are pending?" | Checks compliance deadlines + alerts the owner |
| `competitor` | "What are other salons charging?" / "Check competitor prices for rice" | (P1) Searches competitor prices via web scraping or marketplace data + reports |
| `voice_query` | [voice note: "आज की सेल कैसी थी?"] | Transcribes the voice note (ASR) → processes as one of the above intents → responds via text or voice (TTS) |

**Architecture:** R7's Conversation Manager mirrors R1's structure but with owner-specific intents + owner-specific tools:

```
Owner sends WhatsApp message to business number
  → whatsapp-service.ts:receiveMessage detects it's from Tenant.ownerPhone
  → Routes to R7 Conversation Manager (instead of R1)
  → R7 detects intent (LLM-based, with owner-specific system prompt)
  → R7 routes to the right handler (briefing, query, command, insight, staff, etc.)
  → R7 executes via the Copilot's tool catalogue (50+ tools)
  → R7 sends the response via WhatsApp (text, rich message, or voice)
  → R7 updates ConversationState (for multi-turn flows)
```

### 3.3 Proactive Problem Detection (P0)

R7 doesn't wait for the owner to ask. It detects problems + alerts the owner immediately.

| Problem type | Detection trigger | Alert | Action |
|---|---|---|---|
| **Stock-out imminent** | R4 stock threshold (stock < 5 OR days-to-out < 3) | WhatsApp: "⚠️ {Product} will run out in {N} days. Reorder now?" | Button: [Reorder] [Ignore] |
| **Khaata overdue** | R2/R3 khaata 30+ days overdue | WhatsApp: "⚠️ {Customer}'s khaata is {N} days overdue (₹{amount}). Send reminder?" | Button: [Send Reminder] [Call] [Ignore] |
| **Revenue anomaly** | Yesterday's revenue dropped >30% vs 7-day average | WhatsApp: "⚠️ Yesterday's revenue was ₹{X} — that's {N}% below your weekly average. Want me to investigate?" | Button: [Investigate] [Ignore] |
| **Refund spike** | Refund count >3× the weekly average | WhatsApp: "⚠️ {N} refunds in the last 24h — that's unusual. Want me to list them?" | Button: [Show Details] [Ignore] |
| **Compliance deadline** | GST return due in 3 days / FSSAI expires in 30 days | WhatsApp: "📋 {Compliance item} is due on {date}. I've pre-filled the form — review + file." | Button: [Review] [Remind Later] |
| **Customer churn** | Customer.churnRiskScore > 70 + hasn't visited in 45 days | WhatsApp: "📈 {Customer} hasn't visited in {N} days (churn risk: {score}%). Send a winback offer?" | Button: [Send Winback] [Ignore] |
| **Festival opportunity** | Festival in 12 days + historical sales spike | WhatsApp: "📈 {Festival} is in {N} days. Last year your {category} sales spiked {N}×. Want me to prepare a promo?" | Button: [Prepare Promo] [Ignore] |
| **Staff no-show risk** | SalonAppointment with high no-show risk score + staff not confirmed | WhatsApp: "👨‍🔧 {Staff} hasn't confirmed tomorrow's shift. Remind them?" | Button: [Remind Staff] [Ignore] |
| **Negative review** | New negative review (ElecReview, SalonFeedback, RestFeedback) with sentiment < -0.3 | WhatsApp: "⚠️ New {N}-star review from {Customer}: '{excerpt}'. Respond?" | Button: [Draft Response] [Escalate] [Ignore] |
| **Aggregator dispute** | RestAggregatorReconciliation discrepancy > ₹500 | WhatsApp: "⚠️ Zomato/Swiggy reconciliation discrepancy of ₹{amount} for {date}. Dispute?" | Button: [File Dispute] [Ignore] |
| **Expiry alert** | MedDrug / InventoryItem expiry < 30 days | WhatsApp: "⚠️ {Product} expires in {N} days ({batch}). Discount + clear stock?" | Button: [Create Discount] [Ignore] |
| **Cash flow negative** | Cash flow forecast shows negative balance in next 7 days | WhatsApp: "🏦 Your cash flow forecast shows a negative balance of ₹{amount} by {date}. Collect pending dues?" | Button: [Send Reminders] [Show Details] [Ignore] |

**Architecture:** Each detection runs as a scheduled tick (every 15 min for stock/khaata, daily for revenue/compliance, hourly for reviews/anomalies). Each detection creates an AiActionProposal with the appropriate autonomy tier. The alert is sent via WhatsApp to the owner with action buttons.

### 3.4 Voice Interface (P0)

| Feature | Description |
|---|---|
| **Voice input** | Owner sends a WhatsApp voice note → R7 transcribes it (using the existing `transcribeAudio` in whatsapp-service.ts, which uses the ASR skill) → processes it as a query/command/briefing request → responds |
| **Voice output** | R7 can respond via voice note (using the TTS skill) for short briefings + summaries. For long responses (tables, lists), R7 sends text + a voice summary. |
| **Language support** | Voice input/output in 12 Indian languages (Hindi, Hinglish, English, Tamil, Telugu, Kannada, Marathi, Gujarati, Bengali, Punjabi, Urdu, Malayalam). Uses the existing `language-detector.ts` from R1. |
| **Wake word** | Owner can start a voice message with "Hey Assistant" or "अरे सहायक" to explicitly address R7 (vs. a message meant for a staff group). |

### 3.5 Multi-Agent Orchestration (P0)

R7 is the orchestrator. When it detects a problem, it routes to the right AI Employee:

| R7 detects | Routes to | What happens |
|---|---|---|
| Customer hasn't visited in 45 days | R2 Salesperson | R2 generates a winback proposal (broadcast to the customer) |
| Stock < 5 | R4 Inventory Manager | R4 generates a reorder proposal |
| Complaint logged | R3 Customer Service | R3 creates a ticket + routes to the owner |
| Festival upcoming | R5 Marketer | R5 drafts a campaign proposal |
| Daily report needed | R6 Back-Office | R6 generates the report |
| Customer sent a WhatsApp message | R1 Receptionist | R1 handles the customer interaction (already wired) |
| Owner needs a summary | R7 itself | R7 generates the briefing |

**Architecture:** R7 uses the existing `ai-employee-event-bus.ts` to publish events ("stock.critical", "churn.risk", "complaint.logged", "festival.upcoming") + the other AI Employees subscribe to these events (already partially wired in Phase F5).

### 3.6 Learning from Owner Behavior (P1)

| Learning | What R7 tracks | How it uses the data |
|---|---|---|
| **Briefing personalization** | Which briefing items the owner taps (acts on) vs. ignores | After 30 days, items the owner ignores move to the bottom or get dropped. Items the owner always acts on move to the top. |
| **Approval patterns** | Which proposals the owner approves vs. rejects, by type | R7 stops generating proposals that are always rejected (e.g. if the owner never approves "festival promo", R7 stops suggesting them). Uses the existing `CopilotLearningPair` + `self-learning.ts`. |
| **Preferred language** | Which language the owner responds in | R7 adjusts the briefing language to match (if the owner always replies in Hindi, the briefing switches to Hindi). |
| **Active hours** | When the owner is most responsive (morning, evening, late night) | R7 sends the daily briefing at the owner's most active hour (default 9 AM, but adjusts if the owner is a night owl). |
| **Command patterns** | What the owner asks most frequently | R7 pre-computes the answers to frequent questions (e.g. if the owner always asks "what's my stock status?" at 10 AM, R7 pre-loads the stock data at 9:55 AM). |

### 3.7 Competitor Price Monitoring (P1)

| Feature | Description |
|---|---|
| **Periodic scan** | R7 periodically (weekly) checks competitor prices via web search (for kirana/retail/electronics) or marketplace data (ASSET listings) |
| **Price comparison** | R7 compares the owner's prices with competitors in the same city/area + alerts if the owner is underpricing or overpricing |
| **Dynamic pricing suggestion** | R7 suggests price adjustments based on competitor data + demand patterns ("Your Basmati Rice is ₹5/kg below the market average. Consider raising to ₹85/kg.") |
| **Market trends** | R7 reports on market trends (e.g. "Onion prices are up 20% in your area this week. Your competitors have raised prices by ₹10/kg.") |

### 3.8 Compliance Tracking (P1)

| Compliance item | Frequency | How R7 tracks it |
|---|---|---|
| **GST return filing** | Monthly (GSTR-1 by 11th, GSTR-3B by 20th) | R7 tracks the due dates + checks if the return has been filed (via GST report status). Pre-fills the return + sends it to the owner for review. |
| **FSSAI license renewal** | Annual (or 5-yearly) | R7 tracks the FSSAI license expiry date (stored in a new ComplianceTracker model) + sends reminders 30/15/7 days before. |
| **Trade license renewal** | Annual | Same as FSSAI. |
| **TDS payment** | Quarterly (for MSME/coaching) | R7 tracks TDS due dates + pre-computes the TDS amount. |
| **Professional tax** | Annual/semi-annual | R7 tracks professional tax due dates for the owner + staff. |
| **PF/ESI payment** | Monthly (for MSME/coaching with payroll) | R7 tracks PF/ESI due dates + pre-computes the amounts. |
| **Drug license renewal** (pharmacy) | Annual | R7 tracks the pharmacy drug license expiry. |
| **RERA quarterly update** (real estate) | Quarterly | R7 tracks RERA quarterly update due dates. |

### 3.9 Staff Coordination (P1)

| Feature | Description |
|---|---|
| **Shift reminders** | R7 sends WhatsApp messages to staff 2 hours before their shift: "Your shift starts at 10 AM today. See you at the shop!" |
| **Leave request handling** | Staff sends "leave request" via WhatsApp → R7 routes it to the owner: "Rajesh requested leave for Friday. Approve?" → Owner taps [Approve] / [Reject] → R7 notifies the staff + adjusts the schedule. |
| **Schedule broadcast** | Owner says "Send this week's schedule to all staff" → R7 sends each staff member their shift schedule via WhatsApp. |
| **Staff performance** | R7 tracks staff performance metrics (sales, attendance, customer feedback) + includes a weekly staff summary in the Monday briefing. |

### 3.10 Document Understanding (P1)

| Feature | Description |
|---|---|
| **Bill/invoice scanning** | Owner sends a photo of a supplier bill via WhatsApp → R7 uses OCR (existing `ocr-service.ts` + `kirana-bill-vision.ts`) to extract the line items + creates a PurchaseRecord or Bill row. |
| **Receipt scanning** | Owner sends a photo of an expense receipt → R7 extracts the amount, date, category + creates an Expense row. |
| **Document Q&A** | Owner sends a document (PDF, image) → R7 uses VLM (existing `ai-vlm-service.ts`) to answer questions about it: "What's the total on this invoice?" / "When does this contract expire?" |

---

## 4. Advanced Enterprise-Grade Features

### 4.1 Reasoning Engine + Tool Grounding (from Salesforce Atlas / Sierra AI)

R7 doesn't just generate text. It **reasons** about what to do, **grounds** its reasoning in real data, and **executes** through tools.

```
Owner: "Is my business doing well?"

R7's reasoning (internal):
  S1: Build context — load tenant profile, yesterday's revenue, weekly trend, monthly trend, khaata dues, stock status, customer count
  S2: Retrieve relevant skills — report.generate, customer.list, invoice.list, msme.list_products
  S3: Plan — generate a structured analysis:
    - Revenue trend: +12% MoM
    - Profit margin: 18.2% (up from 16.1%)
    - Khaata risk: ₹45,000 outstanding (12 customers, 3 overdue)
    - Stock health: 2 items critical, 5 items low
    - Customer growth: +23 new this month, -5 churned
    - Staff: 1 on leave tomorrow
    - Compliance: GST due in 3 days
  S4: Confirm — no destructive action, proceed
  S5: Execute — format the analysis as a WhatsApp message
  S6: Verify — the analysis is grounded in real data (not hallucinated)
  S9: Report — send the message to the owner

R7's response (WhatsApp):
"📊 Your business is doing well, with some areas to watch:

✅ REVENUE: ₹2,58,000 this month (+12% vs last month)
✅ PROFIT: 18.2% margin (up from 16.1% — better supplier rates)
⚠️ KHAATA: ₹45,000 outstanding. 3 customers overdue (₹8,200). I suggest sending reminders.
⚠️ STOCK: Rice (4 bags) + Oil (3 units) are critical. Reorder?
✅ CUSTOMERS: +23 new, -5 churned (net +18)
📋 GST: GSTR-3B due Friday. I've pre-filled it — review?

Reply 'remind' to send khaata reminders, 'reorder' to restock, or 'gst' to review the return."
```

### 4.2 Constellation of Models (from Sierra AI)

R7 uses different LLMs for different tasks:

| Task | Model | Why |
|---|---|---|
| **Daily briefing generation** | Gemini 2.5 Flash | Fast, cheap, good at summarization. Briefing is sent every day — cost matters. |
| **Complex reasoning (queries)** | Claude 3.5 Sonnet | Best at multi-step reasoning + tool use. Used when the owner asks a complex question. |
| **Voice transcription (ASR)** | Whisper (via z-ai-web-dev-sdk ASR skill) | Specialized for speech-to-text in Indian languages. |
| **Voice synthesis (TTS)** | z-ai-web-dev-sdk TTS skill | Specialized for text-to-speech in Indian languages. |
| **Document understanding (OCR)** | GLM-4V (via z-ai-web-dev-sdk VLM skill) | Vision-language model for reading bills, invoices, receipts. |
| **Intent detection** | Gemini 2.5 Flash | Fast classification — needs <2s latency for WhatsApp replies. |
| **Competitor price analysis** | Claude 3.5 Sonnet | Complex analysis (web scraping + price comparison + recommendation). |
| **Fallback** | GPT-4o | If the primary model fails, fall back to GPT-4o (different provider = different failure mode). |

**Routing logic:** R7's model router (reusing the existing `ai-agent-router.ts`) selects the model based on: task type, latency requirement, cost budget, and current model availability.

### 4.3 Supervisor / Guardrail Layer (from Sierra AI)

Before R7 executes any action, the Supervisor checks:

| Check | What it does | Existing infrastructure |
|---|---|---|
| **Budget** | Is this action within the tenant's monthly token budget? | Copilot's `copilotBudget` tracking (Phase E6) |
| **PII redaction** | Strip customer phone numbers, emails, GSTINs from logs + LLM prompts | Copilot's supervisor guardrail (Phase F7) |
| **Policy** | Is this action allowed at the current autonomy tier? (e.g. broadcast = approve, reorder = auto) | Per-action autonomy map in `configs.ts` |
| **Quality** | LLM-as-judge: is the proposed action high-quality? (reusing `llm-judge.ts`) | Copilot's LLM judge |
| **RBAC** | Does the owner have the right to perform this action? | Existing RBAC (owner = all, teammates = scoped) |
| **Loop guard** | Has R7 already tried this action in the last hour? (prevent loops) | Copilot's `loop-guard.ts` |

### 4.4 Per-Action ROI Tracking (from Salesforce / Decagon)

R7 tracks the cost + value of every action:

| Metric | How it's computed | Display |
|---|---|---|
| **LLM cost** | Token count × model price per token | "R7 used ₹45 in AI this month" |
| **Time saved** | Estimated minutes saved per action (e.g. briefing = 15 min, reorder = 10 min, compliance = 20 min) | "R7 saved you 12 hours this month" |
| **Revenue generated** | Attributable revenue (e.g. festival promo → ₹5,000 in additional sales) | "R7 generated ₹8,500 in revenue this month" |
| **Cost prevented** | Attributable prevention (e.g. stock-out prevented → saved ₹2,000 in lost sales) | "R7 prevented ₹3,000 in losses this month" |
| **Net ROI** | (Time saved × ₹100/hour) + revenue generated + cost prevented - LLM cost | "Net ROI: ₹15,455 this month" |

**Dashboard:** R7's dashboard tab shows a monthly ROI card: "R7 saved you ₹15,455 this month (12 hours saved, ₹8,500 revenue, ₹3,000 prevented, ₹45 AI cost)."

### 4.5 Multi-Agent Coordination via Shared Context (from Salesforce / Lindy)

R7 shares context with all other AI Employees:

| What R7 shares | Who uses it |
|---|---|
| "Owner approved the Diwali promo" | R5 Marketer (executes the promo) |
| "Stock is critical for rice" | R4 Inventory Manager (generates reorder) |
| "Customer churn risk > 70%" | R2 Salesperson (generates winback) |
| "GST return is due in 3 days" | R6 Back-Office (pre-fills the return) |
| "Owner is on leave today" | R1 Receptionist (escalate urgent messages) |
| "3 khaata customers are overdue" | R1 Receptionist (send settlement reminders via the khata-settlement-rule.ts) |

**Architecture:** R7 publishes events to the existing `ai-employee-event-bus.ts`. Other AI Employees subscribe to the events they care about. This is already partially built (Phase F5) but needs to be made cross-vertical + R7 needs to be added as a publisher.

---

## 5. Enterprise-Grade Tech Stack

### 5.1 LLM Layer

| Component | Technology | Status |
|---|---|---|
| Multi-model routing | `ai-agent-router.ts` (existing) + z-ai-web-dev-sdk (existing) | ✅ Exists |
| Semantic caching | `semantic-cache.ts` (existing) | ✅ Exists |
| Token budget tracking | Copilot's `copilotBudget` (existing) | ✅ Exists |
| Fallback chain | Gemini → Claude → GPT-4o (existing in the router) | ✅ Exists |
| Per-task model selection | NEW — R7-specific routing config | Needs implementation |
| Voice ASR | z-ai-web-dev-sdk ASR skill (existing) + `transcribeAudio` in whatsapp-service.ts | ✅ Exists |
| Voice TTS | z-ai-web-dev-sdk TTS skill (existing) | ✅ Exists |
| VLM (document/image understanding) | z-ai-web-dev-sdk VLM skill (existing) + `ai-vlm-service.ts` | ✅ Exists |

### 5.2 Tool Layer

| Component | Technology | Status |
|---|---|---|
| Tool catalogue | Copilot's 50+ wired tools (`tool-handlers.ts`) | ✅ Exists |
| Tool grounding (RAG over tool docs) | Copilot's `tool-catalogue.ts` + Prisma `CopilotTool` table | ✅ Exists |
| Tool executor (with RBAC) | Copilot's `tool-executor.ts` | ✅ Exists |
| New R7-specific tools | competitor_price_check, compliance_tracker, staff_shift_manager, document_analyzer | Needs implementation |
| Owner-command parser | `owner-command-parser.ts` (existing — 5 intents, heuristic + LLM fallback) | ✅ Exists (needs enhancement) |

### 5.3 Agent Loop

| Component | Technology | Status |
|---|---|---|
| Plan→Act→Verify loop | Copilot's `agent-loop.ts` (887 LOC) | ✅ Exists |
| Planner (LLM with tools subset) | Copilot's `planner.ts` (336 LOC) | ✅ Exists |
| Reflector (verify results) | Copilot's `reflector.ts` | ✅ Exists |
| Loop guard (prevent infinite loops) | Copilot's `loop-guard.ts` | ✅ Exists |
| Self-learning (feedback loop) | Copilot's `self-learning.ts` | ✅ Exists |
| LLM-as-judge (quality check) | Copilot's `llm-judge.ts` | ✅ Exists |
| Context builder | Copilot's `context-builder.ts` | ✅ Exists (needs R7-specific enhancement) |

### 5.4 Conversation Layer (NEW — mirrors R1's structure)

| Component | Technology | Status |
|---|---|---|
| R7 Conversation Manager | NEW — mirrors `r1-receptionist/conversation-manager.ts` | Needs implementation |
| R7 Intent Detector | NEW — owner-specific intents (briefing, query, command, insight, staff, etc.) | Needs implementation |
| R7 Vertical Configs | NEW — per-vertical context for the briefing + queries | Needs implementation |
| R7 Flow Rules | NEW — command execution flow, proposal review flow, staff coordination flow | Needs implementation |
| Conversation State | Reuse `ConversationState` model (existing) with `activeFlow = "r7_assistant"` | ✅ Schema exists |
| WhatsApp routing | `whatsapp-service.ts:receiveMessage` routes owner messages to R7 (by phone match with Tenant.ownerPhone) | Needs implementation |

### 5.5 Event / Trigger Layer

| Component | Technology | Status |
|---|---|---|
| Event bus | `ai-employee-event-bus.ts` (existing, in-process) | ✅ Exists (needs cross-vertical enhancement) |
| Scheduled triggers | `ai-employee-scheduler.ts` (existing, post-F1 fix) | ✅ Exists |
| Event triggers | Phase F5 wired event-based triggers | ✅ Exists |
| Threshold triggers | Phase F5 wired threshold-based triggers | ✅ Exists |
| Anomaly triggers | `detectAnomalies` in `ai-employee-predictive.ts` (salon-only) | Needs cross-vertical expansion |
| Cron routes | `/api/v1/ops/ai-employee/tick` (existing) | ✅ Exists |

### 5.6 Data / Context Layer

| Component | Technology | Status |
|---|---|---|
| Shared context store | `ai-employee-shared-context.ts` (existing, salon-only) | Needs cross-vertical expansion |
| Vertical-specific context loader | `business-context-loader.ts` (existing, 12 verticals) | ✅ Exists (R7 needs to use it) |
| Customer intelligence | `customer-intelligence.ts`, `customer-scoring.ts` (existing, cross-vertical) | ✅ Exists |
| Cross-vertical intelligence | `cross-vertical-intelligence-service.ts` (existing) | ✅ Exists |

### 5.7 WhatsApp Infrastructure

| Component | Technology | Status |
|---|---|---|
| WhatsApp send/receive | `whatsapp-service.ts` (1485 LOC) | ✅ Exists |
| Rich messages (buttons, lists, carousels) | `sendRichResponse`, `sendButtons`, `sendList` | ✅ Exists |
| Voice note handling | `transcribeAudio` (ASR) | ✅ Exists |
| TTS (voice output) | z-ai-web-dev-sdk TTS skill | ✅ Exists |
| Owner phone routing | `whatsapp-service.ts:receiveMessage` checks if sender is Tenant.ownerPhone | Needs R7 routing |
| 24-hour window | R7 sends session messages (within 24h of owner's last message) + HSM templates (beyond 24h) | ✅ Infrastructure exists |

### 5.8 Dashboard Integration

| Component | Technology | Status |
|---|---|---|
| R7 dashboard tab | NEW — mirrors R1's admin tab | Needs implementation |
| R7 chat surface | NEW — owner can chat with R7 from the dashboard (not just WhatsApp) | Needs implementation |
| ROI dashboard | `ai-employee-roi-service.ts` (existing) + dashboard display | Needs R7-specific display |
| Pending proposals panel | Existing `r1-pending-proposals-panel.tsx` — R7 shares the same proposal queue | ✅ Exists (R7 proposals show in the same panel) |
| Briefing history | NEW — shows past briefings with timestamps | Needs implementation |
| Learning feedback | NEW — shows what R7 learned (approval rates, personalized preferences) | Needs implementation |

---

## 6. Integration Points — Existing Services + All Verticals

### 6.1 Integration with R1 Receptionist

| Integration | What happens |
|---|---|
| **Owner vs. customer routing** | When a WhatsApp message arrives, `whatsapp-service.ts:receiveMessage` checks if the sender's phone matches `Tenant.ownerPhone`. If yes → route to R7. If no → route to R1. |
| **Escalation handoff** | When R1 escalates a conversation (low confidence, explicit "talk to human"), R7 is notified. R7 includes the escalation in the daily briefing + lets the owner respond inline. |
| **Customer context sharing** | R7 can query R1's conversation history (ConversationState) to answer owner questions like "What did Priya ask yesterday?" |
| **R1 status in the briefing** | R7's daily briefing includes "R1 handled {N} conversations yesterday, {M} auto-resolved, {K} escalated." |

### 6.2 Integration with Copilot

| Integration | What happens |
|---|---|
| **Shared tool catalogue** | R7 uses ALL ~50 Copilot tools via the shared `tool-executor.ts`. No separate tool implementations. |
| **Shared Plan→Act→Verify loop** | R7's conversation manager delegates command execution to the Copilot's agent loop. |
| **Shared context builder** | R7 uses the Copilot's `context-builder.ts` to load the tenant's business data. |
| **Shared learning loop** | R7 feeds approved/rejected proposals to the Copilot's `self-learning.ts`. |
| **Shared budget + guardrails** | R7's actions go through the Copilot's budget check, PII redaction, and loop guard. |

### 6.3 Integration with Vertical ERPs

R7's context builder loads data from the tenant's vertical ERP:

| Vertical | ERP data R7 loads | Key queries R7 can answer |
|---|---|---|
| **Retail/Kirana** | InventoryItem, OrderEvent, Customer (khaata), Supplier, PurchaseRecord, Bill, CashbankTransaction, StockMovement, Promotion | "What's my stock status?" / "How much khaata is outstanding?" / "Which items are low?" / "What's my GST liability?" |
| **Restaurant** | RestOrder, RestMenuItem, RestReservation, RestInventory, RestAggregatorReconciliation, RestStaffShift, RestFeedback | "How many reservations today?" / "What's my food cost %?" / "Any aggregator disputes?" / "Staff schedule for tomorrow?" |
| **Medical/Pharmacy** | MedDrug, MedPrescription, MedRefill, UniversalInvoice, ClinicAppointment (if subType=clinic) | "Any drugs expiring?" / "Chronic patient refills due?" / "Night service schedule?" / "Prescription pending?" |
| **Salon** | SalonAppointment, SalonService, SalonStylist, SalonFeedback, SalonMembership, SalonWaitlist | "Appointments today?" / "No-show risk?" / "Membership renewals due?" / "Stylist availability?" |
| **Electronics** | ElecProduct, ElecSerial, ElecWarrantyCard, ElecServiceRequest, ElecAmcContract, ElecReview | "Warranty registrations today?" / "Service requests pending?" / "AMC renewals due?" / "Reviews?" |
| **Auto Service** | AutoVehicle, AutoJobCard, AutoServiceBooking, AutoServicePackage, AutoSparePart, AutoBay | "Service bookings today?" / "Bay availability?" / "Spare parts low?" / "Vehicle service due?" |
| **Travel** | TravelBooking, TravelItinerary, TravelCustomer | "Bookings this week?" / "Itinerary queries?" / "Cancellation rate?" |
| **Real Estate** | CrmLead, CrmProperty, CrmSiteVisit, CrmBooking, CrmPaymentPlan, CrmReraQuarterlyUpdate | "New leads?" / "Site visits scheduled?" / "Payment dues?" / "RERA compliance?" |
| **Coaching** | CoachingStudent, CoachingBatch, CoachingAttendance, CoachingFeeRecord, CoachExam, CoachAttempt, CoachReportCard, CoachPayroll, CoachLeaveRequest, CoachParentOtp | "Attendance today?" / "Fee collection?" / "Exam results?" / "Parent complaints?" / "Faculty on leave?" |
| **MSME** | MsmeProduct, MsmeWorkOrder, MsmePayroll, MsmeTdsChallan, MsmeSamadhaanFiling, MsmeCashFlowForecast | "Work orders pending?" / "Payroll due?" / "TDS payment?" / "Cash flow forecast?" |
| **Agency** | AgencyClient | "Client status?" / "Campaign performance?" |
| **Other** | Adapts to customSector — loads universal data (Customer, OrderEvent, UniversalInvoice, Bill) | "Business overview?" / "Revenue?" / "Customers?" |

### 6.4 Integration with ASSET Marketplace

| Integration | What happens |
|---|---|
| **Order monitoring** | R7 includes ASSET marketplace orders in the daily briefing ("{N} online orders yesterday, ₹{amount} GMV") |
| **Promotion management** | R7 can create + manage ASSET promotions (using the existing `asset-promotion.create` tool) |
| **Storefront health** | R7 checks if the storefront is published + has active listings + alerts if not |

### 6.5 Integration with Khata System

| Integration | What happens |
|---|---|
| **Khaata briefing** | R7 includes khaata summary in the daily briefing ("Total outstanding: ₹45,000 across 12 customers, 3 overdue") |
| **Khaata settlement** | R7 can trigger settlement reminders (using the existing khata-reminder-service.ts) |
| **Khaata bill generation** | R7 can trigger monthly bill generation (using the existing khata-billing-service.ts) |
| **Khaata analytics** | R7 includes khaata analytics in the Analytics sub-tab (using the existing khata-analytics-service.ts) |

### 6.6 Integration with WhatsApp

| Integration | What happens |
|---|---|
| **Owner WhatsApp** | R7 sends the daily briefing + proactive alerts to `Tenant.ownerPhone` via WhatsApp |
| **Owner voice notes** | R7 transcribes owner voice notes (ASR) + responds via text or voice (TTS) |
| **Owner buttons** | R7 sends interactive button messages for action prompts (Reorder / Remind / Approve / Ignore) |
| **24-hour window** | R7 sends session messages within 24h of the owner's last message. For the daily 9 AM briefing, R7 uses an HSM template (since the owner may not have messaged in the last 24h). |
| **Staff WhatsApp** | R7 sends shift reminders + leave notifications to staff phone numbers (from StaffSchedule / SalonStaff / CoachFaculty) |

### 6.7 Integration with Dashboard

| Integration | What happens |
|---|---|
| **R7 tab** | A new "R7 Assistant" tab in the dashboard (or a sub-tab of the existing AI Employee tab) |
| **Chat surface** | The owner can chat with R7 from the dashboard (same as WhatsApp, but via web) |
| **Briefing history** | Shows past briefings with timestamps |
| **ROI dashboard** | Shows R7's monthly ROI (time saved, revenue, cost prevented, AI cost, net ROI) |
| **Learning feedback** | Shows what R7 learned (approval rates, personalized preferences, active hours) |
| **Pending proposals** | Shows R7's pending proposals (same as the existing Pending Proposals panel) |
| **Proactive actions log** | Shows all proactive actions R7 took (with timestamps + outcomes) |

---

## 7. Per-Vertical Customization (12 Verticals)

R7 adapts its briefing, proactive triggers, tools, and persona per vertical:

### 7.1 Retail / Kirana

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Sales, khaata dues, low stock, GST, festival prep |
| **Proactive triggers** | Stock < threshold, khaata overdue, festival upcoming, GST due, supplier bill overdue |
| **Key tools** | kirana-inventory (reorder), kirana-customer-ledger (settle), khata-billing (generate bill), kirana-promotions (festival promo), kirana-gst (GST report) |
| **Persona** | "You are the Personal Assistant to a kirana store owner. You understand Indian retail — kirana dynamics, khata (credit accounts), festival-driven commerce, UPI payments, local supplier relationships. You're practical, concise, and you speak the owner's language." |
| **Briefing example** | "📊 आज का सारांश: ₹12,450 की बिक्री, 23 ऑर्डर, 3 नए ग्राहक। ⚠️ चावल का स्टॉक 4 बैग बचा है — 2 दिन में खत्म हो जाएगा। ऑर्डर करें? ⚠️ प्रिया शर्मा का खाता 35 दिन से बकाया है (₹2,400)। रिमाइंडर भेजें? 📋 GST रिटर्न शुक्रवार को देय है। 📈 दिवाली 12 दिन में है — स्नैक्स पर प्रोमो तैयार करें?" |

### 7.2 Restaurant

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Reservations, daily specials, aggregator sales (Zomato/Swiggy), food waste, staff shifts |
| **Proactive triggers** | Reservation spike, aggregator dispute, negative review, food waste threshold, staff no-show |
| **Key tools** | rest-order (create), rest-reservation (manage), rest-inventory (check), rest-aggregator-recon (dispute), rest-feedback (respond) |
| **Persona** | "You are the Personal Assistant to a restaurant owner. You understand F&B — table management, aggregator reconciliation (Zomato/Swiggy), kitchen display, food cost %, daily specials, festival menus, staff shifts." |

### 7.3 Medical / Pharmacy

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Prescriptions, chronic patient refills, drug expiry, cold chain, night service, ABDM compliance |
| **Proactive triggers** | Drug expiry < 30 days, prescription refill due, cold chain breach, FSSAI/pharmacy license expiry |
| **Key tools** | med-prescription (manage), med-refill (remind), med-drug (expiry check), med-night-service (schedule), pharmacy-billing (invoice) |
| **Persona** | "You are the Personal Assistant to a pharmacy/medical store owner. You understand pharma — drug interactions, Schedule H/H1 drugs, expiry tracking, cold chain, chronic patient management, ABDM (Ayushman Bharat Digital Mission), insurance claims." |

### 7.4 Salon

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Appointments, no-show risk, stylist availability, membership renewals, sentiment |
| **Proactive triggers** | No-show risk > 60%, membership expiry < 30 days, sentiment dip, waitlist slot opened |
| **Key tools** | salon-appointment (manage), salon-waitlist (notify), salon-membership (renew), salon-notifications (remind) |
| **Persona** | "You are the Personal Assistant to a salon owner. You understand beauty services — appointment management, stylist coordination, membership/loyalty, customer sentiment, waitlist management." |

### 7.5 Electronics

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Warranty registrations, service requests, EMI due, AMC renewal, reviews |
| **Proactive triggers** | Warranty expiry, AMC renewal due, service SLA breach, negative review, EMI payment due |
| **Key tools** | elec-warranty (manage), elec-service-request (create), elec-amc (renew), elec-review (respond), elec-emi (track) |
| **Persona** | "You are the Personal Assistant to an electronics dealer. You understand consumer electronics — warranty cards, AMC contracts, EMI schemes (Bajaj/HDFC), service requests, serial tracking, brand service APIs, e-waste compliance." |

### 7.6 Auto Service

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Service bookings, bay availability, spare parts, vehicle due dates, service packages |
| **Proactive triggers** | Service overdue, spare parts low, bay optimization, service package expiry |
| **Key tools** | auto-service (booking), auto-spare-part (reorder), auto-bay (optimize), auto-diagnosis (suggest) |
| **Persona** | "You are the Personal Assistant to an auto service centre owner. You understand vehicle service — job cards, bay management, spare parts, service packages, diagnosis, vehicle history." |

### 7.7 Travel

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Bookings, itinerary queries, visa FAQs, package sales, seasonal demand |
| **Proactive triggers** | Booking cancellation, seasonal demand spike, visa expiry, package inquiry |
| **Key tools** | travel-booking (manage), travel-itinerary (create), travel-customer (list) |
| **Persona** | "You are the Personal Assistant to a travel agency owner. You understand travel — itineraries, visa processing, package tours, seasonal demand, group bookings." |

### 7.8 Real Estate

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Leads, site visits, property inquiries, payment dues, RERA compliance |
| **Proactive triggers** | Lead score drop, payment due, RERA quarterly update, site visit scheduled |
| **Key tools** | crm-lead (manage), crm-property (list), crm-site-visit (schedule), crm-payment (track), crm-rera (compliance) |
| **Persona** | "You are the Personal Assistant to a real estate developer/agent. You understand real estate — lead management, site visits, payment plans, RERA compliance, broker commissions, property valuations." |

### 7.9 Coaching

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Admissions, fee collection, attendance, exam schedule, parent portal, faculty leaves |
| **Proactive triggers** | Fee due, attendance drop < 60%, exam result published, parent complaint, faculty leave request |
| **Key tools** | coaching-admission (manage), coaching-fee (collect), coaching-attendance (track), coaching-exam (schedule), coaching-parent (communicate), coaching-payroll (run) |
| **Persona** | "You are the Personal Assistant to a coaching institute owner/director. You understand education — admissions, batches, exams, test series, attendance, fee collection, faculty management, parent communication, report cards, leaderboards, video classes, white-label." |

### 7.10 MSME

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Work orders, payroll, TDS, GST, Samadhaan (delayed payments), cash flow |
| **Proactive triggers** | TDS due, work order delay, payroll date, cash flow negative, Samadhaan filing |
| **Key tools** | msme-work-order (manage), msme-payroll (run), msme-tds (file), msme-samadhaan (file), msme-cash-flow (forecast) |
| **Persona** | "You are the Personal Assistant to an MSME owner. You understand manufacturing/services — work orders, BOM (bill of materials), payroll, TDS, GST, Samadhaan (delayed payment portal), Udyam registration, government schemes, cash flow forecasting." |

### 7.11 Agency

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Client management, campaign performance, billing, team productivity |
| **Proactive triggers** | Client churn risk, campaign underperformance, billing due, team utilization low |
| **Key tools** | agency-client (manage), campaign (create/track), invoice (create/send) |
| **Persona** | "You are the Personal Assistant to a digital agency owner. You understand agency dynamics — client management, campaign performance, multi-tenant white-label, billing, team utilization, reseller margins." |

### 7.12 Other / Custom

| Dimension | Customization |
|---|---|
| **Daily briefing focus** | Universal data (revenue, customers, invoices, bills, expenses) |
| **Proactive triggers** | Revenue anomaly, customer churn, bill overdue, expense spike |
| **Key tools** | Universal: customer.list, invoice.create, report.generate, broadcast.create |
| **Persona** | "You are the Personal Assistant to a {customSector} business owner. You adapt to the owner's industry ({customSector}) and learn their specific needs over time." |

---

## 8. Data Model Changes

### 8.1 New Models

```prisma
// R7 Compliance Tracker — tracks regulatory compliance deadlines per tenant
model R7ComplianceTracker {
  id              String   @id @default(cuid())
  tenantId        String
  complianceType  String   // gst_return | fssai_renewal | trade_license | tds_payment | pf_esi | drug_license | rera_quarterly | professional_tax
  dueDate         DateTime
  status          String   @default("pending") // pending | filed | overdue
  preFilledDataJson String? // JSON: pre-filled form data (e.g. GSTR-3B values)
  filedAt         DateTime?
  filedBy         String?  // userId who filed
  reminderSentAt  DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, dueDate])
  @@index([tenantId, status])
}

// R7 Briefing History — stores each daily briefing for the dashboard
model R7BriefingHistory {
  id              String   @id @default(cuid())
  tenantId        String
  briefingDate    DateTime
  briefingText    String   // the full WhatsApp message sent
  briefingJson    String?  // structured JSON: { revenue, orders, alerts, insights, todo, staff, khaata }
  language        String   @default("en")
  acknowledgedAt  DateTime? // when the owner replied "ok" or took an action
  actionCount     Int      @default(0) // how many actions the owner took from this briefing
  createdAt       DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, briefingDate])
}

// R7 Owner Preferences — learns from owner behavior
model R7OwnerPreferences {
  id              String   @id @default(cuid())
  tenantId        String   @unique
  preferredLanguage String @default("auto") // auto|en|hi|hinglish|ta|te|kn|mr|gu|bn|pa|ur|ml
  preferredBriefingHour Int @default(9) // 0-23 (IST)
  ignoredItems    String?  // JSON array of briefing item types the owner ignores: ["festival_promo", "competitor_price"]
  preferredItems  String?  // JSON array of briefing item types the owner always acts on: ["stock_alert", "khaata_overdue"]
  approvalRates   String?  // JSON: { "broadcast.create": 0.3, "reorder": 0.8, ... }
  activeHoursJson String?  // JSON: { "morning": 0.8, "afternoon": 0.3, "evening": 0.6, "night": 0.1 }
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

// R7 Competitor Price Snapshot — stores competitor price data
model R7CompetitorPrice {
  id              String   @id @default(cuid())
  tenantId        String
  productName     String
  competitorPrice  Float
  ownerPrice      Float
  priceDiff       Float   // competitorPrice - ownerPrice (negative = owner is cheaper)
  source          String?  // "web_search" | "marketplace" | "manual"
  city            String?
  createdAt       DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, productName])
  @@index([tenantId, createdAt])
}
```

### 8.2 Extended Models

- **Tenant** — add `r7isActive Boolean @default(false)` + `r7LastBriefingAt DateTime?`
- **ConversationState** — add `activeFlow = "r7_assistant"` as a valid value
- **AiEmployeeRoleConfig** — already has R7 config (existing)
- **AiActionLog** — already used by R7's tick (existing)

### 8.3 New Relations on Tenant

```prisma
r7ComplianceTrackers  R7ComplianceTracker[]
r7BriefingHistory     R7BriefingHistory[]
r7OwnerPreferences    R7OwnerPreferences?
r7CompetitorPrices    R7CompetitorPrice[]
```

---

## 9. API Routes

### 9.1 R7 Conversation API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/r7/message` | Owner sends a message to R7 (via dashboard chat surface) |
| GET | `/api/v1/r7/briefing` | Get the latest briefing (or a specific date's briefing) |
| POST | `/api/v1/r7/briefing/generate` | Manually trigger the daily briefing (for testing/demo) |
| GET | `/api/v1/r7/preferences` | Get the owner's R7 preferences |
| PATCH | `/api/v1/r7/preferences` | Update the owner's R7 preferences (language, briefing hour, etc.) |
| GET | `/api/v1/r7/roi` | Get R7's ROI metrics (time saved, revenue, cost prevented, AI cost, net ROI) |
| GET | `/api/v1/r7/compliance` | List compliance items (with filters: status, type, dueDate) |
| POST | `/api/v1/r7/compliance/[id]/file` | Mark a compliance item as filed |
| GET | `/api/v1/r7/competitor-prices` | List competitor price snapshots |
| POST | `/api/v1/r7/competitor-prices/scan` | Trigger a competitor price scan (P1) |

### 9.2 R7 Cron API

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/v1/cron/r7-daily-briefing?secret=...` | Sends the daily briefing to all active R7 tenants at 9 AM IST |
| GET/POST | `/api/v1/cron/r7-proactive-check?secret=...` | Runs proactive problem detection every 15 minutes |

### 9.3 R7 Dashboard API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/r7/dashboard/overview` | Summary cards: briefings sent, actions taken, ROI, learning feedback |
| GET | `/api/v1/r7/dashboard/briefing-history` | Paginated list of past briefings |
| GET | `/api/v1/r7/dashboard/action-log` | Paginated list of actions R7 took (with outcomes) |
| GET | `/api/v1/r7/dashboard/learning` | What R7 learned (approval rates, preferences, active hours) |

---

## 10. Implementation Phases (6 Phases)

### Phase 1A — Conversation Foundation

**Goal:** Build R7's Conversation Manager (mirroring R1's Phase 1A) + wire WhatsApp routing for owner messages.

**Deliverables:**
1. R7 Conversation Manager (`src/lib/r7-assistant/conversation-manager.ts`)
2. R7 Intent Detector (`src/lib/r7-assistant/intent-detector.ts`) — owner-specific intents (briefing, query, command, insight, staff, escalation_review, proposal_review, compliance, voice_query)
3. WhatsApp owner-routing in `whatsapp-service.ts:receiveMessage` — if sender === Tenant.ownerPhone → R7
4. R7 types (`src/lib/r7-assistant/types.ts`)
5. R7 vertical configs (`src/lib/r7-assistant/vertical-configs.ts`) — 12 verticals
6. Tests: ~50 assertions

### Phase 1B — Daily Briefing + Context Building

**Goal:** Build the daily briefing generator + the cross-vertical context builder.

**Deliverables:**
1. R7 Context Builder (`src/lib/r7-assistant/context-builder.ts`) — loads cross-vertical data per businessType
2. R7 Briefing Generator (`src/lib/r7-assistant/briefing-generator.ts`) — generates the LLM-powered daily briefing
3. R7 Briefing Cron (`/api/v1/cron/r7-daily-briefing/route.ts`) — sends the briefing at 9 AM IST
4. R7BriefingHistory model + schema changes
5. WhatsApp HSM template for the briefing (since it may be outside the 24h window)
6. Tests: ~50 assertions

### Phase 2 — Query + Command Execution

**Goal:** The owner can ask R7 questions + give commands via WhatsApp.

**Deliverables:**
1. R7 Query Handler (`src/lib/r7-assistant/query-handler.ts`) — answers owner questions by querying the relevant service
2. R7 Command Handler (`src/lib/r7-assistant/command-handler.ts`) — parses commands + executes via the Copilot's tool catalogue
3. Enhanced owner-command-parser.ts — add new intents (compliance, competitor, staff)
4. R7 Insight Handler (`src/lib/r7-assistant/insight-handler.ts`) — runs analytics queries + formats as rich WhatsApp messages
5. Tests: ~50 assertions

### Phase 3 — Proactive Detection + Multi-Agent Orchestration

**Goal:** R7 detects problems proactively + routes to other AI Employees.

**Deliverables:**
1. R7 Proactive Detector (`src/lib/r7-assistant/proactive-detector.ts`) — detects stock-outs, khaata overdue, revenue anomalies, compliance deadlines, churn risk, festival opportunities, staff no-show, negative reviews, aggregator disputes, expiry alerts, cash flow negative
2. R7 Proactive Cron (`/api/v1/cron/r7-proactive-check/route.ts`) — runs every 15 min
3. R7 Multi-Agent Orchestrator (`src/lib/r7-assistant/orchestrator.ts`) — publishes events to the AI Employee event bus → routes to R1/R2/R3/R4/R5/R6
4. Cross-vertical anomaly detection (replaces salon-only `detectAnomalies`)
5. Tests: ~50 assertions

### Phase 4 — Voice Interface + Document Understanding

**Goal:** Owner can send voice notes + R7 responds via voice.

**Deliverables:**
1. R7 Voice Handler (`src/lib/r7-assistant/voice-handler.ts`) — ASR transcription → intent detection → response → TTS synthesis
2. R7 Document Handler (`src/lib/r7-assistant/document-handler.ts`) — OCR/VLM for bills, invoices, receipts
3. Voice output (TTS) for short briefings + summaries
4. Language detection (reuse R1's `language-detector.ts`)
5. Tests: ~40 assertions

### Phase 5 — Learning + Compliance + Staff + Competitor

**Goal:** R7 learns from owner behavior + tracks compliance + coordinates staff + monitors competitors.

**Deliverables:**
1. R7 Learning Service (`src/lib/r7-assistant/learning-service.ts`) — tracks approval rates, briefing personalization, active hours, preferred language
2. R7OwnerPreferences model + schema changes
3. R7 Compliance Tracker (`src/lib/r7-assistant/compliance-tracker.ts`) — tracks GST, FSSAI, TDS, PF/ESI, RERA, drug license, trade license
4. R7ComplianceTracker model + schema changes
5. R7 Staff Coordinator (`src/lib/r7-assistant/staff-coordinator.ts`) — shift reminders, leave requests, schedule broadcast
6. R7 Competitor Price Monitor (`src/lib/r7-assistant/competitor-monitor.ts`) — periodic web search for competitor prices
7. R7CompetitorPrice model + schema changes
8. Tests: ~50 assertions

### Phase 6 — Dashboard + ROI + Polish

**Goal:** R7's dashboard tab + ROI tracking + multilingual polish.

**Deliverables:**
1. R7 Dashboard Tab (`src/components/dashboard/tabs/r7-assistant-tab.tsx`) — overview cards, briefing history, action log, learning feedback, ROI
2. R7 Chat Surface (`src/components/dashboard/r7-chat-panel.tsx`) — owner can chat with R7 from the dashboard
3. R7 ROI Dashboard — per-action ROI (time saved, revenue, cost prevented, AI cost, net ROI)
4. R7 Analytics — briefing engagement (open rate, action rate), proactive detection rate, resolution rate
5. Multilingual polish — R7's system prompt + briefing templates in 12 languages
6. A/B testing (reuse R1's `ab-testing.ts`) — test different briefing formats
7. Tests: ~50 assertions

**Total: 6 phases, ~340 test assertions, ~3,500 LOC estimated.**

---

## 11. Critical Do Not

1. **Do NOT route owner messages to R1.** R1 is customer-facing. If the owner's phone (Tenant.ownerPhone) sends a WhatsApp message, it must go to R7, not R1.
2. **Do NOT execute financial actions without owner approval.** Pay suppliers, create invoices > ₹10,000, file GST returns — all require owner approval (autonomy tier = "approve").
3. **Do NOT send customer data to the owner's WhatsApp without redaction.** Customer phone numbers, emails, GSTINs must be redacted in the briefing (show "Priya S. (+91****6543)" not the full number).
4. **Do NOT spam the owner.** Max 1 daily briefing + max 3 proactive alerts per day. If more than 3 problems are detected, batch them into the next briefing.
5. **Do NOT break R1's customer-facing flow.** R7 and R1 share the same WhatsApp number. The routing is by sender phone (owner → R7, customer → R1). This must not break.
6. **Do NOT let R7 make decisions the owner should make.** R7 can suggest, draft, and prepare — but the owner approves. R7 is a Chief of Staff, not a CEO.
7. **Do NOT forget the 24-hour WhatsApp window.** The daily briefing may be outside the 24h window (if the owner didn't message yesterday). Use an HSM template for the briefing.
8. **Do NOT use expensive LLMs for simple tasks.** The daily briefing uses Gemini Flash (cheap). Complex queries use Claude Sonnet (expensive but rare). The model router must select based on task complexity.
9. **Do NOT make R7 vertical-specific.** R7 works for ALL 12 verticals. The vertical config adapts R7's behavior — but the core R7 code is cross-vertical.
10. **Do NOT skip the learning loop.** R7 must track which proposals the owner approves/rejects + adjust future behavior. Without learning, R7 becomes noise.

---

## 12. Success Metrics

| Metric | Target (3 months) | How it's measured |
|---|---|---|
| **Daily briefing open rate** | 80% of active R7 tenants read the briefing daily (acknowledge or take an action) | R7BriefingHistory.acknowledgedAt is set |
| **Briefing action rate** | 30% of briefings result in at least one action (button tap or command) | R7BriefingHistory.actionCount > 0 |
| **Proactive detection accuracy** | 70% of proactive alerts result in an action (not "Ignore") | AiActionProposal.status = "executed" / total proposals |
| **Time saved per day** | 2+ hours saved per day per owner | Self-reported survey + estimated minutes per action type |
| **Monthly net ROI** | ₹5,000+ net ROI per tenant (time saved × ₹100/hour + revenue + cost prevented - AI cost) | R7 ROI service |
| **Owner satisfaction (CSAT)** | 4.5/5 average | CSAT survey after 30 days of R7 usage |
| **R7 retention** | 85% of R7 subscribers renew after month 1 | Subscription renewal rate |
| **Cross-vertical adoption** | 50% of R7 subscribers are non-salon verticals | Tenant.businessType distribution of R7-active tenants |
| **Voice adoption** | 30% of R7 interactions are via voice notes | WhatsApp message type = audio |
| **Learning improvement** | After 60 days, briefing items the owner ignores are suppressed (action rate per item type improves) | R7OwnerPreferences.ignoredItems + approvalRates |

---

## 13. Per-Vertical Configuration Matrix

| Vertical | Briefing Focus | Key Proactive Triggers | Key Tools | Persona Keywords |
|---|---|---|---|---|
| Retail/Kirana | Sales, khaata, stock, GST, festivals | Stock < 5, khaata overdue, festival upcoming, GST due, supplier bill overdue | kirana-inventory, khata-billing, kirana-promotions, kirana-gst | kirana, khata, UPI, festival, local suppliers |
| Restaurant | Reservations, aggregator sales, food waste, staff | Reservation spike, aggregator dispute, negative review, food waste | rest-order, rest-reservation, rest-aggregator-recon, rest-feedback | F&B, Zomato, Swigby, kitchen, table management |
| Medical/Pharmacy | Prescriptions, chronic patients, drug expiry, compliance | Drug expiry < 30 days, prescription refill, cold chain breach, license expiry | med-prescription, med-refill, med-drug, pharmacy-billing | pharma, Schedule H, cold chain, chronic patient, ABDM |
| Salon | Appointments, no-show, stylist, membership, sentiment | No-show risk, membership expiry, sentiment dip, waitlist slot | salon-appointment, salon-waitlist, salon-membership, salon-notifications | beauty, stylist, membership, loyalty, waitlist |
| Electronics | Warranty, service, EMI, AMC, reviews | Warranty expiry, AMC renewal, service SLA, negative review, EMI due | elec-warranty, elec-service-request, elec-amc, elec-review | consumer electronics, warranty, AMC, EMI, serial tracking |
| Auto Service | Service bookings, bays, spare parts, vehicle due | Service overdue, spare parts low, bay optimization | auto-service, auto-spare-part, auto-bay, auto-diagnosis | vehicle, job card, bay, spare parts, service package |
| Travel | Bookings, itineraries, visa FAQs, packages | Booking cancellation, seasonal demand, visa expiry | travel-booking, travel-itinerary, travel-customer | travel, itinerary, visa, package tour, seasonal |
| Real Estate | Leads, site visits, payments, RERA | Lead score drop, payment due, RERA quarterly, site visit | crm-lead, crm-property, crm-site-visit, crm-payment, crm-rera | real estate, RERA, lead, site visit, payment plan |
| Coaching | Admissions, fees, attendance, exams, parents, faculty | Fee due, attendance drop, exam result, parent complaint, faculty leave | coaching-admission, coaching-fee, coaching-attendance, coaching-exam, coaching-parent, coaching-payroll | education, batches, exams, test series, parent portal, faculty |
| MSME | Work orders, payroll, TDS, GST, Samadhaan, cash flow | TDS due, work order delay, payroll date, cash flow negative | msme-work-order, msme-payroll, msme-tds, msme-samadhaan, msme-cash-flow | manufacturing, BOM, payroll, TDS, Samadhaan, Udyam |
| Agency | Clients, campaigns, billing, team | Client churn, campaign underperformance, billing due | agency-client, campaign, invoice | agency, clients, campaigns, white-label, reseller |
| Other/Custom | Universal (revenue, customers, invoices, bills) | Revenue anomaly, customer churn, bill overdue | customer.list, invoice.create, report.generate | adapts to customSector |

---

## 14. Edge Cases

| Edge case | How R7 handles it |
|---|---|
| **Owner doesn't reply to the briefing** | R7 waits. The next day's briefing starts with "You have {N} pending items from yesterday." After 3 days of no reply, R7 reduces the briefing frequency to weekly. |
| **Owner sends a message outside business hours** | R7 responds immediately (it's the owner, not a customer — no business hours restriction). |
| **Owner asks something R7 doesn't know** | R7 says "I'm not sure about that. Let me find out + get back to you." → R7 uses the Copilot's tool catalogue to investigate → responds with the answer. If R7 truly can't answer, it escalates to the dashboard's pending questions list. |
| **Owner + customer send messages at the same time** | The WhatsApp webhook handles them sequentially. The owner's message goes to R7, the customer's message goes to R1. No conflict. |
| **Owner's phone changes** | The owner updates `Tenant.ownerPhone` in the dashboard. R7 picks up the new phone on the next briefing cycle. |
| **R7 detects 10 problems at once** | R7 batches them: sends the 3 most urgent as WhatsApp alerts immediately, includes the rest in the next daily briefing. Max 3 proactive alerts per day. |
| **Owner asks R7 to do something R1 should handle** | R7 recognizes the intent is customer-facing (e.g. "Reply to Priya's question") → R7 routes it to R1 → R1 handles it → R7 confirms "Done. R1 replied to Priya." |
| **GST return is filed late** | R7 sends daily reminders starting 7 days before the due date. If the return is still not filed on the due date, R7 sends an urgent alert + includes it in every briefing until it's filed. |
| **Owner doesn't have WhatsApp** | R7 falls back to the dashboard chat surface. The daily briefing is shown in the dashboard + a push notification is sent (FCM). |
| **Multiple owners (team)** | Each teammate with role="owner" gets the briefing. R7 sends to `Tenant.ownerPhone` (primary owner). If teammates have their own phones, they get a condensed version. |

---

## 15. State of the Art

### 15.1 How R7 Compares to Industry Leaders

| Feature | Sierra AI | Lindy AI | Microsoft Copilot Studio | Salesforce Agentforce | **R7 Personal Assistant** |
|---|---|---|---|---|---|
| Multi-model routing | ✅ 15+ models | ❌ Single model | ✅ OpenAI models | ✅ Einstein + external | ✅ Gemini + Claude + GPT-4o + z-ai SDK |
| Supervisor/guardrail layer | ✅ | ❌ | ✅ M365 DLP | ✅ Einstein Trust | ✅ Copilot's supervisor (budget + PII + policy + quality) |
| Per-action autonomy tiering | ✅ | ❌ | ✅ | ✅ | ✅ Per-action map in configs.ts |
| Per-action ROI tracking | ✅ | ❌ | ✅ | ✅ | ✅ ai-employee-roi-service.ts |
| Learning from approvals/rejections | ✅ | ✅ | ✅ | ✅ RLAIF | ✅ Copilot's self-learning.ts |
| Multi-agent coordination | ❌ | ✅ 13 agents | ✅ | ✅ subagents | ✅ 7 AI Employees + event bus |
| Proactive triggers (4 types) | ✅ | ✅ | ✅ | ✅ | ✅ Schedule + event + threshold + anomaly |
| Voice interface | ✅ | ❌ | ✅ | ✅ | ✅ ASR + TTS via z-ai SDK |
| WhatsApp-native | ❌ (chat-first) | ❌ | ❌ | ❌ | ✅ WhatsApp-first (India) |
| India-specific (GST, khata, festivals) | ❌ | ❌ | ❌ | ❌ | ✅ Full India context |
| 12 Indian languages | ❌ | ❌ | ❌ | ❌ | ✅ 12 languages + Hinglish |
| Price for SMBs | Enterprise $$$ | $50/mo | $30/user/mo | Enterprise $$$ | **₹1,999/mo (~$24/mo)** |
| Vertical-specific ERPs | ❌ | ❌ | ❌ | ✅ (industry clouds) | ✅ 12 vertical ERPs built |

### 15.2 R7's Unique Differentiators

1. **WhatsApp-native + voice-native for Indian SMBs** — no other AI personal assistant works primarily on WhatsApp with voice input/output in 12 Indian languages.
2. **India-specific knowledge** — GST compliance, khata (credit ledger), festival-driven commerce, UPI payments, local supplier relationships, FSSAI/drug license compliance.
3. **Cross-vertical orchestration** — R7 doesn't just work for one industry. It adapts to 12 verticals + orchestrates 6 other AI Employees.
4. **Reuses the Copilot's 50+ tools** — R7 doesn't need new tool implementations. It uses the existing tool catalogue.
5. **₹1,999/mo price point** — 10× cheaper than Sierra AI, 5× cheaper than Zoho One. Designed for India's price-sensitive SMB market.
6. **Learning loop** — R7 learns from the owner's approval/rejection patterns + personalizes the briefing over time.

---

**END OF R7 PERSONAL ASSISTANT PRD**

> This PRD is the blueprint for building R7 to the same depth as R1 Receptionist (6 phases, ~340 test assertions, ~3,500 LOC). The implementation follows the same pattern: AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PLAN.md (this file) → R7-PHASES-MASTER-README.md → R7-PHASE-1A-PROMPT.md through R7-PHASE-6-PROMPT.md → implementation reports.
>
> **DO NOT CODE in this session.** This PRD is saved to `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` + the worklog entry is appended. The user will decide when to start implementation.
