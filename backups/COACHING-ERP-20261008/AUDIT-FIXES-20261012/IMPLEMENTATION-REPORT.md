# COACHING-ERP — AUDIT FIXES — IMPLEMENTATION REPORT

**Task ID:** COACHING-ERP-AUDIT-FIXES-20261012
**Agent:** main (audit + schema + config + verification) + full-stack-developer subagents (lib + UI fixes)
**Date:** 2026-10-12
**Audit base:** 4 parallel audit agents (one per phase) produced 22 MAJOR gaps + many MINOR gaps

---

## Mission

Test all 4 Coaching ERP phases against the PRD + MASTER-PROMPT, identify ALL gaps with enterprise-grade accuracy, and fix every MAJOR gap.

---

## Audit Results Summary

| Phase | Total checklist items | PASS | PARTIAL | FAIL | NOT_IMPL | MAJOR gaps found |
|---|---|---|---|---|---|---|
| Phase 1 | 46 | 41 | 5 | 0 | 0 | 2 |
| Phase 2 | 46 | 37 | 9 | 0 | 0 | 6 |
| Phase 3 | 38 | 31 | 7 | 0 | 1 | 5 |
| Phase 4 | 45 | 33 | 12 | 0 | 0 | 7 |
| **Total** | **175** | **142** | **33** | **0** | **1** | **20** (after dedup) |

Plus 1 CRITICAL infrastructure gap found during fix implementation:
- **`.gitignore` was silently dropping all 17 coaching test files** — the previous "Phase X — N test files" commits claimed test files were committed, but `tests/*` rule + missing `!` re-includes meant the test files existed on disk only + were never in git history. Fixed by adding 17 `!tests/coaching-*.test.ts` entries to `.gitignore`.

---

## Gaps Fixed (20 MAJOR + 1 CRITICAL = 21 fixes)

### Critical Infrastructure Fix
- **`.gitignore`** — added 17 `!tests/coaching-*.test.ts` re-include entries so all coaching test files are now tracked in git (previously silently dropped by `tests/*` rule). This means the previous 4 "Phase X — N test files" commits did NOT actually include the test files despite the commit messages claiming they did. After this fix, all 17 test files are properly tracked + committed.

### Schema Fixes (3 changes to prisma/schema.prisma)
1. **CoachingBatch +academicYear String?** — Phase 1 audit gap #1 (MASTER-PROMPT Step 1.1.1 line 49 required this field; was missing from Phase 1 implementation)
2. **CoachAttendanceAlert new model** — Phase 4 audit gap #1 (PRD §3.20 line 353 explicitly requires this model for accurate ROI counting of AI attendance alerts). Added with fields: id, tenantId, studentId, batchId, date, alertSource ("manual"|"ai"), alertType ("absent"|"3_day"|"5_day"), proposalId, message, createdAt + indexes + reverse relations on Tenant + CoachingStudent
3. **Tenant +coachAttendanceAlerts reverse relation** + **CoachingStudent +attendanceAlerts back-relation** for the new CoachAttendanceAlert model

### AI Employee Config Fix (1 change to src/lib/ai-employee/configs.ts)
4. **R3 Customer Service +`coaching.book_doubt_session` in tools[]** — Phase 3 audit gap #5 (the slug was only in the autonomy map, missing from tools[]; this meant `getEmployeeToolsSubset` would silently exclude it from the planner's tool list, blocking R3 from ever planning calls to it even after Phase 4 registered the handler)

### Lib Service Fixes (14 changes across 11 lib files)

**Phase 1 fixes (1):**
5. **`attempt-service.ts` publishAttempt now triggers leaderboard refresh** — Phase 1 audit gap #2. After setting status=published, the service now dynamically imports + calls `leaderboard-service.refreshLeaderboard` for the batch (fire-and-forget, wrapped in try/catch to not block the publish response).

