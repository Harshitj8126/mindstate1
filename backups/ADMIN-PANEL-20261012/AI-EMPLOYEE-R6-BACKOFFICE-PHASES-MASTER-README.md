# AI Employee R6 — Back-Office Manager: Phase-Wise Implementation Prompts (Master README)

**Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R6-BACKOFFICE-PRD.md`
**Research Report:** `/home/z/my-project/R6-PRD-RESEARCH-REPORT.md`

## Phase Overview

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Back-Office Intelligence Engine | ~1,400 | ~50 | R6BackOfficePreferences model, initialization, vertical dispatchers, context builder, 6 opportunity detectors, proposal generator, daily tick cron |
| 1B | Daily Reports + Reminders | ~1,100 | ~40 | Daily report composer, reminder + daily report executors, R6 branch in approval workflow, learning service stub, performance tracker stub, 6 API routes |
| 2 | Cash Flow + Bills/Invoices + First Event Bus | ~1,300 | ~50 | Unified cash-flow monitor, bill + invoice managers, reconciliation engine, 3 real event subscriptions, 4 event publications, hourly cron, cash-flow executor, 4 API routes |
| 3 | Anomaly Detection + Cross-Agent Orchestration | ~1,100 | ~40 | R6AnomalyAlert model, 7 anomaly detectors, orchestrator (routeAnomalyToAgent), every-15-min cron, 4 more event subscriptions, initialize-on-activation, 2 API routes |
| 4 | GST/TDS Compliance + Filing Automation | ~1,000 | ~30 | Cross-vertical GSTR-1 + GSTR-3B + TDS, compliance dashboard (6 sources), compliance executor, 4th cron (8 AM), 2 API routes |
| 5 | Staff + Payroll + ROI + Learning Loop | ~1,200 | ~40 | Staff coordinator (shifts, leave, reminders), payroll calculator per-vertical, R6BackOfficePerformance model, ROI service, full learning service, forecast accuracy tracker, payroll executor, 1 API route |
| 6 | Dashboard + Multilingual + Edge Cases (FINAL) | ~1,300 | ~50 | Back-Office tab with 6 sub-tabs, 5 Copilot tool registrations, 3 remaining API routes, 12-language support, 10+ edge cases, final capability-by-phase summary |

**Total: ~7,400 LOC, ~300 test assertions, 6 phases, ~10-12 weeks of implementation.**

## Prompt Files

Each phase prompt is a separate file in this directory:
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-1A-PROMPT.md` — Back-Office Intelligence Engine
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-1B-PROMPT.md` — Daily Reports + Reminders
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-2-PROMPT.md` — Cash Flow + Bills/Invoices + First Event Bus
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-3-PROMPT.md` — Anomaly Detection + Cross-Agent Orchestration
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-4-PROMPT.md` — GST/TDS Compliance + Filing Automation
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-5-PROMPT.md` — Staff + Payroll + ROI + Learning Loop
- `AI-EMPLOYEE-R6-BACKOFFICE-PHASE-6-PROMPT.md` — Dashboard + Multilingual + Edge Cases (FINAL)

## Implementation Order

Phases MUST be implemented in order (1A → 1B → 2 → 3 → 4 → 5 → 6). Each phase depends on the previous:
- Phase 1B depends on 1A (uses R6BackOfficeContext + generateProposal + publishReviewDraftReady).
- Phase 2 depends on 1B (uses routeExecution + publishR6Event + trackR6Execution).
- Phase 3 depends on 2 (extends registerR6EventSubscriptions + uses R6CashFlowForecast).
- Phase 4 depends on 3 (uses R6AnomalyAlert + publishComplianceDeadlineApproaching + routeExecution).
- Phase 5 depends on 4 (extends stubs into full services + adds R6BackOfficePerformance).
- Phase 6 depends on 5 (uses ROI service + learning service for the dashboard).

## Previous AI Employee Work

- R1 Receptionist — fully implemented (6 phases, ~8,000 LOC, ~475 test assertions).
- R7 Personal Assistant — fully implemented (6 phases + deep validation, ~11,000 LOC, ~938 test assertions).
- R5 Marketer — fully implemented (6 phases, ~7,400 LOC, ~300 test assertions).
- R4 Inventory Manager — fully implemented (6 phases, ~7,400 LOC, ~300 test assertions).

R6 Back-Office Manager is the **5th fully state-of-the-art AI Employee**. It is **proposal-driven** (like R5/R4 — not conversation-driven like R7), it **subsumes R3's legacy financial responsibilities** (cash-flow monitoring, anomaly detection, GST/TDS filings), and it is the **operational backbone** of the AI Employee team. R6 reuses R7's multilingual module, R5's event bus publishing pattern, R4's proposal-driven architecture, and the shared Copilot loop.

---

**END OF MASTER README**
