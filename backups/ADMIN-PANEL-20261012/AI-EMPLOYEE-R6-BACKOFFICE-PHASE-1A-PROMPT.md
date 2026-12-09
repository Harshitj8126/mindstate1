# R6 Back-Office — Phase 1A Implementation Prompt
## Back-Office Intelligence Engine

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md` — read sections 3.1 (Proactive Back-Office Opportunity Detection), 4 (Architecture), 4.2 (Workspace Access), 4.3 (Output Model) before starting.
> **Previous AI Employees:** R1 Receptionist (6 phases, fully built). R7 Personal Assistant (6 phases + deep validation, fully built). R5 Marketer (6 phases, fully built). R4 Inventory Manager (6 phases, fully built). This is the 5th AI Employee — R6 Back-Office Manager.
> **Estimated effort:** 2 weeks, ~1,400 LOC, ~50 test assertions.
> **Goal:** After this phase, R6 has a back-office intelligence engine that loads business context, detects 6 types of daily back-office opportunities, generates `AiActionProposal` rows, and runs on a daily cron at 9 AM IST. No daily report composition or reminder dispatch yet — those are Phase 1B.

---

## MISSION

R6 Back-Office Manager is the AI Operations & Compliance Manager — the 5th AI Employee (after R1, R7, R5, R4). R6 is **proposal-driven** (like R5/R4 — not conversation-driven like R7). It runs on 4 crons + 7 event subscriptions, analyzes business data across 9 verticals, and creates `AiActionProposal` rows that surface in the owner's Pending Proposals panel for review + approval.

This phase builds the foundation: the `R6BackOfficePreferences` Prisma model, the initialization + vertical dispatchers, the back-office context builder, 6 opportunity detectors (daily report, overdue payment reminder, cash-flow shortfall, GST due soon, TDS due soon, staff schedule gap), the proposal generator with 24h dedup + LLM title/description, an event subscriptions stub, event publishing, and the daily tick cron at 9 AM IST.

---

## STEP 1 — Schema Changes

Add 1 new Prisma model to `prisma/schema.prisma`:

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
```

Add to `Tenant`: `r6BackOfficePreferences R6BackOfficePreferences?`.
Run `bun run db:push`.

---

## STEP 2 — Initialization (`src/lib/r6-backoffice/initialization.ts`)

### 2.1 `initializeR6OnActivation(tenantId): Promise<void>`

Called when the owner activates R6 (`AiEmployeeRoleConfig { roleId: "R6", isActive: true }` is created). Creates the `R6BackOfficePreferences` row if it doesn't exist, with sane defaults:

```typescript
await db.r6BackOfficePreferences.upsert({
  where: { tenantId },
  create: {
    tenantId,
    preferredReportTime: "09:00",
    preferredReminderChannel: "whatsapp",
    escalationLevel: 5,
    autoApproveDailyReport: false,
    autoApproveReminders: false,
  },
  update: {},
})
```

### 2.2 `seedR6ComplianceItems(tenantId): Promise<void>`

Seeds `ComplianceItem` rows for the tenant based on the business type — GSTR-1 (monthly), GSTR-3B (monthly), TDS (quarterly), PF/ESI (monthly), RERA (quarterly for real estate), FSSAI/license (annual). Uses the existing `compliance-calendar-service.ts` patterns. Each `ComplianceItem` has `nextDueDate` computed from the tenant's GST registration date.

---

## STEP 3 — Vertical Dispatchers (`src/lib/r6-backoffice/vertical-dispatchers.ts`)

5 functions — same pattern as R7's `vertical-dispatchers.ts` but for back-office data:

### 3.1 `getSalesReport(tenantId, businessType, days): Promise<R6SalesReport>`

Dispatches per `businessType`:
- `kirana` / `electronics` / `pharmacy` → `OrderEvent` (sum of `totalAmount`, count, top 5 products, top 5 customers).
- `restaurant` → `RestOrder` (sum of `totalAmount`, count, top 5 dishes).
- `salon` → `SalonInvoice` (sum, count, top 5 services).
- `coaching` → `CoachingFeeRecord` (sum, count, top 5 batches).
- `msme` / `real-estate` / `travel-agency` → `UniversalInvoice` (sum, count, top 5 customers).

Returns:
```typescript
export interface R6SalesReport {
  totalRevenue: number
  totalOrders: number
  topProducts: Array<{ name: string; qty: number; revenue: number }>
  topCustomers: Array<{ name: string; orders: number; revenue: number }>
}
```