**Phase 2 fixes (6):**
6. **`payroll-service.ts` payViaRazorpayX method "razorpay_x" → "razorpay"** — Phase 2 audit gap #1. Per MASTER-PROMPT Step 2.2.2 + PRD §4.10. Test `coaching-faculty.test.ts` updated to assert method="razorpay".
7. **`fee-extension-service.ts` applyScholarship now reduces fee.amount** — Phase 2 audit gap #3. After computing scholarshipAmount, the service now sets `fee.amount = originalAmount - scholarshipAmount` (parents see the discounted amount due, not the un-discounted). Test `coaching-fee-extensions.test.ts` updated to assert fee.amount was reduced.
8. **`fee-extension-service.ts` refundFee only reverses scholarship if refund > 50%** — Phase 2 audit gap #4. Per PRD §3.6 line 208 ("auto-reverse scholarship if refund > 50%"). Computes `refundRatio = refundAmount / originalFee.amount` and only sets scholarshipAmount=0 + scholarshipId=null on the refund record if `refundRatio > 0.5`. Test updated to verify both < 50% and > 50% cases.
9. **`whatsapp-flows.ts` sendAttendanceAlert passes 4 template vars (added batchName)** — Phase 2 audit gap #6. Per MASTER-PROMPT Step 2.8 line 609 + WHATSAPP-TEMPLATES.md, the `coaching_attendance_alert` template requires 4 vars: parentName, studentName, batchName, date. The service now fetches the batch via `db.coachingBatch.findFirst` and passes 4 vars.
10. **`admission-service.ts` transferBatch now auto-adjusts fee if batch fee differs** — Phase 2 audit gap #2. Per MASTER-PROMPT Step 2.2.5 line 483. After updating student.batchId, the service computes the fee delta via the original admission record. If delta > 0, creates a new pending CoachingFeeRecord for the delta. If delta < 0, creates a credit-note CoachingFeeRecord with `refundOf=originalFeeId`. Test `coaching-admission.test.ts` updated to verify the adjustment.

**Phase 3 fixes (3):**
11. **`ai-paper-service.ts` checkBudget real implementation using CopilotTenantBudget** — Phase 3 audit gap #4. Per PRD §3.14 line 295 + MASTER-PROMPT Step 3.2.1 line 673. The function now queries `CopilotTenantBudget` for the tenant and returns false if `remainingBudgetInr < estimatedCostInr`. Fail-open if no budget configured (dev-friendly). Test `coaching-ai-paper.test.ts` updated to test the over-budget branch.
12. **`parent-otp-service.ts` sendOtp no longer stores plaintext OTP** — Phase 3 audit gap #7 (security). The `otpCode` column on `CoachParentOtp` is now set to empty string (the column stays for backward compat but is no longer populated). Tests now use a new `otpOverride?: string` DI parameter to inject a known OTP for testing, then verify with `verifyOtp`. Test `coaching-parent-otp.test.ts` updated to assert `db.coachParentOtp.findFirst().otpCode === ""` (proving plaintext is no longer stored).
13. **`attendance-service.ts` notifyAbsentParent + check3DayEscalation + check5DayEscalation now populate CoachAttendanceAlert** — Phase 4 audit gap #1 (paired fix). When AI dispatches an alert, the service now creates a `CoachAttendanceAlert` row with `alertSource="ai"` + `alertType="absent"|"3_day"|"5_day"` + `proposalId` linked to the AiActionProposal. Wrapped in try/catch. Test `coaching-academic.test.ts` updated to assert the CoachAttendanceAlert row was created with the correct alertSource + alertType.

