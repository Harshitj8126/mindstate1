# R6 Back-Office — Phase 2 Implementation Prompt
## Cash Flow + Bills/Invoices + First Event Bus

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.4 (Cash Flow Forecasting & Anomaly Detection), 3.7 (Invoices & Billing Orchestration), 5 (Integration Points), 8 (Cron Endpoints).
> **Previous phases:** Phase 1A built the Back-Office Intelligence Engine. Phase 1B built the daily reports + reminders + R6 branch in the approval workflow.
> **Estimated effort:** 2 weeks, ~1,300 LOC, ~50 test assertions.
> **Goal:** After this phase, R6 has a unified cash-flow forecast (across all 9 verticals + salary outflow), bill + invoice management with overdue pattern detection, reconciliation, the first 3 real event subscriptions, 4 event publications, an hourly cash-flow cron, the cash-flow executor, and 4 API routes.

---

## MISSION

Phase 1A-1B gave R6 the daily intelligence + report + reminder flow. But R6's biggest differentiator — the unified cash-flow forecast + cross-agent event bus — is still missing. The existing `msme-erp/cash-flow-forecast-service.ts` only covers the MSME vertical, and R6's event subscriptions were just a stub.

This phase builds the unified cash-flow monitor (wrapping MSME + adding kirana, restaurant, salon, coaching dispatch + salary outflow projection), bill + invoice managers with overdue pattern detection, the reconciliation engine, the first 3 real event subscriptions (`po.drafted`, `festival.upcoming`, `complaint.logged`), 4 event publications, the hourly cash-flow cron, the cash-flow executor, and 4 API routes.

---

## STEP 1 — Cash Flow Monitor (`src/lib/r6-backoffice/cash-flow-monitor.ts`)

### 1.1 `getUnifiedCashFlowForecast(tenantId, days): Promise<R6CashFlowForecast>`

Wraps the existing `msme-erp/cash-flow-forecast-service.ts` and extends it to all 9 verticals + adds salary outflow projection.

```typescript
export interface R6CashFlowForecast {
  tenantId: string
  generatedAt: Date
  horizonDays: number  // typically 30
  // Per-day forecast
  daily: Array<{
    date: string
    inflowExpected: number
    outflowExpected: number
    netPosition: number
    cumulativeBalance: number
    shortfallWarning: boolean
  }>
  // 7-day summary
  next7Days: {
    totalInflow: number
    totalOutflow: number
    netPosition: number
    endBalance: number
    shortfallWarning: boolean
    shortfallDay?: string  // first date when balance < redThreshold
  }
  // 30-day summary
  next30Days: {
    totalInflow: number
    totalOutflow: number
    netPosition: number
    endBalance: number
    shortfallWarning: boolean
  }
  // Anomaly flags
  divergencePct: number  // actual vs forecast from last 7 days
  anomalyWarning: boolean
  // Source breakdown
  sources: {
    msme: number  // from msme-erp/cash-flow-forecast-service.ts
    kirana: number  // from kirana-cash-flow.ts
    restaurant: number
    salon: number
    coaching: number
    salary: number  // from salary-outflow-service.ts
    bills: number  // from Bill records
    gstTds: number  // from ComplianceItem
  }
}
```

### 1.2 Per-vertical dispatch

Dispatches per `businessType` (same pattern as Phase 1A `getSalesReport`):
- `msme` / `real-estate` / `travel-agency` → `msme-erp/cash-flow-forecast-service.ts`.
- `kirana` → `kirana/kirana-cash-flow.ts`.
- `restaurant` → `restaurant/restaurant-cash-flow.ts`.
- `salon` → `salon/salon-cash-flow.ts`.
- `coaching` → cross-vertical cash flow unifier (since coaching has no existing service, build a thin wrapper around `CoachingFeeRecord`).

For all verticals, add salary outflow from `msme-erp/salary-outflow-service.ts` (projected next payroll date).

### 1.3 Threshold checks

After computing the forecast, check against thresholds (from `R6BackOfficePreferences` or defaults):
- `redThreshold` (₹10,000) → `shortfallWarning = true` + emit `cashflow.shortfall` event.
- `amberThreshold` (₹25,000) → log a warning + alert R7.
- Divergence > 20% between last 7 days forecast vs actual → `anomalyWarning = true` + emit `cashflow.anomaly` event.

---

## STEP 2 — Bill Manager (`src/lib/r6-backoffice/bill-manager.ts`)

### 2.1 `getUpcomingBills(tenantId, days): Promise<R6Bill[]>`