### 3.2 `getStaffSchedule(tenantId, businessType, date): Promise<R6StaffSchedule>`

Per-vertical dispatch: `StaffShift` (MSME), `FacultyAttendance` (coaching), `RestaurantStaffShift` (restaurant), `SalonProduct.staff` (salon). Returns today's scheduled shifts with assigned staff + any unassigned slots.

### 3.3 `getComplianceItems(tenantId, businessType): Promise<R6ComplianceItem[]>`

Returns all `ComplianceItem` rows for the tenant, filtered by business-type applicability (e.g., RERA only for real estate, FSSAI only for restaurant + kirana + coaching with canteen). Each item has `nextDueDate`, `leadDays`, `isFiled`, `filingWindowOpen`.

### 3.4 `getKhaataDues(tenantId, businessType): Promise<R6KhaataSummary>`

Aggregates `KhaataEntry` records with `isSettled = false` → total outstanding, count of debtors, top 5 defaulters by amount, oldest due date.

### 3.5 `getInventorySnapshot(tenantId, businessType): Promise<R6InventorySnapshot>`

Per-vertical inventory: total SKUs, low-stock count, out-of-stock count, total inventory value (cost basis), total inventory value (MRP basis).

---

## STEP 4 — Context Builder (`src/lib/r6-backoffice/context-builder.ts`)

### 4.1 `buildR6BackOfficeContext(tenantId): Promise<R6BackOfficeContext>`

Loads all the data R6 needs to make back-office decisions:

```typescript
export interface R6BackOfficeContext {
  tenantId: string
  businessType: string
  businessName: string
  // Sales (last 30 days)
  salesReport30d: R6SalesReport
  salesReportToday: R6SalesReport
  salesReportYesterday: R6SalesReport
  salesReportSameWeekdayLastWeek: R6SalesReport
  // Cash position
  cashInHand: number
  bankBalance: number
  upiCardOutstanding: number
  // Khaata
  khaataSummary: R6KhaataSummary
  // Inventory
  inventorySnapshot: R6InventorySnapshot
  // Staff
  staffScheduleToday: R6StaffSchedule
  staffScheduleTomorrow: R6StaffSchedule
  // Compliance
  complianceItems: R6ComplianceItem[]
  // Bills payable
  upcomingBills: Array<{ id: string; vendor: string; amount: number; dueDate: Date }>
  // Preferences
  preferences: R6BackOfficePreferences | null
  // Owner preferences
  ownerPreferredLanguage: string
  ownerTimezone: string
}
```

Uses the vertical dispatchers + direct Prisma queries + `R7OwnerPreferences` for language + timezone.

---

## STEP 5 — Opportunity Detector (`src/lib/r6-backoffice/opportunity-detector.ts`)

### 5.1 `R6Opportunity` type

```typescript
export interface R6Opportunity {
  type: "daily_report" | "overdue_payment_reminder" | "cashflow_shortfall" | "gst_due_soon" | "tds_due_soon" | "staff_schedule_gap"
  severity: "high" | "medium" | "low"
  title: string
  description: string
  actionType: "daily_report" | "reminder" | "cashflow_action" | "compliance_filing" | "staff_schedule"
  actionData: any
  estimatedReach?: number
  estimatedValuePaise: number
  estimatedCostPaise: number
}
```

### 5.2 The 6 detectors

Each: `async function detect{Type}(ctx: R6BackOfficeContext): Promise<R6Opportunity | null>`

| # | Detector | What it checks | Severity | Action type |
|---|---|---|---|---|
| 1 | `detectDailyReport` | Always fires on the daily tick (unless `preferences.lastDailyReportAt` is today). | low | daily_report |
| 2 | `detectOverduePaymentReminder` | `KhaataEntry.dueDate < today` + `isSettled = false`. Determines escalation level based on days overdue (1-3 → L1, 4-7 → L2, 8-15 → L3, >15 → L4/L5). | medium | reminder |
| 3 | `detectCashFlowShortfall` | 7-day cash-flow forecast balance < `redThreshold` (₹10,000). Calls `getUnifiedCashFlowForecast` (Phase 2 will replace the stub with the real implementation). | high | cashflow_action |
| 4 | `detectGstDueSoon` | GSTR-1 or GSTR-3B deadline within `complianceLeadDays` (10 days). | medium | compliance_filing |
| 5 | `detectTdsDueSoon` | TDS quarterly deadline within `complianceLeadDays` (15 days). | medium | compliance_filing |
| 6 | `detectStaffScheduleGap` | Tomorrow's `StaffShift` has unassigned slots. | low | staff_schedule |

