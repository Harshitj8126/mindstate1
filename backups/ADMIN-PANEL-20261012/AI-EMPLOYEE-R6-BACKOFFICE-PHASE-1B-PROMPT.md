# R6 Back-Office — Phase 1B Implementation Prompt
## Daily Reports + Reminders

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.2 (Daily Operations Report Generation), 3.3 (Reminders & Dunning Dispatch), 4.3 (Output Model), 7 (API Routes).
> **Previous phases:** Phase 1A built the Back-Office Intelligence Engine (R6BackOfficePreferences, initialization, vertical dispatchers, context builder, 6 opportunity detectors, proposal generator, daily tick cron).
> **Estimated effort:** 2 weeks, ~1,100 LOC, ~40 test assertions.
> **Goal:** After this phase, R6 can compose the daily back-office report in 12 Indian languages, dispatch reminders via WhatsApp/SMS/email, route approved proposals through executors, and exposes 6 API routes for the dashboard + R7 integration.

---

## MISSION

Phase 1A gave R6 the intelligence to detect 6 types of back-office opportunities and generate `AiActionProposal` rows. But the proposals don't actually do anything yet — there's no daily report being composed, no reminder being dispatched, and no API for the owner to view or approve them.

This phase builds the daily report composer (LLM-generated summaries in 12 languages), the reminder executor + daily report executor, the R6 branch in the shared approval workflow, stubs for the learning service + performance tracker (full versions come in Phase 5), and 6 API routes for proposals + dashboard + preferences.

---

## STEP 1 — Daily Report Composer (`src/lib/r6-backoffice/daily-report-composer.ts`)

### 1.1 `composeDailyBackOfficeReport(tenantId, date): Promise<R6DailyReport>`

Composes the daily back-office report from `R6BackOfficeContext` (Phase 1A). Calls the LLM (Gemini Flash) to generate a human-readable summary in the owner's preferred language.

```typescript
export interface R6DailyReport {
  id: string                // proposalId
  tenantId: string
  date: string              // "2026-10-30"
  language: string          // "hi" | "en" | "bn" | ...
  // Structured sections (always present)
  salesSummary: { totalRevenue: number; totalOrders: number; topProducts: R6TopProduct[]; vsYesterday: number; vsSameDayLastWeek: number }
  cashPosition: { cashInHand: number; bankBalance: number; upiCardOutstanding: number }
  khaataDues: { totalOutstanding: number; debtorCount: number; topDefaulters: R6Defaulter[] }
  inventorySnapshot: { totalSkus: number; lowStockCount: number; outOfStockCount: number; totalValueCost: number }
  staff: { presentCount: number; absentCount: number; onLeaveCount: number }
  complianceStatus: { nextDeadlines: R6ComplianceDeadline[] }
  cashFlowForecast: { next7Days: number; shortfallWarning: boolean }
  aiEmployeeActivity: { r1Actions: number; r7Actions: number; r5Actions: number; r4Actions: number }
  // LLM-generated narrative (in the owner's language)
  summaryText: string       // 200-500 chars, e.g., "आज की बिक्री ₹12,450 रही, कल से 15% अधिक..."
  // Metadata
  composedAt: Date
  deliveredVia: string[]    // ["r7_briefing", "dashboard", "whatsapp"?]
}
```

### 1.2 `getReportLanguage(tenantId): Promise<string>`

Returns the preferred report language using the 4-step priority:
1. Recipient's `preferredLanguage` (for reminders — not applicable for daily report).
2. Owner's `R7OwnerPreferences.preferredLanguage` (if set).
3. Auto-detection from the owner's recent messages.
4. Default: English.

### 1.3 `generateReportSummary(ctx: R6BackOfficeContext, language: string): Promise<string>`

Calls the LLM with a structured prompt (sales, cash, khaata, inventory, staff, compliance, cash-flow, AI activity) + a language suffix from `multilingual.ts`. Returns a 200-500 char summary in the target language. Falls back to a template summary if the LLM fails.

---

## STEP 2 — Executors (`src/lib/r6-backoffice/executors/`)

### 2.1 `reminder-executor.ts` — `executeReminderProposal(proposal): Promise<R6ExecutionResult>`

Executes an approved reminder proposal. Dispatches based on escalation level (from `actionData`):
- **Level 1-2** → WhatsApp only (via `broadcast-service.ts`).
- **Level 3** → WhatsApp only (after owner approval).
- **Level 4** → WhatsApp + SMS.
- **Level 5** → WhatsApp + SMS + Email.

For each recipient:
1. Check `Customer.isOptedIn` (skip if opted out).
2. Generate the reminder message in the recipient's `preferredLanguage`.
3. Send via the appropriate channel(s).
4. Log the delivery in `BroadcastRecipient`.