Returns bills payable in the next `days` days (default 7). Uses `db.bill` records with `dueDate <= today + days` + `isPaid = false`. Sorted by due date ascending.

### 2.2 `getOverdueBills(tenantId): Promise<R6Bill[]>`

Returns bills with `dueDate < today` + `isPaid = false`.

### 2.3 `proposeBillPayment(bill): Promise<AiActionProposal>`

Generates a proposal for paying an overdue bill or an upcoming bill within 3 days. Proposal type: `cashflow_action` (R6 will route via `cash-flow-executor` → owner approves → R6 logs the payment + updates the Bill).

---

## STEP 3 — Invoice Manager (`src/lib/r6-backoffice/invoice-manager.ts`)

### 3.1 `detectInvoiceOverduePattern(tenantId): Promise<R6OverduePattern[]>`

Wraps the existing `universal-invoice/invoice-engine.ts`. Analyzes the invoice history + flags customers with overdue patterns:

```typescript
export interface R6OverduePattern {
  customerId: string
  customerName: string
  overdueCount: number  // count of overdue invoices in last 90 days
  totalOverdueAmount: number
  avgDaysLate: number
  pattern: "chronic" | "occasional" | "one-off"  // chronic: >3 overdue, occasional: 2-3, one-off: 1
  recommendedAction: "credit_hold" | "reminder_escalation" | "standard_reminder"
}
```

If `overdueCount >= 3` (chronic) → `recommendedAction: "credit_hold"` → generate a `cashflow_action` proposal to put the customer on credit hold.

### 3.2 `getOverdueInvoices(tenantId): Promise<R6Invoice[]>`

Returns overdue invoices (from `UniversalInvoice` + per-vertical invoice tables) with `dueDate < today` + `isPaid = false`. Includes customer name, amount, days overdue.

### 3.3 `proposeInvoiceReminder(invoice): Promise<AiActionProposal>`

Generates a reminder proposal for a single overdue invoice, dispatched via the Phase 1B `executeReminderProposal`. The escalation level is computed from days overdue.

---

## STEP 4 — Reconciliation Engine (`src/lib/r6-backoffice/reconciliation-engine.ts`)

### 4.1 `reconcileSettlements(tenantId, days): Promise<R6ReconciliationResult>`

Reconciles UPI/bank settlements with invoices for the last `days` days. Uses `universal-invoice/cash-reconciliation.ts` as the base.

```typescript
export interface R6ReconciliationResult {
  tenantId: string
  reconciled: Array<{ invoiceId: string; settlementId: string; amount: number; matchedAt: Date }>
  unmatched_invoices: Array<{ invoiceId: string; amount: number; daysUnpaid: number }>
  unmatched_settlements: Array<{ settlementId: string; amount: number; source: string }>
  totalReconciled: number
  totalUnmatchedInvoices: number
  totalUnmatchedSettlements: number
}
```

### 4.2 `proposeReconciliationReview(result): Promise<AiActionProposal>`

If there are > 5 unmatched invoices or > ₹50,000 unmatched settlements, generate a proposal for the owner to manually review. Proposal type: `cashflow_action`.

---

## STEP 5 — Event Subscriptions (`src/lib/r6-backoffice/event-subscriptions.ts`)

### 5.1 Implement 3 real subscriptions (replaces Phase 1A stub)

```typescript
export function registerR6EventSubscriptions(): void {
  // 1. R4 creates a PO → R6 records the future cash outflow
  onEvent("po.drafted", async (payload) => {
    await recordFutureCashOutflow(payload.tenantId, payload.poId, payload.amount, payload.expectedDeliveryDate)
  })

  // 2. R7 detects a festival → R6 pre-schedules staff + inventory
  onEvent("festival.upcoming", async (payload) => {
    await preScheduleForFestival(payload.tenantId, payload.festivalName, payload.festivalDate)
  })

  // 3. R1 logs a complaint → R6 records the refund liability
  onEvent("complaint.logged", async (payload) => {
    await recordRefundLiability(payload.tenantId, payload.complaintId, payload.estimatedRefundAmount)
  })
}
```

### 5.2 Helper functions

- `recordFutureCashOutflow(tenantId, poId, amount, expectedDate)` — adds the PO amount to the cash-flow forecast's outflow for the expected date.
- `preScheduleForFestival(tenantId, festivalName, festivalDate)` — generates a staff-schedule-gap proposal (Phase 1A detector) for the festival day + an inventory reorder proposal (Phase 5+ will extend).
- `recordRefundLiability(tenantId, complaintId, estimatedAmount)` — adds the refund amount to the cash-flow forecast's outflow + flags the customer for dunning pause (Phase 3 will use this flag).