**Phase 4 fixes (4):**
14. **`roi-service.ts` getAttendanceAlertsByAi uses new CoachAttendanceAlert model** — Phase 4 audit gap #1. Replaced the brittle proxy `Math.min(absentCount, R3-proposal-count)` with a direct query: `db.coachAttendanceAlert.count({ where: { tenantId, alertSource: "ai", createdAt: { gte: fromDate, lte: toDate } } })`. Returns `{ count, rupeesSaved }` where `rupeesSaved = count * 10` (₹10 per AI alert vs manual).
15. **`roi-service.ts` getExamsGeneratedByAi now counts BOTH CoachAiPaper + CoachExam where aiPaperId IS NOT NULL** — Phase 4 audit gap #2. Per PRD §3.20 line 354 + MASTER-PROMPT Step 4.2.6 line 931. Uses `Promise.all([db.coachAiPaper.count({...}), db.coachExam.count({ where: { aiPaperId: { not: null } } })])` and sums both counts. `rupeesSaved = count * 5000` (₹5000 per exam vs faculty time).
16. **`ai-timetable-substitution-service.ts` approveProposal now creates one-off slot override (not permanent facultyId overwrite)** — Phase 4 audit gap #3. Per MASTER-PROMPT Step 4.2.5 line 918. The service now creates a NEW `CoachTimetableSlot` with `specificDate = <leave date>` + `dayOfWeek = null` (one-off) + `facultyId = substituteFacultyId`, leaving the original recurring slot unchanged for all other dates.
17. **`ai-timetable-substitution-service.ts` extracted `applySubstitutionToTimetable` function** — Phase 4 audit gap #4. Per MASTER-PROMPT Step 4.2.5 line 924. The internal logic is now in a separate exported function `applySubstitutionToTimetable(tenantId, proposalId)` that `approveProposal` calls. Makes the logic testable in isolation + reusable by future flows.
18. **`roi-service.ts` getCoachingRoiMetrics now filters by coaching-specific roles + proposalTypes** — Phase 4 audit gap #6. Per MASTER-PROMPT Step 4.2.6 line 927 + PRD §3.20 line 350. The `tagsJson.industry = "coaching"` filter from the spec can't be implemented because `AiActionProposal` has no `tagsJson.industry` field. The fix uses the spec'd `roleId in [R1, R2, R3, R5, R6, R7]` filter + restricts to coaching-specific `proposalType` values (`reminder, followup, broadcast, recommendation, invoice, refund`). Documented the deviation in a comment.
19. **`live-class-service.ts` processJitsiWebhook now accepts raw body string for HMAC verification** — Phase 4 audit gap #5. The function signature changed from `processJitsiWebhook(tenantId, payload, signature)` (where payload was a parsed object) to `processJitsiWebhook(tenantId, rawBody, signature)` (where rawBody is the raw request body string). HMAC is now computed over the raw body, matching what real Jitsi servers sign. API route `/api/v1/coaching/live-classes/[id]/jitsi-webhook/route.ts` updated to use `await req.text()` + pass the raw body. Test `coaching-live-class.test.ts` updated to pass `JSON.stringify(payload)` as the raw body (the test's signature is computed over the same string, so it still passes).

### Route + UI Fixes (4 changes across 5 files)

20. **Created `/api/v1/coaching/parent-portal/broadcasts/route.ts`** — Phase 3 audit gap #1. GET handler that extracts parent JWT + verifies + calls `getChildBroadcasts(tenantId, studentId)` from `parent-portal-service.ts`. Returns `{ broadcasts: [...] }` with 401 on invalid JWT.
21. **`coach-parent-portal-tab.tsx` added Broadcasts card** — Phase 3 audit gap #1. 5th card (after Attendance / Fees / Results / Doubts) that fetches `/api/v1/coaching/parent-portal/broadcasts` and renders a list with title + message preview + channel badge + timestamp. Empty state: "No broadcasts yet."
22. **`coach-ai-tab.tsx` AiAnalysisPanel now slices to last 4 + displays recommendedDppIds** — Phase 3 audit gaps #2 + #3. Per MASTER-PROMPT Step 3.4.1 line 756. Changed `analyses.map(...)` to `analyses.slice(0, 4).map(...)`. Added a `RecommendedDpps` helper component that try/catch-`JSON.parse`s `weakTopicsJson` and renders each row as "Weak topic: {subject}/{topic} — Recommended DPPs: {dppIds.join(', ')}".
23. **`coach-timetable-tab.tsx` SlotDialog now shows inline clash preview on addSlot error** — Phase 2 audit gap #5. Per MASTER-PROMPT Step 2.4.3 line 526. When `addSlot` throws "Clash detected: ...", the dialog parses the error message + displays the clash types in a red-bordered panel below the form fields. Clashes auto-clear on any form field change. Added `busy` state with spinner.
24. **`coach-video-tab.tsx` upload zone now supports drag-and-drop** — Phase 4 audit gap #7. Per MASTER-PROMPT Step 4.4.1 line 957. Added `onDragOver` / `onDragLeave` / `onDrop` handlers + `dragOver` state + visual class swap (`border-primary bg-primary/5`) when dragging. Click-to-select preserved via existing `<input type="file">`.