Returns:
```typescript
export interface R6ExecutionResult {
  proposalId: string
  success: boolean
  sentCount: number
  failedCount: number
  channel: string[]        // ["whatsapp", "sms", "email"]
  error?: string
}
```

### 2.2 `daily-report-executor.ts` — `executeDailyReportProposal(proposal): Promise<R6ExecutionResult>`

Executes an approved daily report proposal:
1. Calls `composeDailyBackOfficeReport(tenantId, date)`.
2. Emits `review.draft_ready` event (subscribed by R7 → includes in the next briefing).
3. Updates `R6BackOfficePreferences.lastDailyReportAt`.
4. (Optional) Sends via WhatsApp if `preferences.preferredReminderChannel = "whatsapp"`.
5. Returns the report metadata in `R6ExecutionResult`.

---

## STEP 3 — Approval Workflow R6 Branch (`src/lib/ai-employee/approval-workflow.ts`)

### 3.1 Extend `routeExecution(proposal): Promise<R6ExecutionResult>`

Add an R6 branch to the shared `routeExecution` function (already used by R5/R4). Dispatch by `actionData.source === "r6_backoffice"` + `proposalType`:

```typescript
if (proposal.actionData.source === "r6_backoffice") {
  switch (proposal.proposalType) {
    case "daily_report":
      return executeDailyReportProposal(proposal)
    case "reminder":
      return executeReminderProposal(proposal)
    case "compliance_filing":  // Phase 4
      return executeR6ComplianceProposal(proposal)
    case "cashflow_action":    // Phase 2
      return executeCashFlowProposal(proposal)
    case "payroll_run":        // Phase 5
      return executePayrollProposal(proposal)
    case "staff_schedule":    // Phase 5
      return executeStaffScheduleProposal(proposal)
    default:
      throw new Error(`Unknown R6 proposal type: ${proposal.proposalType}`)
  }
}
```

### 3.2 Wire into `approveActionProposal`

The shared `approveActionProposal(proposalId)` function (called from the dashboard / R7 / API) already:
1. Marks the proposal as `status: "approved"`.
2. Calls `routeExecution(proposal)`.
3. Logs the result in `executionResultJson`.

No changes needed to `approveActionProposal` itself — only to `routeExecution`.

---

## STEP 4 — Learning Service Stub (`src/lib/r6-backoffice/learning-service.ts`)

### 4.1 `trackProposalOutcome(proposalId, outcome): Promise<void>`

Stub for now. Logs the outcome (approved/rejected/auto-approved) to `AiActionLog`. The full version (with `computeR6Preferences` + `shouldSuppressOpportunity`) comes in Phase 5.

```typescript
export async function trackProposalOutcome(proposalId: string, outcome: "approved" | "rejected" | "auto_approved" | "executed" | "failed"): Promise<void> {
  await db.aiActionLog.create({
    data: {
      proposalId,
      outcome,
      loggedAt: new Date(),
      // Phase 5 will add: preferences computed, opportunity suppression, etc.
    },
  })
}
```

Called by `approveActionProposal` (after `routeExecution`) + by `rejectActionProposal`.

---

## STEP 5 — Performance Tracker Stub (`src/lib/r6-backoffice/performance-tracker.ts`)

### 5.1 `trackR6Execution(tenantId, proposal, result): Promise<void>`

Stub for now. Logs the execution cost (LLM tokens + WhatsApp/SMS/email costs) + estimated value delivered to `AiActionLog`. The full version (which writes to `R6BackOfficePerformance` — created in Phase 5) comes in Phase 5.

```typescript
export async function trackR6Execution(tenantId: string, proposal: AiActionProposal, result: R6ExecutionResult): Promise<void> {
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      proposalId: proposal.id,
      outcome: result.success ? "executed" : "failed",
      costPaise: estimateCostPaise(result),  // WhatsApp + SMS + Email + LLM
      valueDeliveredPaise: estimateValueDeliveredPaise(proposal, result), // Phase 5 will refine
      loggedAt: new Date(),
    },
  })
}
```

Called by `routeExecution` (after `executeReminderProposal` / `executeDailyReportProposal`).

---

