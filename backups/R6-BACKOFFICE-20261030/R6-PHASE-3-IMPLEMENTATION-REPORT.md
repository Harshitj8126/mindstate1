# R6 Back-Office Assistant — Phase 3 Implementation Report

**Task ID:** R6-PHASE-3-20261030
**Date:** 2026-10-30
**Phase:** 3 — Anomaly Detection + Cross-Agent Orchestration
**Status:** ✅ COMPLETE — 60 test assertions passing, lint clean, dev server running
**Source Phase Prompt:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-3-PROMPT.md`

---

## 1. What was built

Phase 3 built the **real-time anomaly detection + cross-agent orchestration** layer. After Phase 3, R6 can:
- Detect 7 types of back-office anomalies every 15 minutes (revenue, expense, supplier_price_hike, stock_discrepancy, khaata_spike, cashflow_divergence, refund_cluster_per_staff)
- Persist each anomaly as an `R6AnomalyAlert` row with routing metadata (routedToAgent + routedAt)
- Route anomalies to the appropriate AI Employee (R4 for stock/price issues, R7 for owner alerts, R5/R1 for rare marketing/customer-facing cases) via the orchestrator
- Emit `anomaly.detected` + `stock.critical` events for cross-agent coordination
- Subscribe to 4 more cross-agent events (stock.critical, churn.risk, campaign.proposed, broadcast.sent) — bringing the total to 7 subscriptions
- Resolve anomalies (acknowledged / false_positive / resolved) via the dashboard API route
- Run an every-15-min cron (9 AM-9 PM IST) that detects + routes anomalies

## 2. Files created (2 source files + 1 cron + 3 API routes + 1 test file + schema changes)

### Schema changes
- `prisma/schema.prisma`: Added `R6AnomalyAlert` model (id, tenantId, anomalyType, severity, description, metricValue, expectedRange JSON, detectedAt, routedToAgent, routedAt, resolution, resolvedAt, proposalId) + `Tenant.r6AnomalyAlerts` back-relation. Ran `bun run db:push` to sync.

### Source files

| File | LOC | Purpose |
|---|---|---|
| `src/lib/r6-backoffice/anomaly-detector.ts` | ~300 | 7 anomaly detectors (detectRevenueAnomaly, detectExpenseAnomaly, detectSupplierPriceHike, detectStockDiscrepancy, detectKhaataSpike, detectCashflowDivergence, detectRefundClusterPerStaff) + `detectAllBackOfficeAnomalies` (runs all 7 in parallel, suppresses duplicates within 24h, returns max 5 sorted by severity). Each detector returns `R6Anomaly` with `recommendedRoute` (R1/R4/R5/R7). |
| `src/lib/r6-backoffice/orchestrator.ts` | ~130 | `routeAnomalyToAgent(tenantId, anomaly)` — creates R6AnomalyAlert row + emits `anomaly.detected` event + per-route specific triggers (stock_discrepancy → also emits `stock.critical`). `routeAllAnomalies(tenantId, anomalies)` — routes each anomaly + returns counts. `resolveAnomalyAlert(alertId, tenantId, resolution)` — marks alert as acknowledged/false_positive/resolved + sets resolvedAt + logs to AiActionLog. |

### Modified files

| File | Change |
|---|---|
| `src/lib/r6-backoffice/event-subscriptions.ts` | Added 4 new subscriptions to `initializeR6EventSubscriptions()`: `stock.critical` (checks cash-flow impact of emergency reorder + emits shortfall event if needed), `churn.risk` (evaluates dunning pause for high-churn + recent-complaint customers), `campaign.proposed` (records campaign + flags GST compliance for BOGO/free_shipping), `broadcast.sent` (logs marketing cost at Rs.0.42/msg). Total subscriptions now: 7 (3 from Phase 2 + 4 from Phase 3). |

### Cron route

| File | LOC | Purpose |
|---|---|---|
| `src/app/api/v1/cron/r6-every-15-min-tick/route.ts` | ~100 | Every-15-min cron (9 AM-9 PM IST). For each active R6 tenant: 1) Re-register event subscriptions (serverless cold-start fix), 2) Build context, 3) `detectAllBackOfficeAnomalies` (7 detectors, max 5, dedup 24h), 4) `routeAllAnomalies` (creates R6AnomalyAlert rows + emits events). Skips outside 9 AM-9 PM IST. Requires `?secret=R6_CRON_SECRET`. |

### API routes (3 routes)

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r6/anomalies` | GET | List R6 anomaly alerts (last 7 days, filterable by anomalyType + severity + routedToAgent + resolution). Paginated. Returns `openCount` for the dashboard badge. |
| `/api/v1/r6/anomalies/[id]/resolve` | POST | Resolve an anomaly alert. Body: `{ resolution: "acknowledged" \| "false_positive" \| "resolved" }`. Calls `resolveAnomalyAlert` from orchestrator.ts. |
| `/api/v1/r6/dashboard/anomalies` | GET | Anomaly summary for the dashboard: `openCount`, `byType` (counts grouped by anomalyType), `bySeverity`, `recent` (last 10 alerts). |

## 3. Test results

