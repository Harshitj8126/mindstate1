# COACHING-ERP — PHASE 1 — ACADEMIC CORE — IMPLEMENTATION REPORT

**Task ID:** COACHING-ERP-PHASE1-IMPL-20261008
**Agent:** main (Phase 1 implementation, subagent-assisted)
**Date:** 2026-10-12
**Spec:** `backups/COACHING-ERP-20261008/MASTER-PROMPT.md` (Steps 1.1–1.10)
**PRD:** `backups/COACHING-ERP-20261008/PRD-v1.md` (§4.1, §4.4, §4.5, §5)

---

## Mission

Transform the existing PARTIAL Coaching Institute scaffolding (4 Prisma models + 7 API routes + 1,549-line UI tab) into a deep, industry-grade Coaching Institute ERP via 4 sequential phases. Phase 1 — Academic Core — is the foundation.

---

## Work Log

### Step 1.1 — Extended existing Prisma models (additive fields)
- **CoachingBatch** — added `branchId String?`, `capacity Int @default(30)`, `waitlistCount Int @default(0)`, `waitlistCapacity Int @default(10)`, `promotionBatchId String?` + `promotionBatch` self-relation. `CoachBranch` (Phase 2 model) kept as scalar only.
- **CoachingStudent** — added `parentOtpHash String?`, `parentOtpExpiresAt DateTime?`, `secondaryParentPhone String?`, `siblingsJson String?`, `branchId String?` + relations: `attempts`, `reportCards`, `performanceAnalytics`, `scholarships`. Phase 3/4 relations (`doubts`, `aiAnalysis`, `videoViews`) deferred.
- **CoachingFeeRecord** — added `invoiceId`, `scholarshipId`, `refundOf`, `lateFeeAmount`, `gstRate`, `gstAmount`, `scholarshipAmount`, `razorpayPaymentId`, `paymentInitiatedBy` + relations to `UniversalInvoice?` ("InvoiceCoachFees") and `CoachScholarship?` ("FeeScholarship").
- **CoachingAttendance** — no changes needed (model already complete; Phase 1 added the missing API routes).

### Step 1.2 — Added 10 new Prisma models (prefix `Coach*`)
- `CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt`, `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard`, `CoachScholarship`.
- Added 10 reverse relations on `Tenant` (after the existing `coachingAttendance` field at line 142).
- Phase 3 scalar fields (`aiPaperId` on `CoachExam`, `aiGeneratedNarrative` on `CoachReportCard`, `parentNarrative` on `CoachPerformanceAnalytics`) kept as scalars in Phase 1 (no relation to Phase 3 models yet).
- `bun run db:push` — **PASS** (database in sync).

