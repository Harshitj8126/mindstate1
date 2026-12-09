# AI Employee R6 — Back-Office Manager / Operations & Compliance Manager
## Product Requirements Document (PRD)

**Version:** 1.0
**Date:** 2026-10-30
**Author:** MindStack AI / TRIPLE A
**Status:** Draft — Ready for Implementation
**Monthly Subscription:** ₹1,499/month

---

## 1. Executive Summary

R6 Back-Office Manager is the **AI Operations & Compliance Manager** — the 5th fully state-of-the-art AI Employee in the MindStack AI platform (after R1 Receptionist, R7 Personal Assistant, R5 Marketer, and R4 Inventory Manager). R6 is a **proactive, proposal-driven** AI Employee that runs the daily back-office of the business: composes daily operations reports, dispatches reminders + dunning, forecasts cash flow, detects anomalies, manages GST/TDS/PF/ESI/RERA/FSSAI/license compliance, tracks staff schedules, calculates payroll, and orchestrates invoices + billing — all without the owner lifting a finger.

Unlike R1 (customer-facing conversation) and R7 (owner-facing conversation), R6 is **proposal-driven** (like R5 Marketer and R4 Inventory Manager): it runs on 4 crons + 7 event subscriptions, analyzes business data across 9 verticals, generates back-office proposals (daily reports, reminders, GST filings, payroll runs), and surfaces them in the owner's Pending Proposals panel for review + approval. On approval, R6 executes — composes the report, dispatches the reminder, files the GST return, runs the payroll.

R6 is the **operational backbone** of the AI Employee team. It subsumes the legacy financial responsibilities that were previously owned by the now-deprecated R3 Customer Service agent (cash-flow monitoring, anomaly detection, GST/TDS filings). R6 turns business data (sales, invoices, khaata dues, staff attendance, compliance deadlines) into back-office actions that keep the business running — every day, on time, in 12 Indian languages.

---

## 2. Product Vision

**For** Indian small business owners across 9 verticals (kirana, restaurant, salon, electronics, pharmacy, coaching, MSME, real estate, travel/agency) **who** struggle to keep up with daily back-office work (reports, reminders, GST filings, payroll, cash-flow monitoring) amidst running the business, **R6 Back-Office Manager** is an AI Operations & Compliance Manager that proactively handles all back-office work — generating daily reports in 12 Indian languages, dispatching reminders + dunning, forecasting cash flow, detecting anomalies, managing GST/TDS/PF/ESI compliance, tracking staff schedules, calculating payroll, and orchestrating invoices — all for ₹1,499/month.

**Unlike** Tally, Zoho Books, and ClearTax which require the owner to manually enter data, manually generate reports, and manually file returns, **R6** is proposal-driven — it auto-detects what needs to be done, auto-generates the report or filing, and the owner just reviews and approves with one click.

**Unlike** generic AI assistants (ChatGPT, Gemini) which have no access to the business's data, **R6** is deeply integrated with the MindStack platform — it has direct access to the Copilot's 50+ tools, the customer intelligence database, the universal invoice engine, the khaata ledger, the cross-vertical cash-flow forecast, the compliance calendar, the staff attendance records, the payroll calculator, the cross-agent event bus (receives signals from R1, R7, R4, R5 and sends signals to all of them), and the shared AI Employee execution loop.

---

## 3. Core Capabilities (8 Capabilities)

### 3.1 Proactive Back-Office Opportunity Detection (P0)

R6 proactively detects 12 types of back-office opportunities across 2 cadences:

| # | Opportunity | Detection trigger | Cadence | Action |
|---|---|---|---|---|
| 1 | **Daily report due** | Daily tick fires at 9 AM IST | Daily | Compose + propose the daily back-office report (auto-approve if enabled) |
| 2 | **Overdue payment reminder** | `KhaataEntry.dueDate < today` + `isSettled = false` | Daily | Propose a reminder (Level 1-5 escalation based on days overdue) |
| 3 | **Cash-flow shortfall** | 7-day cash-flow forecast shows balance < threshold | Daily + 15-min | Propose a cash-flow action (delay payment, request credit, pause marketing) |
| 4 | **GST return due soon** | GSTR-1 or GSTR-3B deadline within `complianceLeadDays` (10 days) | Daily | Propose to prepare + file the GST return |
| 5 | **TDS return due soon** | TDS quarterly deadline within `complianceLeadDays` | Daily | Propose to prepare + file the TDS return |
| 6 | **Staff schedule gap** | Staff shift has unassigned slots for tomorrow | Daily | Propose to fill the shift (overtime, temp, owner covers) |
| 7 | **Revenue anomaly** | Today's revenue < 60% of 30-day average for same weekday | 15-min | Generate anomaly alert + route to R7 (owner alert) |
| 8 | **Expense anomaly** | An expense category > 200% of 30-day average | 15-min | Generate anomaly alert + route to R7 |
| 9 | **Supplier price hike** | Same SKU from same supplier > 15% price increase vs last purchase | 15-min | Generate anomaly alert + route to R4 (reorder strategy) |
| 10 | **Stock discrepancy** | `InventoryItem.quantityInStock` diverges > 20% from system-predicted | 15-min | Generate anomaly alert + route to R4 (recount) |
| 11 | **Khaata spike** | Total khaata dues > 150% of 30-day average | 15-min | Generate anomaly alert + propose a dunning campaign |
| 12 | **Refund cluster per staff** | Same staff has > 3 refunds in 7 days (vs staff avg 0.5/wk) | 15-min | Generate anomaly alert + route to R7 (owner alert) |

