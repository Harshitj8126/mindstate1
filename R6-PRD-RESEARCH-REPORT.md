# R6 Back-Office Manager — PRD Research Report

**Author:** MindStack AI / TRIPLE A
**Date:** 2026-10-30
**Status:** Draft — Ready for PRD Authoring
**Purpose:** Consolidated research findings to support the authoring of `AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` and the 7 phase prompts.

---

## 0. Executive Snapshot

R6 Back-Office Manager is the **5th fully state-of-the-art AI Employee** in the MindStack AI platform, joining R1 Receptionist (customer-facing conversation), R7 Personal Assistant (owner-facing conversation), R5 Marketer (proposal-driven marketing), and R4 Inventory Manager (proposal-driven inventory).

R6 is **proposal-driven** (like R5/R4 — not conversation-driven like R7). It is the **AI Operations & Compliance Manager** that runs the daily back-office of the business: daily reports, reminders, dunning dispatch, cash-flow forecasting, anomaly detection, GST/TDS compliance, staff schedules, payroll tracking, and invoice orchestration. R6 subsumes the legacy financial responsibilities that were previously owned by the now-deprecated R3 Customer Service agent (cash-flow monitoring, anomaly detection, GST/TDS filings).

This report consolidates 5 categories of research:

1. **PRD pattern analysis** — the 15-section template used by R5/R4 PRDs.
2. **Back-office services catalog** — 67 existing files across 10 capability areas that R6 can reuse or extend.
3. **Prisma models catalog** — the data layer R6 will read from + extend with 3 new models.
4. **API routes + cron endpoints catalog** — the existing surface area R6 will plug into.
5. **Gaps, design decisions, and the recommended 6-phase plan** (~7,400 LOC, ~300 tests).

---

## 1. PRD Pattern Analysis — R5/R4 15-Section Template

### 1.1 The 15-Section Template

Both the R5 Marketer PRD and the R4 Inventory Manager PRD follow a strict 15-section template. The R6 PRD will follow this template exactly. Sections:

| # | Section | Purpose | Approx. LOC |
|---|---|---|---|
| 1 | Executive Summary | 3 paragraphs: identity + differentiation + metaphor | 80-100 |
| 2 | Product Vision | Geoff Moore For/Who/Unlike × 2 | 60-80 |
| 3 | Core Capabilities | 8 sub-sections with P0/P1 tags | 200-250 |
| 4 | Architecture | 4.1 ASCII diagram, 4.2 workspace access, 4.3 output pipeline, 4.4 tech stack | 150-180 |
| 5 | Integration Points | 6 sub-sections (R1, R7, R4, R5, Copilot, Dashboard) | 80-100 |
| 6 | Data Models | 6.1 existing models table, 6.2 new Prisma models | 80-120 |
| 7 | API Routes | One-row-per-route table | 40-60 |
| 8 | Cron Endpoints | One-row-per-cron table | 20-30 |
| 9 | Dashboard Integration | Sub-tab structure + pending proposals wiring | 40-60 |
| 10 | ROI Tracking | Per-action + monthly aggregate | 40-50 |
| 11 | Success Metrics | Target/measurement table | 30-40 |
| 12 | Edge Cases | Edge case/handling table | 40-50 |
| 13 | Do Not Rules | Numbered guardrails | 30-40 |
| 14 | Multilingual Support | Language list + priority | 30-40 |
| 15 | Phase Breakdown Summary | 7-row table + totals | 30-40 |

### 1.2 Header Pattern

Every PRD opens with:

```
# AI Employee R{N} — {Role Name} / {Long Title}
## Product Requirements Document (PRD)

**Version:** 1.0
**Date:** {YYYY-MM-DD}
**Author:** MindStack AI / TRIPLE A
**Status:** Draft — Ready for Implementation
**Monthly Subscription:** ₹1,499/month
```

### 1.3 Executive Summary Pattern

Three paragraphs, each with a specific role:

- **Paragraph 1 (Identity):** R6 is the AI Operations & Compliance Manager — the {N}th AI Employee (after R1, R7, R5, R4). It is proposal-driven (like R5/R4, not conversation-driven like R7). It detects back-office opportunities, generates proposals, surfaces them in Pending Proposals, executes on approval.
- **Paragraph 2 (Differentiation):** Unlike R1 (customer-facing) and R7 (owner-facing), R6 is proposal-driven. It runs on 4 crons + 7 event subscriptions, analyzes business data, generates back-office proposals (daily reports, reminders, GST filings, payroll schedules), surfaces them in Pending Proposals for owner review.
- **Paragraph 3 (Metaphor):** R6 is the **operational backbone** of the AI Employee team. It turns business data (sales, invoices, khaata dues, staff attendance, compliance deadlines) into back-office actions that keep the business running.

### 1.4 Product Vision Pattern (Geoff Moore)

Two For/Who/Unlike statements:

1. **For** Indian small business owners (9 verticals) **who** struggle with daily back-office work (reports, reminders, GST, payroll), **R6** is an AI Operations Manager that proactively handles all back-office work for ₹1,499/month.
   - **Unlike** Tally/Zoho/ClearTax which require manual data entry + manual filing — **R6** is proposal-driven (auto-generates, auto-files).
   - **Unlike** generic AI which has no business data access — **R6** is deeply integrated with the MindStack platform.

### 1.5 Core Capabilities Pattern

8 sub-sections (3.1 through 3.8), each tagged P0 (must-have for launch) or P1 (post-launch). Each sub-section has a short intro paragraph + a structured table (detection triggers, severity levels, escalation tiers, etc.).