### 5.3 `detectAllOpportunities(ctx): Promise<R6Opportunity[]>`

Runs all 6 detectors. Filters out nulls. Sorts by severity (high > medium > low). Returns max 8 opportunities (to avoid proposal spam).

---

## STEP 6 — Proposal Generator (`src/lib/r6-backoffice/proposal-generator.ts`)

### 6.1 `generateProposal(tenantId, opportunity): Promise<AiActionProposal>`

Converts an `R6Opportunity` into an `AiActionProposal` row. Uses the LLM (Gemini Flash — fast + cheap) to compose a human-readable `title` + `description` (max 500 chars). Falls back to a template string if the LLM call fails.

```typescript
await db.aiActionProposal.create({
  data: {
    tenantId,
    roleId: "R6",
    proposalType: opportunity.actionType,
    title: llmTitle,            // LLM-generated, e.g., "Daily Back-Office Report — 2026-10-30"
    description: llmDescription, // LLM-generated rationale
    actionData: JSON.stringify({
      source: "r6_backoffice",
      opportunityType: opportunity.type,
      ...opportunity.actionData,
    }),
    status: "pending",
    autonomyTier: (opportunity.type === "daily_report" || opportunity.type === "overdue_payment_reminder") ? 1 : 2,
    priority: opportunity.severity === "high" ? "high" : opportunity.severity === "medium" ? "medium" : "low",
    estimatedReach: opportunity.estimatedReach,
    estimatedValuePaise: opportunity.estimatedValuePaise,
    estimatedCostPaise: opportunity.estimatedCostPaise,
  },
})
```

### 6.2 `generateAllProposals(tenantId, opportunities): Promise<number>`

Loops through opportunities, calls `generateProposal` for each, returns the count of proposals created. **Deduplication**: before creating, checks if a similar proposal (same `roleId: "R6"` + same `proposalType` + same `actionData.source` + created within the last 24 hours) already exists. If yes, skip.

---

## STEP 7 — Event Subscriptions (`src/lib/r6-backoffice/event-subscriptions.ts`)

### 7.1 Stub for now

Define the registration function `registerR6EventSubscriptions()` that will be filled in by Phase 2 (cash-flow shortfall) and Phase 3 (anomaly routing). For Phase 1A, the function is a no-op stub that just logs "R6 event subscriptions registered (Phase 2/3 will implement them)".

```typescript
export function registerR6EventSubscriptions(): void {
  // Phase 2 will add: po.drafted, festival.upcoming, complaint.logged
  // Phase 3 will add: stock.critical, churn.risk, campaign.proposed, broadcast.sent
  console.log("[R6] Event subscriptions registered (Phase 2/3 will implement them)")
}
```

Called from `initializeR6OnActivation`.

---

## STEP 8 — Event Publishing (`src/lib/r6-backoffice/event-publishing.ts`)

### 8.1 `publishR6Event(topic, payload): void`

Generic publisher that wraps the shared `ai-employee-event-bus.ts`. Validates the payload against `event-payload-schemas.ts` + emits the event. Falls back to a console.warn if the topic is not registered.

### 8.2 `publishReviewDraftReady(tenantId, draftId, draftType): void`

Convenience wrapper for the most common R6 event — emitted whenever R6 composes a daily report (Phase 1B) or any draft that needs owner review. Subscribed by R7 (for the daily briefing).

```typescript
publishR6Event("review.draft_ready", {
  tenantId,
  draftId,
  draftType, // "daily_report" | "compliance_filing" | "payroll_run"
  composedAt: new Date().toISOString(),
  source: "r6_backoffice",
})
```

---

## STEP 9 — Daily Tick Cron (`src/app/api/v1/cron/r6-daily-tick/route.ts`)

```
GET/POST /api/v1/cron/r6-daily-tick?secret=R6_CRON_SECRET
```

For each tenant with `AiEmployeeRoleConfig { roleId: "R6", isActive: true }`:
1. `buildR6BackOfficeContext(tenantId)`
2. `detectAllOpportunities(ctx)`
3. `generateAllProposals(tenantId, opportunities)`
4. For each Tier 1 proposal (`autonomyTier: 1` + `autoApproveDailyReport` / `autoApproveReminders` enabled in preferences): mark as `status: "approved"` + emit `review.draft_ready` (Phase 1B will wire the executor).
5. Return: `{ tenantsProcessed, opportunitiesDetected, proposalsGenerated, proposalsAutoApproved }`.