### 3.2 Daily Operations Report Generation (P0)

R6 composes a unified daily back-office report at 9 AM IST (configurable via `R6BackOfficePreferences.preferredReportTime`). The report covers:

- **Sales summary**: total revenue, total orders, top 5 products, top 5 customers, comparison to yesterday + same weekday last week + same day last month.
- **Cash position**: opening balance, closing balance, cash in hand, bank balance, UPI/card outstanding.
- **Khaata dues**: total outstanding, new dues today, settled today, top 5 defaulters.
- **Inventory snapshot**: total SKUs, low-stock count, out-of-stock count, total inventory value.
- **Staff**: present count, absent count, on-leave count, total salary outflow today (if payroll day).
- **Compliance status**: next 3 deadlines (GST/TDS/PF/ESI/RERA/FSSAI/license) with days remaining.
- **Cash-flow forecast**: 7-day forecast with shortfall warnings.
- **AI Employee activity**: what R1/R7/R5/R4 did yesterday (from `AiActionLog`).

The report is delivered via:
- The owner's R7 daily briefing (highest priority).
- The Back-Office dashboard tab (Overview sub-tab).
- (Optional) WhatsApp if the owner's `R6BackOfficePreferences.preferredReminderChannel = "whatsapp"`.

The report language is determined by the owner's `R7OwnerPreferences.preferredLanguage` (12 languages + Hinglish supported).

### 3.3 Reminders & Dunning Dispatch (P0)

R6 manages a 5-level escalation system for khaata dues, bill payments, and compliance deadlines:

| Level | Trigger | Channel | Tone | Autonomy | Action |
|---|---|---|---|---|---|
| **1 — Gentle reminder** | 1-3 days before due | WhatsApp | Polite ("Just a gentle reminder — your payment of ₹X is due on {date}.") | Tier 1 (auto) | Send + log |
| **2 — Follow-up reminder** | 1-3 days after due | WhatsApp | Friendly ("Following up on your payment of ₹X. Please arrange at your earliest.") | Tier 1 (auto) | Send + log |
| **3 — Firm reminder** | 4-7 days after due | WhatsApp | Firm ("Your payment of ₹X is now overdue. Please settle immediately to avoid late fees.") | Tier 2 (approval) | Propose → owner approves → send |
| **4 — Dunning escalation** | 8-15 days after due | WhatsApp + SMS | Serious ("Your account is now {N} days overdue. Please contact us immediately at {phone}.") | Tier 2 (approval) | Propose → owner approves → send both channels |
| **5 — Final notice** | > 15 days after due | WhatsApp + SMS + Email | Final ("This is a final notice. Your account will be referred to collections if not settled within 48 hours.") | Tier 2 (approval) | Propose → owner approves → send all 3 channels |

R6 uses the existing `reminder-service.ts` + `dunning-dispatcher.ts` + `broadcast-service.ts` infrastructure. The owner can configure the escalation level ceiling via `R6BackOfficePreferences.escalationLevel` (default 5).

### 3.4 Cash Flow Forecasting & Anomaly Detection (P0)

R6 wraps `msme-erp/cash-flow-forecast-service.ts` + extends it with per-vertical dispatch + salary outflow projection. The unified forecast covers:

- **Inflows (next 30 days)**: expected sales (from 30-day average × weekday seasonality), expected khaata settlements, expected invoice payments.
- **Outflows (next 30 days)**: vendor payments (from `Bill` records), salary outflow (payroll days × staff count × avg salary), rent, utilities, GST/TDS/PF/ESI/RERA/FSSAI payments, marketing spend (from R5).
- **Net position**: per-day forecast, cumulative balance, shortfall alerts.

Shortfall alerts fire when the 7-day forecast balance drops below:
- `redThreshold` (default ₹10,000) → `cashflow.shortfall` event published (R5 pauses campaigns, R7 alerts owner).
- `amberThreshold` (default ₹25,000) → owner alerted via R7.

