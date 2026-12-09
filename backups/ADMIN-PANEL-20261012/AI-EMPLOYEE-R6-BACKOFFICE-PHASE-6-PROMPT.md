# R6 Back-Office — Phase 6 Implementation Prompt
## Dashboard + Multilingual + Edge Cases (FINAL)

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.8 (Cross-Vertical Performance & ROI), 9 (Dashboard Integration), 12 (Edge Cases), 14 (Multilingual Support).
> **Previous phases:** Phase 1A built the Intelligence Engine. Phase 1B built Daily Reports + Reminders. Phase 2 built Cash Flow + Bills/Invoices + first event bus. Phase 3 built Anomaly Detection + Cross-Agent Orchestration. Phase 4 built GST/TDS Compliance. Phase 5 built Staff + Payroll + ROI + Learning Loop.
> **Estimated effort:** 2-3 weeks, ~1,300 LOC, ~50 test assertions.
> **Goal:** After this phase, R6 has a complete Back-Office dashboard tab with 6 sub-tabs (Overview, Proposals, Reports+Reminders, Compliance, Cash Flow, Staff), 5 Copilot tool registrations, 3 remaining dashboard API routes, full 12-language support, and all 10+ edge cases handled. R6 is complete.

---

## MISSION

Phase 1-5 gave R6 the full back-office intelligence + execution + analytics stack. But the owner can't see R6's work — there's no dashboard surface, the Copilot tools aren't registered, and the multilingual + edge cases are scattered.

This phase builds the Back-Office dashboard tab (visible to all business types) with 6 sub-tabs, registers 5 Copilot tools (callable by R7 + the owner), adds the 3 remaining dashboard pagination API routes, wires full 12-language support via R7's multilingual module, and handles all 10+ edge cases from PRD §12. After this phase, R6 is the 5th fully state-of-the-art AI Employee.

---

## STEP 1 — Back-Office Dashboard Tab (`src/components/dashboard/tabs/r6-backoffice-sub-tab.tsx`)

New dashboard tab "Back-Office" (icon: Briefcase) with 6 sub-tabs:

### 1.1 Overview

6 summary cards:
- **Pending Proposals** — count of `AiActionProposal` with `roleId: "R6"` + `status: "pending"`.
- **Today's Report** — status of today's daily report (delivered / pending / not yet generated).
- **Cash Position** — `cashInHand + bankBalance` from the latest `R6CashFlowForecast`.
- **Next Compliance Deadline** — from `getComplianceCalendar` — type + days remaining.
- **Staff On Duty Today** — count of staff with `StaffAttendance.today = present`.
- **R6 Monthly ROI** — from `getR6MonthlyROI` — net ROI (₹) + percentage.

### 1.2 Proposals

- List of pending R6 proposals (daily reports, reminders, GST/TDS, payroll, staff schedule, cash-flow actions).
- Each row: title, description, type, severity, estimated value, priority.
- "Approve" + "Reject" buttons (call `POST /api/v1/r6/proposals/[id]/approve` and `reject`).
- Filter by `proposalType` + `priority`.

### 1.3 Reports + Reminders

- Two columns: Daily Reports history (left) + Reminder dispatch log (right).
- Daily Reports: list of `R6DailyReport` records for the last 30 days — date, language, delivered via, summary text (truncated).
- Reminders: list of reminder dispatches for the last 7 days — customer, level (1-5), channel, sent at, delivery status.
- Click a daily report → expand to show the full report.
- Click a reminder → expand to show the message + delivery receipt.

### 1.4 Compliance

- Top: 3 cards (Next GST deadline, Next TDS deadline, Overdue count).
- Middle: Compliance calendar (next 90 days) — timeline view of upcoming deadlines.
- Bottom: Per-type status (GSTR-1, GSTR-3B, TDS, PF/ESI, RERA, FSSAI/license) — last filed, next due, is overdue.
- "Generate GSTR-1" + "Generate GSTR-3B" + "Generate TDS" buttons (call the Phase 4 API routes + download).

### 1.5 Cash Flow

- Top: 30-day cash-flow forecast chart (line chart of cumulative balance per day).
- Middle: 7-day summary (total inflow, total outflow, net position, end balance, shortfall warning).
- Bottom: Anomaly alerts (last 7 days from `R6AnomalyAlert`) — type, severity, description, routed to, resolution status.
- "View detailed forecast" → opens `GET /api/v1/r6/cash-flow/forecast`.