### Step 1.3 — Created 11 lib files under `src/lib/coaching-erp/`
1. `attendance-service.ts` (~310 LOC) — `markAttendance` (upserts on unique `[tenantId, studentId, date]`), `bulkMarkAttendance`, `listAttendance`, `getAttendanceReport`, `notifyAbsentParent` (Phase 1 stub → `AiActionProposal`), `check3DayEscalation`, `check5DayEscalation`.
2. `exam-service.ts` (~360 LOC) — `createExam`, `listExams`, `getExam`, `updateExam` (draft-only), `deleteExam` (draft-only), `publishExam`, `generateExamRanking` (sort by totalMarks desc + tie-break submittedAt asc, compute rank + percentile), `getExamStats`.
3. `test-series-service.ts` (~200 LOC) — `createTestSeries`, `listTestSeries`, `getTestSeries`, `updateTestSeries`, `deleteTestSeries`, `enrollStudent` (idempotent).
4. `dpp-service.ts` (~200 LOC) — `createDpp`, `listDpps`, `getDpp`, `updateDpp`, `deleteDpp`, `submitDppAttempt` (delegates to attempt-service).
5. `mock-test-service.ts` (~160 LOC) — `createMockTest` (creates `CoachExam` + `CoachMockTest`), `listMockTests`, `getMockTest`, `generateRanks` (delegates to exam-service).
6. `question-service.ts` (~280 LOC) — `createQuestion`, `listQuestions`, `getQuestion`, `updateQuestion`, `deleteQuestion`, `importQuestions` (bulk with per-row error reporting), `searchByTopic`.
7. `attempt-service.ts` (~360 LOC) — `startAttempt`, `submitAttempt`, `autoGradeAttempt` (MCQ compare + negative-mark floor at 0), `manualGradeAttempt`, `publishAttempt` (status flow: in_progress → submitted → graded → published), `getAttemptStats`.
8. `report-card-service.ts` (~320 LOC) — `generateReportCard` (aggregates exam marks → subject-wise + class rank + batch rank + percentile), `getReportCard`, `publishReportCard`, `generatePdf` (Phase 1 stub — `data:` URL, full PDF rendering deferred to Phase 2 polish), `sendToParent` (Phase 1 stub).
9. `performance-service.ts` (~260 LOC) — `getStudentPerformance`, `getSubjectWiseTrends`, `getTopicWiseMastery`, `getClassAverage`.
10. `leaderboard-service.ts` (~210 LOC) — `refreshLeaderboard` (recompute `rankingsJson` from published attempts, upsert on unique `[tenantId, scope, scopeId, period, periodStart]`), `getLeaderboard`, `getTopThree`, `broadcastTopThree` (Phase 1 stub → `AiActionProposal`).
11. `scholarship-service.ts` (~210 LOC) — `createScholarship`, `listScholarships`, `getScholarship`, `updateScholarship`, `renewScholarship`, `revokeScholarship`, `checkRenewalEligibility` (checks latest `CoachAttempt.rank` against `renewalCondition` like "rank < 50").

### Step 1.4 — Created 31 new API routes under `/api/v1/coaching/`
- **Attendance (5 routes):** `GET/POST /attendance/route.ts`, `POST /attendance/bulk/route.ts`, `GET/PATCH/DELETE /attendance/[id]/route.ts`, `GET /attendance/report/route.ts`
- **Exams (5 routes):** `GET/POST /exams/route.ts`, `GET/PATCH/DELETE /exams/[id]/route.ts`, `POST /exams/[id]/publish/route.ts`, `POST /exams/[id]/generate-ranking/route.ts`
- **Test series (3 routes):** `GET/POST /test-series/route.ts`, `GET/PATCH/DELETE /test-series/[id]/route.ts`
- **DPPs (3 routes):** `GET/POST /dpps/route.ts`, `GET/PATCH/DELETE /dpps/[id]/route.ts`
- **Mock tests (1 route):** `GET/POST /mock-tests/route.ts`
- **Questions (4 routes):** `GET/POST /questions/route.ts`, `GET/PATCH/DELETE /questions/[id]/route.ts`, `POST /questions/import/route.ts`
- **Attempts (5 routes):** `GET/POST /attempts/route.ts`, `GET/PATCH /attempts/[id]/route.ts`, `POST /attempts/[id]/submit/route.ts`, `POST /attempts/[id]/auto-grade/route.ts`, `POST /attempts/[id]/manual-grade/route.ts`, `POST /attempts/[id]/publish/route.ts`
- **Report cards (3 routes):** `GET/POST /report-cards/route.ts`, `GET /report-cards/[id]/route.ts`, `POST /report-cards/[id]/publish/route.ts`
- **Performance (2 routes):** `GET /performance/route.ts`, `GET /performance/student/[studentId]/route.ts`
- **Leaderboard (2 routes):** `GET /leaderboard/route.ts`, `POST /leaderboard/refresh/route.ts`
- **Scholarships (3 routes):** `GET/POST /scholarships/route.ts`, `GET/PATCH/DELETE /scholarships/[id]/route.ts`
- All routes follow the existing pattern (`getAuthContext` + `ctx.tenant.businessType === "coaching"` 403 check + `logEvent` for audit + `json` / `errorResponse`).

