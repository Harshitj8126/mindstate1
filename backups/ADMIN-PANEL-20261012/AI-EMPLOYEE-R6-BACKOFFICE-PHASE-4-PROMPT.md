# R6 Back-Office — Phase 4 Implementation Prompt
## GST/TDS Compliance + Filing Automation

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.5 (GST/TDS/Compliance Dashboard), 4.4 (Technical Stack — Compliance row), 8 (Cron Endpoints — r6-compliance-check).
> **Previous phases:** Phase 1A built the Intelligence Engine. Phase 1B built Daily Reports + Reminders. Phase 2 built Cash Flow + Bills/Invoices + first event subscriptions. Phase 3 built Anomaly Detection + Cross-Agent Orchestration.
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~30 test assertions.
> **Goal:** After this phase, R6 can compose cross-vertical GSTR-1 + GSTR-3B reports, compute TDS returns, aggregate 6 compliance sources (GST, TDS, PF, ESI, RERA, FSSAI/license) into a unified calendar, execute approved compliance proposals, run a daily compliance pre-flight cron at 8 AM, and exposes 2 compliance API routes.

---

## MISSION

Phases 1-3 gave R6 the intelligence + anomaly + cash-flow stack. But compliance filing — the single biggest time-sink for Indian small business owners — is still handled per-vertical (kirana has its own GST report, restaurant has its own, etc.) with no unified view, no proposal-driven filing, and no pre-flight cron.

This phase builds the cross-vertical GST manager (`composeCrossVerticalGstr1` aggregates all verticals under one GSTIN), the TDS manager, the compliance dashboard aggregating 6 sources (GST, TDS, PF, ESI, RERA, FSSAI/license), the compliance executor (one executor for all 6 compliance types), the 4th cron at 8 AM, and 2 compliance API routes.

---

## STEP 1 — GST Manager (`src/lib/r6-backoffice/gst-manager.ts`)

### 1.1 `composeCrossVerticalGstr1(tenantId, month, year): Promise<R6Gstr1Report>`

The actual GST filing is per-GSTIN (one return per business, regardless of how many verticals the business has). This function aggregates all the per-vertical GSTR-1 reports into a single cross-vertical filing.

```typescript
export interface R6Gstr1Report {
  tenantId: string
  gstin: string  // from GstConfig
  taxPeriod: string  // "October 2026"
  filingDate: Date
  // B2B invoices (GSTR-1 section 4)
  b2bInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerGstin: string
    customerName: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
    total: number
    placeOfSupply: string  // state code
  }>
  // B2C invoices (GSTR-1 section 5)
  b2cInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerName: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
    total: number
    placeOfSupply: string
  }>
  // Export invoices (GSTR-1 section 6)
  exportInvoices: Array<{
    invoiceNumber: string
    invoiceDate: string
    customerName: string
    taxableValue: number
    total: number
    shippingBillNumber?: string
    shippingBillDate?: string
    portCode?: string
  }>
  // Credit notes + debit notes (GSTR-1 section 9)
  creditDebitNotes: Array<{
    noteNumber: string
    noteDate: string
    noteType: "C" | "D"  // credit or debit
    originalInvoiceNumber: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
  }>
  // HSN summary (GSTR-1 section 12)
  hsnSummary: Array<{
    hsnCode: string
    description: string
    quantity: number
    totalValue: number
    taxRate: number
    igst: number
    cgst: number
    sgst: number
  }>
  // Totals
  totalB2bTaxableValue: number
  totalB2cTaxableValue: number
  totalExportTaxableValue: number
  totalIgst: number
  totalCgst: number
  totalSgst: number
  totalTaxableValue: number
  totalTax: number
  totalInvoiceValue: number
  // Source breakdown
  sources: Array<{ vertical: string; invoiceCount: number; taxableValue: number }>
}
```

### 1.2 `generateGstr1Report(tenantId, month, year): Promise<Buffer>`

Generates a JSON + Excel file (the GST portal accepts both formats) from `composeCrossVerticalGstr1`. The Excel file uses the official GST portal template. Returns a `Buffer` for the API route to send as a download.

This **replaces** the existing `kirana/kirana-gst-report.ts` stub (which only handled kirana). After Phase 4, the kirana route should call `generateGstr1Report` instead of its local stub. The old `kirana-gst-report.ts` becomes deprecated + can be deleted in a future cleanup.

