# AI Employee R7: Personal Assistant to Owner — Phase-Wise Implementation Prompts (Master README)

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` (~1,117 lines, 15 sections)
> **Purpose:** This directory contains 7 phase-wise implementation prompts that break the R7 Personal Assistant PRD into executable, self-contained chunks. Each prompt can be pasted to the assistant with "Read /home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PHASE-X-PROMPT.md and execute every step end-to-end" and the assistant will implement that phase end-to-end.
> **Do NOT code from this README.** Pick a phase prompt, paste it, and let the assistant execute.
> **Companion:** R7 is the 2nd AI Employee to be fully operationalized (after R1 Receptionist). R7 reuses R1's architecture (Conversation Manager pattern, intent detection, flow state machine, vertical configs) but is **owner-facing** instead of customer-facing.

---

## Why 7 Phases?

The PRD §10 defines 6 phases. Phase 1 is the largest (conversation foundation + daily briefing + context building — ~3-4 weeks combined). To make each prompt self-contained + executable end-to-end, Phase 1 is split into 2 sub-phases (1A, 1B). Phases 2-6 remain as-is.

| Phase | Duration | Focus | LOC estimate | Tests |
|---|---|---|---|---|
| 1A | 2-3 weeks | Conversation Foundation — R7 Conversation Manager + owner-specific intent detection + WhatsApp owner routing + R7 types + 12 vertical configs | ~1,200 | ~50 assertions |
| 1B | 2-3 weeks | Daily Briefing + Context Building — cross-vertical context builder + LLM-powered briefing generator + briefing cron + R7BriefingHistory model + HSM template | ~1,000 | ~50 assertions |
| 2 | 2-3 weeks | Query + Command Execution — owner can ask R7 questions + give commands via WhatsApp. Query handler, command handler (via Copilot tools), insight handler. Enhanced owner-command-parser. | ~1,500 | ~50 assertions |
| 3 | 2-3 weeks | Proactive Detection + Multi-Agent Orchestration — 12 problem-type detectors + proactive cron + event bus routing to R1-R6 + cross-vertical anomaly detection | ~1,500 | ~50 assertions |
| 4 | 2 weeks | Voice Interface + Document Understanding — ASR voice input + TTS voice output + document OCR/VLM (bill scanning, receipt scanning, document Q&A) | ~1,000 | ~40 assertions |
| 5 | 2-3 weeks | Learning + Compliance + Staff + Competitor — owner behavior learning + compliance tracker (GST/FSSAI/TDS/RERA) + staff coordinator (shift/leave/schedule) + competitor price monitor | ~1,500 | ~50 assertions |
| 6 | 2-3 weeks | Dashboard + ROI + Polish — R7 dashboard tab + chat surface + ROI dashboard + multilingual polish + A/B testing + edge cases | ~1,200 | ~50 assertions |
| **Total** | **~14-18 weeks** | **End-to-end state-of-the-art R7 Personal Assistant** | **~8,900** | **~340 assertions** |

---

## Phase Interconnection Map

```
Phase 1A (Conversation Foundation)
  │
  │   Builds: R7 Conversation Manager + intent detection + WhatsApp owner routing
  │   Depends on: R1's Conversation Manager pattern (src/lib/r1-receptionist/), 
  │               whatsapp-service.ts:receiveMessage, Tenant.ownerPhone
  │   Produces: src/lib/r7-assistant/ (conversation-manager.ts, intent-detector.ts, 
  │              types.ts, vertical-configs.ts)
  │
  ▼
Phase 1B (Daily Briefing + Context Building)
  │
  │   Builds: Cross-vertical context builder + LLM briefing + cron
  │   Depends on: Phase 1A (R7 Conversation Manager)
  │   Produces: src/lib/r7-assistant/context-builder.ts, briefing-generator.ts,
  │              /api/v1/cron/r7-daily-briefing/route.ts, R7BriefingHistory model
  │
  ▼
Phase 2 (Query + Command Execution)
  │
  │   Builds: Owner can ask R7 questions + give commands
  │   Depends on: Phase 1A (intent detection), Phase 1B (context builder),
  │               Copilot's tool catalogue (src/lib/copilot/tool-handlers.ts, 50+ tools)
  │   Produces: src/lib/r7-assistant/query-handler.ts, command-handler.ts,
  │              insight-handler.ts, enhanced owner-command-parser.ts
  │
  ▼
Phase 3 (Proactive Detection + Multi-Agent Orchestration)
  │
  │   Builds: 12 problem-type detectors + proactive cron + event bus routing
  │   Depends on: Phase 1B (context builder), existing ai-employee-event-bus.ts,
  │               existing R1-R6 tick functions
  │   Produces: src/lib/r7-assistant/proactive-detector.ts, orchestrator.ts,
  │              /api/v1/cron/r7-proactive-check/route.ts
  │
  ▼
