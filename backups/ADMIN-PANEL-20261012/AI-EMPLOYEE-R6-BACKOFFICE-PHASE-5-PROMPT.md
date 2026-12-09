# R6 Back-Office — Phase 5 Implementation Prompt
## Staff + Payroll + ROI + Learning Loop

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.6 (Staff Schedules & Payroll Tracking), 3.8 (Cross-Vertical Performance & ROI), 10 (ROI Tracking), 11 (Success Metrics).
> **Previous phases:** Phase 1A built the Intelligence Engine. Phase 1B built Daily Reports + Reminders. Phase 2 built Cash Flow + Bills/Invoices + first event bus. Phase 3 built Anomaly Detection + Cross-Agent Orchestration. Phase 4 built GST/TDS Compliance + Filing Automation.
> **Estimated effort:** 2 weeks, ~1,200 LOC, ~40 test assertions.
> **Goal:** After this phase, R6 has full staff coordination (shifts, leave, reminders), per-vertical payroll calculation, the `R6BackOfficePerformance` model for monthly ROI tracking, a full learning service that suppresses ignored opportunities, a forecast accuracy tracker, and 1 API route for ROI.

---

## MISSION

Phases 1-4 gave R6 the daily + cash-flow + compliance stack. But staff scheduling, payroll calculation, ROI tracking, and the learning loop are still stubs. Without these, R6 can't measure its own value, can't adapt to the owner's approval patterns, and can't handle the highest-volume back-office task: payroll.

This phase builds the staff coordinator (shift schedules + leave + reminders), the per-vertical payroll calculator (extends the existing MSME-only one to coaching, restaurant, salon), the `R6BackOfficePerformance` model (full — monthly ROI per proposal type), the ROI service, the full learning service (with `computeR6Preferences` + `shouldSuppressOpportunity`), the forecast accuracy tracker, and the payroll executor.

---

## STEP 1 — Staff Coordinator (`src/lib/r6-backoffice/staff-coordinator.ts`)

### 1.1 `generateShiftSchedule(tenantId, date): Promise<R6ShiftSchedule>`

Proposes a shift schedule for the given date based on:
- Forecasted demand (from sales history for the same weekday).
- Staff availability (from `StaffAttendance` + approved leave requests).
- Required coverage (per-vertical: coaching = faculty count per batch, restaurant = waiters per shift, salon = stylists per chair).

```typescript
export interface R6ShiftSchedule {
  tenantId: string
  date: string
  shifts: Array<{
    shiftId: string
    shiftName: string  // "Morning", "Afternoon", "Evening"
    startTime: string  // "09:00"
    endTime: string  // "17:00"
    requiredStaff: number
    assignedStaff: Array<{ staffId: string; staffName: string; role: string }>
    gap: number  // required - assigned
    proposedActions: string[]  // ["overtime", "temp_hire", "owner_covers"]
  }>
  totalGaps: number
  proposedOvertimeCount: number
  proposedTempHireCount: number
  proposedOwnerCoversCount: number
}
```

If any shift has `gap > 0` → generates a `staff_schedule` proposal (calls `proposeStaffScheduleGap` from Phase 1A detector).

### 1.2 `handleLeaveRequest(tenantId, staffId, leaveRequest): Promise<R6LeaveResponse>`

When a staff member requests leave:
1. Check if any scheduled shifts overlap with the leave period.
2. If yes → propose a coverage plan:
   - Reassign the shift to another staff member with the same role + availability.
   - If no available staff → propose overtime for an existing staff member.
   - If no staff available for overtime → propose a temp hire.
3. Generate a `staff_schedule` proposal for the owner to approve.

```typescript
export interface R6LeaveResponse {
  leaveApproved: boolean
  coveragePlan: Array<{ shiftId: string; originalStaff: string; replacementStaff: string; action: "reassign" | "overtime" | "temp" }>
  proposalId?: string  // if a coverage proposal was generated
}
```

### 1.3 `sendShiftReminder(tenantId, staffId, shift): Promise<void>`

Sends a WhatsApp reminder 2 hours before the shift:
- "Hi {staffName}, your shift starts at {startTime} today. See you at work!"
- Uses the existing `broadcast-service.ts`.
- Respects `Customer.isOptedIn` (skip if opted out).
- Logs the reminder in `BroadcastRecipient`.

