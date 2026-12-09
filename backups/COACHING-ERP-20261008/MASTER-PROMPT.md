# COACHING-ERP — MASTER IMPLEMENTATION PROMPT v1

> **Single self-contained prompt. The next agent executes this in one coding session.**
> **Total estimated LOC across all 4 phases: ~18,000. Build strictly in order: Phase 1 → Phase 2 → Phase 3 → Phase 4.**
> **Each phase is independently shippable — if the agent runs out of time, it can commit Phase 1 + restart on Phase 2 without leaving the codebase broken.**

---

## MISSION

Transform the existing PARTIAL Coaching Institute scaffolding (4 Prisma models at `/home/z/my-project/prisma/schema.prisma` lines 10960–11057 — `CoachingBatch` / `CoachingStudent` / `CoachingFeeRecord` / `CoachingAttendance` (orphaned, no API), 7 API routes under `/home/z/my-project/src/app/api/v1/coaching/` (batches + students + fees + dashboard), `COACHING_CONFIG` proactive config with 4 triggers at `/home/z/my-project/src/lib/industry-proactive.ts` lines 838–896, 1,549-line `coaching-tab.tsx` UI) into a deep, industry-grade Coaching Institute ERP via 4 sequential phases (Academic Core → Operations Core → AI Edge → Moat + Scale). Each phase adds new `Coach*` Prisma models (no destructive changes to existing `Coaching*` models), new lib files under `src/lib/coaching-erp/`, new API routes under `src/app/api/v1/coaching/` (no duplication of existing routes), new dashboard sub-tabs under `src/components/dashboard/tabs/coach-*.tsx`, new `coaching.*` Copilot tools in the existing `CopilotTool` Prisma table, and new tests under `/home/z/my-project/tests/`. The implementation must reuse the existing kirana stack (`UniversalInvoice`, `UniversalPayment`, etc.) + AI Employee infrastructure (`configs.ts`, `employee-loop.ts`, `learning-loop.ts`, `supervisor.ts`, `triggers.ts`) + Copilot tool catalogue + WhatsApp channels + Razorpay + `KnowledgeDocument` / `DocumentChunk` RAG — never duplicate. Each phase must end with `bun run db:push` succeeding, dev server compiling with 0 errors, lint clean, all tests passing, and Agent Browser self-verification on the coaching tab.

---

## CONTEXT — Files to read first

Before writing any code, read these files in full:

1. **PRD (full — required reading):** `/home/z/my-project/backups/COACHING-ERP-20261008/PRD-v1.md` (1,861 lines — this PRD defines the 30 new Prisma models, ~110 new API routes, 37 lib files, 4 phases, and acceptance criteria in detail).
2. **Prior research:** `/home/z/my-project/backups/COACHING-ERP-20261008/RESEARCH.md` (333 lines — industry research + scaffolding inventory + 24-item gap list).
3. **Worklog (last 200 lines):** `/home/z/my-project/worklog.md` — focus on the most recent ERP builds (AUTO-ERP, ELECTRONICS-ERP, MSME-ERP, AI-EMPLOYEE) for style + patterns.
4. **Existing Prisma schema:** `/home/z/my-project/prisma/schema.prisma` — read lines 10960–11057 (existing `Coaching*` models) + lines 1330–1507 (`UniversalInvoice`, `UniversalInvoiceItem`, `UniversalInvoiceTax`, `UniversalPayment`) + lines 621–665 (`KnowledgeDocument`, `KnowledgeFolder`) + lines 5962–6290 (`Broadcast`, `BroadcastRecipient`, `ReminderDispatch`, `AiActionProposal`, `InsightReport`, `AiEmployeeRoleConfig`, `AiActionLog`) + lines 10796–10825 (`CopilotTool`) + lines 10847–10900 (`TenantToolOverride`) + lines 10936–10960 (`CopilotTenantBudget`) + lines 15–200 (`Tenant` model — note existing `coachingBatches` / `coachingStudents` / `coachingFeeRecords` / `coachingAttendance` reverse relations at lines 139–142).
5. **Existing coaching API routes:** `/home/z/my-project/src/app/api/v1/coaching/` — `ls -R` to see the 4 route folders (batches, students, fees, dashboard). Read all 7 `route.ts` files to understand the auth context pattern (`getAuthContext`, `ctx.tenant.businessType === "coaching"` check, `logEvent` for audit).
6. **Existing coaching tab UI:** `/home/z/my-project/src/components/dashboard/tabs/coaching-tab.tsx` (1,549 lines) — read first 200 lines for domain constants (COURSES, BATCH_TIMINGS, STUDENT_STATUSES, FEE_STATUSES, PAYMENT_MODES) + demo seed data pattern. Read last 200 lines for the dialog structure pattern.
7. **AI Employee configs:** `/home/z/my-project/src/lib/ai-employee/configs.ts` (286 lines) — read in full. Note the R1–R7 config structure (roleId, roleName, monthlyFee, industries, persona, tools, autonomy, defaultAutonomy, triggers, commandTemplate, config). Note that R1 is Receptionist (line 48), R2 Salesperson (78), R3 Customer Service (104), R4 Inventory Manager (133), R5 Marketer (158), R6 Back-Office (189), R7 Personal Assistant (216).
8. **Industry proactive config:** `/home/z/my-project/src/lib/industry-proactive.ts` — read lines 838–896 (`COACHING_CONFIG` block — 2 daily + 1 weekly + 1 broadcast + 1 recommendation). Note the registration at line 969 (`coaching: COACHING_CONFIG`).
9. **Existing Copilot tool catalogue:** `/home/z/my-project/src/lib/copilot/tool-catalogue.ts` (450 lines) — read in full. Note the `CopilotToolRecord` interface (lines 38–56) + the in-memory cache pattern (lines 80–91). Note that all existing tools are vertical-neutral or salon/restaurant/medical — zero `coaching.*` tools.
10. **Existing Razorpay service:** `/home/z/my-project/src/lib/razorpay-service.ts` — read in full. Note `createPaymentLink`, `fetchPayment`, `createPayout`, webhook signature verification.
11. **Existing WhatsApp service:** `/home/z/my-project/src/lib/whatsapp-service.ts` + `/home/z/my-project/src/lib/whatsapp-templates.ts` + `/home/z/my-project/src/lib/whatsapp-channel-adapter.ts` — read in full. Note `sendTemplate(templateName, variables, recipient)` pattern.
12. **Existing knowledge / RAG infrastructure:** `/home/z/my-project/prisma/schema.prisma` lines 621–680 (`KnowledgeDocument`, `KnowledgeFolder`, `DocumentChunk` with BM25 + 384-dim embedding from `Xenova/all-MiniLM-L6-v2`). Search for `DocumentChunk` usage in `src/lib/` to find existing RAG retrieval functions to reuse.
13. **Existing patterns to follow:**
    - Auto Service ERP master prompt (style template): `/home/z/my-project/backups/AUTO-SERVICE-ERP-20261007/MASTER-PROMPT.md` (487 lines).
    - Electronics ERP PRD (functional-req format): `/home/z/my-project/backups/ELECTRONICS-ERP-2026/PRD-v1.md` (722 lines).
    - MSME ERP PRD (persona + 3-phase format): `/home/z/my-project/backups/MSME-ERP-2026/PRD-v2.md` (691 lines).

---

## PHASE 1 — Academic Core (~5,000 LOC, 4-6 weeks)

**Objective:** Close the "this isn't a coaching ERP" gap by adding attendance CRUD + academic modules (exams + test series + DPP + mock tests + question bank + attempts + report cards + performance analytics + leaderboard + scholarship).

### Step 1.1 — Extend existing Prisma models (additive only)

Edit `/home/z/my-project/prisma/schema.prisma`:

**1.1.1 — Extend `CoachingBatch`** (currently at line 10960). Add these additive fields (do NOT remove any existing fields):
```prisma
  branchId            String?  // multi-branch link (Phase 2)
  academicYear        String?  // "2025-26"
  waitlistCapacity    Int      @default(10)
  promotionBatchId    String?  // next batch at session-end
  // New relations:
  branch              CoachBranch?     @relation(fields: [branchId], references: [id], onDelete: SetNull)
  promotionBatch      CoachingBatch?  @relation("PromotionBatch", fields: [promotionBatchId], references: [id], onDelete: SetNull)
  exams               CoachExam[]
  dpps                CoachDpp[]
  timetables          CoachTimetable[]
  timetableSlots      CoachTimetableSlot[]
  liveClasses         CoachLiveClass[]
```

**1.1.2 — Extend `CoachingStudent`** (currently at line 10984). Add these additive fields:
```prisma
  parentOtpHash       String?
  parentOtpExpiresAt  DateTime?
  secondaryParentPhone String?
  siblingsJson        String?  // JSON: [studentId]
  branchId            String?
  // New relations:
  branch              CoachBranch?         @relation("StudentBranch", fields: [branchId], references: [id], onDelete: SetNull)
  attempts            CoachAttempt[]
  reportCards         CoachReportCard[]
  performanceAnalytics CoachPerformanceAnalytics[]
  scholarships        CoachScholarship[]
  doubts              CoachDoubt[]
  aiAnalysis          CoachAiAnalysis[]
  videoViews          CoachVideoView[]
```

**1.1.3 — Extend `CoachingFeeRecord`** (currently at line 11014). Add these additive fields:
```prisma
  invoiceId           String?
  scholarshipId       String?
  refundOf            String?
  lateFeeAmount       Float    @default(0)
  gstRate             Float    @default(0)
  gstAmount           Float    @default(0)
  scholarshipAmount   Float    @default(0)
  razorpayPaymentId   String?
  paymentInitiatedBy  String?
  invoice             UniversalInvoice?    @relation("InvoiceCoachFees", fields: [invoiceId], references: [id], onDelete: SetNull)
  scholarship         CoachScholarship?    @relation("FeeScholarship", fields: [scholarshipId], references: [id], onDelete: SetNull)
```

**1.1.4 — Extend `CoachingAttendance`** (currently at line 11037). No additive fields needed in Phase 1 (the model is already complete). Phase 1 just adds the missing API routes (the model is currently orphaned).

### Step 1.2 — Add new Prisma models (10 new)

Edit `/home/z/my-project/prisma/schema.prisma` — insert these 10 new models at the end of the file (before the closing). Use the exact code from the PRD §4.1 Phase 1 section (`CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt`, `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard`, `CoachScholarship`). All fields, relations, indexes, and `@@unique` constraints exactly as specified in the PRD.

