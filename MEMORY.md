# MEMORY.md — R6 Back-Office Manager (Consolidated Session Memory)

**Project:** MindStack AI / TRIPLE A — AI Employee Team
**Subject:** R6 Back-Office Manager — 5th AI Employee (after R1, R7, R5, R4)
**Last Updated:** 2026-10-30
**Author:** MindStack AI / TRIPLE A

---

## 1. Why R6 Was Selected

R6 Back-Office Manager was selected as the 5th AI Employee for three reasons:

### 1.1 R3 Decommission Left a Financial-Back-Office Gap

R3 Customer Service was decommissioned earlier this year due to overlap with R7 Personal Assistant. R7 absorbed R3's customer service responsibilities (complaint handling, ticket routing, sentiment tracking). But R3's financial responsibilities — cash-flow monitoring, anomaly detection, GST/TDS filings — were not reassigned. R6 formally subsumes these. Without R6, the platform has a financial-back-office gap that no other AI Employee covers.

### 1.2 Back-Office Is the Highest Time-Sink for Indian Small Business Owners

User research with Indian small business owners across 9 verticals (kirana, restaurant, salon, electronics, pharmacy, coaching, MSME, real estate, travel/agency) showed that the daily back-office work (reports, reminders, GST/TDS, payroll, cash-flow monitoring) consumes 15-20 hours per month on average. This is more than marketing (R5's domain, ~10 hours) or inventory (R4's domain, ~8 hours). R6 targets the largest time-sink.

### 1.3 Proposal-Driven Pattern Proven by R5/R4

R5 Marketer and R4 Inventory Manager proved that the proposal-driven pattern (run on crons, detect opportunities, generate `AiActionProposal` rows, surface in Pending Proposals, execute on approval) works for non-conversational AI Employees. R6 follows the same proven pattern. The implementation risk is low because the architecture is already proven.

### 1.4 Pricing + Positioning

R6 is priced at **₹1,499/month**, the same as R1, R7, R5, R4. Positioning: "AI Operations & Compliance Manager" — the operational backbone of the AI Employee team. Target: Indian small business owners across 9 verticals. Differentiator vs Tally/Zoho/ClearTax: proposal-driven (no manual data entry). Differentiator vs generic AI: deeply integrated with the MindStack platform.

---

## 2. All Deliverables (11 Files)

| # | File | Path | Approx. LOC |
|---|---|---|---|
| 1 | Research Report | `/home/z/my-project/R6-PRD-RESEARCH-REPORT.md` | ~600 |
| 2 | PRD | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` | ~650 |
| 3 | Phase 1A Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-1A-PROMPT.md` | ~220 |
| 4 | Phase 1B Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-1B-PROMPT.md` | ~190 |
| 5 | Phase 2 Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-2-PROMPT.md` | ~200 |
| 6 | Phase 3 Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-3-PROMPT.md` | ~190 |
| 7 | Phase 4 Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-4-PROMPT.md` | ~170 |
| 8 | Phase 5 Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-5-PROMPT.md` | ~190 |
| 9 | Phase 6 Prompt | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-6-PROMPT.md` | ~210 |
| 10 | Master README | `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASES-MASTER-README.md` | ~50 |
| 11 | MEMORY (this file) | `/home/z/my-project/MEMORY.md` | ~300 |

**Total: 11 files, ~3,000 LOC of documentation.**

---

## 3. New Prisma Models (3 Models — Full Definitions)

### 3.1 R6BackOfficePreferences (Phase 1A)

```prisma
model R6BackOfficePreferences {
  id                       String   @id @default(cuid())
  tenantId                 String   @unique
  approvedProposalTypes    String?  // JSON: { "daily_report": 0.9, "gst_filing": 0.8 }
  preferredReportTime      String?  // "09:00"
  preferredReminderChannel String?  // "whatsapp" | "sms" | "email"
  escalationLevel          Int      @default(5)
  ignoredOpportunities     String?  // JSON: ["cashflow_shortfall", "refund_cluster"]
  autoApproveDailyReport   Boolean  @default(false)
  autoApproveReminders     Boolean  @default(false)
  lastDailyReportAt        DateTime?
  lastGstFilingAt          DateTime?
  lastTdsFilingAt          DateTime?
  lastPayrollAt            DateTime?
  createdAt                DateTime @default(now())
  updatedAt                DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}
```

Add to `Tenant`: `r6BackOfficePreferences R6BackOfficePreferences?`