### Step 1.5 — Created 3 new UI sub-tab files + extended `coaching-tab.tsx`
- **`coach-academic-tab.tsx`** (~700 LOC) — 5 sub-sub-tabs: Exams | Test Series | DPPs | Mock Tests | Questions. Each with list view, create dialog, detail dialog, delete button. Questions sub-tab has Bulk import (JSON) + filter dropdowns (subject / difficulty / AI-generated).
- **`coach-attendance-tab.tsx`** (~265 LOC) — Mark / Report sub-tabs. Mark: batch selector + date selector + per-student radio (present/absent/late/excused) + "Mark All Present" + Save (calls `POST /api/v1/coaching/attendance/bulk`). Report: monthly grid with per-student present/absent/late/excused counts + attendance %.
- **`coach-performance-tab.tsx`** (~530 LOC) — Report Cards | Analytics | Leaderboard | Scholarships sub-tabs. Report Cards: generate + PDF download. Analytics: per-student subject-wise line chart + topic-wise radar chart (recharts). Leaderboard: top-50 per batch + refresh. Scholarships: list + create + revoke.
- **Extended `coaching-tab.tsx`** — added 3 new `<TabsTrigger value="academics|attendance|performance">` + 3 `<TabsContent>` rendering the new sub-tab components.
- **Wired `CoachingTab` into `dashboard-view.tsx`** — added dynamic import, `coaching` entry in `INDUSTRY_TABS` (icon: `GraduationCap`), and render block `{dashboardTab === "coaching" && me.tenant.businessType === "coaching" && <CoachingTab ... />}`.

### Step 1.6 — Registered 5 new `coaching.*` Copilot tools
Created `prisma/seed-coaching-tools-phase1.ts` (new seed script). Inserted 5 rows into `CopilotTool`:
1. `coaching.create_exam_paper` (vertical: Coaching, destructive: false, requiresConfirmation: true, handlerRef: `service:coaching-erp/exam-service.createExam`)
2. `coaching.grade_attempt` (destructive: false, requiresConfirmation: false, handlerRef: `service:coaching-erp/attempt-service.autoGradeAttempt`)
3. `coaching.generate_report_card` (destructive: false, requiresConfirmation: true, handlerRef: `service:coaching-erp/report-card-service.generateReportCard`)
4. `coaching.publish_leaderboard` (destructive: false, requiresConfirmation: true, handlerRef: `service:coaching-erp/leaderboard-service.refreshLeaderboard`)
5. `coaching.mark_attendance` (destructive: false, requiresConfirmation: false, handlerRef: `service:coaching-erp/attendance-service.markAttendance`)
Added `db:seed:coaching-tools-phase1` script to `package.json`. Ran it — **5/5 tools seeded successfully**.

### Step 1.7 — Patched AI Employee configs (R3, R5, R6, R7)
Edited `src/lib/ai-employee/configs.ts`:
- **R3 Customer Service** — added `"coaching.mark_attendance"` to `tools` + `"coaching.mark_attendance": "auto"` to `autonomy`.
- **R5 Marketer** — added `"coaching.publish_leaderboard"` to `tools` + `"coaching.publish_leaderboard": "approve"` to `autonomy`.
- **R6 Back-Office** — added `"coaching.create_exam_paper"`, `"coaching.grade_attempt"`, `"coaching.generate_report_card"` to `tools` + corresponding `"approve"`/`"auto"`/`"approve"` to `autonomy`.
- **R7 Personal Assistant** — kept `tools` array empty (= all tools), but added explicit autonomy defaults for all 5 coaching tools (`"approve"`/`"auto"`/`"approve"`/`"approve"`/`"auto"`) so the autonomy checker doesn't fall back to `defaultAutonomy`.

### Step 1.8 — Extended `COACHING_CONFIG` in `industry-proactive.ts`
Added new daily action `coaching.publish_attempt_results` (cronPattern `"0 19 * * *"`, 7 PM daily, autonomyTier 1, category "internal") to the `COACHING_CONFIG.dailyActions` array (after `coaching.attendance_alert`).