### 1.3 `generateGstr3bReport(tenantId, month, year): Promise<Buffer>`

Generates the GSTR-3B summary return. GSTR-3B is a single-page form that summarizes:
- Outward supplies (from GSTR-1).
- Inward supplies (from GSTR-2B — assumed available).
- Input tax credit (ITC).
- Net tax payable.

Returns a JSON + Excel file. The Excel file uses the official GSTR-3B template.

---

## STEP 2 — TDS Manager (`src/lib/r6-backoffice/tds-manager.ts`)

### 2.1 `computeTdsReturn(tenantId, quarter, year): Promise<R6TdsReturn>`

```typescript
export interface R6TdsReturn {
  tenantId: string
  tan: string  // Tax Deduction Account Number
  quarter: string  // "Q1" | "Q2" | "Q3" | "Q4"
  year: number
  filingDate: Date
  // Deductee details
  deductees: Array<{
    deducteePan: string
    deducteeName: string
    sectionCode: string  // 194C, 194H, 194J, etc.
    deductionDate: string
    amountPaid: number
    tdsDeducted: number
    surcharge: number
    cess: number
    totalTaxDeducted: number
  }>
  // Totals
  totalAmountPaid: number
  totalTdsDeducted: number
  totalSurcharge: number
  totalCess: number
  totalTaxDeposited: number
  // Challan details
  challans: Array<{
    challanNumber: string
    bsrCode: string
    depositDate: string
    amount: number
  }>
}
```

### 2.2 `generateTdsReturnReport(tenantId, quarter, year): Promise<Buffer>`

Generates a JSON + Excel file in the RPU (Return Preparation Utility) format. Returns a `Buffer` for the API route to download.

---

## STEP 3 — Compliance Dashboard (`src/lib/r6-backoffice/compliance-dashboard.ts`)

### 3.1 `getComplianceCalendar(tenantId, days): Promise<R6ComplianceCalendar>`

Aggregates 6 sources into a unified calendar:

```typescript
export interface R6ComplianceCalendar {
  tenantId: string
  generatedAt: Date
  horizonDays: number  // typically 90
  // All upcoming deadlines
  upcomingDeadlines: Array<{
    id: string
    type: "gst_1" | "gst_3b" | "tds" | "pf_esi" | "rera" | "fssai_license"
    title: string  // "GSTR-1 for October 2026"
    dueDate: Date
    daysRemaining: number
    isFiled: boolean
    filingWindowOpen: boolean
    leadDays: number  // how many days before dueDate to start proposing
    appliesToVerticals: string[]  // which verticals this compliance applies to
    source: string  // "gst-manager" | "tds-manager" | "compliance-calendar-service"
  }>
  // Per-type status
  statusByType: {
    gst_1: { nextDeadline: Date; lastFiled: Date; isOverdue: boolean }
    gst_3b: { nextDeadline: Date; lastFiled: Date; isOverdue: boolean }
    tds: { nextDeadline: Date; lastFiled: Date; isOverdue: boolean }
    pf_esi: { nextDeadline: Date; lastFiled: Date; isOverdue: boolean }
    rera: { nextDeadline: Date | null; lastFiled: Date | null; isOverdue: boolean }
    fssai_license: { nextDeadline: Date | null; lastFiled: Date | null; isOverdue: boolean }
  }
  // Overdue count
  overdueCount: number
  // Suggested next action
  suggestedNextAction: { type: string; dueDate: Date; daysRemaining: number; rationale: string }
}
```

### 3.2 Source aggregation

Calls the 6 sources:
- GST-1 + GST-3B → `gst-manager.ts` (this phase).
- TDS → `tds-manager.ts` (this phase).
- PF + ESI → `compliance/compliance-calendar-service.ts` (existing).
- RERA → `compliance/compliance-calendar-service.ts` (existing) — only for real estate vertical.
- FSSAI + license → `compliance-calendar-service.ts` (existing) — only for restaurant/kirana/coaching with canteen.

Filters out items where `appliesToVerticals` doesn't include the tenant's `businessType`.

---

## STEP 4 — Compliance Executor (`src/lib/r6-backoffice/executors/compliance-executor.ts`)

### 4.1 `executeR6ComplianceProposal(proposal): Promise<R6ExecutionResult>`

Executes an approved compliance filing proposal. Dispatches by `actionData.complianceType`:

```typescript
export async function executeR6ComplianceProposal(proposal: AiActionProposal): Promise<R6ExecutionResult> {
  const { complianceType, month, year, quarter } = proposal.actionData

  switch (complianceType) {
    case "gst_1":
      const gstr1Buffer = await generateGstr1Report(proposal.tenantId, month, year)
      await db.complianceItem.update({ where: { id: proposal.actionData.complianceItemId }, data: { isFiled: true, filedAt: new Date() } })
      await db.r6BackOfficePreferences.update({ where: { tenantId: proposal.tenantId }, data: { lastGstFilingAt: new Date() } })
      return { proposalId: proposal.id, success: true, sentCount: 1, failedCount: 0, channel: ["download"], artifactBuffer: gstr1Buffer }

    case "gst_3b":
      // similar to gst_1

    case "tds":
      const tdsBuffer = await generateTdsReturnReport(proposal.tenantId, quarter, year)
      await db.complianceItem.update({ ... })
      await db.r6BackOfficePreferences.update({ ..., data: { lastTdsFilingAt: new Date() } })
      return { ..., artifactBuffer: tdsBuffer }

    case "pf_esi":
    case "rera":
    case "fssai_license":
      // For these, R6 doesn't auto-generate the report — it just marks the compliance item as filed + logs the action.
      // The owner downloads the template from the portal, fills it, and uploads.
      await db.complianceItem.update({ where: { id: ... }, data: { isFiled: true, filedAt: new Date() } })
      return { ..., channel: ["manual"] }

    default:
      throw new Error(`Unknown compliance type: ${complianceType}`)
  }
}
```

### 4.2 Wire into `routeExecution`

Add the `compliance_filing` case to the R6 branch in `routeExecution` (Phase 1B):
```typescript
case "compliance_filing":
  return executeR6ComplianceProposal(proposal)
```

### 4.3 `publishComplianceDeadlineMissed(tenantId, deadline)`

If the cron finds a compliance deadline that has already passed without a filing, emit `compliance.deadline_missed` (subscribed by R7 → owner alert). R7 should push a high-priority alert.

---

## STEP 5 — 4th Cron (`src/app/api/v1/cron/r6-compliance-check/route.ts`)

```
GET/POST /api/v1/cron/r6-compliance-check?secret=R6_CRON_SECRET
```

Runs daily at 8 AM IST (before the 9 AM daily tick). For each tenant with `AiEmployeeRoleConfig { roleId: "R6", isActive: true }`:
1. `getComplianceCalendar(tenantId, 90)`.
2. For each `upcomingDeadline` where `daysRemaining <= leadDays` AND NOT `isFiled`:
   - If no pending proposal exists for this deadline → `generateProposal` (compliance_filing).
3. For each `upcomingDeadline` where `daysRemaining < 0` (missed):
   - `publishComplianceDeadlineMissed`.
4. Return: `{ tenantsProcessed, proposalsGenerated, deadlinesMissed }`.

Auth: `?secret=R6_CRON_SECRET` (401 if missing or wrong).

---

## STEP 6 — API Routes (2 routes)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/r6/compliance/calendar` | GET | Compliance calendar (next 90 days, all 6 sources, with status per type) |
| 2 | `/api/v1/r6/compliance/gstr1` | GET | Generate + download the cross-vertical GSTR-1 report (query: `?month=10&year=2026`) |

(GSTR-3B and TDS routes are added in Phase 6 dashboard work, or can be added here if simpler. For this phase, the two core routes above cover the calendar + the most important filing.)

### Route files

- `src/app/api/v1/r6/compliance/calendar/route.ts`
- `src/app/api/v1/r6/compliance/gstr1/route.ts`

---

## STEP 7 — Replace `kirana-gst-report.ts` Stub

### 7.1 Deprecate the old stub

After Phase 4, the existing `src/lib/kirana/kirana-gst-report.ts` is deprecated. The `src/app/api/v1/gst/report/route.ts` (existing) should be updated to:
- If the caller passes `crossVertical=true` → call `generateGstr1Report` (Phase 4).
- Else → fall back to the old `kirana-gst-report.ts` for backward compatibility (to be removed in a future cleanup).

### 7.2 Add a migration note