---

## STEP 6 — Event Publishing (`src/lib/r6-backoffice/event-publishing.ts`)

### 6.1 Add 4 new publishers

```typescript
// Already in Phase 1A: publishR6Event, publishReviewDraftReady

export function publishCashflowShortfall(tenantId: string, forecast: R6CashFlowForecast): void {
  publishR6Event("cashflow.shortfall", {
    tenantId,
    shortfallDay: forecast.next7Days.shortfallDay,
    endBalance: forecast.next7Days.endBalance,
    redThreshold: 10000,
    sources: forecast.sources,
    detectedAt: new Date().toISOString(),
    source: "r6_backoffice",
  })
}

export function publishCashflowAnomaly(tenantId: string, divergencePct: number, actual: number, forecast: number): void {
  publishR6Event("cashflow.anomaly", {
    tenantId,
    divergencePct,
    actual,
    forecast,
    detectedAt: new Date().toISOString(),
    source: "r6_backoffice",
  })
}

export function publishTicketAiCreated(tenantId: string, ticketId: string, ticketType: string, reason: string): void {
  publishR6Event("ticket.ai_created", {
    tenantId,
    ticketId,
    ticketType,  // "compliance" | "reconciliation" | "anomaly"
    reason,
    createdAt: new Date().toISOString(),
    source: "r6_backoffice",
  })
}

export function publishComplianceDeadlineApproaching(tenantId: string, deadline: R6ComplianceDeadline): void {
  publishR6Event("compliance.deadline_approaching", {
    tenantId,
    complianceType: deadline.type,  // "gst_1" | "gst_3b" | "tds" | "pf_esi" | "rera" | "fssai"
    dueDate: deadline.dueDate,
    daysRemaining: deadline.daysRemaining,
    detectedAt: new Date().toISOString(),
    source: "r6_backoffice",
  })
}
```

Called from `cash-flow-monitor.ts` (for `cashflow.shortfall` + `cashflow.anomaly`) and from `opportunity-detector.ts` (for `compliance.deadline_approaching` when GST/TDS deadlines are near).

---

## STEP 7 — Hourly Cron (`src/app/api/v1/cron/r6-cash-flow-forecast/route.ts`)

```
GET/POST /api/v1/cron/r6-cash-flow-forecast?secret=R6_CRON_SECRET
```

For each tenant with `AiEmployeeRoleConfig { roleId: "R6", isActive: true }`:
1. `getUnifiedCashFlowForecast(tenantId, 30)`
2. If `forecast.next7Days.shortfallWarning` → `publishCashflowShortfall`.
3. If `forecast.anomalyWarning` → `publishCashflowAnomaly`.
4. If any `ComplianceItem` is due within 7 days → `publishComplianceDeadlineApproaching`.
5. Return: `{ tenantsProcessed, shortfallsDetected, anomaliesDetected, deadlinesApproaching }`.

Auth: `?secret=R6_CRON_SECRET` (401 if missing or wrong).

---

## STEP 8 — Cash Flow Executor (`src/lib/r6-backoffice/executors/cash-flow-executor.ts`)

### 8.1 `executeCashFlowProposal(proposal): Promise<R6ExecutionResult>`

