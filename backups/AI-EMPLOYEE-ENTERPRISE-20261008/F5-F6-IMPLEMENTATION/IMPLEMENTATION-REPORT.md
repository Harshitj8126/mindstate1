# Phase F5 + F6 Implementation Report

**Date:** 2026-10-08
**Status:** COMPLETE — all acceptance criteria met
**Test results:** 61 new (F5 30 + F6 31) + all existing pass, 0 failures

---

## Phase F5 — Learning Loop + Supervisor + Per-Action Autonomy

### Deliverables

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | Learning loop (approval rate tracking + rejected proposal feedback) | `src/lib/ai-employee/learning-loop.ts` (170 LOC) | ✅ |
| 2 | Supervisor/guardrail layer (budget + PII + authority checks) | `src/lib/ai-employee/supervisor.ts` (140 LOC) | ✅ |
| 3 | Wire learning loop + supervisor into employee-loop.ts | `src/lib/ai-employee/employee-loop.ts` | ✅ |
| 4 | Per-action autonomy (already in configs.ts from F3, wired in supervisor) | `src/lib/ai-employee/supervisor.ts` | ✅ |
| 5 | Test | `tests/ai-employee-learning.test.ts` (30 assertions) | ✅ |

### Learning Loop

`buildLearningFeedback(tenantId, roleId)`:
1. Tracks approval rate per role + per action type from `AiActionProposal` rows (last 30 days)
2. Feeds rejected proposals back as "AVOID this" examples via `TenantToolOverride.customExamples`
3. Builds feedback text: "Total proposals: N, Approval rate: X% (Y approved, Z rejected)" + per-action-type breakdown + "AVOID" examples
4. If rejection rate > 30% with ≥5 proposals, adds a warning: "Your rejection rate is X%. Consider asking before proposing."

The feedback text is appended to the role's persona in `runEmployeeTick`, so the planner sees it and can adjust its behavior.

### Supervisor

`checkPolicy(tenantId, roleId, toolSlug, args)`:
1. **Budget check:** If `tokensUsedThisMonth >= monthlyTokenCap` and the tenant's vertical is in `failClosedVerticals`, blocks the action.
2. **PII check:** Scans all string fields in args for PII (phone, email, Aadhaar, PAN, GSTIN, UPI). If found, redacts the args and allows the action with a note.
3. **Authority check:** Checks the `autonomy` map from the config. If the action is `"approve"`, blocks auto-execution. If `"auto"` or `"notify"`, allows.

`checkAndRedact(tenantId, roleId, toolSlug, args)` is a convenience wrapper that returns redacted args + blocked flag.

---

## Phase F6 — Proactive Triggers + Multi-Agent Coordination

### Deliverables

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | 4 trigger types (schedule, event, threshold, anomaly) | `src/lib/ai-employee/triggers.ts` (230 LOC) | ✅ |
| 2 | Wire triggers into scheduler route | `src/app/api/v1/scheduler/route.ts` | ✅ |
| 3 | Cross-vertical shared context | `src/lib/ai-employee-shared-context.ts` | ✅ |
| 4 | Per-role config (S4) populated on all 7 configs | `src/lib/ai-employee/configs.ts` | ✅ |
| 5 | Test | `tests/ai-employee-triggers.test.ts` (31 assertions) | ✅ |

### 4 Trigger Types

| Type | Implementation | Example |
|---|---|---|
| **schedule** | Already wired (cron → scheduler → runEmployeeTick) | R7 daily at 9 AM |
| **event** | Event bus subscription → `runEmployeeTick` with event data | `booking.cancelled` → R1 tick |
| **threshold** | Periodic check via scheduler → `getStockLevels()` etc. → if threshold crossed, fire tick | `stock.level < 5` → R4 tick |
| **anomaly** | Periodic check via scheduler → compare today vs 7-day average → if anomaly, fire tick | `revenue_drop` → R3 tick |

### Cross-Vertical Shared Context

`ai-employee-shared-context.ts` now uses the F2 vertical dispatchers:
- `getUpcomingBookings()` → uses `getUpcomingBookings(tenantId, businessType)` from `vertical-dispatchers.ts`
- `getSentimentTrend()` → uses `getCustomerFeedback(tenantId, businessType, 30)` from `vertical-dispatchers.ts`

Both now work for all 10 verticals, not just salon.

### Per-Role Config (S4)

All 7 configs have the `config` field populated with role-specific tuning:
- R1: `{ scanWindowHours: 48, noShowThreshold: 0.6, maxWaitlistFill: 3 }`
- R2: `{ dormantDays: 30, maxProposals: 5, churnRiskThreshold: 0.7 }`
- R3: `{ feedbackWindowDays: 30, sentimentDropThreshold: -0.2, anomalyWindowDays: 7 }`
- R4: `{ lowStockThreshold: 5, expiryWarningDays: 30 }`
- R5: `{ festivalLeadDays: 7, sentimentDropThreshold: -0.2 }`
- R6: `{ overdueThresholdDays: 7, anomalyWindowDays: 7 }`
- R7: `{ briefingMaxPoints: 5, includePendingActions: true }`

---

## Test Results

| Test | Assertions | Status |
|---|---|---|
| `tests/ai-employee-learning.test.ts` (F5 NEW) | 30 passed, 0 failed | ✅ |
| `tests/ai-employee-triggers.test.ts` (F6 NEW) | 31 passed, 0 failed | ✅ |
| `tests/ai-employee-structural.test.ts` (F1) | 35 passed, 0 failed | ✅ |
| Phase A | 132 passed, 0 failed | ✅ |
| All existing tests | 0 regressions | ✅ |

### Lint: 0 errors