Auth: `?secret=R6_CRON_SECRET` (401 if missing or wrong).

---

## STEP 10 — Tests

Create `tests/r6-phase-1a.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R6BackOfficePreferences model accessible | 2 |
| 2 | initializeR6OnActivation creates preferences | 3 |
| 3 | seedR6ComplianceItems creates 6+ items | 3 |
| 4 | getSalesReport dispatches per vertical | 4 |
| 5 | getStaffSchedule returns today's shifts | 2 |
| 6 | getComplianceItems returns upcoming deadlines | 2 |
| 7 | getKhaataDues returns outstanding total | 2 |
| 8 | getInventorySnapshot returns counts | 2 |
| 9 | buildR6BackOfficeContext loads all sections | 5 |
| 10 | detectDailyReport fires on daily tick | 2 |
| 11 | detectOverduePaymentReminder finds overdue khaata | 3 |
| 12 | detectCashFlowShortfall detects shortfall | 2 |
| 13 | detectGstDueSoon detects upcoming GST deadline | 2 |
| 14 | detectTdsDueSoon detects upcoming TDS deadline | 2 |
| 15 | detectStaffScheduleGap finds unassigned slots | 2 |
| 16 | detectAllOpportunities returns sorted array | 2 |
| 17 | generateProposal creates AiActionProposal row | 3 |
| 18 | generateProposal checks for duplicates (24h) | 2 |
| 19 | generateAllProposals returns count | 2 |
| 20 | publishReviewDraftReady emits event | 2 |
| 21 | Daily tick cron requires R6_CRON_SECRET | 2 |
| 22 | Daily tick cron runs for active R6 tenants | 3 |
| 23 | Daily tick auto-approves Tier 1 proposals when enabled | 3 |
| 24 | All source files exist + exports | 10 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT create proposals without owner approval.** All proposals are `autonomyTier: 2` (approval_gated), except daily reports + Level 1-2 reminders which are `autonomyTier: 1` (auto) **only if** `autoApproveDailyReport` / `autoApproveReminders` is enabled in preferences. The default is `false`.
2. **Do NOT include customer PII in proposal descriptions.** Use counts + aggregate amounts, not individual customer names or phone numbers.
3. **Do NOT exceed 8 proposals per day per tenant.** Max 8 opportunities → max 8 proposals. Batch the rest into the next daily tick.
4. **Do NOT use expensive LLMs for proposal titles.** Use Gemini Flash (fast + cheap). If the LLM call fails, fall back to a template string. The detectors themselves are database queries — no LLM calls.
5. **Do NOT create duplicate proposals.** Before creating, check if a similar proposal (same type + same target + within 24 hours) already exists. This is the 24h dedup rule.

---

## NEXT PHASE HANDOFF

Phase 1B (Daily Reports + Reminders) depends on:
- `R6BackOfficePreferences` (Phase 1A) — for `autoApproveDailyReport` + `autoApproveReminders`.
- `R6BackOfficeContext` (Phase 1A) — the context builder.
- `R6Opportunity` (Phase 1A) — the opportunity type.
- `generateProposal` (Phase 1A) — the proposal creation mechanism.
- `publishReviewDraftReady` (Phase 1A) — the event publisher.

Phase 1B will:
1. Build the daily report composer (`composeDailyBackOfficeReport` + `getReportLanguage` + `generateReportSummary`) — uses the LLM to summarize the context into a human-readable report in 12 languages.
2. Build the reminder executor (`executors/reminder-executor.ts`) + the daily report executor (`executors/daily-report-executor.ts`).
3. Add the R6 branch to the shared approval workflow (`approval-workflow.ts`) — dispatch by `source: "r6_backoffice"` + `proposalType`.
4. Stub the learning service (`learning-service.ts` — `trackProposalOutcome`) and the performance tracker (`performance-tracker.ts` — `trackR6Execution`). The `R6BackOfficePerformance` model comes in Phase 5.
5. Add 6 API routes: `r6/proposals` (GET), `approve` (POST), `reject` (POST), `dashboard/overview` (GET), `preferences` (GET + PATCH).

---

**END OF PHASE 1A PROMPT**