Also add reverse relations on `Tenant` (model at line 15) — add these 10 new relation fields after the existing `coachingAttendance` field (currently at line 142):
```prisma
  coachExams              CoachExam[]              @relation("TenantCoachExams")
  coachTestSeries         CoachTestSeries[]       @relation("TenantCoachTestSeries")
  coachDpps               CoachDpp[]              @relation("TenantCoachDpps")
  coachMockTests         CoachMockTest[]         @relation("TenantCoachMockTests")
  coachQuestions          CoachQuestion[]         @relation("TenantCoachQuestions")
  coachAttempts          CoachAttempt[]          @relation("TenantCoachAttempts")
  coachReportCards       CoachReportCard[]       @relation("TenantCoachReportCards")
  coachPerfAnalytics     CoachPerformanceAnalytics[] @relation("TenantCoachPerfAnalytics")
  coachLeaderboards      CoachLeaderboard[]      @relation("TenantCoachLeaderboards")
  coachScholarships      CoachScholarship[]      @relation("TenantCoachScholarships")
```

Run `bun run db:push` — must succeed with 0 errors.

### Step 1.3 — Create 11 lib files under `src/lib/coaching-erp/`

Create each file with exact exports listed. All files must import `db` from `../db` and `logEvent` from `../audit-log` (or equivalent existing audit helper — search for existing import pattern in `src/lib/auto-erp/` or `src/lib/kirana-audit-log.ts`).

**1.3.1 — `src/lib/coaching-erp/attendance-service.ts` (~300 LOC)**
Exports:
- `markAttendance(tenantId, { studentId, batchId, date, status, notes, markedBy })` → creates `CoachingAttendance` row (unique on `[tenantId, studentId, date]` — upsert if exists); if status=absent, calls `notifyAbsentParent(tenantId, attendanceId)`.
- `bulkMarkAttendance(tenantId, { batchId, date, entries: [{studentId, status}], markedBy })` → creates N rows in a transaction.
- `listAttendance(tenantId, { studentId?, batchId?, fromDate?, toDate?, status? })` → paginated list.
- `getAttendanceReport(tenantId, { studentId, month })` → returns `{ presentDays, absentDays, lateDays, excusedDays, attendancePercent }`.
- `notifyAbsentParent(tenantId, attendanceId)` → calls `whatsapp-flows.sendAttendanceAlert` (Phase 2 lib — for Phase 1, log to `AiActionProposal` via existing `industry-proactive.ts` pattern).
- `check3DayEscalation(tenantId, studentId)` → checks if 3 consecutive absences; if yes, escalate (Phase 2 WhatsApp — for Phase 1, log to `AiActionProposal`).
- `check5DayEscalation(tenantId, studentId)` → 5-day escalation; creates `AiActionProposal` for owner (R3 Customer Service trigger).

**1.3.2 — `src/lib/coaching-erp/exam-service.ts` (~350 LOC)**
Exports:
- `createExam(tenantId, input)` → creates `CoachExam` with `status = draft`.
- `listExams(tenantId, { batchId?, subject?, status?, fromDate?, toDate? })` → paginated list.
- `getExam(tenantId, id)` → single exam with `questionPaperJson` + `answerKeyJson`.
- `updateExam(tenantId, id, patch)` → only if `status = draft`.
- `publishExam(tenantId, id)` → status = scheduled; on examDate + startTime, status = live (via scheduled job).
- `generateExamRanking(tenantId, examId)` → for all attempts of exam, sort by `totalMarks` desc + tie-break by `submittedAt` asc; set `rank` + `percentile = (attempts below / total) × 100`; update each `CoachAttempt`.
- `getExamStats(tenantId, examId)` → `{ totalAttempts, avgMarks, maxMarks, minMarks, passPercent, topThree, subjectWiseAvg }`.

**1.3.3 — `src/lib/coaching-erp/test-series-service.ts` (~200 LOC)**
Exports: `createTestSeries`, `listTestSeries`, `getTestSeries`, `updateTestSeries`, `enrollStudent(tenantId, testSeriesId, studentId)`.

**1.3.4 — `src/lib/coaching-erp/dpp-service.ts` (~200 LOC)**
Exports: `createDpp`, `listDpps`, `getDpp`, `updateDpp`, `submitDppAttempt` (delegates to `attempt-service.ts`).

**1.3.5 — `src/lib/coaching-erp/mock-test-service.ts` (~150 LOC)**
Exports: `createMockTest` (creates `CoachExam` with `isMock = true` + `CoachMockTest` row), `listMockTests`, `getMockTest`, `generateRanks` (delegates to `exam-service.generateExamRanking`).

**1.3.6 — `src/lib/coaching-erp/question-service.ts` (~250 LOC)**
Exports: `createQuestion`, `listQuestions`, `getQuestion`, `updateQuestion`, `importQuestions(tenantId, questionsArray)` (bulk — CSV/JSON import), `searchByTopic(tenantId, subject, topic)`.

**1.3.7 — `src/lib/coaching-erp/attempt-service.ts` (~350 LOC)**
Exports:
- `startAttempt(tenantId, { examId?, dppId?, studentId })` → creates `CoachAttempt` with `status = in_progress` + `startedAt = now`.
- `submitAttempt(tenantId, attemptId, answersJson)` → sets `answersJson` + `submittedAt` + `status = submitted`.
- `autoGradeAttempt(tenantId, attemptId)` → for each MCQ answer, compare to `correctAnswerJson`; calculate marks + negative-mark deduction; set `autoGradedMarks`; if no subjective answers, set `status = graded`; else `status = needs_manual_grading`.
- `manualGradeAttempt(tenantId, attemptId, manualMarks)` → faculty-grade subjective; set `manualGradedMarks` + `totalMarks = autoGradedMarks + manualGradedMarks` + `status = graded`.
- `publishAttempt(tenantId, attemptId)` → `status = published` (visible to student + parent); triggers `leaderboard-service.refreshLeaderboard` + `performance-service.getStudentPerformance` update.
- `getAttemptStats(tenantId, examId)` → attempt count, avg time, avg marks, distribution.

**1.3.8 — `src/lib/coaching-erp/report-card-service.ts` (~300 LOC)**
Exports:
- `generateReportCard(tenantId, { studentId, academicYear, term, examIdsJson })` → aggregates exam marks; creates `CoachReportCard` with `status = draft`.
- `getReportCard(tenantId, id)` → with `subjectWiseMarksJson` + `pdfUrl`.
- `publishReportCard(tenantId, id)` → `status = published` + generate PDF via existing `invoice-pdf.ts` pattern (or new `report-card-pdf.ts`) + WhatsApp to parent (Phase 2 lib — for Phase 1, log to `AiActionProposal`).
- `generatePdf(tenantId, reportCardId)` → uses `pdfkit` or `@react-pdf/renderer` (existing pattern — search for PDF lib in `src/lib/`); returns `pdfUrl`.
- `sendToParent(tenantId, reportCardId)` → in Phase 1, stub; Phase 2 wires to `whatsapp-flows.sendResultPublished`.

**1.3.9 — `src/lib/coaching-erp/performance-service.ts` (~250 LOC)**
Exports: `getStudentPerformance(tenantId, studentId, dateRange)` → aggregates attempts + attendance; `getSubjectWiseTrends(tenantId, studentId, lastNExams)`; `getTopicWiseMastery(tenantId, studentId, subject)`; `getClassAverage(tenantId, batchId, examId)`.

**1.3.10 — `src/lib/coaching-erp/leaderboard-service.ts` (~200 LOC)**
Exports: `refreshLeaderboard(tenantId, { scope, scopeId, period, periodStart, periodEnd })` → recompute `rankingsJson` from published attempts; `getLeaderboard(tenantId, { scope, scopeId, period })`; `getTopThree(tenantId, batchId, examId)`; `broadcastTopThree(tenantId, batchId, examId)` (Phase 1 stub — Phase 2 wires to WhatsApp).

**1.3.11 — `src/lib/coaching-erp/scholarship-service.ts` (~200 LOC)**
Exports: `createScholarship`, `listScholarships`, `renewScholarship`, `revokeScholarship`, `checkRenewalEligibility(tenantId, scholarshipId)` (checks `renewalCondition` against latest attempt — e.g. "rank < 50 in next mock" → check `CoachAttempt.rank`).

### Step 1.4 — Create ~35 API routes under `/api/v1/coaching/`

All routes must follow the existing pattern from `/home/z/my-project/src/app/api/v1/coaching/batches/route.ts`:
- Import `getAuthContext` from `@/lib/auth-context` (or wherever existing routes import from).
- Import `errorResponse` from `@/lib/api-helpers`.
- Check `ctx.tenant.businessType === "coaching"` (403 otherwise).
- Call `logEvent({ tenantId, eventType: "coaching_*_*", properties: { ... } })` for audit.
- Return JSON response.

Create these routes (exact paths + HTTP methods from PRD §4.4 Phase 1):

**Attendance (7 routes):**
- `GET /api/v1/coaching/attendance/route.ts` (list with filters)
- `POST /api/v1/coaching/attendance/route.ts` (mark single)
- `POST /api/v1/coaching/attendance/bulk/route.ts` (bulk mark batch)
- `GET /api/v1/coaching/attendance/[id]/route.ts`
- `PATCH /api/v1/coaching/attendance/[id]/route.ts`
- `DELETE /api/v1/coaching/attendance/[id]/route.ts`
- `GET /api/v1/coaching/attendance/report/route.ts` (per-student per-month %)

**Exams (8 routes):**
- `GET /api/v1/coaching/exams/route.ts`
- `POST /api/v1/coaching/exams/route.ts`
- `GET /api/v1/coaching/exams/[id]/route.ts`
- `PATCH /api/v1/coaching/exams/[id]/route.ts` (only if status=draft)
- `DELETE /api/v1/coaching/exams/[id]/route.ts` (only if status=draft)
- `POST /api/v1/coaching/exams/[id]/publish/route.ts`
- `POST /api/v1/coaching/exams/[id]/generate-ranking/route.ts`

**Test series (5 routes):**
- `GET /api/v1/coaching/test-series/route.ts`
- `POST /api/v1/coaching/test-series/route.ts`
- `GET /api/v1/coaching/test-series/[id]/route.ts`
- `PATCH /api/v1/coaching/test-series/[id]/route.ts`
- `DELETE /api/v1/coaching/test-series/[id]/route.ts`

**DPPs (5 routes):**
- `GET /api/v1/coaching/dpps/route.ts`
- `POST /api/v1/coaching/dpps/route.ts`
- `GET /api/v1/coaching/dpps/[id]/route.ts`
- `PATCH /api/v1/coaching/dpps/[id]/route.ts`
- `DELETE /api/v1/coaching/dpps/[id]/route.ts`

**Mock tests (2 routes):**
- `GET /api/v1/coaching/mock-tests/route.ts`
- `POST /api/v1/coaching/mock-tests/route.ts`