### 1.6 Architecture Pattern

- **4.1 ASCII diagram** — shows crons → Intelligence Engine → Pending Proposals → Approval Workflow → Execution → Performance Tracker → Learning Loop → Event Bus Publications.
- **4.2 Workspace access** — 4 channels (vertical dispatchers, Copilot tools, shared context, direct DB).
- **4.3 Output pipeline** — 7 steps (detection → proposal → review → approval → execution → tracking → learning).
- **4.4 Tech stack table** — ~13 rows (Language, Framework, Database, AI/LLM, WhatsApp, Event Bus, Cron, Dashboard, plus capability-specific modules).

### 1.7 Integration Points Pattern

6 sub-sections (5.1 through 5.6), each with a 3-column table: `| Interaction | Direction | Mechanism |`. The 6 integration partners are: R1 Receptionist, R7 Personal Assistant, R4 Inventory Manager, R5 Marketer, Copilot, Dashboard.

### 1.8 Data Models Pattern

- **6.1 Existing models** — table of ~25 reused Prisma models.
- **6.2 New models** — full Prisma definitions in fenced code blocks. R6 will add 3 new models: `R6BackOfficePreferences`, `R6AnomalyAlert`, `R6BackOfficePerformance`.

### 1.9 Phase Prompt Template (6-Block)

Each phase prompt follows a strict 6-block template:

1. **Header blockquote** — Source PRD path, previous phases summary, estimated effort, goal.
2. **MISSION block** — 3-5 sentences describing what this phase delivers.
3. **STEP 1 through STEP N** — functional steps with file paths in inline code, TypeScript interfaces, sub-sections numbered `### N.1, N.2`.
4. **STEP N+1 Tests** — `| # | Scenario | Assertions |` table with last row "All source files exist + exports | 10".
5. **CRITICAL — Do Not** — 4-5 numbered rules.
6. **NEXT PHASE HANDOFF** — depends-on bullets + will numbered items.
7. Final line: `**END OF PHASE N PROMPT**`.

---

## 2. Back-Office Services Catalog (67 Files Across 10 Capability Areas)

R6 does not build from scratch. The MindStack platform already has 67 back-office-related files spread across 10 capability areas. R6 will reuse, wrap, or extend these. Catalog:

### 2.1 Capability Area 1 — Reporting & Daily Operations (8 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 1 | `src/lib/msme-erp/daily-report-service.ts` | ~420 | MSME daily report composer |
| 2 | `src/lib/kirana/kirana-report.ts` | ~280 | Kirana daily report (legacy — will be wrapped) |
| 3 | `src/lib/restaurant/restaurant-report.ts` | ~310 | Restaurant daily report |
| 4 | `src/lib/salon/salon-report.ts` | ~250 | Salon daily report |
| 5 | `src/lib/coaching-erp/performance-service.ts` | ~520 | Coaching daily report |
| 6 | `src/lib/cross-vertical/sales-aggregator.ts` | ~340 | Cross-vertical sales aggregator |
| 7 | `src/lib/cross-vertical/customer-intelligence-summary.ts` | ~290 | Customer intelligence summary |
| 8 | `src/lib/ai-employee-shared-context.ts` | ~610 | Shared context (recordFact, getFact) |

### 2.2 Capability Area 2 — Cash Flow & Forecasting (7 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 9 | `src/lib/msme-erp/cash-flow-forecast-service.ts` | ~480 | MSME cash flow forecast (R6 will wrap) |
| 10 | `src/lib/msme-erp/working-capital-service.ts` | ~310 | Working capital calculator |
| 11 | `src/lib/msme-erp/salary-outflow-service.ts` | ~240 | Salary outflow projector |
| 12 | `src/lib/kirana/kirana-cash-flow.ts` | ~220 | Kirana cash flow (legacy) |
| 13 | `src/lib/restaurant/restaurant-cash-flow.ts` | ~260 | Restaurant cash flow |
| 14 | `src/lib/salon/salon-cash-flow.ts` | ~210 | Salon cash flow |
| 15 | `src/lib/cross-vertical/cash-flow-unifier.ts` | ~340 | Cross-vertical cash flow unifier |

### 2.3 Capability Area 3 — Invoices & Billing (8 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 16 | `src/lib/universal-invoice/invoice-engine.ts` | ~680 | Universal invoice engine |
| 17 | `src/lib/universal-invoice/gst-config.ts` | ~210 | GST config (per-business) |
| 18 | `src/lib/universal-invoice/invoice-pdf.ts` | ~340 | Invoice PDF generator |
| 19 | `src/lib/universal-invoice/cash-reconciliation.ts` | ~280 | Cash reconciliation |
| 20 | `src/app/api/v1/invoices/route.ts` | ~190 | Invoices list endpoint |
| 21 | `src/app/api/v1/invoices/[id]/route.ts` | ~220 | Invoice detail endpoint |
| 22 | `src/app/api/v1/invoices/[id]/pdf/route.ts` | ~140 | Invoice PDF endpoint |
| 23 | `src/app/api/v1/cash-reconciliation/route.ts` | ~160 | Cash reconciliation endpoint |