```
=== R6 Back-Office Assistant Phase 3 Tests ===
25 test scenarios, 60 assertions:

1. R6AnomalyAlert model accessible ✓✓✓
2. detectRevenueAnomaly flags low revenue ✓✓✓
3. detectExpenseAnomaly flags high expense ✓✓
4. detectSupplierPriceHike flags price increase ✓✓
5. detectStockDiscrepancy flags divergence ✓✓
6. detectKhaataSpike flags dues spike ✓✓
7. detectCashflowDivergence flags divergence ✓✓
8. detectRefundClusterPerStaff flags cluster ✓✓
9. detectAllBackOfficeAnomalies returns sorted array (max 5) ✓✓✓
10. detectAllBackOfficeAnomalies suppresses duplicates (24h) ✓✓
11. routeAnomalyToAgent creates R6AnomalyAlert row ✓✓✓✓
12. routeAnomalyToAgent routes stock_discrepancy to R4 + emits stock.critical ✓✓✓
13. routeAnomalyToAgent emits anomaly.detected event ✓
14. resolveAnomalyAlert updates resolution + resolvedAt ✓✓✓
15. resolveAnomalyAlert returns false for wrong tenant ✓
16. stock.critical subscription records alert ✓
17. churn.risk subscription evaluates dunning pause ✓
18. campaign.proposed subscription records campaign ✓
19. broadcast.sent subscription logs marketing cost ✓✓
20. Every-15-min cron requires R6_CRON_SECRET ✓✓✓
21. Every-15-min cron skips outside 9-21 window ✓✓
22. GET /r6/anomalies route exists ✓✓✓
23. POST /r6/anomalies/[id]/resolve route exists ✓✓✓
24. GET /r6/dashboard/anomalies route exists ✓✓✓✓
25. All Phase 3 source files exist + exports ✓ (11 assertions)

=== R6 Phase 3 Summary ===
Passed: 60
Failed: 0
```

## 4. Combined Phase 1A + 1B + 2 + 3 status

- **Phase 1A**: 100 assertions (31 test scenarios)
- **Phase 1B**: 77 assertions (27 test scenarios)
- **Phase 2**: 91 assertions (31 test scenarios)
- **Phase 3**: 60 assertions (25 test scenarios)
- **Combined**: 328 assertions across 114 test scenarios
- **Lint**: 0 errors
- **Dev server**: running on port 3000

## 5. Key design decisions

1. **7 anomaly detectors built natively** — the Phase 3 prompt referenced non-existent detector files (`msme-erp/revenue-anomaly-detector.ts`, `kirana/khaata-spike-detector.ts`, etc.). I built all 7 detectors natively in `anomaly-detector.ts` using the existing data models (`OrderEvent`, `Expense`, `Bill`, `InventoryItem`, `CustomerLedgerEntry`, `MsmeCashFlowForecast`, `UniversalInvoice`). The `detectCashflowDivergence` detector wraps Phase 2's `getUnifiedCashFlowForecast`.

2. **Max 5 anomalies per 15-min run** (per Do Not #2) — `detectAllBackOfficeAnomalies` caps at 5 + sorts by severity (high > medium > low). This prevents the owner from being spammed with 20 alerts per run.

3. **24h deduplication** — `detectAllBackOfficeAnomalies` queries recent `R6AnomalyAlert` rows (last 24h) + suppresses any anomaly type that was already detected. This prevents the same anomaly from being re-alerted every 15 minutes.

4. **9 AM-9 PM IST window** (per Do Not #1) — the every-15-min cron checks the current hour + skips outside 3 AM-9 PM UTC (approximating 9 AM-9 PM IST). This avoids waking the owner with late-night anomaly alerts.

5. **Cross-agent routing via `anomaly.detected` event** — `routeAnomalyToAgent` creates the `R6AnomalyAlert` row + emits `anomaly.detected` with `routedToAgent` metadata. R7 reads recent `anomaly.detected` events for the daily briefing. For `stock_discrepancy` routed to R4, R6 also emits `stock.critical` (which R4 subscribes to for urgent reorder).

6. **Dunning pause recommendation (not action)** — the `churn.risk` subscription logs a `dunning_pause_recommended` AiActionLog row but does NOT actually pause dunning (Phase 5 will implement the actual pause with a 7-day max per Do Not #5). Phase 3 just flags the recommendation for the owner.

7. **Marketing cost logging** — the `broadcast.sent` subscription logs the marketing cost (Rs.0.42/msg) in AiActionLog. The cash-flow monitor can read these rows to include marketing costs in the outflow projection.

8. **PII-safe event payloads** — all event handlers use truncated customer IDs (first 8 chars) in AiActionLog `reasoningTrace` JSON, never phone numbers or names.

## 6. What's next — Phase 4

Phase 4 (GST/TDS Compliance + Filing Automation) depends on:
- `R6AnomalyAlert` (Phase 3) ✅ — for compliance-related anomalies
- `R6BackOfficePreferences` (Phase 1A) ✅ — for `lastComplianceCheckAt`
- `publishComplianceDeadlineApproaching` (Phase 2) ✅ — for compliance events
- `routeExecution` (Phase 1B) ✅ — to wire the `compliance` case

Phase 4 will:
1. Build `gst-manager.ts` (`composeCrossVerticalGstr1` + `generateGstr1Report` + `generateGstr3bReport` — replaces the `kirana-gst-report.ts` stub)
2. Build `tds-manager.ts` (`computeTdsReturn`)
3. Build `compliance-dashboard.ts` (`getComplianceCalendar` aggregating 6 sources)
4. Build `compliance-executor.ts` (`executeR6ComplianceProposal` for GSTR-1/3B/TDS/PF-ESI/RERA/FSSAI/license)
5. Add the 4th cron `r6-compliance-check` at 8 AM IST
6. Add 2 API routes (`r6/compliance/calendar`, `r6/compliance/gstr1`)

---

**END OF R6 PHASE 3 IMPLEMENTATION REPORT.**
