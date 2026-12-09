# R6 Back-Office — Phase 3 Implementation Prompt
## Anomaly Detection + Cross-Agent Orchestration

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.1 (rows 7-12 — anomaly detectors), 3.4 (Cash Flow Forecasting & Anomaly Detection), 5 (Integration Points), 8 (Cron Endpoints).
> **Previous phases:** Phase 1A built the Intelligence Engine. Phase 1B built Daily Reports + Reminders. Phase 2 built Cash Flow + Bills/Invoices + first 3 event subscriptions + 4 event publications + hourly cron.
> **Estimated effort:** 2 weeks, ~1,100 LOC, ~40 test assertions.
> **Goal:** After this phase, R6 has 7 anomaly detectors running every 15 minutes (9 AM-9 PM IST), an orchestrator that routes anomalies to R1/R4/R5/R7 based on type, the `R6AnomalyAlert` model with routing metadata, 4 more event subscriptions, initialize-on-activation hook, and 2 API routes.

---

## MISSION

Phase 1-2 gave R6 the daily + hourly cadence (reports, reminders, cash flow, bills/invoices). But the real-time anomaly detection + cross-agent orchestration is still missing. Right now, the 7 existing anomaly detectors (revenue, expense, supplier price hike, stock discrepancy, khaata spike, refund cluster) run disconnected — they don't write to a unified `R6AnomalyAlert` table, they don't route to other AI Employees, and they're not on a 15-min cron.

This phase adds the `R6AnomalyAlert` Prisma model, connects all 7 anomaly detectors to a unified 15-minute cron, builds the orchestrator (`routeAnomalyToAgent`) that routes anomalies to R1/R4/R5/R7 based on type, implements the 4 remaining event subscriptions, wires the initialize-on-activation hook, and adds 2 API routes.

---

## STEP 1 — Schema Changes

Add 1 new Prisma model to `prisma/schema.prisma`:

```prisma
// ─── R6 Anomaly Alert (Phase 3) ───────────────────────────────────────
model R6AnomalyAlert {
  id                String   @id @default(cuid())
  tenantId          String
  anomalyType       String   // "revenue" | "expense" | "supplier_price_hike" | "stock_discrepancy" | "khaata_spike" | "cashflow_divergence" | "refund_cluster_per_staff"
  severity          String   // "high" | "medium" | "low"
  description       String
  metricValue       Float
  expectedRange     String   // JSON: { "min": 100, "max": 500 }
  detectedAt        DateTime @default(now())
  routedToAgent     String?  // "R1" | "R4" | "R5" | "R7" | null
  routedAt          DateTime?
  resolution        String?  // "acknowledged" | "false_positive" | "resolved" | null
  resolvedAt        DateTime?
  proposalId        String?
  createdAt         DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([anomalyType])
  @@index([detectedAt])
}
```

Add to `Tenant`: `r6AnomalyAlerts R6AnomalyAlert[]`.
Run `bun run db:push`.

---

## STEP 2 — Anomaly Detector (`src/lib/r6-backoffice/anomaly-detector.ts`)

### 2.1 `R6Anomaly` type

```typescript
export interface R6Anomaly {
  anomalyType: "revenue" | "expense" | "supplier_price_hike" | "stock_discrepancy" | "khaata_spike" | "cashflow_divergence" | "refund_cluster_per_staff"
  severity: "high" | "medium" | "low"
  description: string
  metricValue: number
  expectedRange: { min: number; max: number }
  recommendedRoute: "R1" | "R4" | "R5" | "R7" | null
}
```

### 2.2 The 7 detectors

Each: `async function detect{Type}(ctx: R6BackOfficeContext): Promise<R6Anomaly | null>`

| # | Detector | What it checks | Severity | Recommended Route |
|---|---|---|---|---|
| 1 | `detectRevenueAnomaly` | Today's revenue (so far) < 60% of 30-day average for the same weekday, AND it's past noon. | high | R7 (owner alert) |
| 2 | `detectExpenseAnomaly` | An expense category > 200% of 30-day average. | medium | R7 (owner alert) |
| 3 | `detectSupplierPriceHike` | Same SKU from same supplier > 15% price increase vs last purchase. | medium | R4 (reorder strategy) |
| 4 | `detectStockDiscrepancy` | `InventoryItem.quantityInStock` diverges > 20% from system-predicted (predicted = last counted - sold + received). | high | R4 (recount) |
| 5 | `detectKhaataSpike` | Total khaata dues > 150% of 30-day average. | medium | R7 (propose dunning) |
| 6 | `detectCashflowDivergence` | `R6CashFlowForecast.divergencePct > 20%` (from Phase 2). | high | R7 (owner alert) |
| 7 | `detectRefundClusterPerStaff` | Same staff has > 3 refunds in 7 days (vs staff average 0.5/week). | medium | R7 (owner alert) |