### 1.6 Staff

- Top: Today's staff schedule (per shift) — assigned staff + gaps.
- Middle: Leave requests (pending approval).
- Bottom: Payroll status — current month's payroll (generated / approved / disbursed).

---

## STEP 2 — Back-Office Tab Consolidator (`src/components/dashboard/tabs/backoffice-tab.tsx`)

A thin consolidator component that:
1. Renders the 6 sub-tabs as a tab bar at the top.
2. Dynamically imports `r6-backoffice-sub-tab.tsx` with the appropriate `subTab` prop.
3. Manages the local state (which sub-tab is active).
4. Calls `GET /api/v1/r6/dashboard/overview` for the Overview sub-tab's summary cards.

Pattern: same as R7's `r7-assistant-tab.tsx` consolidator (if one exists) or R5's `r5-marketing-tab.tsx`.

---

## STEP 3 — Register the Dashboard Tab

### 3.1 `src/lib/store.ts`

Add `"backoffice"` to the `DashboardTab` union type. Add a `BACKOFFICE_TAB` constant if needed for the COMMON_NAV.

### 3.2 `src/components/dashboard/dashboard-view.tsx`

- Add `BACKOFFICE_TAB` to `COMMON_NAV` array (icon: Briefcase or ClipboardList, label: "Back-Office", path: "backoffice").
- Add the dynamic import + render branch:
  ```typescript
  if (activeTab === "backoffice") {
    const BackofficeTab = (await import("./tabs/backoffice-tab")).default
    return <BackofficeTab />
  }
  ```

Pattern: same as R5's tab registration in `dashboard-view.tsx`.

---

## STEP 4 — Copilot Tool Registrations (5 tools)

### 4.1 Register in `src/lib/copilot/tool-catalogue.ts`

Add 5 new tool entries:

| # | Tool name | Description | Required parameters | Optional parameters |
|---|---|---|---|---|
| 1 | `report.generate` | Generate a back-office report | `reportType: "daily" | "weekly" | "monthly"` | `date: string` (default: today) |
| 2 | `ticket.create` | Create a support ticket (for compliance issues) | `ticketType: "compliance" | "reconciliation" | "anomaly"`, `subject: string` | `description: string`, `priority: "low" | "medium" | "high"` |
| 3 | `ticket.close` | Close a support ticket | `ticketId: string`, `resolution: "acknowledged" | "false_positive" | "resolved"` | `notes: string` |
| 4 | `invoice.list` | List invoices | — | `customer: string`, `status: "paid" | "overdue" | "all"` (default: "all"), `limit: number` (default: 50) |
| 5 | `invoice.create` | Create an invoice | `customer: string`, `items: Array<{ name: string; qty: number; price: number }>` | `dueDate: string` (default: 15 days from today) |

### 4.2 Implement in `src/lib/copilot/tool-handlers.ts`

For each tool:
- `report.generate` → calls `composeDailyBackOfficeReport` (Phase 1B) for "daily", or aggregates for "weekly"/"monthly".
- `ticket.create` → creates an `R6AnomalyAlert` or compliance item with `resolution: null`.
- `ticket.close` → calls `resolveAnomalyAlert` (Phase 3).
- `invoice.list` → calls `db.universalInvoice.findMany` with the filters.
- `invoice.create` → calls `universal-invoice/invoice-engine.ts → createInvoice` + generates a PDF.