---

## STEP 2 — Payroll Calculator (`src/lib/r6-backoffice/payroll-calculator.ts`)

### 2.1 `calculatePayroll(tenantId, month, year): Promise<R6PayrollRun>`

Extends the existing MSME-only `msme-erp/payroll-calculator.ts` with per-vertical dispatch:

```typescript
export interface R6PayrollRun {
  tenantId: string
  month: string  // "October 2026"
  generatedAt: Date
  businessType: string
  // Per-staff breakdown
  staff: Array<{
    staffId: string
    staffName: string
    role: string  // "waiter", "stylist", "faculty", "manager"
    // Earnings
    baseSalary: number
    overtimePay: number
    bonus: number
    commission: number  // salon stylists, coaching faculty based on student count
    tips: number  // restaurant waiters
    totalEarnings: number
    // Deductions
    pfDeduction: number
    esiDeduction: number
    tdsDeduction: number
    advanceDeduction: number
    totalDeductions: number
    // Net pay
    netPay: number
    // Attendance
    daysPresent: number
    daysAbsent: number
    daysLeave: number
    // Source
    source: string  // "msme-payroll-calculator" | "coaching-faculty" | "restaurant-waiter" | "salon-stylist"
  }>
  // Totals
  totalGrossPay: number
  totalDeductions: number
  totalNetPay: number
  // Compliance summary
  pfPayable: number
  esiPayable: number
  tdsPayable: number
  // Notes
  notes: string[]
}
```

### 2.2 Per-vertical dispatch

- `msme` / `real-estate` / `travel-agency` → existing `msme-erp/payroll-calculator.ts`.
- `coaching` → `coaching-erp/faculty-attendance.ts` for attendance + commission based on student count × batch rate.
- `restaurant` → `restaurant/staff-shift-service.ts` for shift count + tips (from POS integration).
- `salon` → `payroll-calculator.ts` extended for stylists + commission (per-service commission rate × services delivered).

### 2.3 Generate the proposal