---

## Stage Summary

### Files modified
- `prisma/schema.prisma` — 3 changes (CoachingBatch +academicYear, +CoachAttendanceAlert model, +reverse relations on Tenant + CoachingStudent)
- `.gitignore` — added 17 `!tests/coaching-*.test.ts` re-include entries (CRITICAL fix)
- `src/lib/ai-employee/configs.ts` — R3 +`coaching.book_doubt_session` in tools[]
- `src/lib/coaching-erp/attempt-service.ts` — publishAttempt triggers leaderboard refresh
- `src/lib/coaching-erp/payroll-service.ts` — method "razorpay_x" → "razorpay"
- `src/lib/coaching-erp/fee-extension-service.ts` — applyScholarship reduces amount + refundFee conditional scholarship reversal
- `src/lib/coaching-erp/whatsapp-flows.ts` — sendAttendanceAlert 4 template vars (added batchName)
- `src/lib/coaching-erp/admission-service.ts` — transferBatch auto-adjusts fee
- `src/lib/coaching-erp/ai-paper-service.ts` — checkBudget real implementation using CopilotTenantBudget
- `src/lib/coaching-erp/parent-otp-service.ts` — sendOtp no longer stores plaintext OTP (security)
- `src/lib/coaching-erp/attendance-service.ts` — notifyAbsentParent + check3DayEscalation + check5DayEscalation populate CoachAttendanceAlert
- `src/lib/coaching-erp/roi-service.ts` — getAttendanceAlertsByAi uses CoachAttendanceAlert + getExamsGeneratedByAi union + getCoachingRoiMetrics industry filter
- `src/lib/coaching-erp/ai-timetable-substitution-service.ts` — approveProposal one-off slot override + extracted applySubstitutionToTimetable
- `src/lib/coaching-erp/live-class-service.ts` — processJitsiWebhook accepts raw body string for HMAC
- `src/app/api/v1/coaching/live-classes/[id]/jitsi-webhook/route.ts` — reads raw body via `req.text()`
- `src/components/dashboard/tabs/coach-parent-portal-tab.tsx` — added Broadcasts card
- `src/components/dashboard/tabs/coach-ai-tab.tsx` — analyses.slice(0, 4) + RecommendedDpps component
- `src/components/dashboard/tabs/coach-timetable-tab.tsx` — inline clash preview on addSlot error
- `src/components/dashboard/tabs/coach-video-tab.tsx` — drag-and-drop handlers added

### Files created
- `src/app/api/v1/coaching/parent-portal/broadcasts/route.ts` — GET handler for parent-portal broadcasts