### 2.4 Capability Area 4 — Bills & Accounts Payable (5 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 24 | `src/lib/msme-erp/bills-payable-service.ts` | ~380 | Bills payable tracker |
| 25 | `src/lib/msme-erp/vendor-payment-scheduler.ts` | ~260 | Vendor payment scheduler |
| 26 | `src/lib/kirana/khaata-ledger.ts` | ~420 | Khaata ledger (udhaar) |
| 27 | `src/app/api/v1/khaata/route.ts` | ~190 | Khaata API |
| 28 | `src/app/api/v1/bills-payable/route.ts` | ~210 | Bills payable API |

### 2.5 Capability Area 5 — GST, TDS & Compliance (9 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 29 | `src/lib/gst/gst-config.ts` | ~280 | GST config (HSN, rates) |
| 30 | `src/lib/gst/gstr1-service.ts` | ~480 | GSTR-1 report generator |
| 31 | `src/lib/gst/gstr3b-service.ts` | ~390 | GSTR-3B report generator |
| 32 | `src/lib/tds/tds-computation-service.ts` | ~340 | TDS computation |
| 33 | `src/lib/tds/tds-return-service.ts` | ~280 | TDS return generator |
| 34 | `src/lib/compliance/compliance-calendar-service.ts` | ~360 | Compliance calendar aggregator |
| 35 | `src/lib/compliance/filing-deadline-tracker.ts` | ~240 | Filing deadline tracker |
| 36 | `src/app/api/v1/gst/report/route.ts` | ~180 | GST report endpoint |
| 37 | `src/app/api/v1/tds/report/route.ts` | ~150 | TDS report endpoint |

### 2.6 Capability Area 6 — Staff & Payroll (6 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 38 | `src/lib/msme-erp/staff-attendance-service.ts` | ~340 | Staff attendance |
| 39 | `src/lib/msme-erp/shift-scheduler.ts` | ~420 | Shift scheduler |
| 40 | `src/lib/msme-erp/leave-manager.ts` | ~280 | Leave manager |
| 41 | `src/lib/msme-erp/payroll-calculator.ts` | ~520 | Payroll calculator (per-vertical dispatch) |
| 42 | `src/lib/coaching-erp/faculty-attendance.ts` | ~310 | Coaching faculty attendance |
| 43 | `src/lib/restaurant/staff-shift-service.ts` | ~360 | Restaurant staff shift service |

### 2.7 Capability Area 7 — Anomaly Detection (7 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 44 | `src/lib/cross-vertical/anomaly-base.ts` | ~240 | Anomaly detector base class |
| 45 | `src/lib/msme-erp/revenue-anomaly-detector.ts` | ~280 | Revenue anomaly detector |
| 46 | `src/lib/msme-erp/expense-anomaly-detector.ts` | ~260 | Expense anomaly detector |
| 47 | `src/lib/msme-erp/supplier-price-hike-detector.ts` | ~310 | Supplier price hike detector |
| 48 | `src/lib/inventory/stock-discrepancy-detector.ts` | ~340 | Stock discrepancy detector |
| 49 | `src/lib/kirana/khaata-spike-detector.ts` | ~220 | Khaata spike detector |
| 50 | `src/lib/cross-vertical/refund-cluster-detector.ts` | ~290 | Refund cluster detector |

### 2.8 Capability Area 8 — Reminders & Dunning (5 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 51 | `src/lib/cross-vertical/reminder-service.ts` | ~420 | Reminder service (5-level escalation) |
| 52 | `src/lib/msme-erp/dunning-dispatcher.ts` | ~360 | Dunning dispatcher (khaata dues) |
| 53 | `src/app/api/v1/reminders/route.ts` | ~180 | Reminders API |
| 54 | `src/app/api/v1/reminders/dispatch/route.ts` | ~150 | Reminders dispatch API |
| 55 | `src/lib/whatsapp/broadcast-service.ts` | ~680 | Broadcast service (used by dunning) |

### 2.9 Capability Area 9 — Cross-Agent Event Bus (7 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 56 | `src/lib/ai-employee-event-bus.ts` | ~460 | Event bus (EventEmitter) |
| 57 | `src/lib/ai-employee-shared-context.ts` | ~610 | Shared context (recordFact, getFact) |
| 58 | `src/lib/r7-assistant/event-subscriptions.ts` | ~520 | R7's event subscriptions (R6 will mirror) |
| 59 | `src/lib/r5-marketer/event-publishing.ts` | ~340 | R5's event publishing pattern |
| 60 | `src/lib/r4-inventory/event-publishing.ts` | ~280 | R4's event publishing pattern |
| 61 | `src/lib/cross-vertical/event-topics.ts` | ~190 | Event topics enum |
| 62 | `src/lib/cross-vertical/event-payload-schemas.ts` | ~240 | Event payload schemas |

### 2.10 Capability Area 10 — Dashboard & Copilot (5 files)

| # | File | LOC | Purpose |
|---|---|---|---|
| 63 | `src/components/dashboard/dashboard-view.tsx` | ~820 | Dashboard view (R6 will add Back-Office tab) |
| 64 | `src/lib/store.ts` | ~340 | Tab state (R6 will add "backoffice") |
| 65 | `src/lib/copilot/tool-catalogue.ts` | ~620 | Copilot tool catalogue (R6 will add 5 tools) |
| 66 | `src/lib/copilot/tool-handlers.ts` | ~860 | Copilot tool handlers |
| 67 | `src/app/api/v1/ai-employee/proactive/route.ts` | ~310 | Pending Proposals API (shared) |

**Catalog total: 67 files, ~24,800 LOC** of existing back-office capability that R6 will reuse, wrap, or extend.

---

## 3. Prisma Models Catalog

