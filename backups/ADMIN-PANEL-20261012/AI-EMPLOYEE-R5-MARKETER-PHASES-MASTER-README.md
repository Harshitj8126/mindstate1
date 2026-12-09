# AI Employee R5 — Marketer: Phase-Wise Implementation Prompts (Master README)

**Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md`

## Phase Overview

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Marketing Intelligence Engine | ~1,200 | ~50 | Context builder, opportunity detector, proposal generator, daily tick cron |
| 1B | Broadcast Generation + Segmentation | ~1,000 | ~40 | AI content generation, auto-segmentation, broadcast execution, performance tracking |
| 2 | Campaign Planning + Multi-Step Drip | ~1,200 | ~50 | Campaign proposal generator, enrollment engine, campaign templates, performance tracker |
| 3 | Proactive Detection + Orchestration | ~1,000 | ~40 | 8 opportunity detectors, event bus integration, cross-agent coordination |
| 4 | ASSET Promotions + A/B Testing | ~800 | ~30 | ASSET promotion proposals, A/B test framework, audience targeting |
| 5 | Analytics + ROI + Optimization | ~1,000 | ~40 | Marketing ROI dashboard, A/B test analyzer, learning service, sentiment monitor |
| 6 | Dashboard + Multilingual + Edge Cases | ~1,200 | ~50 | Marketing dashboard tab, 12-language support, edge case handling |

## Prompt Files

Each phase prompt is a separate file in this directory:
- `AI-EMPLOYEE-R5-MARKETER-PHASE-1A-PROMPT.md` — Marketing Intelligence Engine
- `AI-EMPLOYEE-R5-MARKETER-PHASE-1B-PROMPT.md` — Broadcast Generation + Segmentation
- `AI-EMPLOYEE-R5-MARKETER-PHASE-2-PROMPT.md` — Campaign Planning + Multi-Step Drip
- `AI-EMPLOYEE-R5-MARKETER-PHASE-3-PROMPT.md` — Proactive Detection + Orchestration
- `AI-EMPLOYEE-R5-MARKETER-PHASE-4-PROMPT.md` — ASSET Promotions + A/B Testing
- `AI-EMPLOYEE-R5-MARKETER-PHASE-5-PROMPT.md` — Analytics + ROI + Optimization
- `AI-EMPLOYEE-R5-MARKETER-PHASE-6-PROMPT.md` — Dashboard + Multilingual + Edge Cases

## Implementation Order

Phases MUST be implemented in order (1A → 1B → 2 → 3 → 4 → 5 → 6). Each phase depends on the previous:
- Phase 1B depends on 1A (uses the context builder + proposal generator).
- Phase 2 depends on 1B (uses the broadcast executor + segmentation).
- Phase 3 depends on 2 (uses the campaign engine + performance tracker).
- Phase 4 depends on 3 (uses the opportunity detectors + event bus).
- Phase 5 depends on 4 (uses the A/B test framework + ASSET promotions).
- Phase 6 depends on 5 (uses the ROI service + learning service).

## Previous AI Employee Work

- R1 Receptionist — fully implemented (6 phases, ~8,000 LOC, ~475 test assertions).
- R7 Personal Assistant — fully implemented (6 phases + deep validation, ~11,000 LOC, ~938 test assertions).

R5 Marketer is the 3rd fully state-of-the-art AI Employee. It reuses R1's A/B testing framework, R7's multilingual module, and the shared Copilot loop.