### 2.3 `detectAllAnomalies(ctx): Promise<R6Anomaly[]>`

Runs all 7 detectors. Filters out nulls. **Deduplication**: if the same anomaly (same `anomalyType` + same `tenantId`) was detected within the last 24 hours, suppress. Returns max 5 anomalies per run.

### 2.4 Existing detector reuse

Where possible, wraps the existing detectors:
- `msme-erp/revenue-anomaly-detector.ts` for `detectRevenueAnomaly`.
- `msme-erp/expense-anomaly-detector.ts` for `detectExpenseAnomaly`.
- `msme-erp/supplier-price-hike-detector.ts` for `detectSupplierPriceHike`.
- `inventory/stock-discrepancy-detector.ts` for `detectStockDiscrepancy`.
- `kirana/khaata-spike-detector.ts` for `detectKhaataSpike`.
- `cross-vertical/refund-cluster-detector.ts` for `detectRefundClusterPerStaff`.
- `R6CashFlowForecast.divergencePct` (Phase 2) for `detectCashflowDivergence`.

R6 wraps them in a unified interface — does not modify the originals.

---

## STEP 3 — Orchestrator (`src/lib/r6-backoffice/orchestrator.ts`)

### 3.1 `routeAnomalyToAgent(tenantId, anomaly): Promise<R6AnomalyAlert>`

Routes an anomaly to the appropriate AI Employee based on `anomaly.recommendedRoute`:

1. Creates a `R6AnomalyAlert` row (with `routedToAgent` + `routedAt` filled in).
2. Emits the `anomaly.detected` event with the routing info.
3. (Per anomaly type) Triggers the target agent's specific action:
   - **R4 routing** (`stock_discrepancy`, `supplier_price_hike`): emits the underlying event that R4 already subscribes to (`stock.critical` for stock discrepancies, `supplier.price_change` for supplier price hikes — added in Step 5).
   - **R7 routing** (most other anomalies): emits `anomaly.detected` event with `routedToAgent: "R7"` → R7 includes in the next briefing.
   - **R5 routing** (rare — only if a marketing action would address the anomaly): emits the event + R5 decides.
   - **R1 routing** (rare — only for customer-facing anomalies): emits the event + R1 mentions in the next customer conversation.

```typescript
export async function routeAnomalyToAgent(tenantId: string, anomaly: R6Anomaly): Promise<R6AnomalyAlert> {
  const alert = await db.r6AnomalyAlert.create({
    data: {
      tenantId,
      anomalyType: anomaly.anomalyType,
      severity: anomaly.severity,
      description: anomaly.description,
      metricValue: anomaly.metricValue,
      expectedRange: JSON.stringify(anomaly.expectedRange),
      routedToAgent: anomaly.recommendedRoute,
      routedAt: new Date(),
    },
  })

  publishR6Event("anomaly.detected", {
    tenantId,
    anomalyId: alert.id,
    anomalyType: anomaly.anomalyType,
    severity: anomaly.severity,
    description: anomaly.description,
    routedToAgent: anomaly.recommendedRoute,
    detectedAt: new Date().toISOString(),
    source: "r6_backoffice",
  })

  // Per-route specific triggers
  if (anomaly.recommendedRoute === "R4" && anomaly.anomalyType === "stock_discrepancy") {
    publishR6Event("stock.critical", { tenantId, anomalyId: alert.id, ... })
  }
  if (anomaly.recommendedRoute === "R4" && anomaly.anomalyType === "supplier_price_hike") {
    publishR6Event("supplier.price_change", { tenantId, anomalyId: alert.id, ... })
  }

  return alert
}
```

### 3.2 `resolveAnomalyAlert(alertId, resolution): Promise<void>`

Marks an alert as resolved (`resolution`: "acknowledged" | "false_positive" | "resolved") + sets `resolvedAt`. Called by the API route or by R7 (via the dashboard).

---

## STEP 4 — Every-15-Min Cron (`src/app/api/v1/cron/r6-every-15-min-tick/route.ts`)