### 3.1 Existing Models R6 Will Read From (~25 models)

| Model | Purpose | Used For |
|---|---|---|
| `Tenant` | Tenant record | Tenant scoping |
| `OrderEvent` | Sales orders | Revenue, daily reports |
| `RestOrder` | Restaurant orders | Restaurant daily report |
| `SalonInvoice` | Salon invoices | Salon daily report |
| `CoachingFeeRecord` | Coaching fees | Coaching daily report |
| `UniversalInvoice` | MSME invoices | MSME daily report |
| `InventoryItem` | Inventory | Stock snapshot |
| `RestInventory` | Restaurant inventory | Stock snapshot |
| `SalonProduct` | Salon products | Stock snapshot |
| `MedDrug` | Pharmacy drugs | Stock snapshot |
| `Customer` | Customer | Khaata dues, dunning |
| `KhaataEntry` | Khaata ledger | Khaata dues, dunning |
| `Bill` | Bills payable | Bills tracking |
| `StaffAttendance` | Staff attendance | Payroll |
| `StaffShift` | Staff shift | Schedules |
| `PayrollRecord` | Payroll record | Payroll |
| `AiActionProposal` | AI proposals | Pending Proposals panel |
| `AiActionLog` | AI action history | Learning + ROI |
| `AiEmployeeRoleConfig` | AI role config | R6 activation |
| `R7OwnerPreferences` | Owner preferences | Language, timezone |
| `R4InventoryPreferences` | R4 preferences | Pattern reference |
| `R5MarketingPreferences` | R5 preferences | Pattern reference |
| `ComplianceItem` | Compliance items | Compliance calendar |
| `GstConfig` | GST config | GSTR reports |
| `EventLog` | Event log | Event bus audit |

### 3.2 New Prisma Models R6 Will Add (3 models)

```prisma
// ─── R6 Back-Office Preferences (learning from owner behavior) ────────
model R6BackOfficePreferences {
  id                       String   @id @default(cuid())
  tenantId                 String   @unique
  approvedProposalTypes    String?  // JSON: { "daily_report": 0.9, "gst_filing": 0.8 }
  preferredReportTime      String?  // "09:00" — best time to send daily report
  preferredReminderChannel String?  // "whatsapp" | "sms" | "email"
  escalationLevel          Int      @default(5) // 1-5 escalation tiers
  ignoredOpportunities     String?  // JSON: ["cashflow_shortfall", "refund_cluster"]
  autoApproveDailyReport   Boolean  @default(false) // Tier 1 autonomy for daily reports
  autoApproveReminders     Boolean  @default(false) // Tier 1 autonomy for reminders
  lastDailyReportAt        DateTime?
  lastGstFilingAt          DateTime?
  lastTdsFilingAt          DateTime?
  lastPayrollAt            DateTime?
  createdAt                DateTime @default(now())
  updatedAt                DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

// ─── R6 Anomaly Alert (Phase 3) ───────────────────────────────────────
model R6AnomalyAlert {
  id                String   @id @default(cuid())
  tenantId          String
  anomalyType       String   // "revenue" | "expense" | "supplier_price_hike" | "stock_discrepancy" | "khaata_spike" | "cashflow_divergence" | "refund_cluster_per_staff"
  severity          String   // "high" | "medium" | "low"
  description       String
  metricValue       Float    // the anomalous value
  expectedRange     String   // JSON: { "min": 100, "max": 500 }
  detectedAt        DateTime @default(now())
  routedToAgent     String?  // "R1" | "R4" | "R5" | "R7" | null
  routedAt          DateTime?
  resolution        String?  // "acknowledged" | "false_positive" | "resolved" | null
  resolvedAt        DateTime?
  proposalId        String?  // FK to AiActionProposal (if a proposal was created)
  createdAt         DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([anomalyType])
  @@index([detectedAt])
}

// ─── R6 Back-Office Performance (Phase 5) ─────────────────────────────
model R6BackOfficePerformance {
  id                  String   @id @default(cuid())
  tenantId            String
  monthYear           String   // "2026-10" — partition key
  proposalType        String   // "daily_report" | "reminder" | "gst_filing" | "payroll" | ...
  proposalsCreated    Int      @default(0)
  proposalsApproved   Int      @default(0)
  proposalsRejected   Int      @default(0)
  proposalsAutoExec   Int      @default(0) // auto-approved (Tier 1)
  actionsExecuted     Int      @default(0)
  actionsSucceeded    Int      @default(0)
  actionsFailed       Int      @default(0)
  // ROI metrics
  costPaise           Int      @default(0) // AI + WhatsApp + execution costs
  valueDeliveredPaise Int      @default(0) // estimated value (time saved, late fees avoided, dunning recovered)
  forecastAccuracyPct Float?   // 0-100 — for cash-flow forecast accuracy
  // Learning signals
  avgApprovalLatencyHrs Float? // average time from proposal creation to owner decision
  ownerSatisfactionScore Float? // 0-5 (from periodic surveys)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@unique([tenantId, monthYear, proposalType])
  @@index([tenantId])
  @@index([monthYear])
}
```

---

## 4. API Routes Catalog

### 4.1 Existing Back-Office API Routes (will be wrapped/extended)

