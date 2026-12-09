# COACHING-ERP — PHASE 2 — OPERATIONS CORE — IMPLEMENTATION REPORT

**Task ID:** COACHING-ERP-PHASE2-IMPL-20261008
**Agent:** main (schema) + full-stack-developer subagent (lib/routes/UI/tests) + main (bug fixes + verification)
**Date:** 2026-10-12
**Spec:** `backups/COACHING-ERP-20261008/MASTER-PROMPT.md` (Steps 2.1–2.10)
**PRD:** `backups/COACHING-ERP-20261008/PRD-v1.md` (§4.1 Phase 2, §4.4 Phase 2, §5 Phase 2)

---

## Mission

Close the "this isn't an ERP" gap by adding operations (faculty + payroll + leave + substitution + admission CRM + leads + timetable with clash detection + multi-branch + royalty + fee GST/refund + Razorpay + WhatsApp fee reminders). Phase 2 builds on Phase 1's Academic Core.

---

## Work Log

### Step 2.1 — Added 11 new Prisma models (done by main agent)
- `CoachFaculty`, `CoachFacultyClassLog`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty` — exact code from PRD §4.1.
- Added 12 reverse relations on `Tenant` (lines 154-166).
- Extended `CoachingBatch` with `branchId` + `branch` relation (BatchBranch) + `timetables` back-relation.
- Fixed 3 Prisma relation validation errors:
  - `CoachFaculty` was missing `substituteInLeaves` back-relation for `CoachLeaveRequest.substitute` — added.
  - `CoachAdmission.lead` was 1-1 but `leadId` was not unique — changed to 1-many (`CoachLead.admissions` array).
  - `CoachTimetableSlot.substitutions` was missing opposite on `CoachSubstitution` — added `timetableSlot` back-relation.
- `bun run db:push` — **PASS**.

### Step 2.2 — Created 12 lib files under `src/lib/coaching-erp/`
1. **`faculty-service.ts`** — `createFaculty`, `listFaculties`, `getFaculty`, `updateFaculty`, `deactivateFaculty`, `getFacultyWorkload`, `recordClassLog` (auto-increments `classesTaken`).
2. **`payroll-service.ts`** — `generatePayroll` (per_class × classesCount, or monthly flat), `listPayrolls`, `approvePayroll`, `payViaRazorpayX` (creates `UniversalPayment` with `method=razorpay_x`, mock `txnId=rxpayout_dev_<timestamp>`), `getPayrollStats`.
3. **`leave-service.ts`** — `requestLeave`, `approveLeave` (with optional substituteFacultyId → creates placeholder `CoachSubstitution` rows), `rejectLeave`, `listLeaves`.
4. **`substitution-service.ts`** — `createSubstitution`, `listSubstitutions`, `completeSubstitution` (auto-creates `CoachFacultyClassLog` for substitute faculty), `notifyStudentsOfSubstitute`.
5. **`admission-service.ts`** — `createAdmission`, `listAdmissions`, `advanceAdmissionStatus`, `enrollAdmission` (creates `CoachingStudent` + `CoachingFeeRecord` + applies scholarship if applicable), `transferBatch`.
6. **`lead-service.ts`** — `createLead`, `listLeads`, `updateLead` (advances status + appends followup), `convertLead` (creates `CoachAdmission`), `logFollowup`, `getFunnel` (counts at each stage), `getConversionStats` (by source / by assignedTo / by courseInterest).
7. **`timetable-service.ts`** — `createTimetable`, `addSlot` (with clash detection), `updateSlot`, `deleteSlot`, `detectTimetableClash` (4 clash types: teacher, room, batch, student — fetches all tenant slots for teacher/room clashes, filters by day + time overlap), `getTimetableByBatch`, `getTimetableByFaculty`, `clashCheck` (preview only). Key fix: `detectTimetableClash` now queries ALL tenant slots (not just `existingSlots` which is scoped to one timetable) so teacher/room clashes across batches are correctly detected. Also handles one-off vs recurring clash (one-off on Monday clashes with recurring Monday).
8. **`branch-service.ts`** — `createBranch`, `listBranches`, `getBranch`, `updateBranch`, `suspendBranch`, `getBranchPnL`, `addBranchUser`, `removeBranchUser`, `listBranchUsers`.
9. **`royalty-service.ts`** — `generateRoyalty` (for franchise branches only: `grossFeeCollection × royaltyPercent / 100`; upserts on `[tenantId, branchId, payPeriod]` unique), `listRoyalties`, `payRoyalty` (creates `UniversalPayment` with `method=bank_transfer`), `getRoyaltyStats`.
10. **`fee-extension-service.ts`** — `applyScholarship` (computes `scholarshipAmount = fee.amount × pct/100` + links), `calculateLateFee` (₹100/day after T+7, capped at ₹1,000), `refundFee` (creates negative `CoachingFeeRecord` with `refundOf` + `UniversalInvoice` kind=credit_note), `generateGstInvoice` (HSN 999293 for tuition-exempt by default), `createRazorpayLink` (uses existing `razorpay-service.createCustomerOrderPayment`), `processPaymentWebhook` (verifies signature + updates fee status to paid + creates `UniversalPayment`).
11. **`whatsapp-flows.ts`** — `sendFeeReminder` (calls `sendTemplateMessage` with `coaching_fee_reminder` template, creates `AiActionProposal` for audit, returns `{ success, dev, messageId }`), `sendAttendanceAlert`, `send3DayEscalation`, `send5DayEscalation`, `sendResultPublished`, `sendOtp` (Phase 3 stub), `sendSubstituteNotification`. All wrap in try/catch + never throw on WhatsApp failure.
12. **`branch-pnl-service.ts`** — `getBranchRevenue` (sum of `CoachingFeeRecord.amount` where paid + student.branchId), `getBranchExpenses` (returns 0 — `Expense` model doesn't have `branchId` yet), `getBranchFacultyPayout` (sum of `CoachPayroll.netPayout` where paid + faculty.branchId), `getBranchRoyalty`, `getBranchNetProfit`, `getConsolidatedPnL`.

### Step 2.3 — Created 42 new API routes under `/api/v1/coaching/`
All follow the existing pattern (getAuthContext + businessType check + logEvent + json/errorResponse):
- **Faculty (5 routes):** GET/POST /faculties, GET/PATCH/DELETE /faculties/[id], GET /faculties/[id]/classes, GET /faculties/[id]/workload
- **Payroll (5 routes):** GET /payroll, POST /payroll/generate, GET/PATCH /payroll/[id], POST /payroll/[id]/approve, POST /payroll/[id]/pay
- **Leaves (4 routes):** GET/POST /leaves, GET /leaves/[id], POST /leaves/[id]/approve, POST /leaves/[id]/reject
- **Substitutions (2 routes):** GET/POST /substitutions, POST /substitutions/[id]/complete
- **Admissions (4 routes):** GET/POST /admissions, GET/PATCH /admissions/[id], POST /admissions/[id]/enroll
- **Leads (5 routes):** GET/POST /leads, GET/PATCH /leads/[id], POST /leads/[id]/convert, GET /leads/funnel, GET /leads/conversion-stats
- **Timetables (7 routes):** GET/POST /timetables, GET/PATCH/DELETE /timetables/[id], GET/POST /timetables/[id]/slots, PATCH/DELETE /timetables/[id]/slots/[slotId], POST /timetables/slots/[slotId]/clash-check
- **Branches (5 routes):** GET/POST /branches, GET/PATCH/DELETE /branches/[id], GET /branches/[id]/pnl, GET/POST /branches/[id]/users, DELETE /branches/[id]/users/[userId]
- **Royalties (4 routes):** GET /royalties, POST /royalties/generate, GET /royalties/[id], POST /royalties/[id]/pay
- **Fee extensions (3 routes):** POST /fees/[id]/refund, POST /fees/online-payment-link, POST /fees/razorpay-webhook (NO auth — uses signature verification)

Bug fixed during Agent Browser verification:
- **faculties/route.ts line 20** — `isActive === undefined` check was wrong: `req.nextUrl.searchParams.get("isActive")` returns `null` (not `undefined`) when the param is missing. Fixed to `isActive === null || isActive === undefined ? undefined : isActive === "true"` — previously `null === undefined` was false, so it fell through to `isActive === "true"` which evaluated to `false`, filtering out all active faculty. Verified via direct DB query + API endpoint comparison.

### Step 2.4 — Created 4 new UI sub-tab files + extended `coaching-tab.tsx`
1. **`coach-faculty-tab.tsx`** — 4 sub-tabs: Faculty | Payroll | Leaves | Substitutions. Each with list + create dialog + actions.
2. **`coach-admission-tab.tsx`** — 2 sub-tabs: Leads | Admissions. Leads has funnel view (cards per stage), lead list + create + edit + convert-to-admission dialog, conversion stats by source / by assignedTo / by courseInterest. Admissions has list + create + enroll button.
3. **`coach-timetable-tab.tsx`** — 3 sub-tabs: Weekly | Daily | Agenda. Weekly is 7-day grid with time slots; Daily is single-day view; Agenda is list view. Add slot dialog with clash detection preview.
4. **`coach-branch-tab.tsx`** — 4 sub-tabs: Branches | P&L | Users | Royalties. Branches CRUD; P&L shows revenue/expenses/faculty payout/royalty/net profit; Users with branch scoping; Royalties list + generate + pay.
5. **Extended `coaching-tab.tsx`** — added 4 new `<TabsTrigger>` (`faculty`, `admissions`, `timetable`, `branches`) + 4 `<TabsContent>` rendering the new components.

### Step 2.5 — Registered 5 new `coaching.*` Copilot tools
Created `prisma/seed-coaching-tools-phase2.ts`. Seeded 5 tools:
1. `coaching.admit_student` (destructive: true, requiresConfirmation: true)
2. `coaching.create_timetable` (destructive: false, requiresConfirmation: true)
3. `coaching.request_substitute` (destructive: false, requiresConfirmation: true)
4. `coaching.run_payroll` (destructive: true, requiresConfirmation: true)
5. `coaching.send_fee_reminder` (destructive: false, requiresConfirmation: false)
Added `db:seed:coaching-tools-phase2` script to `package.json`. Ran it — **5/5 tools seeded successfully**.

### Step 2.6 — Patched AI Employee configs (R1, R2, R6, R7)
- **R1 Receptionist** — added `coaching.admit_student` to tools + autonomy: "approve".
- **R2 Salesperson** — added `coaching.send_fee_reminder` to tools + autonomy: "auto".
- **R6 Back-Office** — added `coaching.create_timetable`, `coaching.run_payroll`, `coaching.admit_student` to tools + autonomies: approve/approve/approve.
- **R7 Personal Assistant** — kept `tools` empty (= all tools), added 5 Phase 2 autonomy defaults: `coaching.admit_student`: "approve", `coaching.create_timetable`: "approve", `coaching.request_substitute`: "approve", `coaching.run_payroll`: "approve", `coaching.send_fee_reminder`: "auto".

### Step 2.7 — Updated `coaching.fee_reminder` trigger description
Edited `industry-proactive.ts` — updated the `coaching.fee_reminder` daily action's description to mention that Phase 2 wires WhatsApp dispatch via the `coaching.send_fee_reminder` Copilot tool (handlerRef: `service:coaching-erp/whatsapp-flows.sendFeeReminder`). When the proposal is approved + executed, the AI Employee tick calls `whatsapp-flows.sendFeeReminder` which sends the `coaching_fee_reminder` template (stages T-0, T+3, T+7) and updates the proposal status to executed.

### Step 2.10 — Wrote 5 test files (~258 assertions total — above the ~180 target)
1. **`tests/coaching-faculty.test.ts`** (51 assertions) — faculty CRUD + class log auto-increment + payroll generate + approve + pay (mock Razorpay X — verified UniversalPayment with method=razorpay_x) + leave request + approve (with substitute) + substitution create + complete (auto-creates class log for substitute) + deactivate faculty.
2. **`tests/coaching-admission.test.ts`** (53 assertions) — lead create + advance status (new → contacted → visited → demo_attended) + log followup + convert → admission + enroll → student + fee record + scholarship applied + transfer batch + funnel counts + conversion stats.
3. **`tests/coaching-timetable.test.ts`** (35 assertions) — timetable CRUD + slot create + clash detection (teacher / room / batch / student) + override=true allows save + recurring vs one-off slot clash + one-off on different day → no clash + clashCheck endpoint + updateSlot + deleteSlot.
4. **`tests/coaching-branch.test.ts`** (58 assertions) — branch CRUD + suspend + per-branch P&L (revenue / expenses / faculty payout / royalty / net profit) + royalty auto-generate for franchise (and NOT for owned) + branch user role isolation + consolidated P&L across 3 branches.
5. **`tests/coaching-fee-extensions.test.ts`** (61 assertions) — applyScholarship + calculateLateFee (₹100/day, max ₹1,000) + refundFee (creates credit note + reverses scholarship) + generateGstInvoice (HSN 999293 exempt) + createRazorpayLink (returns paymentUrl) + processPaymentWebhook (updates fee status to paid + creates UniversalPayment) + sendFeeReminder (calls `sendTemplateMessage` with `coaching_fee_reminder` template + creates AiActionProposal for audit).

### Step 2.11 — Phase 2 acceptance
- `bun run db:push` — **PASS** (database in sync after 11 new models)
- `bun run db:seed:coaching-tools-phase2` — **PASS** (5/5 tools seeded)
- `bun run lint` — **PASS** (0 errors, 1 unrelated backup-file warning)
- All 5 test files — **PASS** (258/258 assertions)
- Dev server — **PASS** (compiles + serves all Phase 2 routes)
- **Agent Browser end-to-end verification PASS:**
  - Logged in as `coaching@test.com` (BrightMinds Academy coaching tenant)
  - Coaching Ops tab visible — all **10 sub-tabs** render: Students (15) | Batches (5) | Fees (31) | Academics | Attendance | Performance | **Faculty** | **Admissions** | **Timetable** | **Branches** (4 new Phase 2 highlighted)
  - Faculty tab → Faculty | Payroll | Leaves | Substitutions sub-tabs + Add Faculty button
  - Add Faculty dialog renders with all fields (Name, Phone, Email, Subjects comma-separated, Branch, Employment Type, Payout Type, Payout Amount)
  - Timetable tab → Weekly | Daily | Agenda sub-tabs + batch selector + Prev/Today/Next + New Timetable button
  - Admissions tab → Leads | Admissions sub-tabs + New Lead button
  - Branches tab → Branches | P&L | Users | Royalties sub-tabs + Add Branch button
  - Created a faculty + a branch via DB seed scripts → both visible in their respective tabs (Faculty (1), Branches (1)) after page reload
  - No runtime errors in dev.log; no console errors

### Bug fixes during Agent Browser verification
1. **`detectTimetableClash` in `timetable-service.ts`** — was only checking against `existingSlots` (slots in the same timetable), missing teacher/room clashes across different timetables. Refactored to query ALL tenant slots + filter by day + time overlap. Added `currentBatchId` parameter so callers can pass the slot's batch explicitly (instead of inferring from `existingSlots[0].batchId` which is null when adding to an empty timetable). Tests 3 + 4 (teacher clash + room clash) now pass.
2. **Prisma `dayFilter` in `detectTimetableClash`** — was only matching `dayOfWeek` for recurring slots, missing one-off slots that fall on the same day-of-week. Added `OR` clause: when adding a one-off slot, also fetch recurring slots whose `dayOfWeek === specificDate.getUTCDay()`; when adding a recurring slot, also fetch one-off slots (post-filtered via `slotsOnSameDay`). Test 8 (one-off Monday vs recurring Monday) now passes.
3. **`applyScholarship` in `fee-extension-service.ts`** — return value was missing `scholarshipId` field. Test expected `result.scholarshipId` but function returned `{ fee, scholarshipAmount, percentage }`. Fixed to return `{ fee, scholarshipId, scholarshipAmount, percentage }`.
4. **`faculties/route.ts` line 20** — `isActive === undefined` check was wrong because `req.nextUrl.searchParams.get("isActive")` returns `null` (not `undefined`) when param is missing. Fixed to `isActive === null || isActive === undefined ? undefined : isActive === "true"` — previously all active faculty were filtered out (showing Faculty (0) instead of Faculty (1)).

---

## Stage Summary

### Files created (50)
- **Lib:** 12 new files under `src/lib/coaching-erp/` (faculty, payroll, leave, substitution, admission, lead, timetable, branch, royalty, fee-extension, whatsapp-flows, branch-pnl services)
- **API:** 42 new `route.ts` files under `src/app/api/v1/coaching/` (faculty 5 + payroll 5 + leaves 4 + substitutions 2 + admissions 4 + leads 5 + timetables 7 + branches 5 + royalties 4 + fee-extensions 3 + razorpay-webhook 1)
- **UI:** 4 new sub-tab files (`coach-faculty-tab.tsx`, `coach-admission-tab.tsx`, `coach-timetable-tab.tsx`, `coach-branch-tab.tsx`)
- **Tests:** 5 new test files (`coaching-faculty.test.ts`, `coaching-admission.test.ts`, `coaching-timetable.test.ts`, `coaching-branch.test.ts`, `coaching-fee-extensions.test.ts`)
- **Seed:** `prisma/seed-coaching-tools-phase2.ts`

### Files modified (5)
- `prisma/schema.prisma` — added 11 new `Coach*` Phase 2 models + 12 reverse relations on `Tenant` + extended `CoachingBatch` with `branchId` + `branch` relation + `timetables` back-relation
- `src/components/dashboard/tabs/coaching-tab.tsx` — added 4 new `<TabsTrigger>` + `<TabsContent>` for faculty/admissions/timetable/branches
- `src/lib/ai-employee/configs.ts` — patched R1 / R2 / R6 / R7 with Phase 2 coaching tools + autonomy
- `src/lib/industry-proactive.ts` — updated `coaching.fee_reminder` description to mention WhatsApp dispatch
- `package.json` — added `db:seed:coaching-tools-phase2` script

### New Prisma models (11)
`CoachFaculty`, `CoachFacultyClassLog`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty`

