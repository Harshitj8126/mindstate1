# F1-F4 Remedial Fixes Report

**Date:** 2026-10-08
**Status:** COMPLETE — all 10 identified gaps fixed
**Test results:** 168 AI Employee + 315 existing = 483 total, 0 failures

---

## Gaps Found + Fixed

### F1 Gap — roleId strings in AiActionProposal.create calls (critical)
**Problem:** The tick functions (tickCustomerSupport, tickOperationsManager, tickMarketingManager, tickAccountant) created AiActionProposal rows with the OLD snake_case roleIds ("R6_customer_support", "R5_operations_manager", etc.) instead of the canonical "R1"-"R7". This broke the F4 ROI aggregation (which filters by `roleId === "R5"` etc.).
**Fix:** Replaced all 17 occurrences of legacy roleId strings in `ai-employee-agent-loop.ts` with canonical "R1"-"R7". Also fixed the `reasoningTrace.role` strings.
**Files:** `src/lib/ai-employee-agent-loop.ts`

### F2 Gap #1 — COACHING_CONFIG + MSME_CONFIG missing (high)
**Problem:** `INDUSTRY_CONFIGS` in `industry-proactive.ts` had 9 entries but NOT coaching or msme. `getIndustryProactiveConfig("coaching")` fell back to retail (wrong data shape).
**Fix:** Added `COACHING_CONFIG` (daily: fee reminders + attendance alerts; weekly: batch summary) and `MSME_CONFIG` (daily: stock check + work order check; weekly: production summary). Registered both in `INDUSTRY_CONFIGS`. All 11 business types now have a config.
**Files:** `src/lib/industry-proactive.ts`

### F2 Gap #2 — tests/ai-employee-cross-vertical.test.ts missing (high)
**Problem:** The test file didn't exist — the master prompt required 6+ scenarios.
**Fix:** Created `tests/ai-employee-cross-vertical.test.ts` with 29 assertions covering: getRolesForIndustry for coaching + msme, vertical dispatchers for restaurant + retail + electronics, COACHING_CONFIG + MSME_CONFIG existence, getIndustryProactiveConfig correctness for all 11 types.
**Files:** `tests/ai-employee-cross-vertical.test.ts` (new)

### F3 Gap — config field never populated on 7 configs (medium)
**Problem:** The `config?: Record<string, any>` field on each AiEmployeeConfig was declared but never populated — the master prompt listed it as a required field.
**Fix:** Populated `config` for all 7 roles with role-specific tuning: R1 (`scanWindowHours`, `noShowThreshold`, `maxWaitlistFill`), R2 (`dormantDays`, `maxProposals`, `churnRiskThreshold`), R3 (`feedbackWindowDays`, `sentimentDropThreshold`, `anomalyWindowDays`), R4 (`lowStockThreshold`, `expiryWarningDays`), R5 (`festivalLeadDays`, `sentimentDropThreshold`), R6 (`overdueThresholdDays`, `anomalyWindowDays`), R7 (`briefingMaxPoints`, `includePendingActions`).
**Files:** `src/lib/ai-employee/configs.ts`

### F4 Gap #1 — trackAiUsage has no roleId parameter (high)
**Problem:** `trackAiUsage(tenantId, count)` had no `roleId` parameter. Per-role cost attribution was impossible — the master prompt explicitly required "Add a roleId parameter to trackAiUsage".
**Fix:** Added `options?: { roleId?: string }` parameter to `trackAiUsage` in `usage-service-v2.ts`. Updated the R7 PA call to `trackAiUsage(tenantId, 1, { roleId: "R7" })`. Updated the F4 test to assert `source.includes('roleId: "R7"')`.
**Files:** `src/lib/usage-service-v2.ts`, `src/lib/ai-employee-agent-loop.ts`, `tests/ai-employee-roi.test.ts`

### F4 Gap #2 — Dashboard does NOT show per-role ROI (high)
**Problem:** The ROI API route existed but the dashboard (`ai-employee-tab.tsx`) never fetched it. No per-role "₹X value, ₹Y cost, net ₹Z" cards were rendered.
**Fix:** Added `roiData` state + `useEffect` to fetch `/api/v1/ops/ai-employee/roi?days=30`. Added a ROI strip per role card showing: actions count, approval rate, value (₹), cost (₹), net (₹) for the last 30 days.
**Files:** `src/components/dashboard/tabs/ai-employee-tab.tsx`

### F4 Gap #3 — Dashboard "AI Activity Log" doesn't show AiActionLog rows (high)
**Problem:** The activity log showed AiActionProposal/InsightReport/Broadcast/ReminderDispatch rows but NOT AiActionLog rows (the actual audit trail). The master prompt required "AiActionLog rows with role, actionType, behaviorMode, result, duration, timestamp".
**Fix:** Added a "Recent AI Employee Ticks (AiActionLog)" section above the existing activity log that renders `roiData.recentLogs` entries showing roleId, actionType, result, and duration. Updated the empty-state to check both activity and recentLogs.
**Files:** `src/components/dashboard/tabs/ai-employee-tab.tsx`

---

## Test Results

| Test | Assertions | Status |
|---|---|---|
| `tests/ai-employee-structural.test.ts` (F1) | 35 passed, 0 failed | ✅ |
| `tests/ai-employee-cross-vertical.test.ts` (F2 NEW) | 29 passed, 0 failed | ✅ |
| `tests/ai-employee-unified-loop.test.ts` (F3) | 83 passed, 0 failed | ✅ |
| `tests/ai-employee-roi.test.ts` (F4) | 21 passed, 0 failed | ✅ |
| Phase A | 132 passed, 0 failed | ✅ |
| Phase C | 46 passed, 0 failed | ✅ |
| Copilot Foundation | 90 passed, 0 failed | ✅ |
| Copilot Golden | 47 passed, 0 failed | ✅ |
| **Total** | **483 passed, 0 failed** | ✅ |

### Lint: 0 errors