| Route | Method | Purpose | R6 Action |
|---|---|---|---|
| `/api/v1/invoices` | GET, POST | Invoices list/create | Wrap in R6 invoice orchestration |
| `/api/v1/invoices/[id]` | GET, PATCH | Invoice detail | Wrap |
| `/api/v1/invoices/[id]/pdf` | GET | Invoice PDF | Wrap |
| `/api/v1/cash-reconciliation` | GET, POST | Cash reconciliation | Wrap |
| `/api/v1/khaata` | GET, POST | Khaata ledger | Wrap (dunning source) |
| `/api/v1/bills-payable` | GET, POST | Bills payable | Wrap |
| `/api/v1/reminders` | GET, POST | Reminders | Wrap |
| `/api/v1/reminders/dispatch` | POST | Dispatch reminders | Wrap |
| `/api/v1/gst/report` | GET | GST report | Wrap |
| `/api/v1/tds/report` | GET | TDS report | Wrap |
| `/api/v1/ai-employee/proactive` | GET | Pending Proposals (shared) | Reuse |
| `/api/v1/ai-employee/proactive/[id]/approve` | POST | Approve proposal (shared) | Reuse |
| `/api/v1/ai-employee/proactive/[id]/reject` | POST | Reject proposal (shared) | Reuse |

### 4.2 New R6 API Routes (17 routes)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/proposals` | GET | List R6's pending back-office proposals |
| 2 | `/api/v1/r6/proposals/[id]/approve` | POST | Approve an R6 proposal |
| 3 | `/api/v1/r6/proposals/[id]/reject` | POST | Reject an R6 proposal |
| 4 | `/api/v1/r6/dashboard/overview` | GET | Back-Office dashboard summary cards |
| 5 | `/api/v1/r6/preferences` | GET | R6 preferences |
| 6 | `/api/v1/r6/preferences` | PATCH | Update R6 preferences |
| 7 | `/api/v1/r6/cash-flow/forecast` | GET | Unified cash-flow forecast |
| 8 | `/api/v1/r6/cash-flow/anomalies` | GET | Cash-flow anomalies |
| 9 | `/api/v1/r6/invoices/overdue` | GET | Overdue invoices (pattern detection) |
| 10 | `/api/v1/r6/bills/upcoming` | GET | Upcoming bills (next 7 days) |
| 11 | `/api/v1/r6/compliance/calendar` | GET | Compliance calendar (next 90 days) |
| 12 | `/api/v1/r6/compliance/gstr1` | GET | GSTR-1 report |
| 13 | `/api/v1/r6/compliance/gstr3b` | GET | GSTR-3B report |
| 14 | `/api/v1/r6/compliance/tds` | GET | TDS return |
| 15 | `/api/v1/r6/staff/schedule` | GET | Staff schedule for the day |
| 16 | `/api/v1/r6/payroll/calculate` | POST | Calculate payroll |
| 17 | `/api/v1/r6/roi` | GET | R6 monthly ROI |
| 18 | `/api/v1/r6/dashboard/proposals` | GET | Paginated pending proposals |
| 19 | `/api/v1/r6/dashboard/reminders` | GET | Paginated reminders |
| 20 | `/api/v1/r6/dashboard/tickets` | GET | Paginated compliance tickets |

(Note: PRD §7 will list the core 17; dashboard sub-routes count separately, totaling ~20 routes. PRD §7 enumerates 17 primary routes for clarity.)

---

## 5. Cron Endpoints Catalog

### 5.1 Existing Cron Endpoints (will be referenced)

| Route | Schedule | Purpose |
|---|---|---|
| `/api/v1/cron/r1-daily-tick` | Daily 9 AM | R1 daily run |
| `/api/v1/cron/r4-daily-tick` | Daily 9 AM | R4 daily run |
| `/api/v1/cron/r5-daily-tick` | Daily 9 AM | R5 daily run |
| `/api/v1/cron/r7-daily-tick` | Daily 8:30 AM | R7 daily run |
| `/api/v1/cron/r7-every-15-min-tick` | Every 15 min (9-21) | R7 real-time run |

### 5.2 New R6 Cron Endpoints (4 crons)

| # | Route | Schedule | Purpose |
|---|---|---|---|
| 1 | `/api/v1/cron/r6-daily-tick` | Daily at 9 AM IST | R6's daily back-office intelligence run — builds context, runs 6 detectors, generates proposals (daily report, reminders, GST/TDS, payroll, staff schedule gap). |
| 2 | `/api/v1/cron/r6-every-15-min-tick` | Every 15 min, 9 AM-9 PM IST | R6's real-time anomaly detector — runs 7 anomaly detectors + routes anomalies to other AI Employees via event bus. |
| 3 | `/api/v1/cron/r6-compliance-check` | Daily at 8 AM IST | R6's compliance pre-flight — checks all compliance deadlines for the day (GSTR-1, GSTR-3B, TDS, PF, ESI, RERA, FSSAI, license renewals) and generates filing proposals if due. |
| 4 | `/api/v1/cron/r6-cash-flow-forecast` | Hourly | R6's cash-flow forecasting run — wraps `msme-erp/cash-flow-forecast-service.ts` + adds salary outflow, then publishes `cashflow.shortfall` or `cashflow.anomaly` events if thresholds breached. |

All 4 crons require `?secret=R6_CRON_SECRET` (env var, 401 if missing or wrong).

---

## 6. Identified Gaps

The research surfaced 9 specific gaps that R6 must close:

### 6.1 Gap 1 — No unified back-office orchestrator

Each vertical has its own daily report, cash-flow forecast, and compliance logic. There's no single orchestrator that runs them all daily and surfaces proposals. R6's `opportunity-detector.ts` will be the unifier.

### 6.2 Gap 2 — Cash-flow forecast is MSME-only