Anomaly detection runs every 15 minutes (see §3.1 #7-#12) and feeds the `R6AnomalyAlert` model with routing metadata.

### 3.5 GST/TDS/Compliance Dashboard (P0)

R6 manages a unified compliance calendar aggregating 6 sources:

| # | Compliance type | Source | Cadence | Lead time |
|---|---|---|---|---|
| 1 | **GSTR-1** (outward supplies) | `gstr1-service.ts` + `GstConfig` | Monthly (11th of next month) | 10 days |
| 2 | **GSTR-3B** (summary return) | `gstr3b-service.ts` + `GstConfig` | Monthly (20th of next month) | 10 days |
| 3 | **TDS return** | `tds-return-service.ts` | Quarterly | 15 days |
| 4 | **PF + ESI** (provident fund + employee state insurance) | `compliance-calendar-service.ts` | Monthly | 7 days |
| 5 | **RERA** (real estate regulatory compliance) | `compliance-calendar-service.ts` | Quarterly (real estate only) | 30 days |
| 6 | **FSSAI** (food safety license) + **trade license + GST registration renewal** | `compliance-calendar-service.ts` | Annual | 30 days |

For each compliance type, R6:
1. Computes the next deadline.
2. If deadline is within lead time, generates a `AiActionProposal` (proposalType: "compliance_filing").
3. Owner approves → R6 composes the filing (GSTR-1, GSTR-3B, TDS, etc.) → owner downloads + uploads to the portal.
4. R6 logs the filing in `R6BackOfficePreferences.lastGstFilingAt` / `lastTdsFilingAt`.

### 3.6 Staff Schedules & Payroll Tracking (P1)

R6 manages staff operations across 4 verticals (MSME, coaching, restaurant, salon):

- **Shift scheduling**: `generateShiftSchedule(tenantId, date)` proposes a shift schedule based on staff availability + forecasted demand. Proposes overtime + temp hiring for gaps.
- **Leave management**: `handleLeaveRequest(tenantId, staffId, leaveRequest)` proposes a coverage plan when a staff member requests leave.
- **Shift reminders**: `sendShiftReminder(tenantId, staffId, shift)` sends a WhatsApp reminder 2 hours before the shift.
- **Payroll calculation**: `calculatePayroll(tenantId, month)` per-vertical dispatch:
  - MSME: `payroll-calculator.ts` (existing).
  - Coaching: `faculty-attendance.ts` + `payroll-calculator.ts` (extended for faculty).
  - Restaurant: `staff-shift-service.ts` + `payroll-calculator.ts` (extended for waiters + tips).
  - Salon: `payroll-calculator.ts` (extended for stylists + commission).

Payroll runs generate a `AiActionProposal` (proposalType: "payroll_run"). Owner approves → R6 generates the payroll sheet → owner disburses.

### 3.7 Invoices & Billing Orchestration (P0)

R6 wraps `universal-invoice/invoice-engine.ts` and adds:

- **Invoice generation**: `generateInvoice(tenantId, customer, items)` — proposal-driven; R6 proposes to generate an invoice after a sale, owner approves, R6 generates + emails.
- **Overdue pattern detection**: `detectInvoiceOverduePattern(tenantId)` — if > 3 invoices from the same customer are overdue, propose a credit-hold.
- **Payment reminder automation**: tied to §3.3 (5-level escalation).
- **Reconciliation**: `reconciliation-engine.ts` reconciles UPI/bank settlements with invoices, flags unmatched.

### 3.8 Cross-Vertical Performance & ROI (P1)

R6 tracks its own performance + ROI in the `R6BackOfficePerformance` model (Phase 5):

- **Per-action ROI**: per proposal type, tracks (proposals created, approved, rejected, auto-executed, actions succeeded, actions failed, cost in paise, value delivered in paise).
- **Monthly aggregate**: net ROI = (value delivered - cost) / cost × 100, per proposal type, per tenant.
- **Forecast accuracy tracker**: tracks how accurate the cash-flow forecasts have been over the last 90 days (predicted vs actual cash balance) → used to improve future forecasts.
- **Owner satisfaction**: periodic (monthly) survey: "How happy are you with R6's back-office work this month? (1-5 stars)" — logged in `ownerSatisfactionScore`.
- **Learning loop**: `learning-service.ts` tracks which proposal types the owner approves vs rejects, computes `computeR6Preferences` (e.g., "owner rejects 5+ 'staff_schedule_gap' proposals → suppress for 30 days"), and `shouldSuppressOpportunity(tenantId, opportunityType)` filters future detections.

---

## 4. Architecture

### 4.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                     R6 Back-Office Architecture                       │
│                                                                      │
│  ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐         │
│  │ Daily Tick │ │ Every 15m  │ │ Compliance │ │ Cash Flow  │         │
│  │ (9 AM IST) │ │ (9-21 IST) │ │ Check 8 AM │ │ Forecast H │         │
│  └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └─────┬──────┘         │
│        │              │              │              │                 │
│        v              v              v              v                 │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │            R6 Back-Office Intelligence Engine                │    │
│  │                                                              │    │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐        │    │
│  │  │  Context      │  │ Opportunity  │  │  Proposal    │        │    │
│  │  │  Builder      │─▶│  Detector    │─▶│  Generator   │        │    │
│  │  │  (sales, cash,│  │  (6 daily +  │  │  (AiAction   │        │    │
│  │  │  khaata, GST, │  │  7 anomaly)  │  │  Proposal)   │        │    │
│  │  │  staff, comp) │  │              │  │              │        │    │
│  │  └──────────────┘  └──────────────┘  └──────┬───────┘        │    │
│  └─────────────────────────────────────────────┼────────────────┘    │
│                                                 │                     │
│                                                 v                     │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │              Pending Proposals Panel                          │    │
│  │  (owner reviews + approves via dashboard, R7, or WhatsApp)    │    │
│  └────────────────────────────┬────────────────────────────────┘    │
│                               │ approve                              │
│                               v                                      │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │              R6 Execution Engine                              │    │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐         │    │
│  │  │  Daily   │ │ Reminder │ │ Cash Flow│ │Compliance│         │    │
│  │  │  Report  │ │ Executor │ │ Executor │ │ Executor │         │    │
│  │  │ Executor │ │          │ │          │ │          │         │    │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────┘         │    │
│  │  ┌──────────┐ ┌──────────┐                                  │    │
│  │  │ Payroll  │ │ Anomaly   │                                  │    │
│  │  │ Executor │ │ Router    │                                  │    │
│  │  └──────────┘ └──────────┘                                  │    │
│  └──────────────────────────────────────────────────────────────┘    │
│                                                                       │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │              R6 Performance Tracker (Phase 5)                  │    │
│  │  (per-action + monthly ROI, forecast accuracy, learning)      │    │
│  └─────────────────────────────────────────────────────────────┘    │
│                                                                       │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │              R6 Learning Service (Phase 5)                    │    │
│  │  (tracks approval patterns, computes preferences, suppresses)  │    │
│  └─────────────────────────────────────────────────────────────┘    │
│                                                                       │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │              Event Bus Publications (7 topics)                 │    │
│  │  cashflow.shortfall, cashflow.anomaly,                         │    │
│  │  compliance.deadline_approaching, anomaly.detected,            │    │
│  │  review.draft_ready, ticket.ai_created, payroll.disbursed     │    │
│  └─────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────┘
```

### 4.2 How R6 accesses the business workspace

R6 accesses the business workspace through 4 channels:

1. **Vertical Dispatchers** (`src/lib/r6-backoffice/vertical-dispatchers.ts`):
   - `getSalesReport(tenantId, businessType, days)` — per-vertical sales (OrderEvent, RestOrder, SalonInvoice, CoachingFeeRecord, UniversalInvoice).
   - `getStaffSchedule(tenantId, businessType, date)` — per-vertical staff schedules (StaffShift, FacultyAttendance, RestaurantStaffShift).
   - `getComplianceItems(tenantId, businessType)` — per-vertical compliance (GST, TDS, PF, ESI, RERA, FSSAI, license).
   - `getKhaataDues(tenantId, businessType)` — khaata ledger balances.
   - `getInventorySnapshot(tenantId, businessType)` — per-vertical inventory (InventoryItem, RestInventory, SalonProduct, MedDrug).

2. **Copilot Tool Catalogue** (`src/lib/copilot/tool-catalogue.ts` + `tool-handlers.ts`) — R6 registers 5 tools (Phase 6):
   - `report.generate` — generate a back-office report.
   - `ticket.create` / `ticket.close` — create + close support tickets (compliance issues).
   - `invoice.list` / `invoice.create` — list + create invoices.

3. **Shared Context** (`src/lib/ai-employee-shared-context.ts`):
   - `recordFact(tenantId, key, value, roleId)` — share back-office insights with other AI Employees.
   - `getFact(tenantId, key)` — read shared facts (stock levels, churn risk, campaign status).
   - `getSentimentTrend(tenantId, customerId?)` — read customer sentiment trends.

4. **Direct DB Access** (via Prisma):
   - `db.aiActionProposal` — R6's pending + approved + rejected proposals.
   - `db.aiActionLog` — action history (for learning + ROI).
   - `db.r6BackOfficePreferences` — R6 preferences (per-tenant).
   - `db.r6AnomalyAlert` — anomaly records + routing (Phase 3+).
   - `db.r6BackOfficePerformance` — monthly ROI per proposal type (Phase 5+).
   - `db.khaataEntry` — khaata dues.
   - `db.bill` — bills payable.
   - `db.complianceItem` — compliance items.
   - `db.gstConfig` — GST configuration.
   - `db.staffAttendance` / `db.staffShift` / `db.payrollRecord` — staff + payroll.
   - `db.universalInvoice` — MSME invoices.

### 4.3 How R6 generates output

R6's output model is **proposal-driven** (not conversation-driven):

1. **Detection**: R6's intelligence engine detects a back-office opportunity (daily report, overdue payment, cash-flow shortfall, GST due, etc.) via the 12 detectors (6 on daily tick + 7 on every-15-min tick).
2. **Proposal generation**: R6 creates an `AiActionProposal` row with:
   - `proposalType`: "daily_report" | "reminder" | "cashflow_action" | "compliance_filing" | "payroll_run" | "staff_schedule" | "invoice" | "anomaly_alert".
   - `title`: human-readable summary (e.g., "Daily Back-Office Report — 2026-10-30").
   - `description`: detailed description with the business rationale.
   - `actionData`: JSON with the full proposal payload.
   - `autonomyTier`: 1 (auto_execute) for daily reports + low-level reminders; 2 (approval_gated) for everything else.
   - `priority`: "high" (cash-flow shortfall, anomaly), "medium" (GST/TDS), "low" (daily report).
   - `roleId`: "R6".
3. **Owner review**: The owner sees the proposal in:
   - The dashboard's Pending Proposals panel (the existing `approvals-tab.tsx`).
   - The Back-Office dashboard tab (Phase 6).
   - R7's "show me proposals" WhatsApp command.
   - R7's daily briefing (which includes pending proposals).
4. **Owner approval**: The owner approves via:
   - The dashboard (click "Approve").
   - R7's WhatsApp command ("approve the daily report").
   - The API route `POST /api/v1/r6/proposals/[id]/approve`.
   - (Tier 1 proposals auto-approve based on `R6BackOfficePreferences.autoApproveDailyReport` etc.)
5. **Execution**: On approval, R6's execution engine:
   - For daily reports: calls `composeDailyBackOfficeReport` → emits `review.draft_ready` event → R7 includes in next briefing.
   - For reminders: calls `reminder-executor` → sends WhatsApp + (for Level 4-5) SMS + email.
   - For cash-flow actions: calls `cash-flow-executor` → delays payments / requests credit / pauses marketing (via `cashflow.shortfall` event).
   - For compliance filings: calls `compliance-executor` → composes GSTR-1/3B, TDS, etc. → owner downloads + uploads to portal.
   - For payroll: calls `payroll-executor` → generates payroll sheet → owner disburses.
6. **Performance tracking**: After execution, R6 tracks results (delivery, settlement, filing, payout) + updates the proposal's `executionResultJson` + `R6BackOfficePerformance`.
7. **Learning**: R6's learning service tracks which proposal types the owner approves vs rejects + adjusts future proposal generation + suppresses ignored opportunity types for 30 days.

### 4.4 Technical Stack

| Layer | Technology | Usage |
|---|---|---|
| **Language** | TypeScript 5 | Strict typing throughout |
| **Framework** | Next.js 16 (App Router) | API routes + dashboard components |
| **Database** | Prisma ORM (SQLite) | All data persistence |
| **AI/LLM** | z-ai-web-dev-sdk (Gemini Flash) | Daily report summaries, anomaly explanations, proposal titles |
| **WhatsApp** | WhatsApp Cloud API | Reminder dispatch (Levels 1-5) + daily report delivery |
| **SMS** | MSG91 / Textlocal | Level 4-5 dunning + compliance deadline alerts |
| **Email** | Resend / Nodemailer | Level 5 final notice + monthly reports |
| **Event Bus** | Node EventEmitter (`ai-employee-event-bus.ts`) | Cross-agent coordination (7 publications + 7 subscriptions) |
| **Cron** | Next.js API routes + external scheduler | 4 crons (daily, every-15-min, compliance, cash-flow) |
| **Dashboard** | React + shadcn/ui + Tailwind CSS 4 | Back-Office dashboard tab (6 sub-tabs) |
| **Cash Flow** | `msme-erp/cash-flow-forecast-service.ts` (480 LOC) | MSME cash-flow forecast (wrapped + extended) |
| **Compliance** | `gst/gstr1-service.ts` + `gst/gstr3b-service.ts` + `tds/tds-return-service.ts` + `compliance/compliance-calendar-service.ts` | GST/TDS/PF/ESI/RERA/FSSAI/license filings |
| **Copilot Loop** | `ai-employee/employee-loop.ts` (287 LOC) | Shared AI Employee execution loop |

---

## 5. Integration Points

### 5.1 Integration with R1 (Receptionist)

| Interaction | Direction | Mechanism |
|---|---|---|
| Customer-facing payment reminder | R6 → R1 | R6 generates a Tier 1 reminder → emits `review.draft_ready` event → R1 delivers it in the next conversation instead of a separate broadcast |
| GST query on invoice | R1 → R6 | Customer asks about GST → R1 routes the query to R6 via shared context → R6 composes the answer |
| Refund logged | R1 → R6 | R1 creates a refund ticket → emits `complaint.logged` event → R6 records the refund liability in the cash-flow forecast |

### 5.2 Integration with R7 (Personal Assistant)

| Interaction | Direction | Mechanism |
|---|---|---|
| Daily report delivery | R6 → R7 | R6 composes the daily report → emits `review.draft_ready` event → R7 includes in the next briefing |
| Pending proposals notification | R6 → R7 | R6 creates a proposal → R7 surfaces it in "show me proposals" WhatsApp command + daily briefing |
| Owner approval via R7 | R7 → R6 | R7's `handleApproveProposalCommand` calls `approveActionProposal` → R6 executes |
| Anomaly alert | R6 → R7 | R6 detects anomaly → emits `anomaly.detected` event → R7 pushes an alert to the owner |
| Festival pre-scheduling | R7 → R6 | R7 detects `festival.upcoming` → R6 pre-schedules staff + inventory for festival |
| Churn risk check | R7 → R6 | R7 emits `churn.risk` event → R6 evaluates if dunning should be paused for that customer |

### 5.3 Integration with R4 (Inventory Manager)

| Interaction | Direction | Mechanism |
|---|---|---|
| Stock discrepancy | R6 → R4 | R6 detects `stock.critical` anomaly → emits event → R4 generates a recount or reorder proposal |
| Supplier price hike | R6 → R4 | R6 detects supplier price hike → emits `anomaly.detected` → R4 re-evaluates the reorder strategy |
| PO drafted | R4 → R6 | R4 creates a purchase order → emits `po.drafted` event → R6 records the PO as a future cash outflow |
| Inventory valuation | R4 → R6 | R4 shares inventory valuation via shared context → R6 includes in the daily report |

### 5.4 Integration with R5 (Marketer)

| Interaction | Direction | Mechanism |
|---|---|---|
| Cash-flow shortfall | R6 → R5 | R6 detects shortfall → emits `cashflow.shortfall` event → R5 pauses expensive marketing campaigns |
| Compliance deadline approaching | R6 → R5 | R6 emits `compliance.deadline_approaching` event → R5 holds campaign launches until compliance filed |
| Marketing cost logging | R5 → R6 | R5 sends a broadcast → emits `broadcast.sent` event → R6 logs the marketing cost in the cash-flow forecast |
| Campaign compliance check | R5 → R6 | R5 creates a campaign proposal → R6 checks if the offer complies with pricing/GST regulations |

### 5.5 Integration with the Copilot

R6 runs through the existing `runEmployeeTick` function from `ai-employee/employee-loop.ts`. The loop:
1. Loads the R6 config (persona, tools, autonomy, commandTemplate) from `AiEmployeeRoleConfig { roleId: "R6" }`.
2. Builds the back-office context (from the context builder).
3. Calls the Copilot's planner to generate a back-office plan.
4. Executes the plan via the Copilot's tool executor (with RBAC + budget tracking).
5. Logs the results to `AiActionLog`.

R6 also registers 5 Copilot tools (Phase 6): `report.generate`, `ticket.create`, `ticket.close`, `invoice.list`, `invoice.create`. These tools are callable by R7 (when the owner asks R7 to "create an invoice for customer X") and by the owner directly via the Copilot console.

### 5.6 Integration with the Dashboard

R6's proposals surface in:
- The existing **Pending Proposals** panel (`approvals-tab.tsx`) — shows R6's pending `AiActionProposal` rows.
- The new **Back-Office** dashboard tab (Phase 6) — 6 sub-tabs (Overview, Proposals, Reports+Reminders, Compliance, Cash Flow, Staff).
- The **R7 Assistant** dashboard tab — R7's "show me proposals" handler lists R6's proposals.

---

## 6. Data Models

### 6.1 Existing Models (reused)

| Model | Purpose |
|---|---|
| `Tenant` | Tenant record |
| `OrderEvent` | Sales (retail) |
| `RestOrder` | Sales (restaurant) |
| `SalonInvoice` | Sales (salon) |
| `CoachingFeeRecord` | Sales (coaching) |
| `UniversalInvoice` | Sales (MSME) |
| `InventoryItem` | Inventory (kirana/electronics) |
| `RestInventory` | Inventory (restaurant) |
| `SalonProduct` | Inventory (salon) |
| `MedDrug` | Inventory (pharmacy) |
| `Customer` | Customer record |
| `KhaataEntry` | Khaata (udhaar) ledger |
| `Bill` | Bills payable |
| `StaffAttendance` | Staff attendance |
| `StaffShift` | Staff shift |
| `PayrollRecord` | Payroll record |
| `AiActionProposal` | R6's back-office proposals |
| `AiActionLog` | Action history (learning + ROI) |
| `AiEmployeeRoleConfig` | R6 activation config |
| `R7OwnerPreferences` | Owner preferences (language, timezone) |
| `ComplianceItem` | Compliance calendar items |
| `GstConfig` | GST config (HSN, rates) |
| `EventLog` | Event bus audit log |
| `Broadcast` | WhatsApp broadcasts (for reminders) |
| `BroadcastRecipient` | Per-recipient delivery status |

### 6.2 New Models

```prisma
// ─── R6 Back-Office Preferences (Phase 1A) ────────────────────────────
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

// ─── R6 Back-Office Performance (Phase 5) ─────────────────────────────
model R6BackOfficePerformance {
  id                  String   @id @default(cuid())
  tenantId            String
  monthYear           String   // "2026-10"
  proposalType        String
  proposalsCreated    Int      @default(0)
  proposalsApproved   Int      @default(0)
  proposalsRejected   Int      @default(0)
  proposalsAutoExec   Int      @default(0)
  actionsExecuted     Int      @default(0)
  actionsSucceeded    Int      @default(0)
  actionsFailed       Int      @default(0)
  costPaise           Int      @default(0)
  valueDeliveredPaise Int      @default(0)
  forecastAccuracyPct Float?
  avgApprovalLatencyHrs Float?
  ownerSatisfactionScore Float?
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@unique([tenantId, monthYear, proposalType])
  @@index([tenantId])
  @@index([monthYear])
}
```

Add to `Tenant`:
- `r6BackOfficePreferences R6BackOfficePreferences?`
- `r6AnomalyAlerts R6AnomalyAlert[]`
- `r6BackOfficePerformance R6BackOfficePerformance[]`

Run `bun run db:push` after each phase that adds a model.

---

## 7. API Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r6/proposals` | GET | List R6's pending back-office proposals |
| `/api/v1/r6/proposals/[id]/approve` | POST | Approve an R6 proposal |
| `/api/v1/r6/proposals/[id]/reject` | POST | Reject an R6 proposal |
| `/api/v1/r6/dashboard/overview` | GET | Back-Office dashboard summary cards |
| `/api/v1/r6/preferences` | GET | R6 preferences |
| `/api/v1/r6/preferences` | PATCH | Update preferences (report time, escalation, auto-approve flags) |
| `/api/v1/r6/cash-flow/forecast` | GET | Unified cash-flow forecast (next 30 days) |
| `/api/v1/r6/cash-flow/anomalies` | GET | Cash-flow anomalies (last 7 days) |
| `/api/v1/r6/invoices/overdue` | GET | Overdue invoices (with pattern detection) |
| `/api/v1/r6/bills/upcoming` | GET | Upcoming bills (next 7 days) |
| `/api/v1/r6/compliance/calendar` | GET | Compliance calendar (next 90 days, 6 sources) |
| `/api/v1/r6/compliance/gstr1` | GET | GSTR-1 report (cross-vertical) |
| `/api/v1/r6/compliance/gstr3b` | GET | GSTR-3B report (cross-vertical) |
| `/api/v1/r6/compliance/tds` | GET | TDS return |
| `/api/v1/r6/staff/schedule` | GET | Staff schedule for the day (per-vertical) |
| `/api/v1/r6/payroll/calculate` | POST | Calculate payroll (per-vertical) |
| `/api/v1/r6/roi` | GET | R6 monthly ROI (per proposal type + aggregate) |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped. Dashboard pagination routes (`/api/v1/r6/dashboard/proposals`, `/api/v1/r6/dashboard/reminders`, `/api/v1/r6/dashboard/tickets`) are added in Phase 6.

---

## 8. Cron Endpoints

| Route | Schedule | Purpose |
|---|---|---|
| `/api/v1/cron/r6-daily-tick` | Daily at 9 AM IST | R6's daily back-office intelligence run — builds context, runs 6 detectors (daily report, overdue payment, cash-flow shortfall, GST due, TDS due, staff schedule gap), generates proposals. |
| `/api/v1/cron/r6-every-15-min-tick` | Every 15 min, 9 AM-9 PM IST | R6's real-time anomaly detector — runs 7 anomaly detectors (revenue, expense, supplier price hike, stock discrepancy, khaata spike, cashflow divergence, refund cluster per staff) + routes anomalies via event bus. |
| `/api/v1/cron/r6-compliance-check` | Daily at 8 AM IST | R6's compliance pre-flight — checks all 6 compliance sources (GST, TDS, PF, ESI, RERA, FSSAI/license) for the day + generates filing proposals if due. |
| `/api/v1/cron/r6-cash-flow-forecast` | Hourly | R6's cash-flow forecasting run — wraps `msme-erp/cash-flow-forecast-service.ts` + adds salary outflow, then publishes `cashflow.shortfall` or `cashflow.anomaly` events if thresholds breached. |

All cron routes require `?secret=R6_CRON_SECRET` (env var, 401 if missing or wrong).

---

## 9. Dashboard Integration

### 9.1 Back-Office Dashboard Tab

New dashboard tab "Back-Office" (icon: Briefcase or ClipboardList) with 6 sub-tabs:

1. **Overview**: 6 summary cards (Pending Proposals, Today's Report, Cash Position, Next Compliance Deadline, Staff On Duty Today, R6 Monthly ROI).
2. **Proposals**: pending back-office proposals (daily reports, reminders, GST/TDS, payroll) — approve/reject with one click.
3. **Reports + Reminders**: daily reports history + reminder dispatch log (Levels 1-5 with delivery status).
4. **Compliance**: compliance calendar (next 90 days) + GSTR-1/3B/TDS/PF/ESI/RERA/FSSAI/license status.
5. **Cash Flow**: 30-day cash-flow forecast chart + anomaly alerts (last 7 days).
6. **Staff**: today's staff schedule + payroll status + leave requests.

### 9.2 Pending Proposals Integration

R6's proposals automatically appear in the existing Pending Proposals panel (`approvals-tab.tsx`) — no change needed. The panel already shows all `AiActionProposal` rows with `status: "pending"`. R6's proposals are filtered by `roleId: "R6"` when the owner clicks the Back-Office tab's "Proposals" sub-tab.

---

## 10. ROI Tracking

### 10.1 Per-Action ROI

R6 tracks ROI per action (per `AiActionProposal` execution):

- **Cost (in paise)**: AI cost (LLM tokens for proposal generation + report composition) + WhatsApp API cost (₹0.0042/message for reminders) + SMS cost (₹0.18/message for Level 4-5) + Email cost (₹0.001/email for Level 5) + execution cost (LLM tokens for compliance report composition).
- **Value Delivered (in paise)**: 
  - For reminders: amount recovered from dunning (khaata settlements attributed to the reminder).
  - For GST/TDS: late fees avoided (estimated ₹50/day for GSTR-1, ₹200/day for GSTR-3B).
  - For payroll: time saved (estimated 4 hours/month × owner's hourly rate).
  - For daily reports: time saved (estimated 1 hour/day × owner's hourly rate).
  - For anomaly detection: loss avoided (estimated from the anomaly severity × business size).
- **Net ROI**: Value Delivered - Cost.

### 10.2 Monthly Aggregate ROI

R6 computes monthly ROI per proposal type + aggregate:

- **Total Cost (month)**: sum of all R6 action costs this month.
- **Total Value Delivered (month)**: sum of all R6 action values this month.
- **Net ROI**: Total Value - Total Cost.
- **ROI %**: (Net ROI / Total Cost) × 100.
- **Forecast Accuracy %**: average of `forecastAccuracyPct` for the month (Phase 5+).
- **Owner Satisfaction**: monthly survey result (1-5 stars).

The monthly ROI is stored in `R6BackOfficePerformance` (one row per `(tenantId, monthYear, proposalType)`).

---

## 11. Success Metrics

| Metric | Target | Measurement |
|---|---|---|
| Proposal approval rate | >50% | approved / (approved + rejected) per month |
| Daily report delivery rate | >95% | delivered / generated per day |
| Reminder recovery rate (Level 1-3) | >30% | settled within 7 days of reminder / reminded per month |
| GST/TDS filing timeliness | 100% | filed before deadline / total filings per month |
| Cash-flow shortfall alert lead time | >3 days | average days between alert + actual shortfall |
| Anomaly detection precision | >80% | true anomalies / total alerts (per owner feedback) |
| Forecast accuracy (cash flow) | >85% | predicted vs actual cash balance, 7-day horizon |
| Time saved (owner) | >15 hours/month | estimated hours saved by auto-generating reports + filings + reminders |
| Owner satisfaction | >4.0 / 5 | monthly survey |

---

## 12. Edge Cases

| Edge case | Handling |
|---|---|
| No sales data for the daily report | Show "Sales data not yet available" in the report + skip sales section + still deliver the report |
| Cash-flow forecast has no historical data | Show "Cash-flow forecast requires 30 days of data" + skip the forecast section in the daily report |
| GST return has zero outward supplies | Generate a "Nil return" filing proposal (still requires owner approval) |
| Khaata has no outstanding dues | Skip the reminder proposal — log "No outstanding khaata dues today." |
| Compliance deadline falls on a weekend/holiday | Move the filing proposal to the previous business day |
| Staff schedule has no gaps | Skip the staff schedule proposal — log "Staff schedule fully covered." |
| Payroll has no staff (single-owner business) | Skip the payroll proposal — log "No payroll staff." |
| Cash-flow forecast shows balance = ₹0 (exact zero) | Treat as shortfall (red alert) — exact zero is worse than slightly negative |
| Anomaly detector fires for the same metric twice within 24 hours | Suppress the second alert + log "Duplicate anomaly suppressed." |
| Owner rejects 5+ proposals of the same type | Suppress that proposal type for 30 days (learning service) |
| WhatsApp API is down | Fall back to SMS for reminders + log "WhatsApp unavailable, used SMS." |
| Owner has not set a preferred language | Default to English + log "No preferred language set, used English." |
| GST filing window already closed (post-deadline) | Skip the proposal + emit `compliance.deadline_missed` event (R7 alerts owner) |
| Multiple anomaly detectors fire simultaneously | Group into a single "compound anomaly" proposal + show the breakdown |
| R6 is not active (subscription lapsed) | Skip all crons + log "R6 not active, skipping tick." |

---

## 13. Do Not Rules

1. **Do NOT file GST/TDS without owner approval.** All compliance filings are `autonomyTier: 2` (approval_gated). R6 composes the filing but the owner must approve + physically upload it to the government portal. R6 does not have direct portal access.
2. **Do NOT disburse payroll without owner approval.** Payroll runs are `autonomyTier: 2`. R6 generates the payroll sheet but the owner must approve + disburse the funds.
3. **Do NOT send reminders to opted-out customers.** Always check `Customer.isOptedIn` before including a customer in a reminder. Level 4-5 dunning requires explicit owner approval per customer.
4. **Do NOT exceed the WhatsApp API rate limit.** Send reminders in batches of 100 recipients per minute (the existing `executeBroadcast` handles this).
5. **Do NOT use expensive LLMs for the daily report.** Use Gemini Flash (fast + cheap) for the report summary. Only use a more powerful model for complex anomaly explanations.
6. **Do NOT share customer PII in reminder messages.** Use first names only. Never include phone numbers, addresses, or financial details beyond the outstanding amount.
7. **Do NOT pause marketing campaigns directly.** When R6 detects a cash-flow shortfall, it emits `cashflow.shortfall` event — R5 decides whether to pause. R6 does not directly pause R5's campaigns.
8. **Do NOT create duplicate proposals.** Before generating a new proposal, check if a similar proposal (same type + same target + within 24 hours) already exists.
9. **Do NOT create proposals when R6 is not active.** If `AiEmployeeRoleConfig { roleId: "R6", isActive: false }`, skip all crons + log a single warning.
10. **Do NOT auto-approve compliance filings even if `autoApproveDailyReport = true`.** The auto-approve flags only apply to daily reports + Level 1-2 reminders. Compliance filings + payroll + Level 3-5 dunning are always `autonomyTier: 2`.

---

## 14. Multilingual Support

R6 generates daily reports + reminders + compliance summaries in 12 Indian languages + Hinglish:

- **Hindi** (Devanagari)
- **English**
- **Bengali**
- **Telugu**
- **Marathi**
- **Tamil**
- **Gujarati**
- **Kannada**
- **Malayalam**
- **Punjabi**
- **Urdu**
- **Odia**
- **Hinglish** (Romanized Hindi — "Aapka ₹500 due hai, please pay karein")

Uses the existing `multilingual.ts` module (from R7 Phase 6) for language detection + system prompt suffixes.

The report + reminder language is determined by the 4-step priority:
1. The recipient's `preferredLanguage` (if set on `Customer`).
2. The owner's `R7OwnerPreferences.preferredLanguage` (if set).
3. Auto-detection from the recipient's message history (via `detectLanguage`).
4. Default: English.

For multi-language reminder batches, R6 generates separate content per language group + sends each group in their preferred language.

---

## 15. Phase Breakdown (Summary)

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Back-Office Intelligence Engine | ~1,400 | ~50 | R6BackOfficePreferences model, initialization, vertical dispatchers, context builder, 6 opportunity detectors, proposal generator, daily tick cron |
| 1B | Daily Reports + Reminders | ~1,100 | ~40 | Daily report composer, reminder + daily report executors, R6 branch in approval workflow, learning service stub, performance tracker stub, 6 API routes |
| 2 | Cash Flow + Bills/Invoices + First Event Bus | ~1,300 | ~50 | Unified cash-flow monitor, bill + invoice managers, reconciliation engine, 3 real event subscriptions, 4 event publications, hourly cron, cash-flow executor, 4 API routes |
| 3 | Anomaly Detection + Cross-Agent Orchestration | ~1,100 | ~40 | R6AnomalyAlert model, 7 anomaly detectors, orchestrator (routeAnomalyToAgent), every-15-min cron, 4 more event subscriptions, initialize-on-activation, 2 API routes |
| 4 | GST/TDS Compliance + Filing Automation | ~1,000 | ~30 | Cross-vertical GSTR-1 + GSTR-3B + TDS, compliance dashboard (6 sources), compliance executor, 4th cron (8 AM), 2 API routes |
| 5 | Staff + Payroll + ROI + Learning Loop | ~1,200 | ~40 | Staff coordinator, payroll calculator per-vertical, R6BackOfficePerformance model, ROI service, full learning service, forecast accuracy tracker, payroll executor, 1 API route |
| 6 | Dashboard + Multilingual + Edge Cases (FINAL) | ~1,300 | ~50 | Back-Office tab with 6 sub-tabs, 5 Copilot tool registrations, 3 remaining API routes, 12-language support, 10+ edge cases, final capability-by-phase summary |

**Total: ~7,400 LOC, ~300 test assertions, 6 phases, ~10-12 weeks of implementation.**

---

**END OF PRD**
