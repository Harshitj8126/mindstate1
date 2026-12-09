# R6 Back-Office Assistant — Phase 2 Implementation Report

**Task ID:** R6-PHASE-2-20261030
**Date:** 2026-10-30
**Phase:** 2 — Cash Flow + Bills/Invoices + First Event Bus
**Status:** ✅ COMPLETE — 91 test assertions passing, lint clean, dev server running
**Source Phase Prompt:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-2-PROMPT.md`

---

## 1. What was built

Phase 2 built the **unified cash flow monitor + cross-agent event bus** — R6's biggest differentiator. After Phase 2, R6 can:
- Forecast cash flow 30 days ahead with per-day breakdown (wraps `msme-erp/cash-flow-forecast-service` + adds salary outflow from `MsmePayrollRun` + GST/TDS compliance outflow)
- Detect cash flow shortfalls (₹10,000 red threshold) + anomalies (>20% divergence from 7-day-ago forecast) + publish events
- Manage accounts payable (overdue bills, upcoming bills, prioritized payment schedule)
- Manage accounts receivable (overdue invoices, aging buckets, chronic late payer detection with `invoice.overdue_pattern` event publishing)
- Reconcile UniversalPayment records against UniversalInvoice records (3-pass matching: direct invoiceId → exact amount → fuzzy amount)
- Subscribe to 3 cross-agent events (`po.drafted` from R4 → records future cash outflow, `festival.upcoming` from R7 → generates festival cash flow plan proposal, `complaint.logged` from R1 → records refund liability + creates ticket proposal)
- Execute approved cash flow action proposals (delay_payment, request_credit, pause_marketing via event emission — NOT direct R5 pause, manual_review)
- Run an hourly cron that recomputes the cash flow forecast + checks compliance deadlines + detects overdue patterns
- Expose 7 new API routes (cash-flow/forecast, cash-flow/anomalies, invoices/overdue, bills/upcoming, dashboard/cash-flow, dashboard/reports, reports/[id])

## 2. Files created (5 source files + 1 executor + 1 cron + 7 API routes + 1 test file)

### Source files

| File | LOC | Purpose |
|---|---|---|
| `src/lib/r6-backoffice/cash-flow-monitor.ts` | ~230 | `getUnifiedCashFlowForecast(tenantId, days)` — wraps `msme-erp/cash-flow-forecast-service` (which uses UniversalInvoice + Bill — cross-vertical) + adds salary outflow projection from `MsmePayrollRun` (last 3 months average) + GST/TDS compliance outflow from `R7ComplianceTracker` + builds per-day forecast using invoice `dueAt` + bill `dueDate` + computes 7-day/30-day summaries + checks red/amber thresholds + computes divergence % + publishes `cashflow.shortfall_predicted` + `cashflow.anomaly_detected` events + persists via `msme-erp/cash-flow-forecast-service.forecastCashFlow` + updates `lastCashFlowForecastAt`. Returns `R6CashFlowForecast` with `daily[]`, `next7Days`, `next30Days`, `divergencePct`, `anomalyWarning`, `sources`. |
| `src/lib/r6-backoffice/bill-manager.ts` | ~160 | `getOverdueBills(tenantId)` — bills with `dueDate < today` + not paid. `getUpcomingBills(tenantId, days)` — bills due in next N days. `prioritizeBillPayments(tenantId)` — prioritizes by days overdue (critical >30d, high >7d, medium) + upcoming bills due in 3 days. Returns `R6BillPriority[]` sorted by priority then amount. |
| `src/lib/r6-backoffice/invoice-manager.ts` | ~175 | `getOverdueInvoices(tenantId)` — UniversalInvoice with `dueAt < today` + not paid. `detectInvoiceOverduePattern(tenantId)` — groups by customerId, flags chronic (3+ overdue) / occasional (2) / one-off (1), publishes `invoice.overdue_pattern` event for chronic customers (R5 suppresses campaigns). `getInvoiceAging(tenantId)` — 4 buckets (0-30, 31-60, 61-90, 90+) + top debtors. |
| `src/lib/r6-backoffice/reconciliation-engine.ts` | ~145 | `reconcileSettlements(tenantId, days)` — 3-pass matching: Pass 1 (direct invoiceId linkage, confidence 1.0), Pass 2 (exact amount within ₹1, confidence 0.9), Pass 3 (fuzzy amount within 0.5% tolerance, confidence 0.7). Returns `R6ReconciliationResult` with reconciled[], unmatchedInvoices[], unmatchedPayments[], totals. `shouldProposeReconciliationReview(result)` — true if >5 unmatched invoices or >₹50,000 unmatched payments. |
| `src/lib/r6-backoffice/executors/cash-flow-executor.ts` | ~140 | `executeR6CashFlowProposal(proposal, actionData)` — dispatches by `actionData.action`: `delay_payment` (reschedules bill dueDate + logs), `request_credit` (logs credit request for owner), `pause_marketing` (emits `cashflow.shortfall_predicted` event — R5 decides to pause, R6 does NOT pause R5 directly per Do Not #1), `manual_review` (opens ticket via `publishTicketAiCreated`). |

### Modified files

| File | Change |
|---|---|
| `src/lib/r6-backoffice/event-subscriptions.ts` | Replaced Phase 1A stub with 3 real subscriptions: `po.drafted` (records future cash outflow via AiActionLog + dedup by poId), `festival.upcoming` (generates festival_cash_flow_plan proposal if within 14 days + dedup 24h), `complaint.logged` (records refund liability via AiActionLog + creates complaint_ticket proposal + publishes `ticket.ai_created` event + dedup 24h by messageId). All handlers idempotent with PII-safe payloads (truncated customer IDs). |
| `src/lib/r6-backoffice/event-publishing.ts` | Added 4 new publishers: `publishCashflowShortfall(tenantId, forecast)` → emits `cashflow.shortfall_predicted`, `publishCashflowAnomaly(tenantId, divergencePct, actual, forecast)` → emits `cashflow.anomaly_detected`, `publishTicketAiCreated(tenantId, ticketId, ticketType, reason)` → emits `ticket.ai_created`, `publishComplianceDeadlineApproaching(tenantId, complianceType, dueDate, daysUntil, severity)` → emits `compliance.deadline_approaching`. |
| `src/lib/approval-workflow.ts` | Added `cash_flow_alert` case to the R6 branch in `routeExecution` → dispatches to `executeR6CashFlowProposal`. |

### Cron route

| File | LOC | Purpose |
|---|---|---|
| `src/app/api/v1/cron/r6-cash-flow-forecast/route.ts` | ~90 | Hourly cron. For each active R6 tenant: 1) Re-register event subscriptions (serverless cold-start fix), 2) `getUnifiedCashFlowForecast(30)` (publishes shortfall + anomaly events internally), 3) `detectInvoiceOverduePattern` (publishes `invoice.overdue_pattern` events), 4) Check `R7ComplianceTracker` items due in 7 days → `publishComplianceDeadlineApproaching`. Requires `?secret=R6_CRON_SECRET`. |

### API routes (7 routes)

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r6/cash-flow/forecast` | GET | Unified cash-flow forecast (next 30 days, with per-day breakdown + 7-day/30-day summaries + source breakdown) |
| `/api/v1/r6/cash-flow/anomalies` | GET | Cash-flow anomalies (last 7 days, divergence from forecast + anomaly events from AiActionLog) |
| `/api/v1/r6/invoices/overdue` | GET | Overdue invoices + `detectInvoiceOverduePattern` flags + aging buckets |
| `/api/v1/r6/bills/upcoming` | GET | Upcoming bills (next 7 days) + overdue bills + prioritized payment schedule |
| `/api/v1/r6/dashboard/cash-flow` | GET | 30-day forecast + debtor aging + creditor aging (dashboard chart data) |
| `/api/v1/r6/dashboard/reports` | GET | Recent InsightReport rows (filterable by reportType) |
| `/api/v1/r6/reports/[id]` | GET | Single InsightReport row with full content + parsed metrics JSON |