Phase 4 (Voice Interface + Document Understanding)
  │
  │   Builds: Voice input (ASR) + voice output (TTS) + document OCR/VLM
  │   Depends on: Phase 1A (conversation manager), existing transcribeAudio (ASR),
  │               existing z-ai-web-dev-sdk TTS skill, existing ocr-service.ts,
  │               existing ai-vlm-service.ts
  │   Produces: src/lib/r7-assistant/voice-handler.ts, document-handler.ts
  │
  ▼
Phase 5 (Learning + Compliance + Staff + Competitor)
  │
  │   Builds: Learning loop + compliance tracker + staff coordinator + competitor monitor
  │   Depends on: Phase 1B (briefing history), Phase 3 (proactive detection),
  │               existing CopilotLearningPair, existing self-learning.ts
  │   Produces: src/lib/r7-assistant/learning-service.ts, compliance-tracker.ts,
  │              staff-coordinator.ts, competitor-monitor.ts,
  │              R7OwnerPreferences, R7ComplianceTracker, R7CompetitorPrice models
  │
  ▼
Phase 6 (Dashboard + ROI + Polish)
  │
  │   Builds: R7 dashboard tab + chat surface + ROI + multilingual + A/B + edge cases
  │   Depends on: All prior phases
  │   Produces: src/components/dashboard/tabs/r7-assistant-tab.tsx,
  │              src/components/dashboard/r7-chat-panel.tsx,
  │              src/lib/r7-assistant/roi-service.ts
  │
  ▼
DONE — State-of-the-art R7 Personal Assistant
```

---

## Global Rules (Apply to All Phases)

1. **Reuse R1's architecture patterns.** R7's Conversation Manager mirrors R1's (`src/lib/r1-receptionist/conversation-manager.ts`). R7's intent detector mirrors R1's (`src/lib/r1-receptionist/intent-detector.ts`). R7's types mirror R1's (`src/lib/r1-receptionist/types.ts`). R7's vertical configs mirror R1's (`src/lib/r1-receptionist/vertical-configs.ts`). The pattern is the same; the intents, tools, and persona are different.

2. **R7 is owner-facing, not customer-facing.** R1 handles customer messages (bookings, orders, FAQ). R7 handles owner messages (queries, commands, briefings, approvals). The routing is by sender phone: if sender === Tenant.ownerPhone → R7; else → R1.

3. **R7 uses the Copilot's tool catalogue.** R7 does NOT implement new tools. It uses the existing ~50 Copilot tools via `src/lib/copilot/tool-handlers.ts` + `tool-executor.ts`. New R7-specific tools (competitor_price_check, compliance_tracker, staff_shift_manager, document_analyzer) are added to the Copilot's tool catalogue.

4. **R7 works for all 12 verticals.** The core R7 code is cross-vertical. Vertical-specific behavior is config-driven (like R1's `vertical-configs.ts`). The context builder loads different data per businessType.

5. **Every phase has tests.** Each phase prompt specifies the test file + scenarios + assertion count. Tests use the same pattern as R1's tests (custom `run()` function, `assert()`, `seedTenant()`, `cleanupTenant()`).

6. **Every phase saves to backup + commits to git.** Each phase produces an implementation report saved to `backups/ADMIN-PANEL-20261012/` + a worklog entry + a git commit.

7. **R7's primary interface is WhatsApp.** The owner interacts with R7 via WhatsApp (text + voice). The dashboard chat surface is secondary. All WhatsApp messages use the existing `whatsapp-service.ts` infrastructure (`sendMessage`, `sendRichResponse`, `sendButtons`, `transcribeAudio`).

8. **Critical Do Not rules are per-phase.** Each phase prompt has its own Critical Do Not section (based on the PRD §11). The global rule: R7 never makes financial decisions without owner approval.

---

## How to Execute a Phase

Paste this to the assistant:

```
Read /home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PHASE-X-PROMPT.md and execute every step end-to-end. Save the implementation report + append the worklog entry + commit to git when done.
```

Replace `X` with the phase number (1A, 1B, 2, 3, 4, 5, or 6).

---

## Phase Prompt Files

| File | Phase | Status |
|---|---|---|
| `AI-EMPLOYEE-R7-PHASE-1A-PROMPT.md` | 1A — Conversation Foundation | Not started |
| `AI-EMPLOYEE-R7-PHASE-1B-PROMPT.md` | 1B — Daily Briefing + Context Building | Not started |
| `AI-EMPLOYEE-R7-PHASE-2-PROMPT.md` | 2 — Query + Command Execution | Not started |
| `AI-EMPLOYEE-R7-PHASE-3-PROMPT.md` | 3 — Proactive Detection + Multi-Agent Orchestration | Not started |
| `AI-EMPLOYEE-R7-PHASE-4-PROMPT.md` | 4 — Voice Interface + Document Understanding | Not started |
| `AI-EMPLOYEE-R7-PHASE-5-PROMPT.md` | 5 — Learning + Compliance + Staff + Competitor | Not started |
| `AI-EMPLOYEE-R7-PHASE-6-PROMPT.md` | 6 — Dashboard + ROI + Polish | Not started |

---

**END OF MASTER README**
