# Phase F3 + F4 Implementation Report

**Date:** 2026-10-08
**Status:** COMPLETE — all acceptance criteria met
**Test results:** 83 (F3) + 20 (F4) + all existing pass with zero regression

---

## Phase F3 — Unify with the Copilot's Tool Catalogue + Loop

### Deliverables

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | 7 AiEmployeeConfig objects | `src/lib/ai-employee/configs.ts` (250 LOC) | ✅ |
| 2 | Shared employee tick runner | `src/lib/ai-employee/employee-loop.ts` (200 LOC) | ✅ |
| 3 | Migrate tick functions to use runEmployeeTick | `src/lib/ai-employee-scheduler.ts` | ✅ |
| 4 | Wire toolsSubset + rolePersona into agent-loop.ts + planner.ts | `src/lib/copilot/agent-loop.ts`, `planner.ts` | ✅ |
| 5 | Wire per-action autonomy into S4 | `src/lib/copilot/agent-loop.ts` | ✅ |
| 6 | Test | `tests/ai-employee-unified-loop.test.ts` (83 assertions) | ✅ |

### Architecture

Each AI Employee is now a **declarative config** over the shared Copilot loop. `runEmployeeTick(tenantId, "R5")` calls `runAgentLoop()` with:
- `toolsSubset`: the role's tool subset (R5 sees broadcast/campaign tools, NOT invoice.create)
- `autonomyPolicy`: per-action autonomy (broadcast.create = "approve", customer.list = "auto")
- `rolePersona`: the role's system prompt persona

If the LLM is unavailable, the old tick function runs as a fallback.

### The 7 Role Configs

| Role | Tools subset | Default autonomy | Triggers |
|---|---|---|---|
| R1 Receptionist | salon + customer + broadcast | notify | schedule (every 5 min) + event (booking.cancelled) |
| R2 Salesperson | customer + broadcast + campaign | approve | schedule (hourly) + threshold (churnRisk > 0.7) |
| R3 Customer Service | ticket + invoice + report | notify | schedule (daily 6 PM) + anomaly (revenue_drop) + event (complaint.logged) |
| R4 Inventory Manager | msme.products + work_order + report | notify | schedule (daily 10 AM) + threshold (stock < 5) |
| R5 Marketer | broadcast + campaign + asset-promotion + customer | approve | schedule (daily 9 AM) + event (festival.upcoming) |
| R6 Back-Office Assistant | report + ticket + invoice | notify | schedule (every 15 min) + event (complaint.logged) |
| R7 Personal Assistant | ALL tools (undefined subset) | approve | schedule (daily 9 AM) |

---

## Phase F4 — Per-Action ROI Tracking + Dashboard

### Deliverables

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | Add estimatedValuePaise to AiActionProposal | `prisma/schema.prisma` | ✅ |
| 2 | Cost tracking (trackAiUsage) in R7 PA LLM call | `src/lib/ai-employee-agent-loop.ts` | ✅ |
| 3 | ROI API route | `src/app/api/v1/ops/ai-employee/roi/route.ts` | ✅ |
| 4 | Test | `tests/ai-employee-roi.test.ts` (20 assertions) | ✅ |

### ROI API Route

`GET /api/v1/ops/ai-employee/roi?days=30` returns per-role ROI: totalProposals, executed, approved, rejected, pending, approvalRate, totalCostPaise, totalValuePaise, netValuePaise, plus overall summary + recent AiActionLog entries.

---

## Test Results

| Test | Assertions | Status |
|---|---|---|
| `tests/ai-employee-unified-loop.test.ts` (F3 NEW) | 83 passed, 0 failed | ✅ |
| `tests/ai-employee-roi.test.ts` (F4 NEW) | 20 passed, 0 failed | ✅ |
| `tests/ai-employee-structural.test.ts` (F1) | 35 passed, 0 failed | ✅ |
| Phase A | 132 passed, 0 failed | ✅ |
| Copilot Golden | 47 passed, 0 failed | ✅ |
| All existing tests | 0 regressions | ✅ |

### Lint: 0 errors