### Extended Prisma models (1)
`CoachingBatch` (+2 fields: `branchId` + relations `branch` + `timetables`)

### New Copilot tools (5)
`coaching.admit_student`, `coaching.create_timetable`, `coaching.request_substitute`, `coaching.run_payroll`, `coaching.send_fee_reminder`

### AI Employee configs patched
R1 Receptionist (+1 tool), R2 Salesperson (+1 tool), R6 Back-Office (+3 tools), R7 Personal Assistant (+5 autonomy defaults)

### COACHING_CONFIG extended
Updated `coaching.fee_reminder` description to mention WhatsApp dispatch is wired via the `coaching.send_fee_reminder` Copilot tool.

### Test results
- `coaching-faculty.test.ts` — **51/51 PASS**
- `coaching-admission.test.ts` — **53/53 PASS**
- `coaching-timetable.test.ts` — **35/35 PASS**
- `coaching-branch.test.ts` — **58/58 PASS**
- `coaching-fee-extensions.test.ts` — **61/61 PASS**
- **Total: 258/258 PASS** (above the ~180 target)

### Total LOC added
~7,298 lines (lib + API + UI + tests + seed script)

### Verification
- `bun run db:push` — PASS (11 new models synced)
- `bun run db:seed:coaching-tools-phase2` — PASS (5/5 seeded)
- `bun run lint` — PASS (0 errors, 1 unrelated warning)
- 5 test files — PASS (258/258 assertions)
- Dev server — PASS (compiles + serves all Phase 2 routes with auth checks)
- Agent Browser E2E — PASS (all 4 new sub-tabs render with their sub-tabs + dialogs)

### Next action
The next agent should execute **Phase 3 — AI Edge** of `MASTER-PROMPT.md` (Steps 3.1–3.7): 4 new Prisma models (`CoachAiPaper`, `CoachAiAnalysis`, `CoachDoubt`, `CoachParentOtp`) + 8 lib files (ai-paper, ai-analysis, ai-doubt, parent-otp, parent-portal, copilot-coaching-tools, ai-employee-coaching-config, rag-retrieval) + ~20 API routes + 2 UI sub-tabs (AI Tools + Parent Portal) + 6 Copilot tools + R1/R3/R6/R7 wiring + 5 test files (~200 assertions).