Executes an approved cash-flow action proposal. Dispatches by `actionData.action`:
- `"delay_payment"` → reschedules a bill's `dueDate` (only if vendor has no penalty clause) + logs the delay.
- `"request_credit"` → generates a credit request letter for the vendor (downloadable PDF).
- `"pause_marketing"` → emits `cashflow.shortfall` event (R5 pauses campaigns — R6 does not pause R5 directly per Do Not rule #7).
- `"manual_review"` → opens a ticket via `publishTicketAiCreated` + the owner must manually decide.

Returns `R6ExecutionResult` (from Phase 1B) with `success`, `sentCount`, `failedCount`, `channel`, `error`.

### 8.2 Wire into `routeExecution`

Add the `cashflow_action` case to the R6 branch in `routeExecution` (Phase 1B Step 3.1):
```typescript
case "cashflow_action":
  return executeCashFlowProposal(proposal)
```

---

## STEP 9 — API Routes (4 routes)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/cash-flow/forecast` | GET | Unified cash-flow forecast (next 30 days, with per-day breakdown + 7-day summary + source breakdown) |
| 2 | `/api/v1/r6/cash-flow/anomalies` | GET | Cash-flow anomalies (last 7 days, divergence from forecast + anomaly events) |
| 3 | `/api/v1/r6/invoices/overdue` | GET | Overdue invoices (with `detectInvoiceOverduePattern` flags) |
| 4 | `/api/v1/r6/bills/upcoming` | GET | Upcoming bills (next 7 days + overdue bills) |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

### Route files

- `src/app/api/v1/r6/cash-flow/forecast/route.ts`
- `src/app/api/v1/r6/cash-flow/anomalies/route.ts`
- `src/app/api/v1/r6/invoices/overdue/route.ts`
- `src/app/api/v1/r6/bills/upcoming/route.ts`

---

## STEP 10 — Tests

Create `tests/r6-phase-2.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | getUnifiedCashFlowForecast returns 30-day forecast | 4 |
| 2 | getUnifiedCashFlowForecast dispatches per vertical | 3 |
| 3 | getUnifiedCashFlowForecast includes salary outflow | 2 |
| 4 | getUnifiedCashFlowForecast detects shortfall | 3 |
| 5 | getUpcomingBills returns bills in next 7 days | 2 |
| 6 | getOverdueBills returns overdue bills | 2 |
| 7 | detectInvoiceOverduePattern flags chronic late payers | 3 |
| 8 | detectInvoiceOverduePattern recommends credit_hold for chronic | 2 |
| 9 | reconcileSettlements matches invoices + settlements | 3 |
| 10 | reconcileSettlements flags unmatched | 2 |
| 11 | po.drafted subscription records future outflow | 3 |
| 12 | festival.upcoming subscription pre-schedules staff | 2 |
| 13 | complaint.logged subscription records refund liability | 2 |
| 14 | publishCashflowShortfall emits event | 2 |
| 15 | publishCashflowAnomaly emits event | 2 |
| 16 | publishTicketAiCreated emits event | 2 |
| 17 | publishComplianceDeadlineApproaching emits event | 2 |
| 18 | Hourly cron requires R6_CRON_SECRET | 2 |
| 19 | Hourly cron runs for active R6 tenants | 3 |
| 20 | executeCashFlowProposal dispatches by action | 4 |
| 21 | executeCashFlowProposal pause_marketing emits event (not direct pause) | 2 |
| 22 | routeExecution dispatches cashflow_action | 2 |
| 23 | GET /api/v1/r6/cash-flow/forecast returns forecast | 3 |
| 24 | GET /api/v1/r6/cash-flow/anomalies returns anomalies | 2 |
| 25 | GET /api/v1/r6/invoices/overdue returns overdue | 2 |
| 26 | GET /api/v1/r6/bills/upcoming returns upcoming + overdue | 3 |
| 27 | All source files exist + exports | 10 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT pause marketing campaigns directly.** R6 emits the `cashflow.shortfall` event — R5 decides whether to pause. R6 must not call R5's `pauseCampaign` function directly (per Do Not rule #7).
2. **Do NOT exceed the WhatsApp API rate limit** when sending payment reminders from invoices.
3. **Do NOT reconcile settlements more than once per day** — reconciliation is expensive. The hourly cron should only reconcile once per day (check `lastReconciledAt`).
4. **Do NOT record the same PO twice** — the `po.drafted` subscription must deduplicate by `poId` before adding to the cash-flow forecast.
5. **Do NOT modify the existing `msme-erp/cash-flow-forecast-service.ts`** — R6 wraps it, it doesn't change it.

---

## NEXT PHASE HANDOFF

Phase 3 (Anomaly Detection + Cross-Agent Orchestration) depends on:
- `R6CashFlowForecast` (Phase 2) — for `cashflow_divergence` anomaly.
- `publishR6Event` (Phase 1A) + `publishCashflowAnomaly` (Phase 2) — for anomaly routing.
- `registerR6EventSubscriptions` (Phase 2) — to extend with 4 more subscriptions.

Phase 3 will:
1. Add the `R6AnomalyAlert` Prisma model.
2. Build the `anomaly-detector.ts` with 7 detectors (revenue, expense, supplier_price_hike, stock_discrepancy, khaata_spike, cashflow_divergence, refund_cluster_per_staff).
3. Build the `orchestrator.ts` — `routeAnomalyToAgent(anomaly)` (routes to R1/R4/R5/R7 based on anomaly type).
4. Add the `r6-every-15-min-tick` cron (9 AM-9 PM IST).
5. Implement 4 more event subscriptions (`stock.critical`, `churn.risk`, `campaign.proposed`, `broadcast.sent`).
6. Wire the `initialize-on-activation` hook into `AiEmployeeRoleConfig` creation.
7. Add 2 API routes (`r6/anomalies`, `r6/anomalies/[id]/resolve`).

---

**END OF PHASE 2 PROMPT**