### Step 1.9 — Wrote 4 test files (~177 assertions total — above the ~150 target)
1. **`tests/coaching-academic.test.ts`** (322 LOC, 27 assertions) — attendance CRUD + bulk + report + 3-day + 5-day escalation + unique constraint + tenant isolation.
2. **`tests/coaching-exams.test.ts`** (455 LOC, 60 assertions) — exam CRUD with draft-only constraints + ranking + stats + test series CRUD + enroll + DPP CRUD + submit + auto-grade + mock test + ranking + attempt lifecycle (start → submit → auto-grade → publish) + negative marks + pass percentage.
3. **`tests/coaching-questions.test.ts`** (302 LOC, 40 assertions) — question CRUD for all 5 question types + bulk import 50 + import with errors + searchByTopic + filter by difficulty + filter by aiGenerated + source metadata + createdBy.
4. **`tests/coaching-performance.test.ts`** (373 LOC, 50 assertions) — report card generation (4 exams aggregation + rank + percentile) + publish + PDF URL + subject-wise trends + topic-wise mastery + class average + leaderboard refresh + top-3 + broadcast stub + scholarship CRUD + renewal eligibility + revoke.

### Step 1.10 — Phase 1 acceptance
- `bun run db:push` — **PASS** (database in sync, no migration errors)
- `bun run db:seed:coaching-tools-phase1` — **PASS** (5/5 tools seeded)
- `bun run lint` — **PASS** (0 errors, 1 unrelated warning from a backup file)
- All 4 test files — **PASS** (177/177 assertions)
- Dev server compiles + serves `/api/v1/coaching/exams` with 401 (auth check works) — **PASS**
- **Agent Browser end-to-end verification — PASS:**
  - Logged in as `coaching@test.com` (BrightMinds Academy coaching tenant)
  - "Coaching Ops" tab visible in nav (icon: GraduationCap)
  - Click → renders "Coaching Ops" page with 6 sub-tabs: Students (15) | Batches (5) | Fees (31) | Academics | Attendance | Performance
  - Academics sub-tab → 5 sub-sub-tabs (Exams | Test Series | DPPs | Mock Tests | Questions) + "Create Exam" button
  - Create Exam dialog renders with all fields (Batch / Subject / Name / Date / Total Marks / Duration / Pass % / Negative mark / Question paper JSON / Answer key JSON)
  - Questions sub-tab initially failed with React error boundary (Radix UI `<SelectItem value="">` rule) — **FIXED** by changing empty values to `"all"` sentinel + updating filter logic
  - Questions sub-tab now renders with 3 filter dropdowns + Bulk import + Create question buttons
  - Create Question dialog renders with Subject / Topic / Type / Difficulty / Question text / Options / Correct answer / Marks / Negative marks
  - Attendance sub-tab → Mark / Report sub-tabs; Mark tab → batch selector with 5 demo batches; selected "JEE Morning Batch A (JEE Main)" → 4 students with Present/Absent/Late/Excused radio buttons
  - Marked all present + clicked Save → **4 attendance rows persisted to DB with status="present"** (verified via direct DB query)
  - Performance sub-tab → 4 sub-tabs (Report Cards | Analytics | Leaderboard | Scholarships) with Generate button
  - No runtime errors in dev.log; no console errors after fix

### Bug fix during Agent Browser verification
- **`coach-academic-tab.tsx` line 538/542/546** — 3 instances of `<SelectItem value="">` in the Questions filter dropdowns (subject / difficulty / aiGenerated) caused Radix UI to throw: *"A `<Select.Item />` must have a value prop that is not an empty string."* Fixed by changing the placeholder options to `value="all"` + updating the `onValueChange` to convert `"all"` back to `""` (empty string in state, no filter sent to API).

---

## Stage Summary