## 3. Test results

```
=== R6 Back-Office Assistant Phase 2 Tests ===
31 test scenarios, 91 assertions:

1. getUnifiedCashFlowForecast returns 30-day forecast ✓✓✓✓
2. getUnifiedCashFlowForecast includes 7-day + 30-day summaries ✓✓✓
3. getUnifiedCashFlowForecast includes source breakdown ✓✓✓✓
4. getUnifiedCashFlowForecast detects shortfall ✓✓✓
5. getUpcomingBills returns bills in next 7 days ✓✓✓
6. getOverdueBills returns overdue bills ✓✓✓
7. prioritizeBillPayments returns sorted priorities ✓✓✓✓
8. getOverdueInvoices returns overdue invoices ✓✓✓✓
9. detectInvoiceOverduePattern flags chronic late payers ✓✓✓✓
10. detectInvoiceOverduePattern publishes invoice.overdue_pattern event ✓
11. reconcileSettlements returns reconciliation result ✓✓✓
12. shouldProposeReconciliationReview threshold check ✓✓
13. publishCashflowShortfall emits event ✓
14. publishCashflowAnomaly emits event ✓
15. publishTicketAiCreated emits event ✓
16. publishComplianceDeadlineApproaching emits event ✓
17. Event subscriptions: po.drafted handler records outflow ✓
18. Event subscriptions: festival.upcoming handler ✓
19. Event subscriptions: complaint.logged handler ✓✓
20. executeR6CashFlowProposal: manual_review action ✓✓
21. executeR6CashFlowProposal: pause_marketing emits event ✓✓✓
22. executeR6CashFlowProposal: delay_payment action ✓✓
23. Hourly cron requires R6_CRON_SECRET ✓✓✓✓
24. routeExecution dispatches cash_flow_alert ✓✓
25. GET /r6/cash-flow/forecast route exists ✓✓
26. GET /r6/cash-flow/anomalies route exists ✓✓
27. GET /r6/invoices/overdue route exists ✓✓✓
28. GET /r6/bills/upcoming route exists ✓✓✓✓
29. Dashboard cash-flow + reports routes exist ✓✓✓✓
30. GET /r6/reports/[id] route exists ✓✓✓
31. All Phase 2 source files exist + exports ✓ (16 assertions)

=== R6 Phase 2 Summary ===
Passed: 91
Failed: 0
```