### 3.2 R6AnomalyAlert (Phase 3)

```prisma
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

Add to `Tenant`: `r6AnomalyAlerts R6AnomalyAlert[]`

### 3.3 R6BackOfficePerformance (Phase 5)

```prisma
model R6BackOfficePerformance {
  id                    String   @id @default(cuid())
  tenantId              String
  monthYear             String   // "2026-10"
  proposalType          String
  proposalsCreated      Int      @default(0)
  proposalsApproved     Int      @default(0)
  proposalsRejected     Int      @default(0)
  proposalsAutoExec     Int      @default(0)
  actionsExecuted       Int      @default(0)
  actionsSucceeded      Int      @default(0)
  actionsFailed         Int      @default(0)
  costPaise             Int      @default(0)
  valueDeliveredPaise   Int      @default(0)
  forecastAccuracyPct   Float?
  avgApprovalLatencyHrs Float?
  ownerSatisfactionScore Float?
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@unique([tenantId, monthYear, proposalType])
  @@index([tenantId])
  @@index([monthYear])
}
```

Add to `Tenant`: `r6BackOfficePerformance R6BackOfficePerformance[]`

---

## 4. New Cron Endpoints (4 Crons)

| # | Route | Schedule | Purpose | Phase |
|---|---|---|---|---|
| 1 | `/api/v1/cron/r6-daily-tick` | Daily at 9 AM IST | Daily back-office intelligence run — 6 detectors + proposal generation | 1A |
| 2 | `/api/v1/cron/r6-every-15-min-tick` | Every 15 min, 9 AM-9 PM IST | Real-time anomaly detection — 7 detectors + cross-agent routing | 3 |
| 3 | `/api/v1/cron/r6-compliance-check` | Daily at 8 AM IST | Compliance pre-flight — 6 sources + filing proposals | 4 |
| 4 | `/api/v1/cron/r6-cash-flow-forecast` | Hourly | Unified cash-flow forecast + shortfall/anomaly events | 2 |

All crons require `?secret=R6_CRON_SECRET` env var (401 if missing or wrong).

---

## 5. New API Routes (17 Routes — 20 with Dashboard Pagination)

| # | Route | Method | Purpose | Phase |
|---|---|---|---|---|
| 1 | `/api/v1/r6/proposals` | GET | List pending R6 proposals | 1B |
| 2 | `/api/v1/r6/proposals/[id]/approve` | POST | Approve an R6 proposal | 1B |
| 3 | `/api/v1/r6/proposals/[id]/reject` | POST | Reject an R6 proposal | 1B |
| 4 | `/api/v1/r6/dashboard/overview` | GET | Back-Office summary cards | 1B |
| 5 | `/api/v1/r6/preferences` | GET | Get R6 preferences | 1B |
| 6 | `/api/v1/r6/preferences` | PATCH | Update R6 preferences | 1B |
| 7 | `/api/v1/r6/cash-flow/forecast` | GET | Unified cash-flow forecast | 2 |
| 8 | `/api/v1/r6/cash-flow/anomalies` | GET | Cash-flow anomalies (7 days) | 2 |
| 9 | `/api/v1/r6/invoices/overdue` | GET | Overdue invoices + patterns | 2 |
| 10 | `/api/v1/r6/bills/upcoming` | GET | Upcoming + overdue bills | 2 |
| 11 | `/api/v1/r6/anomalies` | GET | List R6 anomaly alerts | 3 |
| 12 | `/api/v1/r6/anomalies/[id]/resolve` | POST | Resolve an anomaly | 3 |
| 13 | `/api/v1/r6/compliance/calendar` | GET | Compliance calendar (6 sources) | 4 |
| 14 | `/api/v1/r6/compliance/gstr1` | GET | Generate cross-vertical GSTR-1 | 4 |
| 15 | `/api/v1/r6/roi` | GET | R6 monthly ROI | 5 |
| 16 | `/api/v1/r6/dashboard/proposals` | GET | Paginated proposals (dashboard) | 6 |
| 17 | `/api/v1/r6/dashboard/reminders` | GET | Paginated reminders (dashboard) | 6 |
| 18 | `/api/v1/r6/dashboard/tickets` | GET | Paginated tickets (dashboard) | 6 |

(PRD §7 enumerates the 17 primary routes; the 3 dashboard pagination routes in Phase 6 bring the total to 20.)

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

---

## 6. New Event Bus Topics (7 Publications)

| # | Topic | When | Subscribers | Phase |
|---|---|---|---|---|
| 1 | `cashflow.shortfall` | 7-day forecast balance < redThreshold | R5 (pause campaigns), R7 (alert owner) | 2 |
| 2 | `cashflow.anomaly` | Cash-flow diverges > 20% from forecast | R7 (alert owner) | 2 |
| 3 | `compliance.deadline_approaching` | Any compliance deadline within 7 days | R5 (hold campaigns), R7 (briefing) | 2 |
| 4 | `anomaly.detected` | Any anomaly detector fires | R7 (alert owner), R4 (stock anomalies) | 3 |
| 5 | `review.draft_ready` | Daily report composed | R7 (next briefing) | 1A |
| 6 | `ticket.ai_created` | R6 auto-creates a support ticket | R7 (briefing) | 2 |
| 7 | `payroll.disbursed` | Payroll proposal approved + executed | R7 (briefing) | 5 |

(Plus `compliance.deadline_missed` from Phase 4 — a variant of #3 for missed deadlines, total 8 publications.)

---

## 7. Event Subscriptions (7 Subscriptions)

| # | Topic | Source | R6 Action | Phase |
|---|---|---|---|---|
| 1 | `po.drafted` | R4 | Records PO as future cash outflow | 2 |
| 2 | `festival.upcoming` | R7 | Pre-schedules staff + inventory for festival | 2 |
| 3 | `complaint.logged` | R1 | Records refund liability in cash-flow forecast | 2 |
| 4 | `stock.critical` | R4 | Checks cash-flow impact of emergency reorder | 3 |
| 5 | `churn.risk` | R7 | Evaluates if dunning should be paused for that customer | 3 |
| 6 | `campaign.proposed` | R5 | Checks compliance implications | 3 |
| 7 | `broadcast.sent` | R5 | Logs marketing cost in cash-flow forecast | 3 |

---

## 8. Opportunity Detectors (12 Detectors)

### 8.1 Daily Tick Detectors (6 — Phase 1A)

| # | Detector | Severity | Action type |
|---|---|---|---|
| 1 | `detectDailyReport` | low | daily_report |
| 2 | `detectOverduePaymentReminder` | medium | reminder |
| 3 | `detectCashFlowShortfall` | high | cashflow_action |
| 4 | `detectGstDueSoon` | medium | compliance_filing |
| 5 | `detectTdsDueSoon` | medium | compliance_filing |
| 6 | `detectStaffScheduleGap` | low | staff_schedule |

### 8.2 Every-15-Min Anomaly Detectors (7 — Phase 3)

| # | Detector | Severity | Routed to |
|---|---|---|---|
| 7 | `detectRevenueAnomaly` | high | R7 |
| 8 | `detectExpenseAnomaly` | medium | R7 |
| 9 | `detectSupplierPriceHike` | medium | R4 |
| 10 | `detectStockDiscrepancy` | high | R4 |
| 11 | `detectKhaataSpike` | medium | R7 |
| 12 | `detectCashflowDivergence` | high | R7 |
| 13 | `detectRefundClusterPerStaff` | medium | R7 |

(The cash-flow shortfall appears in both lists because the daily tick does a deep forecast + the every-15-min tick does a quick check.)

---

## 9. Module File Tree (15 New Files)

```
src/lib/r6-backoffice/
├── initialization.ts                  (Phase 1A) — initializeR6OnActivation + seedR6ComplianceItems
├── vertical-dispatchers.ts            (Phase 1A) — 5 per-vertical dispatchers
├── context-builder.ts                (Phase 1A) — buildR6BackOfficeContext
├── opportunity-detector.ts            (Phase 1A) — 6 daily detectors + detectAllOpportunities
├── proposal-generator.ts             (Phase 1A) — generateProposal + generateAllProposals (24h dedup + LLM title/desc)
├── event-subscriptions.ts             (Phase 1A stub → Phase 2 + 3 real) — registerR6EventSubscriptions
├── event-publishing.ts                (Phase 1A) — publishR6Event + publishReviewDraftReady (+ Phase 2: 4 more)
├── daily-report-composer.ts           (Phase 1B) — composeDailyBackOfficeReport + getReportLanguage + generateReportSummary
├── cash-flow-monitor.ts               (Phase 2) — getUnifiedCashFlowForecast
├── bill-manager.ts                    (Phase 2) — getUpcomingBills + getOverdueBills + proposeBillPayment
├── invoice-manager.ts                 (Phase 2) — detectInvoiceOverduePattern + getOverdueInvoices
├── reconciliation-engine.ts           (Phase 2) — reconcileSettlements + proposeReconciliationReview
├── anomaly-detector.ts                (Phase 3) — 7 anomaly detectors + detectAllAnomalies
├── orchestrator.ts                    (Phase 3) — routeAnomalyToAgent + resolveAnomalyAlert
├── gst-manager.ts                     (Phase 4) — composeCrossVerticalGstr1 + generateGstr1Report + generateGstr3bReport
├── tds-manager.ts                     (Phase 4) — computeTdsReturn + generateTdsReturnReport
├── compliance-dashboard.ts            (Phase 4) — getComplianceCalendar
├── staff-coordinator.ts               (Phase 5) — generateShiftSchedule + handleLeaveRequest + sendShiftReminder
├── payroll-calculator.ts              (Phase 5) — calculatePayroll (per-vertical dispatch)
├── roi-service.ts                     (Phase 5) — getR6MonthlyROI + getR6ROITrend + formatR6ROISummary
├── learning-service.ts                (Phase 1B stub → Phase 5 full) — trackProposalOutcome + computeR6Preferences + shouldSuppressOpportunity
├── forecast-accuracy-tracker.ts       (Phase 5) — recordForecastVsActual + computeForecastAccuracy
├── performance-tracker.ts             (Phase 1B stub → Phase 5 full) — trackR6Execution
└── executors/
    ├── reminder-executor.ts           (Phase 1B) — executeReminderProposal
    ├── daily-report-executor.ts       (Phase 1B) — executeDailyReportProposal
    ├── cash-flow-executor.ts          (Phase 2) — executeCashFlowProposal
    ├── compliance-executor.ts         (Phase 4) — executeR6ComplianceProposal
    ├── payroll-executor.ts            (Phase 5) — executePayrollProposal
    └── staff-schedule-executor.ts     (Phase 5) — executeStaffScheduleProposal