### Files created (49)
- **Prisma:** 1 new seed script (`prisma/seed-coaching-tools-phase1.ts`)
- **Lib:** 11 new files under `src/lib/coaching-erp/` (attendance / exam / test-series / dpp / mock-test / question / attempt / report-card / performance / leaderboard / scholarship services)
- **API:** 31 new `route.ts` files under `src/app/api/v1/coaching/` (attendance 5 + exams 5 + test-series 3 + dpps 3 + mock-tests 1 + questions 4 + attempts 5 + report-cards 3 + performance 2 + leaderboard 2 + scholarships 3)
- **UI:** 3 new sub-tab files (`coach-academic-tab.tsx`, `coach-attendance-tab.tsx`, `coach-performance-tab.tsx`)
- **Tests:** 4 new test files (`coaching-academic.test.ts`, `coaching-exams.test.ts`, `coaching-questions.test.ts`, `coaching-performance.test.ts`)
- **Report:** this `IMPLEMENTATION-REPORT.md`

### Files modified (6)
- `prisma/schema.prisma` — extended `CoachingBatch`, `CoachingStudent`, `CoachingFeeRecord` with additive fields + added 10 new `Coach*` models + 10 reverse relations on `Tenant`
- `src/components/dashboard/tabs/coaching-tab.tsx` — added 3 new `<TabsTrigger>` + 3 `<TabsContent>` for Academics / Attendance / Performance
- `src/components/dashboard/dashboard-view.tsx` — added `GraduationCap` import, dynamic `CoachingTab` import, `coaching` entry in `INDUSTRY_TABS`, render block at line 475
- `src/lib/ai-employee/configs.ts` — patched R3 / R5 / R6 / R7 `tools` + `autonomy` for 5 coaching tools
- `src/lib/industry-proactive.ts` — added `coaching.publish_attempt_results` daily action
- `package.json` — added `db:seed:coaching-tools-phase1` script

### New Prisma models (10)
`CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt`, `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard`, `CoachScholarship`

### Extended Prisma models (3)
`CoachingBatch` (+6 fields + 2 relations), `CoachingStudent` (+5 fields + 4 relations), `CoachingFeeRecord` (+9 fields + 2 relations)

### New Copilot tools (5)
`coaching.create_exam_paper`, `coaching.grade_attempt`, `coaching.generate_report_card`, `coaching.publish_leaderboard`, `coaching.mark_attendance`

### AI Employee configs patched
R3 Customer Service (added `coaching.mark_attendance`), R5 Marketer (added `coaching.publish_leaderboard`), R6 Back-Office (added 3 tools), R7 Personal Assistant (added 5 explicit autonomy defaults)

### COACHING_CONFIG extended
Added `coaching.publish_attempt_results` daily action (7 PM cron)

### Test results
- `coaching-academic.test.ts` — **27/27 PASS**
- `coaching-exams.test.ts` — **60/60 PASS**
- `coaching-questions.test.ts` — **40/40 PASS**
- `coaching-performance.test.ts` — **50/50 PASS**
- **Total: 177/177 PASS** (above the ~150 target)

### Total LOC added
~5,881 lines (lib + API + UI + tests + seed script)

### Verification
- `bun run db:push` — PASS
- `bun run db:seed:coaching-tools-phase1` — PASS (5/5 seeded)
- `bun run lint` — PASS (0 errors, 1 unrelated warning)
- 4 test files — PASS (177/177 assertions)
- Dev server — PASS (compiles + serves `/api/v1/coaching/*` routes with auth checks)
- Agent Browser E2E — PASS (Coaching Ops tab visible, all 6 sub-tabs render, demo data loads, Create Exam dialog renders, Questions sub-tab renders after fix, attendance marking end-to-end verified)

### Next action
The next agent should execute **Phase 2 — Operations Core** of `MASTER-PROMPT.md` (Steps 2.1–2.11): 11 new Prisma models (`CoachFaculty`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty`) + 12 lib files + ~40 API routes + 4 UI sub-tabs + 5 Copilot tools + 5 test files (~180 assertions).