Each handler respects RBAC (the calling user must have the right role) + budget tracking (the Copilot's budget tracker counts tool calls).

### 4.3 Use cases

- R7 (when the owner asks "create an invoice for customer X for ₹5,000") → R7 calls `invoice.create` via the Copilot.
- The owner (via the Copilot console) → can call `report.generate` to get today's report without waiting for the 9 AM cron.

---

## STEP 5 — Remaining API Routes (3 routes)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/dashboard/proposals` | GET | Paginated pending proposals (filter + pagination) |
| 2 | `/api/v1/r6/dashboard/reminders` | GET | Paginated reminder dispatches (last 30 days) |
| 3 | `/api/v1/r6/dashboard/tickets` | GET | Paginated anomaly/compliance tickets (last 30 days) |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

### Route files

- `src/app/api/v1/r6/dashboard/proposals/route.ts`
- `src/app/api/v1/r6/dashboard/reminders/route.ts`
- `src/app/api/v1/r6/dashboard/tickets/route.ts`

These are pagination-friendly (query params: `?page=1&limit=20&type=daily_report`) and feed the dashboard sub-tabs (Phase 1).

---

## STEP 6 — Multilingual Support

### 6.1 Use R7's `multilingual.ts` module

R6 generates daily reports + reminders + compliance summaries in 12 Indian languages + Hinglish. Uses the existing `src/lib/r7-assistant/multilingual.ts` module (from R7 Phase 6) for:
- Language detection (`detectLanguage(text)`).
- Language suffix for system prompts (`getLanguageSystemPromptSuffix(lang)`).
- 12 language codes: `hi`, `en`, `bn`, `te`, `mr`, `ta`, `gu`, `kn`, `ml`, `pa`, `ur`, `or` + Hinglish (`hi-Latn`).

### 6.2 Wire into Phase 1B's `getReportLanguage`

Phase 1B already implemented `getReportLanguage(tenantId)`. This step ensures all daily reports + reminders use it:

- `composeDailyBackOfficeReport` (Phase 1B) → uses `getReportLanguage` + the LLM with the appropriate language suffix.
- `executeReminderProposal` (Phase 1B) → uses the recipient's `preferredLanguage` (Step 4 priority from PRD §14).
- `executeR6ComplianceProposal` (Phase 4) → uses the owner's preferred language for the filing summary text.

### 6.3 Dashboard multilingual display

The Back-Office dashboard tab shows the language for each daily report + reminder. The dashboard UI itself is in English (the dashboard doesn't need 12-language support — only the content R6 generates does).

### 6.4 Testing multilingual

Tests verify that:
- Hindi reports contain Devanagari characters (e.g., `आज`).
- Hinglish reports contain Roman script + Hindi words (e.g., `Aaj ki sales ₹12,450 rahi`).
- English reports are in English.
- The language suffix is correctly appended to the LLM system prompt.

---

## STEP 7 — Edge Cases (10+ scenarios)

Handle the remaining edge cases from PRD §12 (some already handled in Phase 1-5, this step fills the gaps):

| # | Edge case | Implementation in Phase 6 |
|---|---|---|
| 1 | No sales data for the daily report | `composeDailyBackOfficeReport` checks `salesReportToday.totalOrders === 0` → shows "Sales data not yet available" + skips sales section + still delivers the report. |
| 2 | Cash-flow forecast has no historical data | `getUnifiedCashFlowForecast` checks if the tenant has < 30 days of sales history → shows "Cash-flow forecast requires 30 days of data" + skips the forecast section. |
| 3 | GST return has zero outward supplies (nil return) | `composeCrossVerticalGstr1` (Phase 4) already handles this — generates a "Nil return" filing proposal. Dashboard shows "Nil return" tag. |
| 4 | Khaata has no outstanding dues | `detectOverduePaymentReminder` (Phase 1A) returns null → no reminder proposal generated. |
| 5 | Compliance deadline falls on a weekend/holiday | `getComplianceCalendar` (Phase 4) computes the previous business day + uses that as the effective due date. |
| 6 | Staff schedule has no gaps | `detectStaffScheduleGap` (Phase 1A) returns null → no proposal. |
| 7 | Payroll has no staff (single-owner business) | `calculatePayroll` (Phase 5) returns `staff: []` → no payroll proposal generated. |
| 8 | Cash-flow forecast shows balance = ₹0 (exact zero) | `getUnifiedCashFlowForecast` (Phase 2) treats exact zero as shortfall (red alert). |
| 9 | Anomaly detector fires for the same metric twice within 24 hours | `detectAllAnomalies` (Phase 3) already suppresses duplicates. |
| 10 | Owner rejects 5+ proposals of the same type | `computeR6Preferences` (Phase 5) adds the type to `ignoredOpportunities` for 30 days. |
| 11 | WhatsApp API is down | `executeReminderProposal` (Phase 1B) catches the API error → falls back to SMS for Levels 4-5 + logs "WhatsApp unavailable, used SMS." |
| 12 | Owner has not set a preferred language | `getReportLanguage` (Phase 1B) falls back to English. |
| 13 | GST filing window already closed (post-deadline) | `r6-compliance-check` cron (Phase 4) → `publishComplianceDeadlineMissed` → R7 alerts owner. |
| 14 | Multiple anomaly detectors fire simultaneously | `detectAllAnomalies` (Phase 3) → group into a single "compound anomaly" proposal + show the breakdown in the description. |
| 15 | R6 is not active (subscription lapsed) | All 4 crons check `isActive` first + skip + log a single warning per day. |

### 7.1 Dashboard edge case displays

The Back-Office tab handles UI edge cases:
- If `R6BackOfficePreferences` doesn't exist (R6 not activated) → show "R6 Back-Office is not active. Subscribe to R6 (₹1,499/mo) to enable back-office automation."
- If `R6MonthlyROI` is null (no performance data yet) → show "ROI not yet available — needs more data."
- If a sub-tab's API returns an empty array → show a friendly empty state ("No pending proposals. R6 is all caught up!").

---

## STEP 8 — Tests

Create `tests/r6-phase-6.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | Back-Office dashboard tab component exists | 5 |
| 2 | Back-Office tab registered in store.ts | 2 |
| 3 | Back-Office tab registered in dashboard-view.tsx COMMON_NAV | 2 |
| 4 | Overview sub-tab calls dashboard/overview API | 3 |
| 5 | Proposals sub-tab lists pending proposals + filter | 2 |
| 6 | Reports + Reminders sub-tab shows daily reports + reminders | 3 |
| 7 | Compliance sub-tab shows calendar + per-type status | 3 |
| 8 | Cash Flow sub-tab shows forecast + anomalies | 3 |
| 9 | Staff sub-tab shows schedule + leave + payroll | 3 |
| 10 | Copilot tool `report.generate` registered | 2 |
| 11 | Copilot tool `ticket.create` + `ticket.close` registered | 3 |
| 12 | Copilot tool `invoice.list` + `invoice.create` registered | 3 |
| 13 | Copilot tool handlers respect RBAC | 2 |
| 14 | GET /api/v1/r6/dashboard/proposals returns paginated | 3 |
| 15 | GET /api/v1/r6/dashboard/reminders returns paginated | 3 |
| 16 | GET /api/v1/r6/dashboard/tickets returns paginated | 3 |
| 17 | Multilingual: Hindi report contains Devanagari | 2 |
| 18 | Multilingual: Hinglish report contains Roman script + Hindi | 2 |
| 19 | Multilingual: English report is in English | 1 |
| 20 | Edge case: no sales data → "Sales data not yet available" | 2 |
| 21 | Edge case: < 30 days history → forecast skipped | 2 |
| 22 | Edge case: compliance deadline on weekend → previous business day | 2 |
| 23 | Edge case: WhatsApp down → SMS fallback | 2 |
| 24 | Edge case: no preferred language → English | 2 |
| 25 | Edge case: R6 not active → friendly subscribe message | 2 |
| 26 | Edge case: no performance data → "ROI not yet available" | 2 |
| 27 | Edge case: empty proposals → friendly empty state | 2 |
| 28 | Edge case: compound anomaly grouped into single proposal | 2 |
| 29 | Edge case: nil GST return filed correctly | 2 |
| 30 | Final capability-by-phase summary: all 8 capabilities ✅ | 8 |
| 31 | All source files exist + exports | 10 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT show ROI metrics that can't be backed by data.** Use "Not yet available — needs more data" when there's no `R6BackOfficePerformance` data.
2. **Do NOT make the Back-Office tab replace any existing tab.** The R6 tab is a new tab — it doesn't replace the existing Reports, Compliance, or Inventory tabs.
3. **Do NOT forget to handle the edge case where R6 is not active.** If `AiEmployeeRoleConfig { roleId: "R6", isActive: false }`, show the subscribe message.
4. **Do NOT use expensive LLMs for dashboard data.** Dashboard routes are database queries, not LLM calls. The only LLM call is in `composeDailyBackOfficeReport` (which is for the daily report, not the dashboard).
5. **Do NOT include customer or staff PII in the dashboard.** Show aggregate counts + first names only. The detailed payroll sheet is downloaded separately, not shown in the dashboard.

---

## FINAL — All 6 R6 Phases Complete

After Phase 6, R6 Back-Office Manager is a fully state-of-the-art AI Operations & Compliance Manager:

| Capability | Phase | Status |
|---|---|---|
| Back-Office Intelligence Engine (6 detectors + 24h dedup + LLM titles) | 1A | ✅ |
| R6BackOfficePreferences model + initialization + vertical dispatchers | 1A | ✅ |
| Daily Tick cron (9 AM) | 1A | ✅ |
| Daily Operations Report Generation (12 languages) | 1B | ✅ |
| Reminders & Dunning Dispatch (5-level escalation) | 1B | ✅ |
| R6 Branch in approval workflow (routeExecution) | 1B | ✅ |
| Learning service stub + performance tracker stub | 1B | ✅ |
| 6 API routes (proposals, approve, reject, dashboard overview, preferences GET/PATCH) | 1B | ✅ |
| Unified Cash Flow Forecast (9 verticals + salary outflow) | 2 | ✅ |
| Bill Manager + Invoice Manager (overdue pattern detection) | 2 | ✅ |
| Reconciliation Engine | 2 | ✅ |
| 3 event subscriptions (po.drafted, festival.upcoming, complaint.logged) | 2 | ✅ |
| 4 event publications (cashflow.shortfall, cashflow.anomaly, ticket.ai_created, compliance.deadline_approaching) | 2 | ✅ |
| Hourly Cash Flow cron | 2 | ✅ |
| Cash Flow Executor | 2 | ✅ |
| 4 API routes (cash-flow/forecast, cash-flow/anomalies, invoices/overdue, bills/upcoming) | 2 | ✅ |
| R6AnomalyAlert model | 3 | ✅ |
| 7 Anomaly Detectors (revenue, expense, supplier, stock, khaata, cashflow, refund) | 3 | ✅ |
| Orchestrator (routeAnomalyToAgent — R1/R4/R5/R7 routing) | 3 | ✅ |
| Every-15-min cron (9 AM-9 PM) | 3 | ✅ |
| 4 more event subscriptions (stock.critical, churn.risk, campaign.proposed, broadcast.sent) | 3 | ✅ |
| Initialize-on-activation hook | 3 | ✅ |
| 2 API routes (anomalies, anomalies/[id]/resolve) | 3 | ✅ |
| Cross-Vertical GSTR-1 + GSTR-3B + TDS | 4 | ✅ |
| Compliance Dashboard (6 sources) | 4 | ✅ |
| Compliance Executor (GSTR-1/3B/TDS/PF-ESI/RERA/FSSAI/license) | 4 | ✅ |
| Compliance cron at 8 AM | 4 | ✅ |
| 2 API routes (compliance/calendar, compliance/gstr1) | 4 | ✅ |
| Staff Coordinator (shifts, leave, reminders) | 5 | ✅ |
| Per-Vertical Payroll Calculator (4 verticals) | 5 | ✅ |
| R6BackOfficePerformance model (full) | 5 | ✅ |
| ROI Service (monthly + trend + summary) | 5 | ✅ |
| Full Learning Service (computeR6Preferences + shouldSuppressOpportunity) | 5 | ✅ |
| Forecast Accuracy Tracker | 5 | ✅ |
| Payroll Executor + Staff Schedule Executor | 5 | ✅ |
| 1 API route (r6/roi) | 5 | ✅ |
| Back-Office Dashboard Tab (6 sub-tabs) | 6 | ✅ |
| 5 Copilot Tool Registrations | 6 | ✅ |
| 3 remaining API routes (dashboard/proposals, dashboard/reminders, dashboard/tickets) | 6 | ✅ |
| Multilingual Support (12 languages + Hinglish) | 6 | ✅ |
| Edge Case Handling (15+ scenarios) | 6 | ✅ |

**Total: 6 phases, ~7,400 LOC, ~300 test assertions. R6 is the 5th fully state-of-the-art AI Employee (after R1 Receptionist, R7 Personal Assistant, R5 Marketer, R4 Inventory Manager).**

R6 subsumes R3's legacy financial responsibilities (cash-flow monitoring, anomaly detection, GST/TDS filings) and is the **operational backbone** of the AI Employee team.

---

**END OF PHASE 6 PROMPT — END OF ALL 7 R6 PHASE PROMPTS**
