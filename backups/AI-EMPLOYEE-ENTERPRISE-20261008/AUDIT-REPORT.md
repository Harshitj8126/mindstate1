# AI Employees — Technical Audit Report

**Source:** agent-c302cd4b (read-only code audit, 2026-10-08)
**Scope:** Full audit of the AI Employee implementation at `/home/z/my-project` vs. the vision docs + industry standards.
**Method:** Read every `ai-employee-*.ts` file, `industry-proactive.ts`, `proactive-ai.ts`, the Prisma schema, the API routes, the dashboard UI, and the scheduler. No files were modified.

---

## 1. Vision Sources

| Doc | Location | Status |
|---|---|---|
| `PROJECT_VISION.md` | `/home/z/my-project/PROJECT_VISION.md` (100 lines) | Brief 4-bullet "AI Employee Vision" section, no role detail |
| `ai-employee-vision-v1.md` | `/home/z/my-project/docs/training/ai-employee-vision-v1.md` (51 lines) | Original user-supplied vision — **6 roles, not 7** |
| `ai-employee-5-phase-plan.md` | `/home/z/my-project/docs/training/ai-employee-5-phase-plan.md` (89 lines) | Gap analysis + 5-phase plan, "vision has no Owner PA" |
| `ai-employee-vision-and-action-plan.md` | `/home/z/my-project/docs/training/ai-employee-vision-and-action-plan.md` (194 lines) | Action plan + 7-role audit table |
| `ai-employee-research-brief.md` | `/home/z/my-project/docs/ai-employee-research-brief.md` (342 lines) | Industry research brief |
| `docs/AI-EMPLOYEE-VISION.md` | Referenced in worklog Task 44 | **MISSING** — file does not exist on disk |

## 2. The 7 Roles — Implementation Status

### Role Registry (`ai-employee-roles.ts:59-498`)

| ID | Name (registry) | ₹/month | Default Tier | Industries | Tick function name (agent loop) | Tick does | Match? |
|---|---|---|---|---|---|---|---|
| R1 | Receptionist | 999 | 0 (Auto) | 9 of 10 | `tickReceptionist` (`"R1_receptionist"`) | No-show scoring + waitlist fill | ✅ Match |
| R2 | Salesperson | 999 | 2 (Approve) | 8 of 10 | `tickSalesAssociate` (`"R2_sales_associate"`) | Co-purchase mining + reorder timing | ⚠️ Name mismatch (Salesperson vs Sales Associate) |
| R3 | Customer Service | 999 | 1 (Notify) | 8 of 10 | `tickAccountant` (`"R3_accountant"`) | Cash flow + anomalies | 🔴 **Wrong job** (Customer Service vs Accountant) |
| R4 | Inventory Manager | 999 | 0 (Auto) | 6 of 10 | `tickMarketingManager` (`"R4_marketing_manager"`) | Sentiment + LTV | 🔴 **Wrong job** (Inventory vs Marketing) |
| R5 | Marketer | 1,499 | 2 (Approve) | 8 of 10 | `tickOperationsManager` (`"R5_operations_manager"`) | Stock + demand + reorder + bottleneck | 🔴 **Wrong job** (Marketer vs Operations) |
| R6 | Back-Office Assistant | 1,499 | 1 (Notify) | 7 of 10 | `tickCustomerSupport` (`"R6_customer_support"`) | Sentiment trajectory + complaint themes | 🔴 **Wrong job** (Back-Office vs Customer Support) |
| R7 | Personal Assistant | 1,999 | 2 (Approve) | 9 of 10 | `tickPersonalAssistant` (`"R7_personal_assistant"`) | Phase C detectors + invoice count (no LLM) | ⚠️ Match but **fake LLM briefing** |

**Critical finding:** 4 of 6 tick functions do the WRONG JOB. The role registry (what the user sees + activates + pays for) uses one naming convention; the agent loop + scheduler + predictive + responsive use a completely different convention. Only R1 and R7 match across both.

### Industry Coverage Gap

`coaching` and `msme` appear in **no** role's `industries` array. `getRolesForIndustry("coaching")` returns `[]`.

### The 3 Autonomy Tiers — Schema vs. UI Mismatch

- Schema comment (`prisma/schema.prisma:6243-6245`): `0 = autonomous, 1 = notify_only, 2 = approval_gated, 3 = never (disabled)`
- Dashboard UI (`approvals-tab.tsx:52-57`): Tier 3 labeled as **"Must Act"** not "Never"
- Vision (`ai-employee-vision-v1.md`): 4-tier matrix: Autonomous / Notify-Only / Approval-Gated / **Never**
- All three disagree on what tier 3 means.

## 3. Architecture Audit

### 3.1 Scheduling — BROKEN

**Zero AI Employee ticks have ever fired in production.**