Add a deprecation comment at the top of `kirana-gst-report.ts`:
```typescript
/**
 * @deprecated Since R6 Phase 4. Use `r6-backoffice/gst-manager.ts → generateGstr1Report` instead.
 * This file is kept for backward compatibility with the existing GST report API route.
 */
```

---

## STEP 8 — Tests

Create `tests/r6-phase-4.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | composeCrossVerticalGstr1 aggregates all verticals | 3 |
| 2 | composeCrossVerticalGstr1 includes B2B + B2C + HSN summary | 3 |
| 3 | generateGstr1Report produces Excel buffer | 2 |
| 4 | generateGstr1Report handles nil return (zero outward supplies) | 2 |
| 5 | generateGstr3bReport produces summary return | 3 |
| 6 | computeTdsReturn aggregates deductees | 3 |
| 7 | generateTdsReturnReport produces RPU-format buffer | 2 |
| 8 | getComplianceCalendar aggregates 6 sources | 4 |
| 9 | getComplianceCalendar filters by businessType | 2 |
| 10 | getComplianceCalendar computes daysRemaining + isOverdue | 2 |
| 11 | executeR6ComplianceProposal dispatches gst_1 | 3 |
| 12 | executeR6ComplianceProposal dispatches tds | 2 |
| 13 | executeR6ComplianceProposal marks compliance item as filed | 2 |
| 14 | executeR6ComplianceProposal updates lastGstFilingAt | 2 |
| 15 | publishComplianceDeadlineMissed emits event | 2 |
| 16 | Compliance cron requires R6_CRON_SECRET | 2 |
| 17 | Compliance cron runs at 8 AM for active R6 tenants | 3 |
| 18 | Compliance cron generates proposals for upcoming deadlines | 3 |
| 19 | Compliance cron publishes missed deadline events | 2 |
| 20 | routeExecution dispatches compliance_filing | 2 |
| 21 | GET /api/v1/r6/compliance/calendar returns calendar | 3 |
| 22 | GET /api/v1/r6/compliance/gstr1 returns Excel buffer | 2 |
| 23 | kirana-gst-report.ts has @deprecated comment | 1 |
| 24 | All source files exist + exports | 10 |

Total: ~30 assertions.

---

## CRITICAL — Do Not

1. **Do NOT file GST/TDS directly to the government portal.** R6 generates the report file (JSON + Excel) and the owner downloads it + uploads it manually. R6 has no portal credentials.
2. **Do NOT mark a compliance item as filed unless the executor actually completed.** Only mark `isFiled: true` after the report is generated successfully.
3. **Do NOT skip the nil return case.** Even with zero outward supplies, a GSTR-1 nil return is required. The composer must handle the empty case + return a valid nil-return filing.
4. **Do NOT delete `kirana-gst-report.ts` in this phase.** Mark it `@deprecated` and keep it for backward compatibility. It can be deleted in a future cleanup.
5. **Do NOT run the compliance cron more than once per day.** It runs at 8 AM — no need for an hourly or every-15-min version.

---

## NEXT PHASE HANDOFF

Phase 5 (Staff + Payroll + ROI + Learning Loop) depends on:
- `R6BackOfficePreferences` (Phase 1A) — for `lastPayrollAt`.
- `R6AnomalyAlert` (Phase 3) — for staff-related anomalies.
- `trackProposalOutcome` stub (Phase 1B) — to extend into the full learning service.
- `trackR6Execution` stub (Phase 1B) — to extend with the `R6BackOfficePerformance` model.

Phase 5 will:
1. Build `staff-coordinator.ts` (`generateShiftSchedule` + `handleLeaveRequest` + `sendShiftReminder`).
2. Build `payroll-calculator.ts` per-vertical dispatch (extends the existing MSME-only `payroll-calculator.ts`).
3. Add the `R6BackOfficePerformance` Prisma model (full).
4. Build `roi-service.ts` (`getR6MonthlyROI` + `getR6ROITrend` + `formatR6ROISummary`).
5. Build the full `learning-service.ts` (`trackProposalOutcome` real + `computeR6Preferences` + `shouldSuppressOpportunity`).
6. Build `forecast-accuracy-tracker.ts` (cash-flow forecast accuracy).
7. Build `payroll-executor.ts`.
8. Add approval workflow hooks (auto-suppress proposals for ignored opportunity types).
9. Add 1 API route (`r6/roi`).

---

**END OF PHASE 4 PROMPT**