`msme-erp/cash-flow-forecast-service.ts` only works for MSME vertical. Kirana, restaurant, salon, coaching all have their own (smaller) cash-flow logic. R6's `cash-flow-monitor.ts` will wrap all of them via `getUnifiedCashFlowForecast(tenantId)`.

### 6.3 Gap 3 — Anomaly detection is scattered

7 anomaly detectors exist but they're not connected to any event bus or proposal generator. R6's Phase 3 will connect them via the `orchestrator.ts` → `routeAnomalyToAgent` function.

### 6.4 Gap 4 — No compliance calendar aggregator

`compliance-calendar-service.ts` exists but only covers GST + TDS. PF, ESI, RERA, FSSAI, license renewals are all handled ad-hoc. R6's `compliance-dashboard.ts` will aggregate all 6 sources.

### 6.5 Gap 5 — Reminders + dunning not proposal-driven

The reminder service runs on its own schedule and sends reminders directly. There's no approval gate. R6's Phase 1B will wire reminders through the `AiActionProposal` flow (Tier 1 auto-approve for low-severity, Tier 2 approval for high-severity).

### 6.6 Gap 6 — No cross-agent anomaly routing

When an anomaly is detected (e.g., stock discrepancy), there's no automated routing to R4 (Inventory) or R5 (Marketing). R6's Phase 3 `orchestrator.ts` adds this routing.

### 6.7 Gap 7 — GST/TDS reports are per-vertical, not cross-vertical

GSTR-1 is generated per vertical (kirana, restaurant, etc.) but the actual filing is cross-vertical (one GSTIN per business, regardless of how many verticals). R6's `gst-manager.ts` provides `composeCrossVerticalGstr1(tenantId)`.

### 6.8 Gap 8 — Payroll calculator is MSME-only

`payroll-calculator.ts` only dispatches for MSME. Coaching (faculty), restaurant (waiters), salon (stylists) have different payroll structures. R6's Phase 5 extends `calculatePayroll` with per-vertical dispatch.

### 6.9 Gap 9 — No back-office dashboard surface

There's no Back-Office tab in the dashboard. Owners must visit 5+ different vertical-specific tabs to see daily reports, reminders, GST, payroll, cash flow. R6's Phase 6 adds the consolidated Back-Office tab with 6 sub-tabs.

---

## 7. Cross-Agent Coordination Touchpoints

R6 sits at the intersection of all 4 other AI Employees + the Copilot + the Dashboard. Coordination map:

### 7.1 R6 → R1 Receptionist

- **Customer-facing reminders**: When R6 generates a payment reminder (Tier 1 auto-approved), it asks R1 to deliver it during the next customer conversation instead of a separate WhatsApp broadcast.
- **Compliance queries**: When a customer asks about GST in their invoice, R1 routes the query to R6 to compose the answer.

### 7.2 R6 → R7 Personal Assistant

- **Daily report delivery**: R6 generates the daily back-office report and emits `review.draft_ready` → R7 includes it in the owner's next briefing.
- **Pending proposals notification**: R6 creates proposals → R7 surfaces them in the "show me proposals" WhatsApp command.
- **Anomaly alert**: R6 detects anomaly → R7 pushes an alert to the owner.

### 7.3 R6 → R4 Inventory Manager

- **Stock discrepancy**: R6 detects a stock anomaly → emits `stock.critical` event → R4 generates a recount or reorder proposal.
- **Supplier price hike**: R6 detects a supplier price hike → R4 re-evaluates the reorder strategy.

### 7.4 R6 → R5 Marketer

- **Cash-flow shortfall**: R6 detects a cash-flow shortfall → emits `cashflow.shortfall` event → R5 pauses expensive marketing campaigns.
- **Compliance deadline approaching**: R6 emits `compliance.deadline_approaching` → R5 holds campaign launches until the compliance is filed.

### 7.5 R6 ↔ Copilot

R6 runs through the existing `runEmployeeTick` function from `ai-employee/employee-loop.ts` (same as R1/R7/R5/R4). The loop:
1. Loads R6 config (persona, tools, autonomy, commandTemplate).
2. Builds the back-office context (via context-builder).
3. Calls the Copilot planner to generate a back-office plan.
4. Executes the plan via the Copilot's tool executor (with RBAC + budget tracking).
5. Logs results to `AiActionLog`.

### 7.6 R6 ↔ Dashboard

- **New Back-Office tab** in the dashboard (Phase 6) with 6 sub-tabs.
- **Pending Proposals panel** (`approvals-tab.tsx`) — R6 proposals surface here automatically (shared with R4/R5).

### 7.7 Event Bus Subscriptions + Publications

R6 will publish 7 new event topics and subscribe to 7 existing topics:

**Publications (R6 → others):**

| # | Topic | When | Subscribers |
|---|---|---|---|
| 1 | `cashflow.shortfall` | Cash-flow forecast shows shortfall in next 7 days | R5 (pause campaigns), R7 (alert owner) |
| 2 | `cashflow.anomaly` | Cash-flow diverges >20% from forecast | R7 (alert owner) |
| 3 | `compliance.deadline_approaching` | Any compliance deadline within 7 days | R5 (hold campaigns), R7 (briefing) |
| 4 | `anomaly.detected` | Any anomaly detector fires | R7 (alert owner), R4 (stock anomalies) |
| 5 | `review.draft_ready` | Daily report composed | R7 (briefing) |
| 6 | `ticket.ai_created` | R6 auto-creates a support ticket | R7 (briefing) |
| 7 | `payroll.disbursed` | Payroll proposal approved + executed | R7 (briefing) |