**Questions (5 routes):**
- `GET /api/v1/coaching/questions/route.ts`
- `POST /api/v1/coaching/questions/route.ts`
- `GET /api/v1/coaching/questions/[id]/route.ts`
- `PATCH /api/v1/coaching/questions/[id]/route.ts`
- `DELETE /api/v1/coaching/questions/[id]/route.ts`
- `POST /api/v1/coaching/questions/import/route.ts` (bulk import)

**Attempts (6 routes):**
- `GET /api/v1/coaching/attempts/route.ts`
- `POST /api/v1/coaching/attempts/route.ts` (start)
- `GET /api/v1/coaching/attempts/[id]/route.ts`
- `PATCH /api/v1/coaching/attempts/[id]/route.ts` (update answers)
- `POST /api/v1/coaching/attempts/[id]/submit/route.ts`
- `POST /api/v1/coaching/attempts/[id]/auto-grade/route.ts`
- `POST /api/v1/coaching/attempts/[id]/manual-grade/route.ts`
- `POST /api/v1/coaching/attempts/[id]/publish/route.ts`

**Report cards (4 routes):**
- `GET /api/v1/coaching/report-cards/route.ts`
- `POST /api/v1/coaching/report-cards/route.ts` (generate)
- `GET /api/v1/coaching/report-cards/[id]/route.ts`
- `POST /api/v1/coaching/report-cards/[id]/publish/route.ts`

**Performance (2 routes):**
- `GET /api/v1/coaching/performance/route.ts` (overall analytics)
- `GET /api/v1/coaching/performance/student/[studentId]/route.ts`

**Leaderboard (2 routes):**
- `GET /api/v1/coaching/leaderboard/route.ts`
- `POST /api/v1/coaching/leaderboard/refresh/route.ts`

**Scholarships (5 routes):**
- `GET /api/v1/coaching/scholarships/route.ts`
- `POST /api/v1/coaching/scholarships/route.ts`
- `GET /api/v1/coaching/scholarships/[id]/route.ts`
- `PATCH /api/v1/coaching/scholarships/[id]/route.ts`
- `DELETE /api/v1/coaching/scholarships/[id]/route.ts`

### Step 1.5 — Create 3 new dashboard sub-tab files + extend `coaching-tab.tsx`

**1.5.1 — `src/components/dashboard/tabs/coach-academic-tab.tsx` (~600 LOC)**
- Sub-tabs: Exams | Test Series | DPPs | Mock Tests | Questions
- Each sub-tab: list view + create dialog + detail dialog + delete button
- Use existing `Card`, `Button`, `Input`, `Label`, `Badge`, `Dialog`, `Tabs` from `@/components/ui/`
- Use existing `api` from `@/lib/api-client` for API calls.
- For Questions sub-tab, add bulk import (CSV upload).

**1.5.2 — `src/components/dashboard/tabs/coach-attendance-tab.tsx` (~500 LOC)**
- Batch selector + date selector → loads student list for batch
- Per-student 3-click attendance (present / absent / late) — radio buttons
- Bulk "Mark All Present" button
- Save → calls `POST /api/v1/coaching/attendance/bulk`
- Monthly report view (per-student per-day grid — color-coded)

**1.5.3 — `src/components/dashboard/tabs/coach-performance-tab.tsx` (~600 LOC)**
- Sub-tabs: Report Cards | Analytics | Leaderboard | Scholarships
- Report Cards: per-student list → click → PDF download + WhatsApp parent (Phase 1 stub)
- Analytics: per-student subject-wise line chart + topic-wise radar chart (use `recharts` — existing dependency)
- Leaderboard: top-50 per batch + top-100 per course + weekly view
- Scholarships: list + create + revoke

**1.5.4 — Extend `src/components/dashboard/tabs/coaching-tab.tsx`**
Add new top-level tab "Academics" alongside existing "Students" / "Batches" / "Fees". The new "Academics" tab renders the 3 new sub-tab files above (using existing `<Tabs>` component pattern). Existing functionality remains unchanged.

### Step 1.6 — Register 4 new `coaching.*` Copilot tools

Create `/home/z/my-project/prisma/seed-coaching-tools-phase1.ts` (new seed script). Insert 4 rows into `CopilotTool` table:

```typescript
const phase1Tools = [
  {
    slug: "coaching.create_exam_paper",
    name: "Create Exam Paper",
    description: "Create a new exam with question paper for a coaching batch. Specify batchId, subject, examDate, totalMarks, durationMinutes, questionPaperJson (array of {questionId, marks, negativeMarks}).",
    vertical: "Coaching",
    inputSchema: JSON.stringify({ /* JSON Schema for input */ }),
    outputSchema: JSON.stringify({ /* JSON Schema for response */ }),
    handlerRef: "service:coaching-erp/exam-service.createExam",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { batchId: "abc", subject: "Physics", examDate: "2026-04-15", totalMarks: 100, durationMinutes: 180 }, output: { examId: "xyz", status: "draft" } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: null,
  },
  // ... 3 more tools: coaching.grade_attempt, coaching.generate_report_card, coaching.publish_leaderboard
]
```

Run `bun run prisma:seed-coaching-tools-phase1` (add to `package.json` scripts).

### Step 1.7 — Patch AI Employee configs (R3, R5, R6)

Edit `/home/z/my-project/src/lib/ai-employee/configs.ts`:

**1.7.1 — R3 Customer Service (currently at line 104)** — add `coaching.mark_attendance` to `tools` array:
```typescript
tools: [
  "ticket.create", "ticket.assign", "ticket.close",
  "invoice.list", "report.generate",
  "customer.list",
  "coaching.mark_attendance", // ← ADD
],
```

**1.7.2 — R5 Marketer (currently at line 158)** — add `coaching.publish_leaderboard`:
```typescript
tools: [
  "broadcast.create", "broadcast.send",
  "campaign.create", "campaign.enroll", "campaign.pause",
  "asset-promotion.create", "asset-promotion.list_audiences",
  "customer.list",
  "coaching.publish_leaderboard", // ← ADD
],
```

**1.7.3 — R6 Back-Office (currently at line 189)** — add 3 coaching tools:
```typescript
tools: [
  // ... existing tools ...
  "coaching.create_exam_paper", // ← ADD
  "coaching.grade_attempt", // ← ADD
  "coaching.generate_report_card", // ← ADD
],
```

Also extend `autonomy` map for each new tool:
```typescript
autonomy: {
  // ... existing ...
  "coaching.create_exam_paper": "approve",
  "coaching.grade_attempt": "auto",
  "coaching.generate_report_card": "approve",
  "coaching.publish_leaderboard": "approve",
  "coaching.mark_attendance": "auto",
},
```

### Step 1.8 — Extend `COACHING_CONFIG` proactive triggers

Edit `/home/z/my-project/src/lib/industry-proactive.ts` (COACHING_CONFIG block at line 838):

Add new daily action after existing `coaching.attendance_alert`:
```typescript
{
  id: "coaching.publish_attempt_results",
  name: "Auto-publish completed exam attempts",
  description: "At 7 PM daily, auto-publishes any submitted + graded attempts from today's exams that haven't been published yet. Triggers leaderboard refresh + parent notification (Phase 2).",
  cronPattern: "0 19 * * *",
  defaultHour: 19,
  autonomyTier: 1,
  category: "internal",
  templatePreview: "12 attempts from today's Mock Test 4 auto-published. Leaderboard refreshed.",
},
```

### Step 1.9 — Write 4 test files (~150 assertions total)

**1.9.1 — `/home/z/my-project/tests/coaching-academic.test.ts` (~500 LOC, ~50 assertions)**
Tests:
- Attendance: mark single + bulk + list + report
- 3-day escalation + 5-day escalation trigger `AiActionProposal` creation
- Auto-notify on absent (Phase 1 stub — verify `AiActionProposal` row created)
- Conflict on duplicate attendance per student per date (unique constraint)
- Bulk mark for non-existent batch → error
- Attendance report — present/absent/late counts + percentage

**1.9.2 — `/home/z/my-project/tests/coaching-exams.test.ts` (~600 LOC, ~50 assertions)**
Tests:
- Exam create + list + get + update (only if draft) + delete (only if draft) + publish
- Test series create + list + enroll student
- DPP create + list + submit attempt + auto-grade
- Mock test create + generate ranks
- Exam ranking: 100 attempts → ranks 1-100 + percentiles match formula
- Top-3 extraction
- Exam stats: avg/max/min marks

**1.9.3 — `/home/z/my-project/tests/coaching-questions.test.ts` (~300 LOC, ~30 assertions)**
Tests:
- Question CRUD (mcq_single, mcq_multiple, subjective, numerical)
- Import 50 questions via bulk import
- Search by subject + topic → returns matching
- Filter by difficulty + aiGenerated
- Question linked to multiple exams (via `questionPaperJson`)

**1.9.4 — `/home/z/my-project/tests/coaching-performance.test.ts` (~500 LOC, ~20 assertions)**
Tests:
- Report card generation: aggregate 4 exams → subject-wise marks + total + percentage + class rank + batch rank + percentile
- Report card publish → PDF URL generated
- Performance trends: 6 exams → subject-wise line chart data
- Topic-wise mastery: per-topic score for student
- Leaderboard refresh → rankings updated
- Top-3 broadcast (Phase 1 stub)
- Scholarship create + renewal eligibility check (rank < 50)
- Scholarship revoke

### Step 1.10 — Phase 1 acceptance (run all in order)

```bash
cd /home/z/my-project
bun run db:push                          # 1. Schema push must succeed
bun run lint                              # 2. Lint 0 errors
bun run test coaching-academic            # 3. Test files pass
bun run test coaching-exams
bun run test coaching-questions
bun run test coaching-performance
bun run dev                               # 4. Dev server compiles with 0 errors
# 5. Agent Browser self-verify on coaching tab:
#    - Load demo data
#    - Click Academics tab → Exams sub-tab → create exam → add questions → publish
#    - Click Attendance sub-tab → mark attendance for batch → verify absent creates escalation proposal
#    - Click Performance sub-tab → report card → generate → download PDF
#    - Click Leaderboard → refresh → see top-50
```

Commit with message: `Phase 1 — Academic Core: 10 new models + 11 lib files + 35 API routes + 3 UI sub-tabs + 4 Copilot tools + 4 test files (~150 assertions)`

---

## PHASE 2 — Operations Core (~5,500 LOC, 4-6 weeks)

**Objective:** Close the "this isn't an ERP" gap by adding operations (faculty + payroll + leave + substitution + admission CRM + leads + timetable with clash detection + multi-branch + royalty + fee GST/refund + Razorpay + WhatsApp fee reminders + 5 Copilot tools + 5 test files).