If `totalNetPay > 0` → generate a `payroll_run` proposal (Tier 2 — owner approval required per Do Not rule #2).

---

## STEP 3 — R6BackOfficePerformance Prisma Model (full)

Add to `prisma/schema.prisma`:

```prisma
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
  actionsFailed      Int      @default(0)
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

Add to `Tenant`: `r6BackOfficePerformance R6BackOfficePerformance[]`.
Run `bun run db:push`.

---

## STEP 4 — ROI Service (`src/lib/r6-backoffice/roi-service.ts`)

### 4.1 `getR6MonthlyROI(tenantId, month, year): Promise<R6MonthlyROI>`

Aggregates `R6BackOfficePerformance` rows for the given month:

```typescript
export interface R6MonthlyROI {
  tenantId: string
  monthYear: string  // "2026-10"
  // Aggregate across all proposal types
  totalProposalsCreated: number
  totalProposalsApproved: number
  totalProposalsRejected: number
  totalProposalsAutoExec: number
  totalActionsExecuted: number
  totalActionsSucceeded: number
  totalActionsFailed: number
  totalCostPaise: number
  totalValueDeliveredPaise: number
  netROI: number  // (value - cost)
  roiPercentage: number  // (netROI / cost) × 100
  forecastAccuracyPct: number | null
  avgApprovalLatencyHrs: number | null
  ownerSatisfactionScore: number | null
  // Per-type breakdown
  perType: Array<{
    proposalType: string
    proposalsCreated: number
    proposalsApproved: number
    proposalsRejected: number
    costPaise: number
    valueDeliveredPaise: number
    netROI: number
    roiPercentage: number
  }>
}
```

### 4.2 `getR6ROITrend(tenantId, months): Promise<R6ROITrendPoint[]>`

Returns the last `months` (default 6) monthly ROI data points for the trend chart in the dashboard.

### 4.3 `formatR6ROISummary(roi): string`

Formats the ROI into a human-readable summary for the dashboard + R7 briefing: "R6 saved you ₹X this month across Y actions. Top value driver: {proposalType}. Net ROI: Z%."

---

## STEP 5 — Full Learning Service (`src/lib/r6-backoffice/learning-service.ts`)

### 5.1 `trackProposalOutcome(proposalId, outcome): Promise<void>`

Replaces the Phase 1B stub. Now:
1. Logs the outcome (approved/rejected/auto_approved/executed/failed) to `AiActionLog`.
2. Updates the `R6BackOfficePerformance` row for the current `(tenantId, monthYear, proposalType)`:
   - `proposalsCreated++` (if first time for this proposal).
   - `proposalsApproved++` or `proposalsRejected++` or `proposalsAutoExec++`.
3. Calls `computeR6Preferences` if the outcome was a rejection.

### 5.2 `computeR6Preferences(tenantId): Promise<void>`

Recomputes `R6BackOfficePreferences.approvedProposalTypes` from the last 90 days of `AiActionLog`:
- For each `proposalType`, compute the approval rate = approved / (approved + rejected).
- If approval rate < 0.2 (i.e., owner rejects > 80%) AND rejections >= 5 → add to `ignoredOpportunities` for 30 days.
- If approval rate > 0.8 → weight that proposal type higher in future proposal prioritization.

### 5.3 `shouldSuppressOpportunity(tenantId, opportunityType): Promise<boolean>`

Returns `true` if:
- `opportunityType` is in `R6BackOfficePreferences.ignoredOpportunities` AND the suppression hasn't expired (within 30 days of being added).
- OR the same opportunity (same type + same target) was rejected within the last 7 days.

Called from `detectAllOpportunities` (Phase 1A) and `detectAllAnomalies` (Phase 3) before generating proposals.

### 5.4 Approval workflow hooks

In `approveActionProposal` + `rejectActionProposal` (Phase 1B), after the existing logic:
- `trackProposalOutcome(proposalId, "approved" | "rejected")` → triggers `computeR6Preferences` if rejection.
- The next daily tick + 15-min cron will respect `shouldSuppressOpportunity` results.

---

## STEP 6 — Forecast Accuracy Tracker (`src/lib/r6-backoffice/forecast-accuracy-tracker.ts`)

### 6.1 `recordForecastVsActual(tenantId, forecastDate, forecastedBalance, actualBalance): Promise<void>`

Called daily at 11 PM IST (after the day's cash position is final). Records the forecasted balance (from yesterday's `R6CashFlowForecast`) vs the actual closing balance.

### 6.2 `computeForecastAccuracy(tenantId, days): Promise<number>`

Computes the rolling accuracy for the last `days` (default 30):
- Accuracy = 100% - (mean absolute percentage error between forecast and actual).
- Returns the accuracy percentage (0-100).

### 6.3 `updatePerformanceRow(tenantId)`

Updates the current `R6BackOfficePerformance.forecastAccuracyPct` with the latest accuracy value.

---

## STEP 7 — Payroll Executor (`src/lib/r6-backoffice/executors/payroll-executor.ts`)

### 7.1 `executePayrollProposal(proposal): Promise<R6ExecutionResult>`

Executes an approved payroll proposal:
1. `calculatePayroll(tenantId, month, year)` (Step 2).
2. Generate the payroll sheet (Excel) + a summary PDF.
3. Update `R6BackOfficePreferences.lastPayrollAt`.
4. Update `PayrollRecord` rows for each staff member (status: "processed").
5. Return the artifacts (Excel + PDF) for download.

The owner then disburses the salaries manually (bank transfer / cash). R6 does NOT disburse funds directly (per Do Not rule #2).

### 7.2 `executeStaffScheduleProposal(proposal): Promise<R6ExecutionResult>`

Executes an approved staff schedule proposal:
- For overtime proposals → notify the staff member (WhatsApp).
- For temp hire proposals → generate a temp hire request letter (PDF).
- For owner-covers proposals → just log it (no action needed).

### 7.3 Wire into `routeExecution`

Add the `payroll_run` + `staff_schedule` cases:
```typescript
case "payroll_run":
  return executePayrollProposal(proposal)
case "staff_schedule":
  return executeStaffScheduleProposal(proposal)
```

---

## STEP 8 — API Route (1 route)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/roi` | GET | R6 monthly ROI (per proposal type + aggregate + 6-month trend) |

### Route file

- `src/app/api/v1/r6/roi/route.ts`

Returns `{ monthly: R6MonthlyROI, trend: R6ROITrendPoint[], summary: string }`.

---

## STEP 9 — Tests

Create `tests/r6-phase-5.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R6BackOfficePerformance model accessible | 2 |
| 2 | generateShiftSchedule proposes shifts | 3 |
| 3 | generateShiftSchedule identifies gaps | 2 |
| 4 | handleLeaveRequest proposes coverage | 3 |
| 5 | handleLeaveRequest handles no-coverage case | 2 |
| 6 | sendShiftReminder sends WhatsApp 2h before | 2 |
| 7 | calculatePayroll dispatches per-vertical | 4 |
| 8 | calculatePayroll computes net pay | 2 |
| 9 | calculatePayroll computes PF/ESI/TDS payable | 2 |
| 10 | getR6MonthlyROI aggregates per type | 3 |
| 11 | getR6MonthlyROI computes roiPercentage | 2 |
| 12 | getR6ROITrend returns 6-month trend | 2 |
| 13 | formatR6ROISummary returns human-readable string | 2 |
| 14 | trackProposalOutcome updates performance row | 3 |
| 15 | computeR6Preferences adds low-approval types to ignored | 3 |
| 16 | shouldSuppressOpportunity respects ignored list | 2 |
| 17 | shouldSuppressOpportunity respects 7-day rejection rule | 2 |
| 18 | recordForecastVsActual logs forecast accuracy | 2 |
| 19 | computeForecastAccuracy returns 0-100 pct | 2 |
| 20 | updatePerformanceRow updates forecastAccuracyPct | 2 |
| 21 | executePayrollProposal generates Excel + PDF | 3 |
| 22 | executePayrollProposal updates lastPayrollAt | 2 |
| 23 | executePayrollProposal does not disburse directly | 2 |
| 24 | executeStaffScheduleProposal dispatches by action | 3 |
| 25 | routeExecution dispatches payroll_run | 2 |
| 26 | routeExecution dispatches staff_schedule | 2 |
| 27 | approval workflow hook triggers computeR6Preferences on rejection | 3 |
| 28 | GET /api/v1/r6/roi returns monthly + trend | 3 |
| 29 | All source files exist + exports | 10 |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT disburse payroll funds directly.** R6 generates the payroll sheet (Excel + PDF) and the owner disburses manually. R6 has no banking integration.
2. **Do NOT suppress an opportunity type permanently.** The `ignoredOpportunities` suppression expires after 30 days. After expiry, the opportunity type resumes.
3. **Do NOT compute forecast accuracy with less than 7 days of data.** Need at least a week of forecast-vs-actual pairs to compute a meaningful accuracy.
4. **Do NOT include staff PII in the payroll sheet exports.** The Excel file is for the owner only — but still, mask PAN + bank account numbers in the PDF version if the owner chooses to share with their CA.
5. **Do NOT skip the auto-suppression check** in `detectAllOpportunities` + `detectAllAnomalies`. Always call `shouldSuppressOpportunity` before generating a proposal.

---

## NEXT PHASE HANDOFF

Phase 6 (Dashboard + Multilingual + Edge Cases — FINAL) depends on:
- All Phase 1-5 capabilities + the `R6BackOfficePerformance` model + the ROI service.
- The shared `dashboard-view.tsx` + `store.ts` for tab registration.
- The `multilingual.ts` module from R7 Phase 6 for language support.
- The Copilot tool catalogue + handlers.

Phase 6 will:
1. Build the Back-Office dashboard tab with 6 sub-tabs (Overview, Proposals, Reports+Reminders, Compliance, Cash Flow, Staff).
2. Register the tab in `dashboard-view.tsx` + `store.ts`.
3. Register 5 Copilot tools (`report.generate`, `ticket.create`, `ticket.close`, `invoice.list`, `invoice.create`).
4. Add the 3 remaining dashboard pagination API routes (`dashboard/proposals`, `dashboard/reminders`, `dashboard/tickets`).
5. Add full multilingual support (12 Indian languages + Hinglish) via `r7-assistant/multilingual.ts`.
6. Handle the remaining 10+ edge cases from PRD §12.
7. Output the final capability-by-phase summary table.

---

**END OF PHASE 5 PROMPT**