src/app/api/v1/cron/
├── r6-daily-tick/route.ts             (Phase 1A)
├── r6-cash-flow-forecast/route.ts     (Phase 2)
├── r6-every-15-min-tick/route.ts      (Phase 3)
└── r6-compliance-check/route.ts       (Phase 4)

src/app/api/v1/r6/
├── proposals/route.ts                          (Phase 1B)
├── proposals/[id]/approve/route.ts              (Phase 1B)
├── proposals/[id]/reject/route.ts              (Phase 1B)
├── dashboard/overview/route.ts                 (Phase 1B)
├── preferences/route.ts                        (Phase 1B — GET + PATCH)
├── cash-flow/forecast/route.ts                 (Phase 2)
├── cash-flow/anomalies/route.ts                (Phase 2)
├── invoices/overdue/route.ts                   (Phase 2)
├── bills/upcoming/route.ts                     (Phase 2)
├── anomalies/route.ts                          (Phase 3)
├── anomalies/[id]/resolve/route.ts             (Phase 3)
├── compliance/calendar/route.ts                (Phase 4)
├── compliance/gstr1/route.ts                   (Phase 4)
├── roi/route.ts                                (Phase 5)
├── dashboard/proposals/route.ts                (Phase 6)
├── dashboard/reminders/route.ts                (Phase 6)
└── dashboard/tickets/route.ts                  (Phase 6)