## 4. Combined Phase 1A + 1B + 2 status

- **Phase 1A**: 100 assertions passing (31 test scenarios)
- **Phase 1B**: 77 assertions passing (27 test scenarios)
- **Phase 2**: 91 assertions passing (31 test scenarios)
- **Combined**: 268 assertions passing across 89 test scenarios
- **Lint**: 0 errors (1 unrelated warning)
- **Dev server**: running on port 3000, no runtime errors

## 5. Key design decisions

1. **Wraps `msme-erp/cash-flow-forecast-service` (does NOT modify it)** — per Do Not #5. R6's `getUnifiedCashFlowForecast` calls the existing `forecastCashFlow` from `msme-erp/cash-flow-forecast-service` (which uses UniversalInvoice + Bill — cross-vertical) + extends it with per-day forecast, salary outflow from `MsmePayrollRun`, GST/TDS compliance outflow from `R7ComplianceTracker`, 7-day/30-day summaries, threshold checks, divergence %, + event publishing.

2. **Per-day forecast using invoice `dueAt` + bill `dueDate`** — the forecast iterates over the next 30 days, summing inflow from invoices due on each date + outflow from bills due on each date + salary on the next payroll date + GST/TDS on compliance due dates. This gives the owner a day-by-day view of when cash will be tight.

3. **Salary outflow from `MsmePayrollRun`** — projects the average of the last 3 months' `totalNet` as the next month's salary outflow, applied on the last day of the current month. This is a rough estimate — Phase 5 will refine with the actual payroll service.

4. **3-pass reconciliation** — Pass 1 matches by direct `invoiceId` linkage (confidence 1.0), Pass 2 by exact amount within ₹1 (confidence 0.9), Pass 3 by fuzzy amount within 0.5% tolerance (confidence 0.7). Each pass only matches unmatched records from previous passes. This handles the common cases (UPI reference number links, exact amount matches, near-matches with rounding).

5. **`pause_marketing` emits event — does NOT call R5 directly** — per Do Not #1. When the owner approves a `pause_marketing` cash flow action, R6 emits the `cashflow.shortfall_predicted` event. R5 (which subscribes to this event) decides whether to pause campaigns. R6 never calls R5's `pauseCampaign` function directly.

6. **PII-safe event payloads** — the `complaint.logged` handler uses `customerLabel` (truncated to first 8 chars of the customer ID) in event payloads + AiActionLog rows. The `invoice.overdue_pattern` event uses truncated customer IDs. Never phone numbers or names in event bus messages.

7. **Idempotent event handlers** — all 3 event subscription handlers (`po.drafted`, `festival.upcoming`, `complaint.logged`) check for duplicate proposals within 24h before creating new ones. The `po.drafted` handler deduplicates by `poId` in the AiActionLog `reasoningTrace`.

8. **Hourly cron re-registers event subscriptions** — per the serverless cold-start fix from R5 P0-8. The `r6-cash-flow-forecast` cron calls `initializeR6EventSubscriptions()` + `initializeCrossRoleSubscriptions()` at the top of every tick (both idempotent via module-level flags).

## 6. What's next — Phase 3

Phase 3 (Anomaly Detection + Cross-Agent Orchestration) depends on:
- `getUnifiedCashFlowForecast` (Phase 2) ✅ — for `cashflow_divergence` anomaly
- `publishCashflowAnomaly` (Phase 2) ✅ — for anomaly routing
- `initializeR6EventSubscriptions` (Phase 2) ✅ — to extend with 4 more subscriptions

Phase 3 will:
1. Add the `R6AnomalyAlert` Prisma model.
2. Build `anomaly-detector.ts` with 7 detectors (revenue, expense, supplier_price_hike, stock_discrepancy, khaata_spike, cashflow_divergence, refund_cluster_per_staff).
3. Build `orchestrator.ts` — `routeAnomalyToAgent(anomaly)` (routes to R1/R4/R5/R7 based on anomaly type).
4. Add the `r6-every-15-min-tick` cron (9 AM-9 PM IST).
5. Implement 4 more event subscriptions (`stock.critical`, `churn.risk`, `campaign.proposed`, `broadcast.sent`).
6. Wire the `initialize-on-activation` hook.
7. Add 2 API routes (`r6/anomalies`, `r6/anomalies/[id]/resolve`).

---

**END OF R6 PHASE 2 IMPLEMENTATION REPORT.**