Root causes:
1. `vercel.json` only schedules `/api/v1/scheduler` (requires auth → Vercel cron has no session → 401 → does nothing)
2. The dedicated AI Employee tick route `/api/v1/ops/ai-employee/tick` is **not registered in any cron config**
3. Even if a cron fired, `ROLE_SCHEDULES` uses `"R1_receptionist"` style roleIds but the DB stores `"R1"` style → `find(s => s.roleId === role.roleId)` never matches
4. `runAgentTick()` switch expects `"R1_receptionist"` form → a direct call with `"R1"` hits `default` and returns "Unknown role"
5. R7 is **missing from `ROLE_SCHEDULES` entirely** → even after fixing the dispatch bug, R7 would never be scheduled

### 3.2 AI Employees ↔ AI Copilot — No Shared Infrastructure

```
grep -rn "ai-employee" src/lib/copilot/ → 0 hits
grep -rn "from '@/lib/copilot'" src/lib/ai-employee-*.ts → 0 hits
```

Two completely parallel AI agent systems:
- **AI Copilot** (`src/lib/copilot/*`): 86 wired tools, Plan→Act→Verify loop, per-tenant skill memory, feature-doc RAG, self-learning, RBAC, budget tracking, PII redaction, LLM-as-judge
- **AI Employees** (`src/lib/ai-employee-*.ts`): 7 tick functions (salon-biased), predictive models (salon-biased), responsive handlers, AiActionProposal queue, no tool catalogue, no shared context, no learning loop, no cost tracking

### 3.3 Salon-Only Bias — 8 of 11 Predictive Functions

| Function | DB tables | Works for |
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

### 3.4 R7 PA — Fake LLM Briefing

`tickPersonalAssistant` (agent-loop.ts:701-809):
- Line 747: `const { createChatWithRetry } = await import("./ai")` — **imported but never called**
- Line 761: The "briefing" is just `Today: ${todayInvoices} invoices, ₹${todayRevenue._sum.grandTotal || 0} revenue`
- The ₹1,999/month headline feature (LLM-generated daily briefing) is **not implemented**

### 3.5 Approval Workflow — "Approve Only" Bug

The Approvals tab has two buttons:
- **"Approve & Execute"** → `action: "execute"` → `executeProposal()` → real execution ✅
- **"Approve Only"** → `action: "approve"` → `approveProposal()` → marks `status="approved"` but **DOES NOT EXECUTE** ❌

The proposal sits in `status="approved"` forever. The owner must click "Execute Now" as a separate action.

### 3.6 RBAC — Broken on Main Routes

| Route | Auth check | Issue |
|---|---|---|
| `/api/v1/ops/approvals` POST | Any authenticated user | ❌ No role check |
| `/api/v1/ops/ai-employee` POST | Any authenticated user | ❌ Teammates can toggle roles (charging subscription) |
| `/api/v1/ai-employee/proactive/[id]/approve` | `ctx.user.role === "owner"` only | ✅ |
| `/api/v1/ai-employee/proactive/[id]/reject` | `ctx.user.role === "owner"` only | ✅ |

### 3.7 No Learning Loop + No Cost Tracking

- **Learning:** No `self-learning` references in any `ai-employee-*` file. AI Employees don't track approval rates or feed rejected proposals back.
- **Cost:** `trackAiUsage()` is NOT called from any `ai-employee-*` file. The only LLM call (`handleCustomerWinBack`) is not metered.

### 3.8 Three Parallel Proactive-AI Implementations

1. `ai-employee-agent-loop.ts` — per-role tick functions (salon-biased, broken scheduler)
2. `industry-proactive.ts` (2,275 LOC) — per-industry daily/weekly actions (cross-vertical, also no cron)
3. `proactive-ai.ts` — recommendations, daily insights, content generation (invoked via `/api/v1/proactive/run` or `/api/v1/scheduler`)

None are unified. The dashboard merges rows from all three in the "AI Activity Log" card.

## 4. What Actually Works

Despite all the above:

1. **AI Employee role toggle + billing** — `activateRole` → `AiEmployeeRoleConfig` row → `recomputeSubscriptionForRoles` → `Subscription.amount` updated → paid `Invoice` row created. ✅
2. **AI Employee prompt overlay on the chatbot** — `buildRoleAwareSystemPrompt()` correctly injects role-specific system prompt snippets. ✅
3. **Phase C proactive AI** — 3 detectors + 4 handlers + service + 4 API routes + owner-only RBAC + AI Copilot tab surfaces them. 46 tests pass. ✅
4. **Owner command parser** — 5 intents (broadcast, reminder, insight, reorder, query) with hybrid heuristic + LLM fallback. ✅
5. **Approval workflow (manual)** — `executeProposal()` actually executes broadcasts (creates BroadcastRecipient rows + sends via WhatsApp). ✅
6. **Industry-proactive runners** — For 9 of 10 industries, creates real Broadcast/ReminderDispatch/AiActionProposal/InsightReport rows. But only invoked by manual API call. ✅ (partial)

## 5. Gap Count

| Category | Count |
|---|---|
| Critical gaps (block the vision) | 9 |
| Significant gaps (degrade quality) | 9 |
| Industry-standard gaps (competitors do, MindStack doesn't) | 8 |
| **Total gaps** | **26** |