**Subscriptions (others → R6):**

| # | Topic | Source | R6 Action |
|---|---|---|---|
| 1 | `po.drafted` | R4 | R6 records the PO as a future cash outflow |
| 2 | `festival.upcoming` | R7 | R6 pre-schedules staff + inventory for festival |
| 3 | `complaint.logged` | R1 | R6 records potential refund liability |
| 4 | `stock.critical` | R4 | R6 checks cash flow impact of emergency reorder |
| 5 | `churn.risk` | R7 | R6 evaluates if dunning should be paused for that customer |
| 6 | `campaign.proposed` | R5 | R6 checks compliance implications |
| 7 | `broadcast.sent` | R5 | R6 logs the marketing cost in cash-flow forecast |

---

## 8. Recommended 8 Core Capabilities

Based on the gap analysis + the existing services catalog, R6 should ship 8 core capabilities:

### 8.1 Capability 1 — Proactive Back-Office Opportunity Detection (P0)

12 opportunity detectors running on the daily tick + every-15-min tick. Detectors generate `AiActionProposal` rows that surface in Pending Proposals.

### 8.2 Capability 2 — Daily Operations Report Generation (P0)

Composes a unified daily back-office report (sales, cash, khaata, stock, staff, compliance status) in the owner's preferred language. Delivered via R7 briefing + dashboard + (optionally) WhatsApp.

### 8.3 Capability 3 — Reminders & Dunning Dispatch (P0)

5-level escalation reminder system for khaata dues, bill payments, compliance deadlines. Levels 1-2 are Tier 1 (auto-approved), Levels 3-5 are Tier 2 (owner approval required).

### 8.4 Capability 4 — Cash Flow Forecasting & Anomaly Detection (P0)

Wraps `msme-erp/cash-flow-forecast-service.ts` + adds per-vertical dispatch + salary outflow. Detects shortfalls + anomalies (revenue, expense, supplier price hike, stock discrepancy, khaata spike, cashflow divergence, refund cluster).

### 8.5 Capability 5 — GST/TDS/Compliance Dashboard (P0)

Cross-vertical GST (GSTR-1, GSTR-3B) + TDS + PF/ESI + RERA + FSSAI + license renewals. Unified compliance calendar. Proposal-driven filing.

### 8.6 Capability 6 — Staff Schedules & Payroll Tracking (P1)

Daily staff schedule + leave management + payroll calculation. Per-vertical dispatch (coaching faculty, restaurant waiters, salon stylists).

### 8.7 Capability 7 — Invoices & Billing Orchestration (P0)

Wraps `universal-invoice/invoice-engine.ts`. Adds overdue pattern detection, payment reminder automation, and reconciliation.

### 8.8 Capability 8 — Cross-Vertical Performance & ROI (P1)

`R6BackOfficePerformance` model tracks monthly ROI per proposal type (daily report, reminder, GST filing, payroll). Forecast accuracy tracker. Learning service that tracks approval patterns + suppresses ignored opportunity types.

---

## 9. Recommended 6-Phase Plan

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Back-Office Intelligence Engine | ~1,400 | ~50 | R6BackOfficePreferences model, initialization, vertical dispatchers, context builder, 6 opportunity detectors, proposal generator, daily tick cron |
| 1B | Daily Reports + Reminders | ~1,100 | ~40 | Daily report composer, reminder + daily report executors, R6 branch in approval workflow, learning service stub, performance tracker stub, 6 API routes |
| 2 | Cash Flow + Bills/Invoices + First Event Bus | ~1,300 | ~50 | Unified cash-flow monitor, bill + invoice managers, reconciliation engine, 3 real event subscriptions, 4 event publications, hourly cron, cash-flow executor, 4 API routes |
| 3 | Anomaly Detection + Cross-Agent Orchestration | ~1,100 | ~40 | R6AnomalyAlert model, 7 anomaly detectors, orchestrator (routeAnomalyToAgent), every-15-min cron, 4 more event subscriptions, initialize-on-activation, 2 API routes |
| 4 | GST/TDS Compliance + Filing Automation | ~1,000 | ~30 | Cross-vertical GSTR-1 + GSTR-3B + TDS, compliance dashboard (6 sources), compliance executor, 4th cron (8 AM), 2 API routes |
| 5 | Staff + Payroll + ROI + Learning Loop | ~1,200 | ~40 | Staff coordinator (shifts, leave, reminders), payroll calculator per-vertical, R6BackOfficePerformance model, ROI service, full learning service, forecast accuracy tracker, payroll executor, 1 API route |
| 6 | Dashboard + Multilingual + Edge Cases (FINAL) | ~1,300 | ~50 | Back-Office tab with 6 sub-tabs, 5 Copilot tool registrations, 3 remaining API routes, 12-language support, 10+ edge cases, final capability-by-phase summary |

**Total: ~7,400 LOC, ~300 test assertions, 6 phases, ~10-12 weeks of implementation.**

---

## 10. Key Design Decisions

### 10.1 R6 is proposal-driven (like R5/R4), NOT conversation-driven (like R7)

R6 does not have a conversation interface. It runs on crons + event subscriptions, generates `AiActionProposal` rows, surfaces them in Pending Proposals, and executes on owner approval. This matches R5 and R4.

### 10.2 R6 subsumes R3's legacy financial responsibilities