## STEP 6 — API Routes (6 routes)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/proposals` | GET | List R6's pending back-office proposals (paginated, filter by `proposalType`) |
| 2 | `/api/v1/r6/proposals/[id]/approve` | POST | Approve an R6 proposal (calls `approveActionProposal`) |
| 3 | `/api/v1/r6/proposals/[id]/reject` | POST | Reject an R6 proposal (calls `rejectActionProposal`) |
| 4 | `/api/v1/r6/dashboard/overview` | GET | Back-Office dashboard summary cards (pending count, today's report, cash position, next compliance deadline, staff on duty) |
| 5 | `/api/v1/r6/preferences` | GET | Get R6 preferences |
| 6 | `/api/v1/r6/preferences` | PATCH | Update preferences (preferredReportTime, escalationLevel, autoApprove flags, preferredReminderChannel) |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

### 6.1 Route files

- `src/app/api/v1/r6/proposals/route.ts`
- `src/app/api/v1/r6/proposals/[id]/approve/route.ts`
- `src/app/api/v1/r6/proposals/[id]/reject/route.ts`
- `src/app/api/v1/r6/dashboard/overview/route.ts`
- `src/app/api/v1/r6/preferences/route.ts` (GET + PATCH)

### 6.2 Wire `trackProposalOutcome` + `trackR6Execution`

In the `approve` route, after `approveActionProposal`:
- `trackProposalOutcome(proposalId, "approved")`
- After `routeExecution` returns, `trackR6Execution(tenantId, proposal, result)`.

In the `reject` route:
- `trackProposalOutcome(proposalId, "rejected")`.

---

## STEP 7 — Tests

Create `tests/r6-phase-1b.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | composeDailyBackOfficeReport generates report | 5 |
| 2 | getReportLanguage respects owner preference | 2 |
| 3 | generateReportSummary returns 200-500 chars in target language | 2 |
| 4 | generateReportSummary falls back to template on LLM failure | 2 |
| 5 | executeReminderProposal Level 1 sends WhatsApp only | 3 |
| 6 | executeReminderProposal Level 4 sends WhatsApp + SMS | 3 |
| 7 | executeReminderProposal skips opted-out customers | 2 |
| 8 | executeDailyReportProposal emits review.draft_ready | 3 |
| 9 | executeDailyReportProposal updates lastDailyReportAt | 2 |
| 10 | routeExecution dispatches R6 daily_report | 2 |
| 11 | routeExecution dispatches R6 reminder | 2 |
| 12 | routeExecution throws on unknown R6 proposal type | 2 |
| 13 | trackProposalOutcome logs to AiActionLog | 2 |
| 14 | trackR6Execution logs cost + value | 3 |
| 15 | GET /api/v1/r6/proposals returns pending proposals | 2 |
| 16 | POST /api/v1/r6/proposals/[id]/approve executes + tracks | 3 |
| 17 | POST /api/v1/r6/proposals/[id]/reject updates status | 2 |
| 18 | GET /api/v1/r6/dashboard/overview returns summary cards | 4 |
| 19 | GET /api/v1/r6/preferences returns preferences | 2 |
| 20 | PATCH /api/v1/r6/preferences updates preferences | 3 |
| 21 | All source files exist + exports | 10 |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT send reminders to opted-out customers.** Always check `Customer.isOptedIn` before sending. Level 4-5 dunning requires explicit owner approval per customer.
2. **Do NOT use expensive LLMs for the daily report summary.** Use Gemini Flash. Fall back to a template if the LLM fails.
3. **Do NOT skip the deduplication check** in `executeReminderProposal` — if the same customer was already reminded today, skip them.
4. **Do NOT log full customer PII in `AiActionLog`.** Use customer IDs + aggregate counts, not names + phone numbers.
5. **Do NOT break the shared `routeExecution` function** — the R6 branch must not affect R5/R4 dispatch. Always check `actionData.source === "r6_backoffice"` first.

---

## NEXT PHASE HANDOFF

Phase 2 (Cash Flow + Bills/Invoices + First Event Bus) depends on:
- `R6BackOfficeContext` (Phase 1A) — for cash position + upcoming bills.
- `routeExecution` (Phase 1B) — the executor dispatch function.
- `publishR6Event` (Phase 1A) — the event publisher.
- `trackR6Execution` (Phase 1B) — the cost + value logger.

Phase 2 will:
1. Build the unified cash-flow monitor (`cash-flow-monitor.ts` — `getUnifiedCashFlowForecast` wrapping `msme-erp/cash-flow-forecast-service.ts` + salary outflow + per-vertical dispatch).
2. Build the bill manager (`bill-manager.ts`) + invoice manager (`invoice-manager.ts` — `detectInvoiceOverduePattern`).
3. Build the reconciliation engine (`reconciliation-engine.ts`).
4. Implement 3 real event subscriptions (`po.drafted`, `festival.upcoming`, `complaint.logged`).
5. Add 4 event publications (`publishCashflowShortfall`, `publishCashflowAnomaly`, `publishTicketAiCreated`, `publishComplianceDeadlineApproaching`).
6. Add the hourly cron `r6-cash-flow-forecast`.
7. Build the `cash-flow-executor.ts`.
8. Add 4 API routes (`cash-flow/forecast`, `cash-flow/anomalies`, `invoices/overdue`, `bills/upcoming`).

---

**END OF PHASE 1B PROMPT**
