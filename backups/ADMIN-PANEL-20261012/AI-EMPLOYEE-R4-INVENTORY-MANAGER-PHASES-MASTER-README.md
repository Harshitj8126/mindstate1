# AI Employee R4 — Inventory Manager: Phase-Wise Implementation Prompts (Master README)

**Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md`

## Phase Overview

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Stock Intelligence Engine | ~1,400 | ~55 | Context builder, 6 detectors, proposal generator, daily tick cron, bug fixes (vertical-dispatchers + R7 msme bug) |
| 1B | Reorder Generation + PO + GRN | ~1,100 | ~45 | Reorder proposal generation, supplier selection (per-vertical), PO creation (per-vertical), GRN creation (per-vertical), approval workflow hook |
| 2 | Demand Forecast + Reorder Optimization + Event Bus | ~1,200 | ~50 | Demand forecaster (replaces stub), reorder point optimizer, event subscriptions (4 topics), event publishing, hourly forecast sync cron |
| 3 | Multi-Vertical Extensions + Cross-Agent Coordination | ~1,000 | ~40 | Pharmacy FEFO + DPCO, restaurant perishable + branch-level, salon professional vs retail, MSME BOM, electronics serial + recall + BIS, 4 more detectors, R5 → R4 broadcast.sent handler |
| 4 | Slow-Stock + Expiry Clearance + R5 Delegation + Festival Prebuy | ~900 | ~35 | Slow-stock handler (delegates to R5), expiry clearance handler, festival prebuy handler, every-15-min stock-check cron |
| 5 | Analytics + ROI + Learning + Stock Optimization | ~1,000 | ~40 | ROI service, learning service, forecast accuracy tracker, stock optimizer, approval flow hooks |
| 6 | Dashboard + Multilingual + Edge Cases + Copilot Tools | ~1,200 | ~50 | R4 dashboard sub-tab (6 sub-tabs), 17 API routes, multilingual proposal titles, 10+ copilot tools, 14 edge cases |

## Prompt Files

Each phase prompt is a separate file in this directory:
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-1A-PROMPT.md` — Stock Intelligence Engine
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-1B-PROMPT.md` — Reorder Generation + PO + GRN
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-2-PROMPT.md` — Demand Forecast + Reorder Optimization + Event Bus
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-3-PROMPT.md` — Multi-Vertical Extensions + Cross-Agent Coordination
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-4-PROMPT.md` — Slow-Stock + Expiry Clearance + R5 Delegation + Festival Prebuy
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-5-PROMPT.md` — Analytics + ROI + Learning + Stock Optimization
- `AI-EMPLOYEE-R4-INVENTORY-MANAGER-PHASE-6-PROMPT.md` — Dashboard + Multilingual + Edge Cases + Copilot Tools

## Implementation Order

Phases MUST be implemented in order (1A → 1B → 2 → 3 → 4 → 5 → 6). Each phase depends on the previous:
- Phase 1B depends on 1A (uses the context builder + proposal generator).
- Phase 2 depends on 1B (uses the PO/GRN executors for forecast validation).
- Phase 3 depends on 2 (uses the demand forecast for vertical-specific reorder logic).
- Phase 4 depends on 3 (uses the vertical extensions for slow-stock + expiry clearance delegation).
- Phase 5 depends on 4 (uses the proposal execution history for ROI + learning).
- Phase 6 depends on 5 (uses the ROI service + learning preferences for the dashboard).

## Previous AI Employee Work

- R1 Receptionist — fully implemented (6 phases, ~8,000 LOC, ~475 test assertions).
- R7 Personal Assistant — fully implemented (6 phases + deep validation, ~11,000 LOC, ~938 test assertions).
- R5 Marketer — fully implemented (6 phases + deep validation, ~7,800 LOC, ~383 test assertions).

R4 Inventory Manager is the 4th fully state-of-the-art AI Employee. It reuses R5's proposal-driven pattern (AiActionProposal + approval-workflow + learning service), R7's multilingual module + cross-agent event bus + dashboard sub-tab pattern, and the per-vertical inventory infrastructure (InventoryItem, RestInventory, SalonProduct, MedDrug, ElecProduct, MsmeProduct + their PO/GRN services).