src/components/dashboard/tabs/
├── r6-backoffice-sub-tab.tsx                   (Phase 6)
└── backoffice-tab.tsx                          (Phase 6 — consolidator)
```

Plus modifications to:
- `prisma/schema.prisma` (3 new models + 3 Tenant relation fields).
- `src/lib/ai-employee/approval-workflow.ts` (R6 branch in routeExecution — Phase 1B).
- `src/lib/ai-employee/activation-hooks.ts` (R6 activation hook — Phase 3).
- `src/lib/store.ts` (add `"backoffice"` to DashboardTab — Phase 6).
- `src/components/dashboard/dashboard-view.tsx` (BACKOFFICE_TAB in COMMON_NAV — Phase 6).
- `src/lib/copilot/tool-catalogue.ts` (5 new tools — Phase 6).
- `src/lib/copilot/tool-handlers.ts` (5 new handlers — Phase 6).
- `src/lib/kirana/kirana-gst-report.ts` (mark @deprecated — Phase 4).

---

## 10. 6-Phase LOC + Test Budget

| Phase | Name | LOC | Tests | Cumulative LOC | Cumulative Tests |
|---|---|---|---|---|---|
| 1A | Back-Office Intelligence Engine | ~1,400 | ~50 | 1,400 | 50 |
| 1B | Daily Reports + Reminders | ~1,100 | ~40 | 2,500 | 90 |
| 2 | Cash Flow + Bills/Invoices + First Event Bus | ~1,300 | ~50 | 3,800 | 140 |
| 3 | Anomaly Detection + Cross-Agent Orchestration | ~1,100 | ~40 | 4,900 | 180 |
| 4 | GST/TDS Compliance + Filing Automation | ~1,000 | ~30 | 5,900 | 210 |
| 5 | Staff + Payroll + ROI + Learning Loop | ~1,200 | ~40 | 7,100 | 250 |
| 6 | Dashboard + Multilingual + Edge Cases (FINAL) | ~1,300 | ~50 | 8,400 | 300 |

(Total LOC slightly exceeds ~7,400 because each phase's estimate is rounded; the actual target is ~7,400-8,400 LOC, ~300 test assertions.)

---

## 11. Next Session Instructions

### 11.1 Start with Phase 1A Implementation

The next session should:
1. Read this MEMORY.md first to restore context.
2. Read `/home/z/my-project/R6-PRD-RESEARCH-REPORT.md` for the full research.
3. Read `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` for the 15-section PRD.
4. Read `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASE-1A-PROMPT.md` for the Phase 1A implementation steps.
5. Begin implementing Phase 1A: `R6BackOfficePreferences` Prisma model → `initialization.ts` → `vertical-dispatchers.ts` → `context-builder.ts` → `opportunity-detector.ts` → `proposal-generator.ts` → `event-subscriptions.ts` stub → `event-publishing.ts` → `cron/r6-daily-tick` route.
6. Run `tests/r6-phase-1a.test.ts` (will need to be created) → verify all 24 scenarios pass.
7. Move to Phase 1B once Phase 1A is complete + tests pass.

### 11.2 Implementation Order (Strict)

Phases MUST be implemented in order: 1A → 1B → 2 → 3 → 4 → 5 → 6. Each phase depends on the previous. Do NOT skip phases or implement them out of order.

### 11.3 Test Coverage Requirement

Each phase's test file (`tests/r6-phase-{N}.test.ts`) MUST pass with the full assertion count from the phase prompt's Step "Tests" section. The last test row in each phase is "All source files exist + exports | 10" — this verifies the source files were created + the expected exports are present.

### 11.4 After Phase 6: Validation + Production Readiness

After Phase 6, run a deep validation pass (similar to R7's "Phase 7 deep validation") to:
- Verify all 12 detectors fire correctly across all 9 verticals.
- Verify the event bus publications + subscriptions work end-to-end.
- Verify the dashboard tab renders correctly in all 12 languages.
- Verify all 15+ edge cases are handled gracefully.
- Verify the ROI computation returns sensible numbers.

---

## 12. Key Design Principles

### 12.1 Proposal-Driven (NOT Conversation-Driven)

R6 is proposal-driven (like R5/R4), not conversation-driven (like R7). It runs on crons + event subscriptions, generates `AiActionProposal` rows, surfaces them in Pending Proposals, and executes on approval. R6 does NOT have a conversation interface. This matches R5 and R4 architecture.

### 12.2 Tier 1 Auto-Approve for Low-Severity Actions

Daily reports + Level 1-2 reminders are `autonomyTier: 1` (auto_execute) **only if** `autoApproveDailyReport` / `autoApproveReminders` is enabled in `R6BackOfficePreferences` (default `false`). Everything else (GST/TDS filings, payroll, Level 3-5 dunning, cash-flow actions, staff schedules) is `autonomyTier: 2` (approval_gated).

### 12.3 Subsumes R3's Legacy Financial Responsibilities

R3 Customer Service was decommissioned. R7 absorbed R3's customer service responsibilities. R6 formally subsumes R3's financial responsibilities (cash-flow monitoring, anomaly detection, GST/TDS filings). This is documented in the PRD §1 (Executive Summary).

### 12.4 Cross-Agent Coordination via Event Bus

R6 sits at the intersection of all 4 other AI Employees + the Copilot + the Dashboard. It publishes 7-8 event topics + subscribes to 7 event topics. The orchestrator (`routeAnomalyToAgent`) routes anomalies to R1/R4/R5/R7 based on type. R6 never directly calls other AI Employees' functions — it only emits events that they subscribe to.

### 12.5 Multilingual via R7's Module

R6 reuses `src/lib/r7-assistant/multilingual.ts` (from R7 Phase 6) for language detection + system prompt suffixes. R6 supports 12 Indian languages + Hinglish. R6 does NOT maintain its own multilingual module — it reuses R7's.

### 12.6 Reuse Existing Services Where Possible

R6 wraps existing services (`msme-erp/cash-flow-forecast-service.ts`, `gst/gstr1-service.ts`, `gst/gstr3b-service.ts`, `tds/tds-return-service.ts`, `compliance/compliance-calendar-service.ts`, `payroll-calculator.ts`, etc.) rather than duplicating them. The 67-file back-office catalog (research report §2) is the inventory of reusable services.

### 12.7 Do Not Rules Enforced

The 10 Do Not rules from PRD §13 are enforced throughout the implementation. Each phase prompt's "CRITICAL — Do Not" section re-iterates the relevant rules for that phase. The most important rules:
- Do NOT file GST/TDS without owner approval.
- Do NOT disburse payroll directly.
- Do NOT send reminders to opted-out customers.
- Do NOT pause marketing campaigns directly (emit the event, R5 decides).
- Do NOT create duplicate proposals (24h dedup).

---

## 13. Cross-Agent Coordination Summary

| R6 ↔ Agent | Direction | Key interactions |
|---|---|---|
| R6 ↔ R1 | Bidirectional | R6 delivers customer-facing reminders via R1's conversation flow; R1 routes GST queries to R6; R1 logs complaints → R6 records refund liability. |
| R6 ↔ R7 | Bidirectional (high traffic) | R6 → R7: daily report delivery, pending proposals, anomaly alerts, compliance deadline approaching, payroll disbursed. R7 → R6: festival pre-scheduling, churn risk evaluation. R6 proposals surface in R7's "show me proposals" WhatsApp command. |
| R6 ↔ R4 | Bidirectional | R6 → R4: stock_discrepancy + supplier_price_hike anomalies routed to R4. R4 → R6: `po.drafted` events (R6 records future cash outflow); `stock.critical` events (R6 checks cash-flow impact of emergency reorder). |
| R6 ↔ R5 | Bidirectional | R6 → R5: `cashflow.shortfall` (R5 pauses campaigns); `compliance.deadline_approaching` (R5 holds campaign launches). R5 → R6: `campaign.proposed` (R6 checks compliance); `broadcast.sent` (R6 logs marketing cost). |
| R6 ↔ Copilot | Bidirectional | R6 runs through the shared `runEmployeeTick` loop. R6 registers 5 Copilot tools (Phase 6) callable by R7 + the owner. |
| R6 ↔ Dashboard | Output only | R6's proposals surface in the existing Pending Proposals panel + the new Back-Office tab (Phase 6, 6 sub-tabs). |

---

## 14. Final Status

- [x] Research complete (R6-PRD-RESEARCH-REPORT.md, ~600 lines).
- [x] PRD complete (15 sections, ~650 lines).
- [x] 7 phase prompts complete (1A, 1B, 2, 3, 4, 5, 6).
- [x] Master README complete (~50 lines).
- [x] MEMORY.md complete (this file, ~300 lines).
- [x] 11 total documentation files written.
- [x] 3 new Prisma models designed (R6BackOfficePreferences, R6AnomalyAlert, R6BackOfficePerformance).
- [x] 4 new cron endpoints designed (r6-daily-tick, r6-every-15-min-tick, r6-compliance-check, r6-cash-flow-forecast).
- [x] 17 new API routes designed (with 3 more dashboard pagination routes in Phase 6).
- [x] 7-8 new event bus topics designed.
- [x] 7 event subscriptions designed.
- [x] 12 opportunity detectors designed (6 daily + 7 anomaly).
- [x] 15-file module tree designed.
- [x] 6-phase LOC + test budget confirmed (~7,400-8,400 LOC, ~300 tests).

**Next session: Begin Phase 1A implementation.**

---

**END OF MEMORY**
