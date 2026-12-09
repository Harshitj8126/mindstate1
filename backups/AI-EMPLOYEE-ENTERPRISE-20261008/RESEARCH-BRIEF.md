# AI Employees — Enterprise Grade Research Brief

**Date:** 2026-10-08
**Status:** Research + Audit + Gap Analysis (NO CODING — planning only)
**Purpose:** Deep research on what AI Employees were meant to do (vision), what's actually built (implementation), what industry standards require, and what gaps need to be closed to make the AI Employees enterprise-grade.

---

## Table of Contents

1. [Vision — What AI Employees Were Meant to Do](#1-vision)
2. [Current Implementation — Per-Role Audit (R1-R7)](#2-current-implementation)
3. [Architecture Audit](#3-architecture-audit)
4. [Industry-Standard Research](#4-industry-standard-research)
5. [Gap Analysis — Vision vs. Implementation vs. Industry Standard](#5-gap-analysis)
6. [Recommended Next Actions](#6-recommended-next-actions)

---

## 1. Vision — What AI Employees Were Meant to Do

### 1.1 The 7 Roles

The vision (from `PROJECT_VISION.md` + `docs/training/ai-employee-vision-v1.md` + `docs/ai-employee-research-brief.md`):

| ID | Role Name | ₹/month | Default Tier | Vision Description |
|---|---|---|---|---|
| R1 | Receptionist | 999 | Auto | 24×7 chat coverage, FAQ automation, lead capture, appointment booking, reservation handling, business hours info. No-show risk scoring + waitlist auto-fill. |
| R2 | Salesperson | 999 | Approve | Product recommendations, upsell prompts, lead qualification, cross-sell suggestions, personalised offers. Co-purchase pattern mining + reorder timing prediction. |
| R3 | Customer Service | 999 | Notify | Complaint triage, order status, escalation routing, refund/exchange handling, CSAT survey trigger, follow-up messages. |
| R4 | Inventory Manager | 999 | Auto | Stock alerts, reorder suggestions, expiry tracking, low-stock notifications, fast-mover identification. |
| R5 | Marketer | 1,499 | Approve | Festival calendar campaigns, broadcast copy generation, daily special announcements, audience segmentation, A/B message variations, promo scheduling. |
| R6 | Back-Office Assistant | 1,499 | Notify | Daily reports, reminder dispatch, data entry automation, document management, GST/Voice report prep, staff schedule tracking. |
| R7 | Personal Assistant to Owner | 1,999 | Approve | Daily briefings (LLM-generated), smart insights, owner command parsing, growth recommendations, anomaly alerts, competitor scan. |

**Total if all 7 active: ₹9,992/month.**

### 1.2 The 3 Autonomy Tiers

- **Tier 0 (Auto):** Acts without asking. The AI Employee detects an opportunity/threshold and executes immediately.
- **Tier 1 (Notify):** Acts + notifies the owner. The AI Employee executes and the owner is informed after the fact.
- **Tier 2 (Approve):** Waits for owner approval. The AI Employee drafts a proposal; the owner must approve before execution.

The vision also defines 3 behavior modes (each AI Employee operates in all 3 simultaneously):
- **Automated:** Scheduled / rule-based (cron-triggered ticks)
- **Predictive:** Anticipates future state, acts ahead of time (e.g. cash flow forecast)
- **Responsive:** Reacts to real-time events (e.g. booking cancellation → waitlist fill)

### 1.3 The Proactive Vision

The headline promise: **"They don't wait to be asked; they act."** The AI Employees should:
- Detect opportunities (inquiry spikes, dormant customers, seasonal demand)
- Detect anomalies (sales drop, stock low, churn risk)
- Propose actions (broadcasts, promotions, reminders, reorders, follow-ups)
- Execute autonomously (Tier 0) or with owner approval (Tier 2)

### 1.4 The AI Employee ↔ AI Copilot Relationship (Vision)

The vision never explicitly defined this, but the implicit design is:
- **AI Copilot** = the owner-facing NL command interface ("do X now")
- **AI Employees** = the proactive 24/7 workforce ("we noticed Y, should we do Z?")
- They should share the same tool catalogue, the same context, the same audit trail
- The Copilot should be able to invoke AI Employee ticks ("run R7 now")
- AI Employee proposals should surface in the Copilot's approval workflow

### 1.5 The Monthly Fee + ROI Model

The vision defines 3 pricing constructs:
1. **Per-role monthly fee** (₹999-₹1,999 per role per month) — implemented
2. **Tiered-by-capability** (AI Chatbot ₹999 / AI Assistant ₹1,999 / AI Employee ₹3,999 / AI Workforce ₹7,999) — NOT implemented
3. **Usage-based add-ons** (₹0.50/broadcast msg, ₹2/AI generation, ₹1/campaign enrollment, ₹1/voice query) — tracked but NOT metered to ₹

---

## 2. Current Implementation — Per-Role Audit (R1-R7)

### 2.1 R1 — Receptionist

**Status: ⚠️ Partially implemented (salon-only proactive)**

| Surface | Status | Detail |
|---|---|---|
| Role definition | ✅ | 9-industry `industries` array, Tier 0, ₹999. Per-industry persona additions. |
| Tick function | ✅ `tickReceptionist` | 2 tasks: (1) no-show risk scoring for upcoming 48h appointments, (2) waitlist auto-fill on cancellations. **Salon-only** — queries `db.salonAppointment` + `db.salonWaitlist`. |
| Predictive | ✅ `scoreNoShowRisk` | 4 signals (no-show history, lead time, day-of-week risk, first-visit), 0-100 score. **Salon-only.** |
| Responsive | ✅ `handleBookingCancellation` | Emits waitlist events. **Salon-only.** |
| Prompt overlay | ✅ | Works cross-vertical — chatbot gets role-specific system prompt snippet. |
| Dashboard | ✅ | Card visible with toggle + autonomy dropdown. |

**Gap:** No-show scoring only works for salons. 9 of 10 verticals get 0 appointments processed.

### 2.2 R2 — Salesperson

**Status: ⚠️ Partially implemented (salon-only co-purchase)**

| Surface | Status | Detail |
|---|---|---|
| Role definition | ✅ | 8-industry, Tier 2, ₹999. |
| Tick function | ✅ `tickSalesAssociate` | 2 tasks: (1) co-purchase pattern mining → bundle proposals, (2) reorder timing prediction → reorder-nudge proposals. Co-purchase is **salon-only** (queries `db.salonAppointment.appointmentServices`). Reorder timing is cross-vertical IF `OrderEvent` rows are populated (no automated ingestion). |
| Predictive | ✅ | `mineCoPurchasePatterns` (salon-only), `predictReorderTiming` (cross-vertical but needs OrderEvent data). |
| Responsive | ❌ | No responsive handler for R2. |
| Prompt overlay | ✅ | |

**Gap:** Co-purchase mining only works for salons. No lead-qualification or personalised-offer tick logic.

### 2.3 R3 — Customer Service (registry) vs Accountant (tick) — SPLIT-BRAIN

**Status: 🔴 Critical — wrong job runs**

| Module | Role Name | roleId string |
|---|---|---|
| Role registry (`ai-employee-roles.ts`) | "Customer Service" | `"R3"` |
| Agent loop (`ai-employee-agent-loop.ts`) | `tickAccountant` | `"R3_accountant"` |
| Scheduler | "Accountant" | `"R3_accountant"` |
| Dashboard | inherits from registry → "Customer Service" | `"R3"` |

The user activates "R3 Customer Service" expecting complaint triage + CSAT. What actually runs is **`tickAccountant`** — cash flow forecasting + anomaly detection. The complaint-handling logic lives in R6's `tickCustomerSupport`.

| Tick function | ✅ `tickAccountant` | 2 tasks: cash flow forecast + anomaly detection. **Cross-vertical** (uses `db.universalInvoice` + `db.universalPayment`). |
|---|---|---|
| Predictive | ✅ | `forecastCashFlow` (cross-vertical), `detectAnomalies` (cross-vertical). |
| Responsive | ❌ | No responsive handler for R3 Customer Service. `handleComplaintEscalation` is wired to R6. |

**Gap:** The role registry says "Customer Service" but the tick does Accountant work. The user pays for complaint triage but gets cash flow forecasts.

### 2.4 R4 — Inventory Manager (registry) vs Marketing Manager (tick) — SPLIT-BRAIN

**Status: 🔴 Critical — wrong job runs**

| Module | Role Name | roleId string |
|---|---|---|
| Role registry | "Inventory Manager" | `"R4"` |
| Agent loop | `tickMarketingManager` | `"R4_marketing_manager"` |
| Scheduler | "Marketing Manager" | `"R4_marketing_manager"` |

User activates "R4 Inventory Manager" expecting low-stock alerts + reorder suggestions. What runs is **`tickMarketingManager`** — sentiment dip → campaign pause + customer LTV prediction. Both **salon-only**.

The actual inventory reorder + expiry tracking logic is in R5's `tickOperationsManager`.

**Gap:** The role registry says "Inventory Manager" but the tick does Marketing Manager work.

### 2.5 R5 — Marketer (registry) vs Operations Manager (tick) — SPLIT-BRAIN

**Status: 🔴 Critical — wrong job runs**

| Module | Role Name | roleId string |
|---|---|---|
| Role registry | "Marketer" | `"R5"` |
| Agent loop | `tickOperationsManager` | `"R5_operations_manager"` |
| Scheduler | "Operations Manager" | `"R5_operations_manager"` |

User activates "R5 Marketer" expecting festival campaigns + broadcast copy + A/B testing. What runs is **`tickOperationsManager`** — stock check + demand forecast + expiry-aware reorder + bottleneck detection. All 4 tasks **salon-only**.

**Gap:** The role registry says "Marketer" but the tick does Operations Manager work.

### 2.6 R6 — Back-Office Assistant (registry) vs Customer Support (tick) — SPLIT-BRAIN

**Status: 🔴 Critical — wrong job runs**

| Module | Role Name | roleId string |
|---|---|---|
| Role registry | "Back-Office Assistant" | `"R6"` |
| Agent loop | `tickCustomerSupport` | `"R6_customer_support"` |
| Scheduler | "Customer Support" | `"R6_customer_support"` |

User activates "R6 Back-Office Assistant" expecting daily reports + GST prep + staff scheduling. What runs is **`tickCustomerSupport`** — sentiment trajectory tracking + complaint theme aggregation. Both **salon-only** (via `db.salonFeedback`).

**Gap:** The role registry says "Back-Office Assistant" but the tick does Customer Support work.

### 2.7 R7 — Personal Assistant to Owner

**Status: 🔴 Critical — fake LLM briefing**

| Surface | Status | Detail |
|---|---|---|
| Role definition | ✅ | 9-industry, Tier 2, ₹1,999. |
| Tick function | ✅ `tickPersonalAssistant` | 3 tasks: (1) Phase C detectors (inquiry spikes + win-back), (2) list pending Phase C proposals, (3) "generate daily briefing via LLM" — **BUT THE LLM IS NEVER CALLED**. The code imports `createChatWithRetry` (line 747) but never invokes it. The "briefing" is just `Today: ${count} invoices, ₹${revenue} revenue` (line 761). |
| Owner command parser | ✅ | `owner-command-parser.ts` handles 5 intents (broadcast, reminder, insight, reorder, query). Works cross-vertical. |
| Dashboard | ✅ | |

**Gap:** The ₹1,999/month headline feature (LLM-generated daily briefing) is fake. The most expensive role delivers the least value.

---

## 3. Architecture Audit

### 3.1 Scheduling — BROKEN IN PRODUCTION 🔴

**The AI Employees are NOT scheduled.** The entire "24/7 AI Employees" promise is unimplemented in production.

| Component | What it does | Wired to cron? |
|---|---|---|
| `ai-employee-scheduler.ts` | `runScheduledTicks()` — queries active roles, filters by schedule, calls `runAgentTick()` per role per tenant. | ❌ |
| `scheduler.ts` | `checkScheduledJobs()` — dispatches by jobType (daily_recommendation, broadcast_send, etc.). | ✅ (via Vercel cron every 5 min) |
| `/api/v1/scheduler` route | The Vercel cron target. **Requires authentication** → Vercel cron has no session cookie → **401 → does nothing**. | ✅ but broken |
| `/api/v1/ops/ai-employee/tick` route | Dedicated AI Employee tick route (auth via `AI_EMPLOYEE_CRON_SECRET`). **Not registered in any cron config.** | ❌ |

**roleId dispatch mismatch:** Even if the cron fired, the scheduler compares `role.roleId` from the DB (which is `"R1"`, `"R2"`, etc.) against `ROLE_SCHEDULES` entries (which use `"R1_receptionist"`, `"R2_sales_associate"`, etc.). **The comparison never matches** → zero ticks fire. And `runAgentTick()` switch expects the snake_case form (`"R1_receptionist"`) → even a direct call with `"R1"` hits the `default` case and returns "Unknown role".

### 3.2 AI Employees ↔ AI Copilot — NO SHARED INFRASTRUCTURE

```
grep -rn "ai-employee" src/lib/copilot/ → 0 hits
grep -rn "from '@/lib/copilot'" src/lib/ai-employee-*.ts → 0 hits
```

Two completely parallel AI agent systems sharing only the database:
- **AI Copilot** (`src/lib/copilot/*`): 86 wired tools + 1,548 stubs = 1,634 total. Plan→Act→Verify loop. Per-tenant skill memory. Feature-doc RAG. Self-learning. RBAC. Budget tracking. PII redaction. LLM-as-judge.
- **AI Employees** (`src/lib/ai-employee-*.ts`): 7 tick functions (salon-biased). Predictive models (salon-biased). Responsive handlers. AiActionProposal queue. No tool catalogue. No shared context. No learning loop. No cost tracking.

The only touchpoint: the AI Copilot tab surfaces Phase C proactive proposals (4 types: inquiry_spike_promo, low_stock_substitute_promo, customer_winback, cross_business_copromo) — but NOT the regular tick proposals (bundle_proposal, cashflow_alert, anomaly_flag, reorder, staffing_suggestion, sentiment_checkin, complaint_cluster, etc.).

### 3.3 AiActionProposal Lifecycle — Mostly Works, with One Bug

```
Proactive tick or detector creates row → status: "pending"
  → Tier 0/1: autoExecuteTier0() executes + marks "executed"
  → Tier 2: owner must approve
     → "Approve & Execute" button → executeProposal() → real execution ✅
     → "Approve Only" button → approveProposal() → marks "approved" but DOES NOT execute ❌
     → "Reject" button → rejectProposal() → marks "rejected" ✅
```

**Bug:** The "Approve Only" button marks the proposal as `status="approved"` but no downstream code executes it. The proposal sits approved-but-not-executed forever. The owner must click "Execute Now" as a separate action.

### 3.4 RBAC — Broken on Main Routes

| Route | Auth check | Issue |
|---|---|---|
| `/api/v1/ops/approvals` POST | Any authenticated user | ❌ No role check — teammates can approve/reject/execute any proposal |
| `/api/v1/ops/ai-employee` POST | Any authenticated user | ❌ No role check — teammates can toggle AI Employee roles (charging the tenant's subscription) |
| `/api/v1/ai-employee/proactive/[id]/approve` | `ctx.user.role === "owner"` only | ✅ Owner-only |
| `/api/v1/ai-employee/proactive/[id]/reject` | `ctx.user.role === "owner"` only | ✅ Owner-only |

### 3.5 Salon-Only Bias

**8 of 11 predictive functions are salon-only:**

| Function | DB tables used | Verticals that work |
|---|---|---|
| `scoreNoShowRisk` | `db.salonAppointment` | Salon only |
| `mineCoPurchasePatterns` | `db.salonAppointment.appointmentServices` | Salon only |
| `trackSentimentTrajectory` | `db.salonFeedback` | Salon only |
| `forecastDemand` | `db.salonAppointment` | Salon only |
| `forecastExpiryAwareReorder` | `db.salonStockMovement` + `db.salonProduct` | Salon only |
| `detectBottlenecks` | `db.salonAppointment` | Salon only |
| `aggregateComplaintThemes` | `db.salonFeedback` | Salon only |
| `predictCustomerLTV` | `db.salonCustomer` | Salon only |
| `predictReorderTiming` | `db.orderEvent` | Cross-vertical IF OrderEvent populated |
| `forecastCashFlow` | `db.universalInvoice` + `db.universalPayment` | Cross-vertical ✅ |
| `detectAnomalies` | `db.universalPayment` + `db.universalInvoice` | Cross-vertical ✅ |

Only 3 of 11 work for non-salon verticals. For 9 of 10 verticals, the AI Employees silently process 0 records.

### 3.6 Missing Verticals

`coaching` and `msme` appear in **no** role's `industries` array. `getRolesForIndustry("coaching")` returns `[]`. `getIndustryProactiveConfig("msme")` falls back to retail (wrong data shape).

### 3.7 No Learning Loop

No `self-learning` or `learning` references in any `ai-employee-*` file. AI Employees don't track which proposals are approved vs. rejected, and don't adjust future behavior based on that feedback. The Copilot's `self-learning.ts` is separate and not consumed by AI Employees.

### 3.8 No Cost Tracking

`trackAiUsage()` is NOT called from any `ai-employee-*` file. The only LLM call in the AI Employee stack (`handleCustomerWinBack` in `ai-employee-asset-handlers.ts`) is NOT metered. The vision's ₹2/AI generation usage-based pricing model is not enforced for AI Employees.

---

## 4. Industry-Standard Research

### 4.1 State-of-the-Art AI Agent Architectures (2024-2025)

| Platform | Architecture | Proactive? | Autonomy tiers | Learning loop | Cost tracking |
|---|---|---|---|---|---|
| **Salesforce Agentforce (Atlas)** | Reasoning engine + Data Cloud grounding + Einstein Trust guardrails. State machine (ReAct + vector search + feedback loops). Renamed "Topics" to "subagents" for multi-stage workflows. | ✅ Proactive (scheduled + event-driven) | Per-action-class (auto / notify / approve / escalate) | ✅ RLAIF + approval-rate feedback | ✅ Per-action ROI |
| **Microsoft Copilot Studio** | Declarative agents (config over managed orchestrator) + connectors + API plugins. Inherits M365 DLP/audit/governance. | ✅ Scheduled + event | Per-agent (auto / notify / approve) | ✅ Prompt tuning + feedback | ✅ Per-agent cost |
| **Sierra AI** | "Constellation of Models" — 15+ models per agent, per-task selection, Supervisor layer enforcing guardrails/policy/quality, auto-routing across providers. | ✅ Proactive | Per-action tiered | ✅ Quality scoring + routing | ✅ Per-action cost + value |
| **OpenAI Custom GPTs** | Single-agent + function calling (Skills + MCP). Computer-use fallback. | Reactive (no proactive) | Manual (human invokes) | ✅ Example libraries | ❌ |
| **Lindy AI** | 13-agent composable workflows. Each agent has a specialty. | ✅ Proactive (triggers) | Per-workflow | ✅ Learning from corrections | ❌ |
| **Decagon / Forethought** | Resolution-engine agents for customer service. | ✅ Proactive (ticket triggers) | Auto-resolve / escalate | ✅ Resolution-rate optimization | ✅ Per-resolution cost |

### 4.2 Key Design Patterns

1. **Proactive must be trigger-bounded:** 4 standard trigger types — schedule, event, threshold, anomaly. Unbounded "AI decides to act" is the documented anti-pattern (AutoGPT's failure mode).

2. **Autonomy is tiered per action-class, not per agent:** Salesforce + Sierra + Microsoft all tier autonomy by the TYPE of action (e.g. "send a broadcast" = approve, "log a note" = auto) rather than by the agent's identity. MindStack's model (per-role tier) is correct but should also allow per-action overrides.

3. **ROI must be per-action, shown in rupees per role:** For price-sensitive Indian SMBs, the ROI dashboard is a retention feature. Each AI Employee card should show: "This month: 47 actions, 32 approved, ₹12,000 value delivered, ₹45 LLM cost, net ₹11,955 saved."

4. **Best build order for SMBs:** R1 Receptionist → R7 PA → R5 Ops → R6 Support → R2 Sales → R4 Marketing → R3 Accountant (last — strongest guardrails needed for financial actions).

5. **Supervisor/guardrail layer:** Sierra's "Supervisor" enforces policy + quality + guardrails across all agents. MindStack should add a similar layer before any AI Employee touches money (R3 Accountant) or customer-facing compliance (R6 Support).

6. **Multi-agent coordination:** When you have 7 AI employees, they should share context (what did R1 detect that R5 should act on?). The industry standard is a shared context store + event bus. MindStack has `ai-employee-shared-context.ts` but it's salon-only.

7. **Learning from approved/rejected proposals:** The industry standard is to track approval rate per action type + feed rejected proposals back as "avoid this" examples. MindStack's Copilot has this (`self-learning.ts`) but AI Employees don't use it.

### 4.3 The Winning Architecture

The industry converged on: **Reasoning Engine + Grounded Tools + Guardrails + Supervisor**

This maps cleanly onto MindStack's existing Copilot infrastructure:
- **Reasoning Engine** = the Copilot's Plan→Act→Verify loop (`agent-loop.ts`)
- **Grounded Tools** = the Copilot's tool catalogue (`tool-catalogue.ts` — 86 wired tools)
- **Guardrails** = the Copilot's loop guard + RBAC + budget + PII redaction
- **Supervisor** = the approval workflow (AiActionProposal → owner approve → execute)

**The key insight:** AI Employees should be refactored into **declarative configs over the shared Copilot loop** — each role = a subset of tools + a persona + an autonomy policy + a set of triggers. Instead of 7 bespoke tick functions (salon-biased, broken scheduler), each AI Employee becomes a config that says "use these tools, with this persona, at this autonomy tier, triggered by these events."

---

## 5. Gap Analysis — Vision vs. Implementation vs. Industry Standard

### 5.1 Critical Gaps (block the vision entirely)

| # | Gap | Severity | Description |
|---|---|---|---|
| C1 | **No cron triggers AI Employee ticks** | 🔴 | `vercel.json` only schedules `/api/v1/scheduler` (requires auth → 401 → does nothing). The AI Employee tick route is unreachable from any automated trigger. The "24/7" promise is broken. |
| C2 | **roleId dispatch mismatch** | 🔴 | DB stores `"R1"`, scheduler + agent loop expect `"R1_receptionist"`. The comparison never matches → zero ticks fire → even if a cron existed, nothing would run. |
| C3 | **Role registry vs. tick function naming mismatch (R2-R6)** | 🔴 | User activates "R3 Customer Service" but `tickAccountant` runs (cash flow, not complaints). User activates "R4 Inventory Manager" but `tickMarketingManager` runs (sentiment, not stock). 4 of 6 ticks do the WRONG JOB. |
| C4 | **R7 PA daily briefing doesn't call LLM** | 🔴 | `tickPersonalAssistant` imports `createChatWithRetry` but never calls it. The "briefing" is `Today: 0 invoices, ₹0 revenue`. The ₹1,999/mo headline feature is fake. |
| C5 | **8 of 11 predictive functions are salon-only** | 🔴 | `scoreNoShowRisk`, `mineCoPurchasePatterns`, `trackSentimentTrajectory`, `forecastDemand`, `forecastExpiryAwareReorder`, `detectBottlenecks`, `aggregateComplaintThemes`, `predictCustomerLTV` — all use `db.salon*`. For 9 of 10 verticals, these return empty arrays. |
| C6 | **AI Employees don't share the Copilot's tool catalogue** | 🔴 | 86 wired tools in the Copilot. AI Employees call `db.*` directly. No shared capability graph. No shared agent loop. The two systems are parallel + disconnected. |
| C7 | **"Approve Only" button doesn't execute** | 🟠 | The Approvals tab's "Approve Only" button marks the proposal as `status="approved"` but no downstream code executes it. The proposal sits approved-but-not-executed forever. |
| C8 | **No RBAC on main approvals + role-toggle routes** | 🟠 | Teammates can approve/reject/execute any proposal + toggle AI Employee roles (charging the tenant's subscription). Only the Phase C proactive routes enforce owner-only. |
| C9 | **No learning loop for AI Employees** | 🟠 | AI Employees don't track which proposals are approved vs. rejected. No feedback loop. The Copilot's self-learning.ts is separate. |

### 5.2 Significant Gaps (degrade quality)

| # | Gap | Severity | Description |
|---|---|---|---|
| S1 | **`coaching` and `msme` not in any role's `industries` array** | 🟠 | `getRolesForIndustry("coaching")` returns `[]`. 2 of 10 verticals are invisible to AI Employees. |
| S2 | **No cost tracking per AI Employee** | 🟠 | `trackAiUsage()` is NOT called from any `ai-employee-*` file. The ₹2/AI generation pricing model is not enforced. |
| S3 | **No per-role ROI dashboard** | 🟠 | The vision says each AI Employee should show "₹X value delivered this month". The dashboard shows "Actions Today" count but not rupee value or cost. |
| S4 | **`config` JSON field on AiEmployeeRoleConfig never used** | 🟡 | The vision's "per-role settings (overbooking ceiling, discount ceiling)" are not implemented. |
| S5 | **`AiActionLog` is written but never read** | 🟡 | `sharedContext.getRecentActions` is defined but never called from any UI or API. The audit trail is invisible. |
| S6 | **R7 missing from `ROLE_SCHEDULES`** | 🟡 | Even if the dispatch bug were fixed, R7 has no schedule entry → would never be cron-triggered. |
| S7 | **No tests for tick functions / predictive / responsive** | 🟡 | Zero tests for the 6 tick functions, 11 predictive functions, or 5 responsive handlers. Only Phase C has tests. |
| S8 | **3 parallel proactive-AI implementations** | 🟡 | (1) `ai-employee-agent-loop.ts` (per-role, salon-biased, broken scheduler). (2) `industry-proactive.ts` (per-industry, cross-vertical, also no cron). (3) `proactive-ai.ts` (recommendations, insights, content gen). None are unified. |
| S9 | **Event bus is in-process, not Redis pub/sub** | 🟡 | The vision says "Redis pub/sub" but the AI Employee event bus uses a local in-process emitter. |

### 5.3 Industry-Standard Gaps (what competitors do that MindStack doesn't)

| # | Gap | Industry Standard | MindStack |
|---|---|---|---|
| I1 | **Reasoning engine + grounded tools** | Salesforce Atlas, Sierra — reasoning engine + tool grounding + guardrails | AI Employees call `db.*` directly, no tool catalogue, no reasoning loop |
| I2 | **Per-action autonomy tiering** | Salesforce, Sierra — tier by action CLASS (broadcast=approve, note=auto) | MindStack tiers by ROLE only (all R1 actions are auto, all R5 are approve) |
| I3 | **Supervisor/guardrail layer** | Sierra — Supervisor enforces policy + quality across all agents | No supervisor layer — AI Employees act independently with no cross-role coordination |
| I4 | **Per-action ROI tracking** | Salesforce, Decagon — track cost + value per action, show net rupee ROI per role | "Actions Today" count only — no cost, no value, no rupee ROI |
| I5 | **Learning from approved/rejected proposals** | Sierra, Decagon — feed rejected proposals back as "avoid this" examples | No learning loop for AI Employees (Copilot has one but it's separate) |
| I6 | **Proactive triggers bounded to 4 types** | Industry standard: schedule, event, threshold, anomaly | MindStack has all 4 trigger types in theory, but none fire in production (broken scheduler) |
| I7 | **Multi-agent coordination via shared context** | Salesforce, Lindy — agents share what they detected + proposed | `ai-employee-shared-context.ts` exists but is salon-only + not surfaced |
| I8 | **Declarative agent configs over shared loop** | Microsoft Copilot Studio, Salesforce — agents = config (tools + persona + triggers + autonomy) over a shared orchestrator | Each AI Employee has a bespoke tick function with hardcoded logic — no shared loop |

---

## 6. Recommended Next Actions

### Priority 1 — Fix the structural bugs (without these, nothing works)

1. **Fix the roleId dispatch mismatch (C2)** — either rename `ROLE_SCHEDULES` to use `"R1"`-`"R7"` and update `runAgentTick` switch to match, OR change `activateRole` to store `"R1_receptionist"` style in the DB. This is the #1 blocker — without it, zero ticks fire.

2. **Add a cron trigger for AI Employee ticks (C1)** — either add a Vercel cron entry for `/api/v1/ops/ai-employee/tick` (with a non-auth secret), OR have `/api/v1/scheduler` (which IS in the cron) call `runScheduledTicks()` directly. Without a cron trigger, the "24/7" promise is broken.

3. **Reconcile the two role naming conventions (C3)** — pick one. Either align the agent loop + scheduler + predictive + responsive to the 7-role registry names (Salesperson, Customer Service, Inventory Manager, Marketer, Back-Office Assistant, Personal Assistant), or align the registry to the 6-role vision-v1 names (Sales Associate, Accountant, Marketing Manager, Operations Manager, Customer Support). The split-brain is the #1 cause of "wrong job runs".

4. **Make `tickPersonalAssistant` actually call the LLM (C4)** — the import exists but the call doesn't. R7 is the most expensive role and its headline feature is fake.

5. **Fix "Approve Only" to execute the proposal (C7)** — or remove the button. The vision says "approve → execute"; the implementation says "approve → nothing".

6. **Add RBAC to the main approvals + role-toggle routes (C8)** — `if (ctx.user.role !== "owner") return 403` on `/api/v1/ops/approvals` POST and `/api/v1/ops/ai-employee` POST.

### Priority 2 — Make AI Employees cross-vertical

7. **Replace `db.salon*` queries with vertical-aware dispatchers (C5)** — create `getUpcomingBookings(tenantId)` that returns the right table per businessType (RestReservation for restaurants, CrmSiteVisit for real estate, ClinicAppointment for clinics, SalonAppointment for salons, AutoServiceBooking for auto, etc.). Same for `getStockLevels`, `getCustomerFeedback`, `getCustomerLTV`.

8. **Add `coaching` and `msme` to every role's `industries` array (S1)** — create `INDUSTRY_CONFIGS.coaching` and `INDUSTRY_CONFIGS.msme` in `industry-proactive.ts`.

9. **Unify the 3 parallel proactive-AI implementations (S8)** — make `industry-proactive.ts` runners call through the same AiActionProposal lifecycle as `ai-employee-agent-loop.ts` ticks. One proposal queue, one approval workflow, one audit log.

### Priority 3 — Make AI Employees enterprise-grade (industry-standard gaps)

10. **Refactor AI Employees into declarative configs over the shared Copilot loop (I1, I8)** — each role = a config that says "use these tools (from the Copilot's 86-tool catalogue), with this persona, at this autonomy tier, triggered by these events." This is the single biggest architecture win — it eliminates the salon-only bias (the Copilot tools are cross-vertical), eliminates the bespoke tick functions, and unifies the two parallel AI agent systems.

11. **Add per-action ROI tracking + dashboard (I4, S3)** — track cost (LLM tokens) + value (time saved, revenue generated) per action, show net rupee ROI per role in the dashboard. This is a retention feature for price-sensitive SMBs.

12. **Add a learning loop for AI Employees (I5, C9)** — track which proposals are approved vs. rejected per role, feed rejected proposals back as "avoid this" examples (reuse the Copilot's `self-learning.ts` pattern).

13. **Add a Supervisor/guardrail layer (I3)** — before any AI Employee touches money (R3 Accountant) or customer-facing compliance (R6 Support), add a policy + quality check layer (reuse the Copilot's RBAC + budget + PII redaction).

14. **Add per-action autonomy tiering (I2)** — allow the owner to set autonomy per action class within a role (e.g. "R1 can auto-send reminders but broadcasts need approval"). Currently it's all-or-nothing per role.

15. **Add proactive trigger types as first-class (I6)** — schedule, event, threshold, anomaly. Each trigger should be configurable per role per vertical with default thresholds.

### Priority 4 — Tests + polish

16. **Add tests for the 6 tick functions + 11 predictive functions + 5 responsive handlers (S7)** — currently 0% test coverage on the core AI Employee runtime.

17. **Surface `AiActionLog` in the dashboard (S5)** — the audit trail is written but invisible. Show it in the "AI Activity Log" card.

18. **Add R7 to `ROLE_SCHEDULES` (S6)** — even after the dispatch bug fix, R7 needs a schedule entry.

19. **Use the `config` JSON field on `AiEmployeeRoleConfig` (S4)** — implement per-role settings (overbooking ceiling, discount ceiling, etc.).

20. **Upgrade the event bus to Redis pub/sub (S9)** — for multi-process / multi-instance deployments.

---

## Appendix A — The Winning Architecture (from industry research)

```
┌─────────────────────────────────────────────────────────────────────┐
│ AI Employee Config (per role)                                       │
│   { tools: ["broadcast.create", "customer.list", ...],              │
│     persona: "You are the Marketing Manager...",                    │
│     autonomy: { "broadcast.create": "approve", "customer.list": "auto" }, │
│     triggers: [                                                    │
│       { type: "schedule", cron: "0 10 * * *" },                     │
│       { type: "threshold", metric: "stock.level", op: "<", value: 5 }, │
│       { type: "event", name: "booking.cancelled" },                  │
│       { type: "anomaly", metric: "daily.revenue", window: 7 },       │
│     ] }                                                             │
└────────────────────────────────┬────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Shared Copilot Plan→Act→Verify Loop (agent-loop.ts)                 │
│   S1: buildCopilotSystemContext (tenant profile + RAG + skill mem)  │
│   S3: Planner (LLM with tools subset) → plan                         │
│   S4: Confirmation (if destructive) → AiActionProposal               │
│   S5: Execute (via tool-executor with RBAC)                         │
│   S6: Verify (reflection)                                           │
│   S9: Report (finish) + update skill memory                         │
└─────────────────────────────────────────────────────────────────────┘
```

Each AI Employee becomes a **declarative config** over the shared loop — not a bespoke function. The Copilot's 86 wired tools become the AI Employees' tools. The Copilot's RBAC, budget tracking, PII redaction, and self-learning apply to AI Employees automatically.

This is the single biggest architecture change needed to make the AI Employees enterprise-grade.

---

## Appendix B — Per-Role Value Gap Summary

| Role | Fee | What's promised | What's delivered | Value gap |
|---|---|---|---|---|
| R1 Receptionist | ₹999 | 24×7 chat + no-show scoring + waitlist across 9 industries | Prompt overlay (works) + tick (salon-only, never auto-runs) | High — only salon sees proactive value |
| R2 Salesperson | ₹999 | Cross-sell + upsell + bundles + reorder nudges | Prompt overlay + tick (salon-only co-purchase; cross-vertical reorder IF OrderEvent populated; never auto-runs) | High |
| R3 Customer Service | ₹999 | Complaint triage + escalation + CSAT | Prompt overlay + tick that does **Accountant** work (cash flow + anomalies) — **wrong job** | Critical |
| R4 Inventory Manager | ₹999 | Low-stock alerts + reorder + expiry + fast-mover | Prompt overlay + tick that does **Marketing Manager** work (sentiment + LTV) — **wrong job** | Critical |
| R5 Marketer | ₹1,499 | Festival campaigns + broadcast copy + A/B + promo scheduling | Prompt overlay + tick that does **Operations Manager** work (stock + demand + reorder + bottleneck) — **wrong job** | Critical |
| R6 Back-Office Assistant | ₹1,499 | Daily reports + GST prep + staff scheduling | Prompt overlay + tick that does **Customer Support** work (sentiment + complaints) — **wrong job** | Critical |
| R7 Personal Assistant | ₹1,999 | LLM daily briefings + insights + growth recs + competitor scan | Tick that counts invoices + sends push. **LLM never called** for briefing. | Critical — most expensive, least value |