### Step 2.1 — Add 11 new Prisma models

Edit `/home/z/my-project/prisma/schema.prisma` — insert the 11 Phase 2 models (`CoachFaculty`, `CoachFacultyClassLog`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty`) using exact code from PRD §4.1 Phase 2.

Add reverse relations on `Tenant`:
```prisma
  coachFaculties         CoachFaculty[]          @relation("TenantCoachFaculties")
  coachClassLogs         CoachFacultyClassLog[]  @relation("TenantCoachClassLogs")
  coachPayrolls          CoachPayroll[]          @relation("TenantCoachPayrolls")
  coachLeaveRequests     CoachLeaveRequest[]     @relation("TenantCoachLeaveRequests")
  coachSubstitutions     CoachSubstitution[]     @relation("TenantCoachSubstitutions")
  coachAdmissions        CoachAdmission[]        @relation("TenantCoachAdmissions")
  coachLeads             CoachLead[]             @relation("TenantCoachLeads")
  coachTimetables        CoachTimetable[]        @relation("TenantCoachTimetables")
  coachTimetableSlots    CoachTimetableSlot[]    @relation("TenantCoachTimetableSlots")
  coachBranches          CoachBranch[]           @relation("TenantCoachBranches")
  coachBranchUsers       CoachBranchUser[]       @relation("TenantCoachBranchUsers")
  coachRoyalties         CoachRoyalty[]          @relation("TenantCoachRoyalties")
```

Run `bun run db:push` — must succeed.

### Step 2.2 — Create 12 lib files under `src/lib/coaching-erp/`

**2.2.1 — `faculty-service.ts` (~300 LOC)** — `createFaculty`, `listFaculties`, `getFaculty`, `updateFaculty`, `deactivateFaculty`, `getFacultyWorkload(tenantId, facultyId, month)`, `recordClassLog(tenantId, { facultyId, batchId, subject, topic, date, durationMinutes, timetableSlotId })` (auto-increment `CoachFaculty.classesTaken`).

**2.2.2 — `payroll-service.ts` (~300 LOC)** — `generatePayroll(tenantId, payPeriod)` (for each active faculty, count `CoachFacultyClassLog` in payPeriod × `payoutAmount`), `listPayrolls`, `approvePayroll`, `payViaRazorpayX(tenantId, payrollId)` (calls `razorpay-service.ts.createPayout` + creates `UniversalPayment` with method=razorpay), `getPayrollStats`.

**2.2.3 — `leave-service.ts` (~250 LOC)** — `requestLeave`, `approveLeave` (triggers R7 substitution — Phase 4 wires full AI; Phase 2 just creates placeholder `CoachSubstitution` row), `rejectLeave`, `listLeaves`.

**2.2.4 — `substitution-service.ts` (~200 LOC)** — `createSubstitution`, `listSubstitutions`, `completeSubstitution` (auto-update `CoachFacultyClassLog` for substitute faculty), `notifyStudentsOfSubstitute` (Phase 2: WhatsApp via `whatsapp-flows`).

**2.2.5 — `admission-service.ts` (~350 LOC)** — `createAdmission`, `listAdmissions`, `advanceAdmissionStatus(tenantId, id, newStatus, documentsJson?)`, `enrollAdmission(tenantId, id)` (creates `CoachingStudent` + `CoachingFeeRecord` for first installment + `CoachScholarship` if scholarshipPercent > 0), `transferBatch(tenantId, admissionId, newBatchId)` (auto-update `CoachingStudent.batchId` + auto-adjust fees if batch fee differs).

**2.2.6 — `lead-service.ts` (~300 LOC)** — `createLead`, `listLeads`, `updateLead` (advance status, log followup with `followupNotesJson` append), `convertLead(tenantId, leadId)` (creates `CoachAdmission` + links `convertedStudentId` after enrollment), `logFollowup`, `getFunnel` (count of leads at each stage), `getConversionStats` (by source / by assignedTo / by courseInterest).

**2.2.7 — `timetable-service.ts` (~400 LOC)** — `createTimetable`, `addSlot(tenantId, timetableId, slot)` (calls `detectTimetableClash` — blocks if clash found unless `override=true`), `updateSlot`, `deleteSlot`, `detectTimetableClash(tenantId, slot, existingSlots)` (returns array of clashes — 4 types: teacher, room, batch, student), `getTimetableByBatch(tenantId, batchId, weekStart)`, `getTimetableByFaculty(tenantId, facultyId, weekStart)`.

**2.2.8 — `branch-service.ts` (~300 LOC)** — `createBranch`, `listBranches`, `updateBranch`, `suspendBranch` (status=suspended), `getBranchPnL(tenantId, branchId, period)` (delegates to `branch-pnl-service`), `addBranchUser(tenantId, { branchId, userId, role, canViewPnL, canEditFees, canEditAttendance })`, `removeBranchUser`.

**2.2.9 — `royalty-service.ts` (~200 LOC)** — `generateRoyalty(tenantId, payPeriod)` (for each franchise branch: `grossFeeCollection × royaltyPercent` → creates `CoachRoyalty` row + `UniversalInvoice`), `listRoyalties`, `payRoyalty(tenantId, royaltyId)` (creates `UniversalPayment`), `getRoyaltyStats`.

**2.2.10 — `fee-extension-service.ts` (~400 LOC)** — `applyScholarship(tenantId, feeId, scholarshipId)` (calculates `scholarshipAmount` + reduces `amount`), `calculateLateFee(tenantId, feeId)` (₹100/day after T+7), `refundFee(tenantId, feeId, refundAmount, refundReason, refundMode)` (creates `CoachingFeeRecord` with `refundOf=feeId` + `UniversalInvoice` kind=credit_note + reverses GST), `generateGstInvoice(tenantId, feeId)` (auto-create `UniversalInvoice` with HSN 998314 / 9983 for taxable + HSN 999293 for exempt — split per fee component), `createRazorpayLink(tenantId, feeId)` (calls `razorpay-service.createPaymentLink`), `processPaymentWebhook(tenantId, payload, signature)` (verifies signature + updates `CoachingFeeRecord.status = paid` + creates `UniversalPayment`).

**2.2.11 — `whatsapp-flows.ts` (~350 LOC)** — `sendFeeReminder(tenantId, feeId, stage)` (stage = T-0 | T+3 | T+7; calls `whatsapp-service.sendTemplate` with `coaching_fee_reminder` template), `sendAttendanceAlert(tenantId, attendanceId)`, `send3DayEscalation(tenantId, studentId)`, `send5DayEscalation(tenantId, studentId)`, `sendResultPublished(tenantId, reportCardId)`, `sendOtp(tenantId, parentPhone, otpCode)`, `sendSubstituteNotification(tenantId, batchId, originalFacultyName, substituteFacultyName, date)`.

**2.2.12 — `branch-pnl-service.ts` (~250 LOC)** — `getBranchRevenue(tenantId, branchId, period)` (sum of `CoachingFeeRecord.amount` where `status=paid` AND `student.branchId = branchId`), `getBranchExpenses(tenantId, branchId, period)` (sum of `Expense.amount` where `branchId`), `getBranchFacultyPayout(tenantId, branchId, period)` (sum of `CoachPayroll.totalPayout` where `faculty.branchId = branchId`), `getBranchNetProfit`, `getConsolidatedPnL(tenantId, period)` (all branches).

### Step 2.3 — Create ~40 new API routes

Follow exact paths from PRD §4.4 Phase 2. Routes grouped by domain (faculty, payroll, leaves, substitutions, admissions, leads, timetables, branches, royalties, fee extensions).

Notable routes:
- `POST /api/v1/coaching/faculties/[id]/classes/route.ts` — list classes taken
- `POST /api/v1/coaching/payroll/generate/route.ts` — generate payroll for all faculty for payPeriod
- `POST /api/v1/coaching/payroll/[id]/pay/route.ts` — pay via Razorpay X
- `POST /api/v1/coaching/leaves/[id]/approve/route.ts` — approve (triggers R7 substitution)
- `POST /api/v1/coaching/admissions/[id]/enroll/route.ts` — convert admission → enrollment
- `POST /api/v1/coaching/leads/[id]/convert/route.ts` — convert lead → admission
- `GET /api/v1/coaching/leads/funnel/route.ts` — funnel report
- `GET /api/v1/coaching/leads/conversion-stats/route.ts` — conversion %
- `POST /api/v1/coaching/timetables/[id]/slots/route.ts` — add slot with clash detection
- `POST /api/v1/coaching/timetables/slots/[slotId]/clash-check/route.ts` — preview clash
- `GET /api/v1/coaching/branches/[id]/pnl/route.ts` — per-branch P&L
- `POST /api/v1/coaching/royalties/generate/route.ts` — generate royalty invoices
- `POST /api/v1/coaching/fees/[id]/refund/route.ts` — refund fee
- `POST /api/v1/coaching/fees/online-payment-link/route.ts` — generate Razorpay link
- `POST /api/v1/coaching/fees/razorpay-webhook/route.ts` — Razorpay webhook handler (no auth — uses signature verification)

### Step 2.4 — Create 4 new dashboard sub-tab files + extend `coaching-tab.tsx`

**2.4.1 — `coach-faculty-tab.tsx` (~600 LOC)** — Faculty list + create dialog + per-faculty detail (subjects + batches + rating + classes taken); Payroll sub-tab (per-period list + generate + approve + pay); Leave sub-tab (request + approve + reject); Substitution sub-tab (list + create manual).

**2.4.2 — `coach-admission-tab.tsx` (~500 LOC)** — Leads funnel view (new → contacted → visited → demo → converted); Lead list + create + edit + convert; Conversion stats by source / by assignedTo / by courseInterest; Admission list + documents upload + advance status + enroll.

**2.4.3 — `coach-timetable-tab.tsx` (~500 LOC)** — Weekly calendar view (per-batch — 7-day grid with time slots); Daily view; Agenda view (list); Create timetable dialog; Add slot dialog with clash detection preview (shows clash types before save).

**2.4.4 — `coach-branch-tab.tsx` (~500 LOC)** — Branch list + create + suspend; Per-branch P&L dashboard (revenue + expenses + faculty payout + royalty + net profit); Branch users (add/remove); Royalty list + generate + pay.

**2.4.5 — Extend `coaching-tab.tsx`** — add new top-level tabs "Faculty", "Admissions", "Timetable", "Branches" alongside existing "Students", "Batches", "Fees", "Academics".

### Step 2.5 — Register 5 new `coaching.*` Copilot tools

Create `/home/z/my-project/prisma/seed-coaching-tools-phase2.ts` — insert 5 rows:
- `coaching.admit_student` — handlerRef: `service:coaching-erp/admission-service.enrollAdmission` — destructive: true — requiresConfirmation: true
- `coaching.create_timetable` — handlerRef: `service:coaching-erp/timetable-service.createTimetable` — destructive: false — requiresConfirmation: true
- `coaching.request_substitute` — handlerRef: `service:coaching-erp/substitution-service.createSubstitution` — destructive: false — requiresConfirmation: true
- `coaching.run_payroll` — handlerRef: `service:coaching-erp/payroll-service.generatePayroll` — destructive: true — requiresConfirmation: true
- `coaching.send_fee_reminder` — handlerRef: `service:coaching-erp/whatsapp-flows.sendFeeReminder` — destructive: false — requiresConfirmation: false

Run `bun run prisma:seed-coaching-tools-phase2`.

### Step 2.6 — Patch AI Employee configs (R1, R2, R6, R7)

Edit `/home/z/my-project/src/lib/ai-employee/configs.ts`:

**2.6.1 — R1 Receptionist (line 48)** — add `coaching.admit_student`:
```typescript
tools: [
  // ... existing ...
  "coaching.admit_student",
],
autonomy: {
  // ... existing ...
  "coaching.admit_student": "approve",
},
```

**2.6.2 — R2 Salesperson (line 78)** — add `coaching.send_fee_reminder`:
```typescript
tools: [
  // ... existing ...
  "coaching.send_fee_reminder",
],
autonomy: {
  // ... existing ...
  "coaching.send_fee_reminder": "auto",
},
```

**2.6.3 — R6 Back-Office (line 189)** — add `coaching.create_timetable`, `coaching.run_payroll`, `coaching.admit_student`:
```typescript
tools: [
  // ... existing (from Phase 1) ...
  "coaching.create_timetable",
  "coaching.run_payroll",
  "coaching.admit_student",
],
autonomy: {
  // ... existing ...
  "coaching.create_timetable": "approve",
  "coaching.run_payroll": "approve",
  "coaching.admit_student": "approve",
},
```

**2.6.4 — R7 Personal Assistant (line 216)** — add `coaching.request_substitute`:
```typescript
tools: [
  // ... existing ...
  "coaching.request_substitute",
],
autonomy: {
  // ... existing ...
  "coaching.request_substitute": "approve",
},
```

### Step 2.7 — Replace `coaching.fee_reminder` trigger with actual WhatsApp dispatch

Edit `/home/z/my-project/src/lib/industry-proactive.ts` — update the existing `coaching.fee_reminder` daily action (currently at line 843):
- Add `runner` field that calls `whatsapp-flows.sendFeeReminder` for each overdue fee (not just `AiActionProposal` creation).
- For backward compatibility, still create `AiActionProposal` rows for audit.

### Step 2.8 — Pre-approve 2 WhatsApp templates

Document in `/home/z/my-project/backups/COACHING-ERP-20261008/WHATSAPP-TEMPLATES.md` (new file):
- `coaching_fee_reminder` (utility) — variables: `{parentName}`, `{studentName}`, `{amount}`, `{dueDate}`, `{razorpayLink}`
- `coaching_attendance_alert` (utility) — variables: `{parentName}`, `{studentName}`, `{batchName}`, `{date}`

Note: actual Meta Business Manager approval happens outside the codebase (24-48h latency). For dev/test, mock the WhatsApp send (existing pattern in `whatsapp-service.ts` — check for `MOCK_WHATSAPP` env var).

### Step 2.9 — Razorpay integration verification

Test in Razorpay test mode:
- `razorpay-service.ts.createPaymentLink({ amount: 50000, description: "Fee installment for Aarav", customer: { name: "Rakesh Sharma", contact: "+919822011223" } })` → returns `{ short_url, id }`.
- Webhook signature verification on `razorpay_service.ts.verifyWebhookSignature(payload, signature, secret)`.
- Razorpay X payout: `razorpay-service.ts.createPayout({ account_number, ifsc, amount, purpose: "Faculty payroll" })` → returns `{ id, status }`.

### Step 2.10 — Write 5 test files (~180 assertions total)

**2.10.1 — `/home/z/my-project/tests/coaching-faculty.test.ts` (~500 LOC, ~30 assertions)** — faculty CRUD + class log auto-increment + payroll generate for 4 faculty + approve + pay (mock Razorpay X) + leave request + approve + substitution create + notify students.

**2.10.2 — `/home/z/my-project/tests/coaching-admission.test.ts` (~500 LOC, ~30 assertions)** — lead create + advance status + log followup + convert → admission + enroll → student + fee record + scholarship applied; admission → transfer batch → fee adjustment.

**2.10.3 — `/home/z/my-project/tests/coaching-timetable.test.ts` (~400 LOC, ~40 assertions)** — timetable CRUD + slot create; clash detection: (a) teacher clash — same facultyId same time; (b) room clash — same roomId same time; (c) batch clash — same batchId same time; (d) student clash — student already in another batch at same time; override=true allows save despite clash; recurring vs one-off slot (specificDate overrides dayOfWeek).

**2.10.4 — `/home/z/my-project/tests/coaching-branch.test.ts` (~400 LOC, ~30 assertions)** — branch CRUD + suspend; per-branch P&L (revenue + expenses + faculty payout + royalty); royalty auto-generate for franchise branch; branch user role isolation (branch admin A cannot see branch B's P&L); consolidated P&L across branches.

**2.10.5 — `/home/z/my-project/tests/coaching-fee-extensions.test.ts` (~500 LOC, ~50 assertions)** — GST invoice auto-generated with HSN split (998314 exam, 9983 material, 999293 tuition exempt); scholarship applied reduces fee amount; late-fee auto-levy after T+7 (₹100/day, max ₹1,000); refund creates credit note + reverses GST + reverses scholarship; Razorpay payment link generated; webhook updates fee status within 30 seconds (mock); WhatsApp fee reminder sent on T-0 + T+3 + T+7 (mock).

### Step 2.11 — Phase 2 acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun run test coaching-faculty
bun run test coaching-admission
bun run test coaching-timetable
bun run test coaching-branch
bun run test coaching-fee-extensions
bun run dev
# Agent Browser: create faculty → mark class → generate payroll → approve → pay (mock Razorpay X); create lead → convert → admission → enroll; create timetable with clash detection; create branch → view P&L; refund a fee → verify credit note
```

Commit: `Phase 2 — Operations Core: 11 new models + 12 lib files + 40 API routes + 4 UI sub-tabs + 5 Copilot tools + 5 test files (~180 assertions)`

---

## PHASE 3 — AI Edge (~5,500 LOC, 5-7 weeks)

**Objective:** Build the AI differentiators (AI exam paper generation via LLM + RAG, AI doubt-solving chat with RAG over textbook PDFs, AI performance insights with parent narrative, parent OTP login via WhatsApp, 6 Copilot tools + R1/R3/R6/R7 wiring).

### Step 3.1 — Add 4 new Prisma models

Edit `/home/z/my-project/prisma/schema.prisma` — insert the 4 Phase 3 models (`CoachAiPaper`, `CoachAiAnalysis`, `CoachDoubt`, `CoachParentOtp`) using exact code from PRD §4.1 Phase 3.

Add reverse relations on `Tenant`:
```prisma
  coachAiPapers          CoachAiPaper[]          @relation("TenantCoachAiPapers")
  coachAiAnalysis        CoachAiAnalysis[]       @relation("TenantCoachAiAnalysis")
  coachDoubts            CoachDoubt[]            @relation("TenantCoachDoubts")
  coachParentOtps        CoachParentOtp[]        @relation("TenantCoachParentOtps")
```

Run `bun run db:push`.

### Step 3.2 — Create 8 lib files under `src/lib/coaching-erp/`

**3.2.1 — `ai-paper-service.ts` (~400 LOC)** — `generateExamPaper(tenantId, input)`:
1. Validate `syllabusJson` + `difficultyDistribution` + `questionTypeDistribution` + `questionCount`.
2. Check `CopilotTenantBudget` for tenant — if remaining budget < estimated LLM cost, throw `BudgetExceededError`.
3. For each topic, query `CoachQuestion` for matching `subject + topic + difficulty` — if existing questions suffice, use them; else call LLM.
4. For LLM-generated questions: call `createChatWithRetry` from `src/lib/ai.ts` with prompt "Generate {count} {difficulty} {questionType} questions on {topic} for {subject} {course} — total marks {marks} per question — answer key included — for {examName}" — parse response as JSON.
5. Save generated questions to `CoachQuestion` with `aiGenerated=true`.
6. Compile `questionPaperJson` + `answerKeyJson`.
7. Save `CoachAiPaper` with `llmTokenCount`, `llmCostInr`, `llmModelUsed`.
8. Log to `AiActionLog` via `trackAiUsage` (existing helper — search for usage).
9. Return `CoachAiPaper` ID.

Also: `getAiPaper`, `approveAiPaper(tenantId, paperId, userId)` (status=approved), `publishAiPaper(tenantId, paperId)` (creates `CoachExam` with `aiPaperId` link + status=draft), `computeLlmCost(tokenCount)`, `checkBudget(tenantId, estimatedCost)`.

**3.2.2 — `ai-analysis-service.ts` (~350 LOC)** — `generatePerExamAnalysis(tenantId, { studentId, examId })`:
1. Query `CoachAttempt` for student + exam.
2. Aggregate `subjectWiseScoreJson` + `topicWiseScoreJson` from `answersJson` (using `CoachQuestion.topic`).
3. Compute `weakTopicsJson` (topics with score < 50%) + `strongTopicsJson` (score > 80%).
4. Match weak topics to `CoachDpp.topic` → `recommendedDppIds` (top-3 DPPs per weak topic).
5. Compute `predictedRankNextMock` via simple linear regression on last 4 attempts' ranks.
6. Generate `parentNarrative` via LLM — prompt: "Generate a 2-3 sentence parent-friendly narrative for {studentName} based on this exam: {topicWiseScoreJson}, {attendancePercent}, {predictedRankNextMock}. Tone: supportive, specific, action-oriented."
7. Save `CoachAiAnalysis` with `analysisType = per_exam`.
8. Return analysis ID.

Also: `generateWeeklyAnalysis(tenantId, { studentId, weekStart })` (aggregate last-week attempts + attendance + DPP performance), `generateParentNarrative(tenantId, analysisId)` (LLM call), `recommendDpps(tenantId, analysisId)` (match weak topics to DPPs), `sendToParent(tenantId, analysisId)` (calls `whatsapp-flows.sendResultPublished` — actually a new template `coaching_performance_insight` — register via Meta).

**3.2.3 — `ai-doubt-service.ts` (~400 LOC)** — `createDoubt(tenantId, { studentId?, parentPhone?, subject, question, questionImageUrl?, channel })`:
1. Create `CoachDoubt` with `status = asked`.
2. Call `classifyDoubt(tenantId, doubtId)` — LLM call to classify subject + topic (if subject not provided).
3. Call `ragRetrieve(tenantId, doubtId)` — uses `rag-retrieval.ts` to fetch top-5 chunks from `KnowledgeDocument` (textbook PDFs uploaded by institute via existing `/api/v1/documents/route.ts`).
4. Call `generateAiAnswer(tenantId, doubtId)` — LLM call with prompt "Answer the question using the following textbook excerpts: {chunks}. Question: {question}. Answer with citation to which excerpt."
5. Compute `aiConfidence` via `llm-judge.ts` existing helper (or via LLM self-assessment).
6. If `aiConfidence ≥ 0.7`, set `status = ai_answered` + send AI answer via `whatsapp-flows.sendDoubtReply` (new template `coaching_doubt_reply`).
7. Else, `escalateToFaculty(tenantId, doubtId)` — assign to subject faculty (find `CoachFaculty` where `subjectsJson` includes doubt's subject) + WhatsApp notify faculty (new template `coaching_doubt_assigned`).
8. Save `aiCitationJson` (DocumentChunk IDs cited).

Also: `facultyReply(tenantId, doubtId, reply)`, `escalate(tenantId, doubtId)` (to owner via `AiActionProposal`), `getDoubtStats(tenantId, { fromDate, toDate })` (count by status, avg resolution time, AI confidence distribution).

**3.2.4 — `parent-otp-service.ts` (~250 LOC)** — `sendOtp(tenantId, parentPhone)`:
1. Generate 6-digit `otpCode` + hash with bcrypt (existing pattern).
2. Save `CoachParentOtp` with `otpHash`, `expiresAt = now + 10 min`, `attemptCount = 0`.
3. Call `whatsapp-flows.sendOtp(tenantId, parentPhone, otpCode)` — uses WhatsApp template `coaching_otp_login`.
4. Return `{ otpId }`.

Also: `verifyOtp(tenantId, parentPhone, otpCode)` — verifies hash + checks `expiresAt` + `attemptCount < 5`; on success, find student by `parentPhone`, call `issueParentJwt(tenantId, studentId)`. Returns `{ jwt, studentId, expiresAt }`.

`issueParentJwt(tenantId, studentId)` — uses existing JWT lib (search for `jsonwebtoken` usage in `src/lib/auth.ts`); payload `{ tenantId, studentId, role: "parent_portal", exp: 7 days }`.

`verifyParentJwt(jwt)` — verify signature + decode + return `{ tenantId, studentId }`.

`getParentScope(tenantId, studentId)` — return `{ canViewAttendance: true, canViewFees: true, canViewResults: true, canRaiseDoubt: true, canPayFees: true }` (read-only + pay fees + raise doubts).

**3.2.5 — `parent-portal-service.ts` (~300 LOC)** — `getChildAttendance(tenantId, studentId, month)`, `getChildFees(tenantId, studentId)` (list with `status` + `dueDate` + Razorpay pay link), `getChildResults(tenantId, studentId)` (list of report cards with PDF URLs), `getChildDoubts(tenantId, studentId)` (list with status + AI answer + faculty reply), `getChildBroadcasts(tenantId, studentId)` (list of broadcasts from `BroadcastRecipient` where `recipientPhone = student.parentPhone`).

**3.2.6 — `copilot-coaching-tools.ts` (~600 LOC)** — `registerCoachingTools()`:
- Iterates through all `coaching.*` tool definitions (17 total — 4 from Phase 1 + 5 from Phase 2 + 6 from Phase 3 + 2 from Phase 4).
- For each, creates `CopilotTool` row in Prisma (if not exists) + registers handler in `src/lib/copilot/tool-handlers.ts` (existing pattern — search for handler registration).
- Each handler is a thin wrapper that calls the corresponding `src/lib/coaching-erp/*.ts` service function.
- Example: `coaching.create_exam_paper` handler → calls `exam-service.createExam(tenantId, args)` and returns result.

Run `registerCoachingTools()` once at app startup (via `src/lib/copilot/tool-catalogue.ts` import or seed script).

**3.2.7 — `ai-employee-coaching-config.ts` (~200 LOC)** — `extendConfigsWithCoachingTools()`:
- Reads `src/lib/ai-employee/configs.ts` and patches the R1/R2/R3/R5/R6/R7 `tools` arrays to include `coaching.*` slugs.
- This is a one-time patch run on app startup (or applied manually to `configs.ts` in Step 1.7 / 2.6 / 3.3 — see those steps).
- For Phase 3, only need to apply Phase 3 patches (R1 OTP tools, R3 analysis tools, R6 AI paper, R7 AI tools).

**3.2.8 — `rag-retrieval.ts` (~150 LOC)** — `retrieveRelevantChunks(tenantId, { subject, question, topK = 5 })`:
1. Find `KnowledgeFolder` where `name` includes subject (e.g. "Physics textbook").
2. Query `DocumentChunk` where `chatbotId = tenantId` (or use existing RAG retrieval from `src/lib/` — search for `retrieveRelevant` or `bm25`).
3. Score chunks by BM25 + 384-dim embedding similarity (existing — `DocumentChunk.embedding` field).
4. Return top-5 chunks with `{ chunkId, text, score }`.

### Step 3.3 — Create ~20 new API routes

Follow exact paths from PRD §4.4 Phase 3:
- AI papers (5 routes): list + generate + get + approve + publish
- AI analysis (4 routes): list + generate + get + send-to-parent
- Doubts (6 routes): list + create + get + ai-answer + faculty-reply + escalate
- Parent OTP (2 routes): send + verify
- Parent portal (5 routes): me + attendance + fees + results + doubt (last one is POST for raising doubt)

### Step 3.4 — Create 2 new dashboard sub-tab files + extend `coaching-tab.tsx`

**3.4.1 — `coach-ai-tab.tsx` (~600 LOC)** — Sub-tabs: AI Paper Generation | AI Analysis | AI Doubt Chat
- AI Paper Generation: form (syllabus JSON editor, difficulty distribution, question count, total marks) → click "Generate" → show progress + result (questions + answer key) + approve + publish.
- AI Analysis: per-student selector → show last 4 analyses + parent narrative + recommended DPPs + "Send to Parent" button.
- AI Doubt Chat: list of doubts (filter by status) + click → conversation view + AI answer + faculty reply + escalate button.

**3.4.2 — `coach-parent-portal-tab.tsx` (~500 LOC)** — Parent OTP login screen (phone input → OTP via WhatsApp → enter OTP → JWT). After login, show read-only view: attendance / fees (with Razorpay Pay Now) / results (PDF download) / doubts / broadcasts.

**3.4.3 — Extend `coaching-tab.tsx`** — add new top-level tabs "AI Tools", "Parent Portal" alongside existing tabs.

### Step 3.5 — Register 6 new `coaching.*` Copilot tools

Create `/home/z/my-project/prisma/seed-coaching-tools-phase3.ts` — insert 6 rows:
- `coaching.ai_generate_paper` — destructive: false — requiresConfirmation: true
- `coaching.ai_analyze_performance` — destructive: false — requiresConfirmation: false
- `coaching.ai_answer_doubt` — destructive: false — requiresConfirmation: false
- `coaching.send_otp_whatsapp` — destructive: false — requiresConfirmation: false
- `coaching.verify_otp_whatsapp` — destructive: false — requiresConfirmation: false
- `coaching.recommend_dpp` — destructive: false — requiresConfirmation: false

### Step 3.6 — Patch AI Employee configs (R1, R3, R6, R7)

Edit `/home/z/my-project/src/lib/ai-employee/configs.ts`:

**R1 Receptionist** — add `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp` to tools + autonomy "auto" for both.

**R3 Customer Service** — add `coaching.recommend_dpp`, `coaching.ai_analyze_performance`, `coaching.book_doubt_session` (the last one is a Phase 4 tool — register the slug in Phase 3 lib but the handler in Phase 4) + autonomy "auto" / "auto" / "auto".

**R6 Back-Office** — add `coaching.ai_generate_paper` + autonomy "approve".

**R7 Personal Assistant** — add `coaching.recommend_dpp`, `coaching.ai_analyze_performance`, `coaching.ai_answer_doubt`, `coaching.ai_generate_paper` + autonomy "auto" / "auto" / "auto" / "approve".

### Step 3.7 — Extend `COACHING_CONFIG` with weekly parent narrative action

Edit `/home/z/my-project/src/lib/industry-proactive.ts` — add new weekly action:
```typescript
{
  id: "coaching.weekly_parent_narrative",
  name: "Send weekly performance narrative to parents",
  description: "Every Monday 9 AM, auto-generate per-student weekly analysis with parent narrative + WhatsApp to parent.",
  cronPattern: "0 9 * * 1",
  defaultHour: 9,
  autonomyTier: 1,
  category: "communication",
  templatePreview: "Weekly narrative sent to 1,200 parents. Avg AI confidence 0.82. 3 escalated to faculty.",
},
```

### Step 3.8 — Pre-approve 3 new WhatsApp templates

Document in `/home/z/my-project/backups/COACHING-ERP-20261008/WHATSAPP-TEMPLATES.md`:
- `coaching_result_published` (utility) — variables: `{parentName}`, `{studentName}`, `{term}`, `{classRank}`, `{batchSize}`, `{pdfUrl}`
- `coaching_otp_login` (authentication) — variables: `{otpCode}`
- `coaching_performance_insight` (utility) — variables: `{parentName}`, `{studentName}`, `{narrative}`

### Step 3.9 — Upload textbook PDFs for RAG (manual setup)

For testing AI doubt-solving, upload 2-3 textbook PDFs (NCERT Physics Class 11 + RD Sharma Maths Class 12) via `/api/v1/documents/route.ts` (existing). Verify chunks + embeddings created in `DocumentChunk` table.

### Step 3.10 — Write 5 test files (~200 assertions total)

**3.10.1 — `/home/z/my-project/tests/coaching-ai-paper.test.ts` (~500 LOC, ~40 assertions)** — AI paper generation: input validation (syllabus + difficulty + count); LLM mock (returns 10 questions); topic-wise count matches weightage ±1; difficulty distribution within ±5%; budget enforcement (over-budget blocks); approve + publish creates `CoachExam`; `llmTokenCount` + `llmCostInr` logged.

**3.10.2 — `/home/z/my-project/tests/coaching-ai-analysis.test.ts` (~400 LOC, ~40 assertions)** — per-exam analysis (subject-wise + topic-wise score); weak topics detection (score < 50%); recommended DPPs match weak topics; parent narrative generated (mock LLM); weekly analysis aggregates 7 days of attempts; send to parent calls `whatsapp-flows.sendResultPublished` (mock).

**3.10.3 — `/home/z/my-project/tests/coaching-ai-doubt.test.ts` (~500 LOC, ~40 assertions)** — doubt create + classify (subject auto-detected from question text); RAG retrieval returns top-5 chunks from textbook PDFs (test with pre-uploaded NCERT Physics); AI answer cites chunks; confidence computed via `llm-judge.ts` (mock); high-confidence → auto-send to parent; low-confidence → escalate to faculty; faculty reply; 24h SLA escalation to owner if no faculty reply.

**3.10.4 — `/home/z/my-project/tests/coaching-parent-otp.test.ts` (~400 LOC, ~40 assertions)** — OTP send (6-digit, hashed, expires in 10 min); OTP verify (correct, wrong, expired, max attempts); JWT issue (7-day expiry); JWT verify; parent scope enforcement (parent of student A cannot access student B's records).

**3.10.5 — `/home/z/my-project/tests/coaching-parent-portal.test.ts` (~400 LOC, ~40 assertions)** — parent portal GET attendance / fees / results / doubts / broadcasts (only own child's); POST doubt raises doubt for own child; Razorpay Pay Now generates link; fee status updates after webhook (mock).

### Step 3.11 — Phase 3 acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun run test coaching-ai-paper
bun run test coaching-ai-analysis
bun run test coaching-ai-doubt
bun run test coaching-parent-otp
bun run test coaching-parent-portal
bun run dev
# Agent Browser: generate AI exam paper (syllabus → LLM → questions) → approve → publish; view AI performance insights for student → send to parent (mock WhatsApp); raise doubt via portal → AI answer (mock LLM) → faculty escalation; parent OTP login → view child's records
```

Commit: `Phase 3 — AI Edge: 4 new models + 8 lib files + 20 API routes + 2 UI sub-tabs + 6 Copilot tools + 5 test files (~200 assertions)`

---

## PHASE 4 — Moat + Scale (~2,000 LOC, 3-4 weeks)

**Objective:** Build the moat (white-label branding + AI timetable substitution + video library + live class via Jitsi + per-action ROI tracking for coaching AI Employees).

### Step 4.1 — Add 5 new Prisma models

Edit `/home/z/my-project/prisma/schema.prisma` — insert the 5 Phase 4 models (`CoachVideo`, `CoachVideoView`, `CoachLiveClass`, `CoachWhiteLabelSetting`, `CoachAiTimetableSubstitution`) using exact code from PRD §4.1 Phase 4.

Add reverse relations on `Tenant`:
```prisma
  coachVideos            CoachVideo[]            @relation("TenantCoachVideos")
  coachVideoViews        CoachVideoView[]        @relation("TenantCoachVideoViews")
  coachLiveClasses       CoachLiveClass[]        @relation("TenantCoachLiveClasses")
  coachWhiteLabel        CoachWhiteLabelSetting? @relation("TenantCoachWhiteLabel")
  coachAiSubstitutions   CoachAiTimetableSubstitution[] @relation("TenantCoachAiSubstitutions")
```

Run `bun run db:push`.

### Step 4.2 — Create 6 lib files under `src/lib/coaching-erp/`

**4.2.1 — `video-service.ts` (~350 LOC)** — `uploadVideo(tenantId, { title, batchIds, subject, chapter, topic, fileBuffer, fileName })`:
1. Save file to `VideoStorage.upload(localPath, key)` (where key = `${tenantId}/${videoId}/${fileName}`).
2. Auto-generate thumbnail via ffmpeg (extract first frame).
3. Transcode to HLS playlist at 240p / 360p / 720p / 1080p via ffmpeg (run in child process; for v1, run synchronously for small files / async queue for large files).
4. Save `CoachVideo` row with `videoUrl`, `thumbnailUrl`, `durationSeconds`, `fileSizeBytes`, `transcodedJson`, `status = ready`.
5. Return video ID.

Also: `getVideo`, `deleteVideo` (also deletes from `VideoStorage`), `getSignedStreamUrl(tenantId, videoId)` (returns signed URL with 1-hour expiry; uses `VideoStorage.getSignedUrl`), `trackView(tenantId, { videoId, studentId, watchedSeconds, lastPosition })` (upserts `CoachVideoView`).

**4.2.2 — `video-storage.ts` (~250 LOC)** — `VideoStorage` interface with 4 implementations:
```typescript
export interface VideoStorage {
  upload(localPath: string, key: string): Promise<{ url: string; sizeBytes: number }>;
  getSignedUrl(key: string, expirySeconds: number): Promise<string>;
  deleteFile(key: string): Promise<void>;
  listFiles(prefix: string): Promise<string[]>;
}

export class CloudflareR2Storage implements VideoStorage { /* AWS S3 SDK + R2 endpoint */ }
export class WasabiStorage implements VideoStorage { /* AWS S3 SDK + Wasabi endpoint */ }
export class LocalStorage implements VideoStorage { /* writes to /public/videos/{tenantId} */ }
export class S3Storage implements VideoStorage { /* AWS S3 SDK + AWS endpoint */ }

export function getVideoStorage(): VideoStorage {
  const backend = process.env.VIDEO_STORAGE_BACKEND || "local";
  switch (backend) {
    case "r2": return new CloudflareR2Storage();
    case "wasabi": return new WasabiStorage();
    case "s3": return new S3Storage();
    case "local":
    default: return new LocalStorage();
  }
}
```

**4.2.3 — `live-class-service.ts` (~400 LOC)** — `scheduleLiveClass(tenantId, { title, batchId, facultyId, subject, scheduledStartAt, scheduledEndAt, recordingEnabled })`:
1. Generate `jitsiRoomName` = `${tenantId}-${batchId}-${Date.now()}`.
2. Generate `jitsiModeratorJwt` (faculty) + `jitsiStudentJwt` (audience) signed with Jitsi server's shared secret (env var `JITSI_SHARED_SECRET`).
3. Save `CoachLiveClass` with `status = scheduled`.
4. Return live class ID.

Also: `createJitsiRoom` (internal — uses Jitsi external API; room is auto-created on first join), `generateJitsiJwt(participant, role)`, `startLiveClass(tenantId, liveClassId)` (status = scheduled → live), `endLiveClass(tenantId, liveClassId)` (status = live → completed; saves recording URL + attendance + chat transcript), `processJitsiWebhook(tenantId, payload, signature)` (verifies + handles events: `participant.joined`, `participant.left`, `recording.statusChanged`), `saveRecording(tenantId, liveClassId, recordingUrl)` (auto-creates `CoachVideo` row from recording), `captureAttendanceFromJitsi(tenantId, liveClassId, attendanceJson)` (creates `CoachingAttendance` rows — status = present if duration ≥ 50%).

**4.2.4 — `white-label-service.ts` (~250 LOC)** — `getWhiteLabel(tenantId)` (singleton per tenant), `updateWhiteLabel(tenantId, patch)` (updates `CoachWhiteLabelSetting`), `verifyDomain(tenantId, customDomain)` (CNAME DNS check — uses `dns.resolveCname` Node.js API), `applyBrandingToPdf(tenantId, pdfBuffer)` (replaces default MindStack logo + colors with white-label — uses `pdf-lib` existing dep), `applyBrandingToEmail(tenantId, emailHtml)` (replaces MindStack name + colors in email template), `applyBrandingToWhatsApp(tenantId, message)` (replaces MindStack signature with `whatsappBusinessDisplayName`).

**4.2.5 — `ai-timetable-substitution-service.ts` (~300 LOC)** — `proposeSubstitute(tenantId, { originalFacultyId, leaveRequestId, timetableSlotId, date })`:
1. Find `CoachFaculty` candidates where `subjectsJson` includes original faculty's subject (from `CoachTimetableSlot.subject`).
2. Filter by availability (no clash in their existing timetable slots for that date + time).
3. Sort by `rating desc, classesTaken desc`.
4. Take top-3 → save `aiProposalJson` in `CoachAiTimetableSubstitution` with `status = proposed`.
5. Return proposal ID.

Also: `listProposals(tenantId, { status })`, `approveProposal(tenantId, proposalId, userId)`:
1. Set `status = approved`, `approvedAt = now`.
2. Update `CoachTimetableSlot.facultyId` for that date (creates one-off slot override).
3. Create `CoachSubstitution` row.
4. Call `whatsapp-flows.sendSubstituteNotification(tenantId, batchId, originalFacultyName, substituteFacultyName, date)`.

`rejectProposal(tenantId, proposalId, reason)` — set `status = rejected`.

`applySubstitutionToTimetable(tenantId, proposalId)` — internal — updates `CoachTimetableSlot` for that date.

**4.2.6 — `roi-service.ts` (~300 LOC)** — `getCoachingRoiMetrics(tenantId, { fromDate, toDate })`:
1. Filter `AiActionLog` by `tenantId` + `roleId in [R1, R2, R3, R5, R6, R7]` + `tagsJson.industry = "coaching"` + date range.
2. Compute per-role metrics:
   - Fee collected by AI (R2): sum of `CoachingFeeRecord.amount` where `paymentInitiatedBy = "ai_reminder"` AND `status = paid` AND date range.
   - Attendance alerts by AI (R3): count of `CoachAttendanceAlert` rows where `alertSource = "ai"`.
   - Exams generated by AI (R5/R6): count of `CoachAiPaper` rows + `CoachExam` rows where `aiPaperId IS NOT NULL`.
   - Doubts resolved by AI (R7): count of `CoachDoubt` rows where `status = ai_answered`.
   - Report cards generated by AI (R6): count of `CoachReportCard` rows where `aiGeneratedNarrative IS NOT NULL`.
   - Substitutions assigned by AI (R7): count of `CoachAiTimetableSubstitution` rows where `status = approved`.
3. Compute `getTotalAiCost(tenantId, dateRange)` — sum of `AiActionLog.llmCostInr` + `AiActionLog.whatsappCostInr` + `AiActionLog.razorpayCostInr` for coaching-tagged actions.
4. Compute `getRoiMultiple = (sum of savings) / (total AI cost)`.

Also: `getFeeCollectedByAi`, `getAttendanceAlertsByAi`, `getExamsGeneratedByAi`, `getDoubtsResolvedByAi`, `getReportCardsByAi`, `getSubstitutionsByAi` (individual metrics — each returns `{ count, rupeesSaved }` where `rupeesSaved = count × perActionSavingRate` — e.g. fee collected = ₹50 saved per call vs manual followup; attendance alert = ₹10 per call; exam generated = ₹5,000 per exam vs faculty time; doubt resolved = ₹500 per doubt; report card = ₹200 per card; substitution = ₹200 per substitution).

### Step 4.3 — Create ~15 new API routes

Follow exact paths from PRD §4.4 Phase 4 (videos, live classes, white-label, AI timetable substitution, ROI).

Notable routes:
- `POST /api/v1/coaching/videos/route.ts` (multipart upload)
- `GET /api/v1/coaching/videos/[id]/stream/route.ts` (302 redirect to signed S3 URL)
- `POST /api/v1/coaching/videos/[id]/view/route.ts` (track view)
- `POST /api/v1/coaching/live-classes/route.ts` (schedule + creates Jitsi room)
- `POST /api/v1/coaching/live-classes/[id]/jitsi-webhook/route.ts` (no auth — uses signature verification)
- `POST /api/v1/coaching/white-label/verify-domain/route.ts` (CNAME check)
- `POST /api/v1/coaching/ai-timetable-substitution/propose/route.ts` (R7 PA proposes substitute)
- `POST /api/v1/coaching/ai-timetable-substitution/[id]/approve/route.ts` (approve → auto-update timetable + notify students)
- `GET /api/v1/coaching/roi/route.ts` (coaching ROI dashboard)

### Step 4.4 — Create 3 new dashboard sub-tab files + extend `coaching-tab.tsx`

**4.4.1 — `coach-video-tab.tsx` (~400 LOC)** — Video library (list with thumbnails + chapter markers + view count + restricted-by-batch badge) + upload dialog (drag-and-drop + form) + live class scheduling (form: title, batch, faculty, subject, start time, end time, recording enabled checkbox) + "Join Live Class" button (opens Jitsi iframe).

**4.4.2 — `coach-white-label-tab.tsx` (~300 LOC)** — Form: app name, logo upload, primary/secondary/accent color picker, custom domain input + "Verify Domain" button, favicon upload, email from name/address, WhatsApp display name, parent portal subdomain.

**4.4.3 — `coach-roi-tab.tsx` (~400 LOC)** — ROI dashboard widget:
- Line chart (monthly AI savings) — use `recharts`
- Bar chart (per-role AI savings — R1/R2/R3/R5/R6/R7)
- Top-5 AI actions by ROI (table)
- Total AI cost (LLM + WhatsApp + Razorpay) vs total savings → net ROI multiple (big number card)
- "Export CSV" button for owner reporting

**4.4.4 — Extend `coaching-tab.tsx`** — add new top-level tabs "Videos", "White Label", "ROI" alongside existing tabs.

### Step 4.5 — Add Next.js rewrites for custom domain

Edit `/home/z/my-project/next.config.ts` — add conditional rewrites based on host header:
```typescript
async rewrites() {
  return [
    // live.{customDomain} → Jitsi server (reverse proxy)
    {
      source: '/:path*',
      has: [{ type: 'host', value: 'live.:customDomain' }],
      destination: `${process.env.JITSI_SERVER_URL}/:path*`,
    },
    // parents.{customDomain} → parent portal
    {
      source: '/:path*',
      has: [{ type: 'host', value: 'parents.:customDomain' }],
      destination: '/parent-portal/:path*',
    },
  ];
},
```

### Step 4.6 — Register 2 new `coaching.*` Copilot tools

Create `/home/z/my-project/prisma/seed-coaching-tools-phase4.ts` — insert 2 rows:
- `coaching.substitute_faculty` — destructive: true — requiresConfirmation: true
- `coaching.book_doubt_session` — destructive: false — requiresConfirmation: false (this tool was registered in Phase 3 lib but slug only registered in Phase 4 — verify both Phase 3 + Phase 4 seed scripts handle it correctly)

### Step 4.7 — Patch AI Employee configs (R7 only for Phase 4)

Edit `/home/z/my-project/src/lib/ai-employee/configs.ts`:

**R7 Personal Assistant** — add `coaching.substitute_faculty` + autonomy "approve":
```typescript
tools: [
  // ... existing (from Phase 1 + 2 + 3) ...
  "coaching.substitute_faculty",
],
autonomy: {
  // ... existing ...
  "coaching.substitute_faculty": "approve",
},
```

### Step 4.8 — Write 3 test files (~120 assertions total)

**4.8.1 — `/home/z/my-project/tests/coaching-video.test.ts` (~400 LOC, ~40 assertions)** — video upload (mock VideoStorage — use `LocalStorage` backend in test); transcode mock (returns 4 HLS playlists); stream returns 302 to signed URL; view tracking: start + update position + complete (90% watched); batch restriction enforced (student in batch A cannot view video restricted to batch B); delete also deletes from storage.

**4.8.2 — `/home/z/my-project/tests/coaching-live-class.test.ts` (~400 LOC, ~40 assertions)** — schedule + create Jitsi room (mock JWT generation); start + end; recording saved (auto-creates `CoachVideo`); attendance auto-captured (present if duration ≥ 50%); chat transcript saved; Jitsi webhook signature verification (rejects invalid signature); class max duration 90 min enforced.

**4.8.3 — `/home/z/my-project/tests/coaching-white-label.test.ts` (~300 LOC, ~40 assertions)** — white-label CRUD; domain verification (CNAME check — mock DNS); branding applied to PDF (logo replaced); branding applied to email (name + colors replaced); branding applied to WhatsApp signature; singleton per tenant (cannot have 2 white-label settings for same tenant).

### Step 4.9 — Phase 4 acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun run test coaching-video
bun run test coaching-live-class
bun run test coaching-white-label
bun run dev
# Agent Browser: upload video → transcode → stream → track view; schedule live class → start → end → recording saved → attendance captured; edit white-label settings (logo, colors, custom domain) → verify applied to dashboard; view ROI dashboard widget with coaching-specific metrics; view AI substitution proposals → approve → timetable auto-updated
```

Commit: `Phase 4 — Moat + Scale: 5 new models + 6 lib files + 15 API routes + 3 UI sub-tabs + 2 Copilot tools + 3 test files (~120 assertions)`

---

## ACCEPTANCE — must pass before commit (final)

After all 4 phases are complete:

- [ ] `bun run db:push` succeeds with 0 errors (30 new `Coach*` models + extended `Coaching*` models + reverse relations on `Tenant`).
- [ ] `bun run lint` — 0 errors.
- [ ] All test files pass: 17 test files, ~650 assertions total.
  - Phase 1 (4 files, ~150 assertions): `coaching-academic`, `coaching-exams`, `coaching-questions`, `coaching-performance`
  - Phase 2 (5 files, ~180 assertions): `coaching-faculty`, `coaching-admission`, `coaching-timetable`, `coaching-branch`, `coaching-fee-extensions`
  - Phase 3 (5 files, ~200 assertions): `coaching-ai-paper`, `coaching-ai-analysis`, `coaching-ai-doubt`, `coaching-parent-otp`, `coaching-parent-portal`
  - Phase 4 (3 files, ~120 assertions): `coaching-video`, `coaching-live-class`, `coaching-white-label`
- [ ] Dev server compiles with 0 errors (`bun run dev`).
- [ ] Existing coaching API routes (`/api/v1/coaching/batches`, `/students`, `/fees`, `/dashboard`) still work — no regression.
- [ ] Existing `coaching-tab.tsx` (1,549-line) — Students / Batches / Fees tabs still work — no regression.
- [ ] Agent Browser self-verification on Coaching tab:
  - Phase 1: mark attendance + create exam + attempt exam + view report card + view leaderboard.
  - Phase 2: create faculty + run payroll + create timetable with clash detection + manage leads + create branch + view per-branch P&L + refund fee.
  - Phase 3: generate AI exam paper + view AI performance insights + raise doubt + parent OTP login.
  - Phase 4: upload video + schedule live class + edit white-label + view ROI dashboard.
- [ ] 17 `coaching.*` Copilot tools registered in `CopilotTool` table (verify via `bun run prisma:studio`).
- [ ] AI Employee configs R1/R2/R3/R5/R6/R7 patched with `coaching.*` tools (verify via `bun run prisma:studio` — `AiEmployeeRoleConfig` rows show coaching tools in `config` JSON).
- [ ] `COACHING_CONFIG` in `src/lib/industry-proactive.ts` extended with `coaching.publish_attempt_results` (daily) + `coaching.weekly_parent_narrative` (weekly).
- [ ] 5 WhatsApp templates pre-approved + registered (documented in `WHATSAPP-TEMPLATES.md`): `coaching_fee_reminder`, `coaching_attendance_alert`, `coaching_result_published`, `coaching_otp_login`, `coaching_performance_insight`.
- [ ] Razorpay integration verified (test mode): payment link generation + webhook signature verification + Razorpay X payout for payroll.
- [ ] Video storage backend swappable (default `local` for dev; `r2` for prod via env var `VIDEO_STORAGE_BACKEND`).
- [ ] Jitsi integration works (default `meet.jit.si` for dev; self-hosted on `live.{customDomain}` for prod).
- [ ] White-label branding applied to dashboard + portal + PDFs + emails.
- [ ] Per-action ROI dashboard widget shows 6 coaching-specific metrics + ROI multiple.
- [ ] `next.config.ts` rewrites for custom domain work in production.
- [ ] All 4 phase commits pushed:
  1. `Phase 1 — Academic Core: 10 new models + 11 lib files + 35 API routes + 3 UI sub-tabs + 4 Copilot tools + 4 test files (~150 assertions)`
  2. `Phase 2 — Operations Core: 11 new models + 12 lib files + 40 API routes + 4 UI sub-tabs + 5 Copilot tools + 5 test files (~180 assertions)`
  3. `Phase 3 — AI Edge: 4 new models + 8 lib files + 20 API routes + 2 UI sub-tabs + 6 Copilot tools + 5 test files (~200 assertions)`
  4. `Phase 4 — Moat + Scale: 5 new models + 6 lib files + 15 API routes + 3 UI sub-tabs + 2 Copilot tools + 3 test files (~120 assertions)`

**Total deliverables across all 4 phases:**
- 30 new Prisma models (prefixed `Coach*`)
- 3 extended Prisma models (`CoachingBatch`, `CoachingStudent`, `CoachingFeeRecord`)
- ~110 new API routes under `/api/v1/coaching/`
- 37 new lib files under `src/lib/coaching-erp/`
- 12 new dashboard sub-tab files under `src/components/dashboard/tabs/coach-*.tsx`
- 17 new `coaching.*` Copilot tools in `CopilotTool` table
- 6 AI Employee configs (R1, R2, R3, R5, R6, R7) patched with `coaching.*` tools
- 5 WhatsApp templates pre-approved
- 2 new `COACHING_CONFIG` proactive actions (publish_attempt_results + weekly_parent_narrative)
- 17 test files, ~650 assertions
- ~18,000 LOC total
- 16-22 weeks of effort

> **END OF MASTER-PROMPT v1.**