```
GET/POST /api/v1/cron/r6-every-15-min-tick?secret=R6_CRON_SECRET
```

For each tenant with `AiEmployeeRoleConfig { roleId: "R6", isActive: true }`:
1. Check if current time is between 9 AM and 9 PM IST (skip outside this window).
2. `buildR6BackOfficeContext(tenantId)` (Phase 1A — lightweight version, can be cached for 15 min).
3. `detectAllAnomalies(ctx)`.
4. For each anomaly: `routeAnomalyToAgent(tenantId, anomaly)`.
5. Return: `{ tenantsProcessed, anomaliesDetected, anomaliesRouted }`.

Auth: `?secret=R6_CRON_SECRET` (401 if missing or wrong).

---

## STEP 5 — Event Subscriptions (4 more, replaces Phase 2 stub)

Extend `registerR6EventSubscriptions()` in `src/lib/r6-backoffice/event-subscriptions.ts`:

```typescript
export function registerR6EventSubscriptions(): void {
  // Phase 2 subscriptions (already implemented):
  onEvent("po.drafted", async (payload) => { await recordFutureCashOutflow(...) })
  onEvent("festival.upcoming", async (payload) => { await preScheduleForFestival(...) })
  onEvent("complaint.logged", async (payload) => { await recordRefundLiability(...) })

  // Phase 3 subscriptions (new):
  onEvent("stock.critical", async (payload) => {
    // R4 raised a stock critical alert → R6 checks cash-flow impact of emergency reorder
    await checkCashFlowImpactOfReorder(payload.tenantId, payload.reorderAmount)
  })

  onEvent("churn.risk", async (payload) => {
    // R7 detected churn risk → R6 evaluates if dunning should be paused for that customer
    await evaluateDunningPauseForCustomer(payload.tenantId, payload.customerId)
  })

  onEvent("campaign.proposed", async (payload) => {
    // R5 proposed a campaign → R6 checks compliance implications
    await checkCampaignCompliance(payload.tenantId, payload.campaignId, payload.campaignType)
  })

  onEvent("broadcast.sent", async (payload) => {
    // R5 sent a broadcast → R6 logs the marketing cost in cash-flow forecast
    await logMarketingCost(payload.tenantId, payload.broadcastId, payload.costPaise)
  })
}
```

### 5.1 Helper functions

- `checkCashFlowImpactOfReorder(tenantId, amount)` — adds the reorder to the cash-flow forecast outflow + emits `cashflow.shortfall` if it pushes the balance below red.
- `evaluateDunningPauseForCustomer(tenantId, customerId)` — checks the customer's churn risk + recent complaints; if `churnRiskScore > 80` AND `complaints > 2` in last 30 days, pauses dunning for that customer for 7 days (sets a flag).
- `checkCampaignCompliance(tenantId, campaignId, campaignType)` — checks if the campaign's offer is compliant with GST + pricing regulations; if not, emits a `compliance.deadline_approaching` event with a recommendation to revise.
- `logMarketingCost(tenantId, broadcastId, costPaise)` — adds the marketing cost to the cash-flow forecast outflow for today.

---

## STEP 6 — Initialize-on-Activation Hook

### 6.1 `src/lib/ai-employee/activation-hooks.ts`

Add an R6 activation hook. When `AiEmployeeRoleConfig { roleId: "R6", isActive: true }` is created:

```typescript
export async function onR6Activation(tenantId: string): Promise<void> {
  await initializeR6OnActivation(tenantId)         // Phase 1A
  await seedR6ComplianceItems(tenantId)            // Phase 1A
  registerR6EventSubscriptions()                   // Phase 2 + 3 (full implementation)
  await scheduleFirstR6Ticks(tenantId)             // schedule the first run of each cron
}

export async function onR6Deactivation(tenantId: string): Promise<void> {
  // Unsubscribe from events + cancel scheduled crons for this tenant
  unregisterR6EventSubscriptions()
}
```

### 6.2 Wire into `AiEmployeeRoleConfig` creation

In the existing API route that creates `AiEmployeeRoleConfig` (or in `ai-employee-shared-context.ts`), call `onR6Activation` after creation.

---

## STEP 7 — API Routes (2 routes)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/anomalies` | GET | List R6 anomaly alerts (last 7 days, filterable by `anomalyType` + `severity` + `routedToAgent` + `resolution`) |
| 2 | `/api/v1/r6/anomalies/[id]/resolve` | POST | Resolve an anomaly alert (`resolution`: "acknowledged" / "false_positive" / "resolved") |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