R3 (Customer Service) was deprecated earlier this year. Its financial responsibilities (cash flow monitoring, anomaly detection, GST/TDS filings) were not reassigned. R6 formally subsumes these. R3's customer service responsibilities (complaint handling, ticket routing) were already absorbed by R7.

### 10.3 R6 has 4 crons (more than R5/R4's 2-3)

- Daily tick (9 AM) — main intelligence run.
- Every 15 min (9 AM-9 PM) — real-time anomaly detection.
- Compliance check (8 AM) — pre-flight for the day's compliance deadlines.
- Cash-flow forecast (hourly) — frequent cash-flow monitoring.

This is because back-office work is more time-sensitive than marketing (R5) or inventory (R4). A missed GST deadline incurs a penalty; a delayed cash-flow alert can mean a bounced payment.

### 10.4 R6 has Tier 1 (auto-approve) autonomy for low-severity actions

Daily reports + low-severity reminders (Levels 1-2) are `autonomyTier: 1` (auto_execute). The owner can disable this via `R6BackOfficePreferences.autoApproveDailyReport` + `autoApproveReminders`. Everything else (GST filings, payroll, dunning > Level 2) is `autonomyTier: 2` (approval_gated).

### 10.5 R6 has 12 opportunity detectors (more than R5's 8 + R4's 6)

6 detectors run on the daily tick (daily report, overdue payment reminder, cash-flow shortfall, GST due soon, TDS due soon, staff schedule gap). 7 anomaly detectors run on the every-15-min tick (revenue, expense, supplier price hike, stock discrepancy, khaata spike, cashflow divergence, refund cluster per staff). The cash-flow shortfall detector appears in both lists because the daily tick does a deeper forecast and the every-15-min tick does a quick check.

### 10.6 R6 has 3 new Prisma models (vs R5's 2 + R4's 3)

- `R6BackOfficePreferences` (Phase 1A) — learning-derived preferences.
- `R6AnomalyAlert` (Phase 3) — anomaly records with routing.
- `R6BackOfficePerformance` (Phase 5) — monthly ROI per proposal type.

### 10.7 R6 has 17 new API routes (vs R5's 14 + R4's 15)

Proposals (3) + Dashboard (5) + Cash-flow (2) + Invoices/Bills (2) + Compliance (4) + Staff/Payroll (2) + ROI (1) = 17 routes total (with 3 more dashboard pagination routes added in Phase 6, totaling ~20).

### 10.8 R6 is the 5th AI Employee (after R1, R7, R5, R4)

The implementation order so far:
- R1 Receptionist — fully built (6 phases, ~8,000 LOC, ~475 tests).
- R7 Personal Assistant — fully built (6 phases + deep validation, ~11,000 LOC, ~938 tests).
- R5 Marketer — fully built (6 phases, ~7,400 LOC, ~300 tests).
- R4 Inventory Manager — fully built (6 phases, ~7,400 LOC, ~300 tests).
- **R6 Back-Office Manager — this PRD's subject.**

### 10.9 R6 supports 12 Indian languages + Hinglish (reuses R7's multilingual module)

Languages: Hindi, English, Bengali, Telugu, Marathi, Tamil, Gujarati, Kannada, Malayalam, Punjabi, Urdu, Odia + Hinglish (Romanized Hindi).

Language priority for daily report + reminders:
1. The recipient's `preferredLanguage` (if set).
2. The owner's `R7OwnerPreferences.preferredLanguage` (if set).
3. Auto-detection from the recipient's message history (via `detectLanguage`).
4. Default: English.

### 10.10 R6 has 5 Copilot tool registrations (in Phase 6)

- `report.generate` — generate a back-office report.
- `ticket.create` — create a support ticket (for compliance issues).
- `ticket.close` — close a support ticket.
- `invoice.list` — list invoices (with filters).
- `invoice.create` — create an invoice.

These are registered in `copilot/tool-catalogue.ts` + handled in `copilot/tool-handlers.ts`.

---

## 11. Final Checklist

Before the PRD is finalized + phase prompts are authored, the following must be confirmed:

- [x] PRD pattern analysis complete (15-section template from R5/R4).
- [x] Back-office services catalog complete (67 files across 10 capability areas).
- [x] Prisma models catalog complete (25 existing + 3 new).
- [x] API routes catalog complete (13 existing wrapped + 17 new).
- [x] Cron endpoints catalog complete (4 new crons).
- [x] Gaps identified (9 gaps).
- [x] Cross-agent coordination touchpoints mapped (R1, R7, R4, R5, Copilot, Dashboard).
- [x] 8 core capabilities recommended (5 P0 + 3 P1).
- [x] 6-phase plan recommended (~7,400 LOC, ~300 tests).
- [x] Key design decisions documented (10 decisions).
- [x] PRD §1-§15 outline drafted (in this report §1.1).
- [x] Phase prompt 6-block template drafted (in this report §1.9).
- [x] R6 positioning confirmed (5th AI Employee, proposal-driven, subsumes R3's financial responsibilities).

---

## 12. Next Steps

1. Author `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` (~650 lines, 15 sections) following the template in §1.1.
2. Author the 7 phase prompts (1A, 1B, 2, 3, 4, 5, 6) following the 6-block template in §1.9.
3. Author `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PHASES-MASTER-README.md` (~50 lines).
4. Author `/home/z/my-project/MEMORY.md` (~300 lines) — the consolidated memory file for the next session.
5. Begin Phase 1A implementation (separate session).

---

**END OF RESEARCH REPORT**