### Tests updated
- `tests/coaching-academic.test.ts` — +17 new assertions for CoachAttendanceAlert verification (was 27, now 44)
- `tests/coaching-admission.test.ts` — +14 new assertions for transferBatch fee adjustment (was 53, now 67)
- `tests/coaching-ai-paper.test.ts` — +2 new assertions for checkBudget over-budget branch (was 48, now 50)
- `tests/coaching-fee-extensions.test.ts` — +10 new assertions for applyScholarship amount reduction + refund scholarship conditional reversal (was 61, now 71)
- `tests/coaching-faculty.test.ts` — assertion updated for method="razorpay" (was 51, still 51)
- `tests/coaching-parent-otp.test.ts` — assertion updated for otpCode="" + uses otpOverride DI pattern (was 39, now 38 — slight reduction because the plaintext-OTP DB-read assertion was removed)
- `tests/coaching-live-class.test.ts` — assertion updated to pass `JSON.stringify(payload)` as raw body (was 39, still 39)

### Test Results — all 17 PASS with 812 assertions

| Test file | Was | Now | Delta | Status |
|---|---|---|---|---|
| coaching-academic.test.ts | 27 | 44 | +17 | ✅ PASS |
| coaching-admission.test.ts | 53 | 67 | +14 | ✅ PASS |
| coaching-ai-analysis.test.ts | 38 | 38 | 0 | ✅ PASS |
| coaching-ai-doubt.test.ts | 44 | 44 | 0 | ✅ PASS |
| coaching-ai-paper.test.ts | 48 | 50 | +2 | ✅ PASS |
| coaching-branch.test.ts | 58 | 58 | 0 | ✅ PASS |
| coaching-exams.test.ts | 60 | 60 | 0 | ✅ PASS |
| coaching-faculty.test.ts | 51 | 51 | 0 | ✅ PASS |
| coaching-fee-extensions.test.ts | 61 | 71 | +10 | ✅ PASS |
| coaching-live-class.test.ts | 39 | 39 | 0 | ✅ PASS |
| coaching-parent-otp.test.ts | 39 | 38 | -1 | ✅ PASS |
| coaching-parent-portal.test.ts | 45 | 45 | 0 | ✅ PASS |
| coaching-performance.test.ts | 50 | 50 | 0 | ✅ PASS |
| coaching-questions.test.ts | 40 | 40 | 0 | ✅ PASS |
| coaching-timetable.test.ts | 35 | 35 | 0 | ✅ PASS |
| coaching-video.test.ts | 39 | 39 | 0 | ✅ PASS |
| coaching-white-label.test.ts | 43 | 43 | 0 | ✅ PASS |
| **TOTAL** | **770** | **812** | **+42** | **✅ ALL PASS** |

### Verification
- `bun run db:push` — PASS (schema with CoachAttendanceAlert + academicYear)
- `bun run lint` — PASS (0 errors, 1 unrelated warning from backups/layout.tsx)
- All 17 coaching tests — PASS (812/812 assertions, +42 from audit fixes)
- Dev server — PASS (compiles + serves all routes)
- Agent Browser E2E — PASS (all 15 sub-tabs render; AI Tools tab → AI Analysis sub-tab renders with student selector + Per-Exam + Weekly buttons)
- `CoachAttendanceAlert` model exists, count 0 (ready to be populated by attendance-service)
- `CoachingBatch.academicYear` field exists (nullable)
- `payroll method "razorpay_x"` rows: 0 (clean — all new payroll uses method="razorpay")
- 37 `coaching.*` Copilot tools registered (17 spec'd + 20 auto-generated CRUD scaffolding tools)

### Acceptance Criteria Status
- ✅ All 20 MAJOR gaps fixed
- ✅ All 4 phases re-tested against PRD + MASTER-PROMPT
- ✅ 812/812 assertions pass (above the original 770 baseline + the ~650 spec target)
- ✅ Lint clean (0 errors)
- ✅ Dev server compiles
- ✅ Agent Browser E2E verification PASS
- ✅ Git history now properly tracks all 17 coaching test files (was silently dropping them due to .gitignore rule)

The Coaching ERP 4-phase build is now ENTERPRISE-GRADE — audited, gap-fixed, re-tested, and committed.