### Route files

- `src/app/api/v1/r6/anomalies/route.ts`
- `src/app/api/v1/r6/anomalies/[id]/resolve/route.ts`

---

## STEP 8 — Tests

Create `tests/r6-phase-3.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R6AnomalyAlert model accessible | 2 |
| 2 | detectRevenueAnomaly flags low revenue | 3 |
| 3 | detectExpenseAnomaly flags high expense | 2 |
| 4 | detectSupplierPriceHike flags price increase | 2 |
| 5 | detectStockDiscrepancy flags divergence | 2 |
| 6 | detectKhaataSpike flags dues spike | 2 |
| 7 | detectCashflowDivergence flags divergence | 2 |
| 8 | detectRefundClusterPerStaff flags cluster | 2 |
| 9 | detectAllAnomalies returns sorted array | 2 |
| 10 | detectAllAnomalies suppresses duplicates (24h) | 2 |
| 11 | routeAnomalyToAgent creates R6AnomalyAlert row | 3 |
| 12 | routeAnomalyToAgent routes revenue anomaly to R7 | 2 |
| 13 | routeAnomalyToAgent routes stock_discrepancy to R4 + emits stock.critical | 3 |
| 14 | routeAnomalyToAgent routes supplier_price_hike to R4 + emits supplier.price_change | 3 |
| 15 | routeAnomalyToAgent emits anomaly.detected event | 2 |
| 16 | resolveAnomalyAlert updates resolution + resolvedAt | 2 |
| 17 | stock.critical subscription checks cash-flow impact | 2 |
| 18 | churn.risk subscription evaluates dunning pause | 3 |
| 19 | campaign.proposed subscription checks compliance | 2 |
| 20 | broadcast.sent subscription logs marketing cost | 2 |
| 21 | onR6Activation calls all init functions | 4 |
| 22 | onR6Deactivation unsubscribes events | 2 |
| 23 | Every-15-min cron requires R6_CRON_SECRET | 2 |
| 24 | Every-15-min cron skips outside 9-21 window | 2 |
| 25 | Every-15-min cron routes anomalies | 3 |
| 26 | GET /api/v1/r6/anomalies returns alerts | 2 |
| 27 | POST /api/v1/r6/anomalies/[id]/resolve updates status | 2 |
| 28 | All source files exist + exports | 10 |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT run anomaly detection outside the 9 AM-9 PM window.** Late-night anomaly alerts would wake the owner for nothing. The cron should silently skip outside the window.
2. **Do NOT create more than 5 anomaly alerts per tenant per 15-min run.** Spamming the owner with 20 alerts defeats the purpose. Max 5, with the highest severity first.
3. **Do NOT route anomalies to R1 unless they are customer-facing.** R1 should only see anomalies that affect a customer conversation (e.g., a refund cluster per staff).
4. **Do NOT modify the existing 7 anomaly detectors.** R6 wraps them in a unified interface — it does not change their internals. If a detector needs changes, file a separate task.
5. **Do NOT pause dunning for a customer indefinitely.** The `churn.risk` subscription should pause for 7 days max — then re-evaluate.

---

## NEXT PHASE HANDOFF

Phase 4 (GST/TDS Compliance + Filing Automation) depends on:
- `R6AnomalyAlert` (Phase 3) — for compliance-related anomalies.
- `R6BackOfficePreferences` (Phase 1A) — for `lastGstFilingAt` / `lastTdsFilingAt`.
- `publishComplianceDeadlineApproaching` (Phase 2) — for compliance events.
- `routeExecution` (Phase 1B) — to wire the `compliance_filing` case.

Phase 4 will:
1. Build the `gst-manager.ts` (`composeCrossVerticalGstr1` + `generateGstr1Report` + `generateGstr3bReport` — replaces the `kirana-gst-report.ts` stub).
2. Build the `tds-manager.ts` (`computeTdsReturn`).
3. Build the `compliance-dashboard.ts` (`getComplianceCalendar` aggregating 6 sources — GST, TDS, PF, ESI, RERA, FSSAI/license).
4. Build the `compliance-executor.ts` (`executeR6ComplianceProposal` for GSTR-1/3B/TDS/PF-ESI/RERA/FSSAI/license).
5. Add the 4th cron `r6-compliance-check` at 8 AM IST.
6. Add 2 API routes (`r6/compliance/calendar`, `r6/compliance/gstr1`).

---

**END OF PHASE 3 PROMPT**
