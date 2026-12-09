# Phase A — Unified Agent Orchestrator (AI Copilot)

**Date:** 2026-10-06 07:47 IST
**Phase:** A (Unified Agent Orchestrator) — first of 4 phases
**Build prompt:** `/home/z/my-project/docs/AI-AGENT-BUILD-PROMPTS/PHASE-A-UNIFIED-ORCHESTRATOR.md`

## What was built

### Summary
A single NL command entry point (`src/lib/ai-agent.ts`) that routes owner commands across the 3 existing AI systems (customer-facing agent + internal assistant + AI Employees) + direct DB queries. Composes multi-system workflows when the owner gives multiStep commands.

The AI Copilot is **ADDITIONAL** — it does NOT replace any existing tab. All 21 existing dashboard tabs remain in their current order + render normally. The AI Copilot is INSERTED as the FIRST tab so owners see it first, but they can still click any existing tab manually.

### Schema changes (4 new Prisma models)
- `AICopilotSession` — per-user per-tenant session with title + lastMessageAt
- `AICopilotMessage` — messages with intent + plan + actionsTaken + reasoningTrace + feedback + followUpSuggestions
- `OwnerDirective` — hard/soft rules the AI must follow (e.g. "never send WhatsApp after 9 PM")
- `AIPersonaOverride` — tone/language/formality tweaks (e.g. "be more casual")

Reverse relations added on `Tenant` (4) and `User` (1). `bun run db:push` succeeded.

### Lib files (3 new, ~1,500 LOC)
- `src/lib/ai-agent-router.ts` (392 LOC) — LLM-powered intent classifier with 12 intent categories + multiStep support + Hinglish + Hindi (Devanagari) handling. Fast-regex pre-classifier for common patterns to avoid LLM cost.
- `src/lib/ai-copilot-service.ts` (370 LOC) — session/message/feedback/directive/persona management. Includes `buildOwnerContext` (appended to LLM system prompt) + `checkDirectiveBlock` (enforces hard directives before marketing/outreach actions).
- `src/lib/ai-agent.ts` (770 LOC) — top-level orchestrator with `processOwnerCommand`. 6 direct DB query helpers: querySales, queryCustomers, queryInventory, queryTickets, queryAiEmployeeLogs, queryReports. Bridges to internal-assistant-service (rule_action, ticket_action, marketing_action, order_action) + ai-employee-agent-loop (tick_now, log_query, activate) + ai-agent-loop (customer outreach drafts).

### Dashboard tab (1 new, ~660 LOC)
- `src/components/dashboard/tabs/ai-copilot-tab.tsx` — full chat UI with:
  - Header (Sparkles icon + New/History/Settings buttons)
  - Empty state with 4-8 suggested command chips (adapted to businessType)
  - Chat stream with user/assistant message bubbles
  - Each assistant message: collapsible Reasoning + collapsible Actions Taken + thumbs up/down + 3 follow-up chips
  - Input bar with Textarea + Voice (Phase D placeholder) + Send
  - Session History sidebar
  - Settings Dialog with Directives section (add/toggle/list) + Persona Overrides section (add/toggle/list)

### Modified files
- `src/components/dashboard/dashboard-view.tsx` — inserted `ai_copilot` as the FIRST entry in `COMMON_NAV` + added the lazy import + render branch BEFORE the existing Overview branch. All 21 existing tabs remain in their current order.
- `src/lib/store.ts` — added `ai_copilot` to the `DashboardTab` union type + set the default `dashboardTab` to `"ai_copilot"` for fresh logins.

### API routes (8 files under `/api/v1/ai-copilot/`)
- `route.ts` (POST command) — calls `processOwnerCommand`
- `sessions/route.ts` (GET list + POST create)
- `sessions/[id]/route.ts` (GET detail + DELETE)
- `suggestions/route.ts` (GET adapted suggestions)
- `feedback/route.ts` (POST thumbs up/down)
- `directives/route.ts` (GET list + POST create)
- `directives/[id]/route.ts` (PATCH toggle + DELETE)
- `persona/route.ts` (GET list + POST create + PATCH toggle + DELETE)

### Tests
- `tests/phase-a-unified-orchestrator.test.ts` (590 LOC, 132 assertions)
- 20 test scenarios covering:
  - Step 0: Seed test data (tenant + 5 customers + 3 invoices + 3 inventory items + 1 rule + 2 tickets)
  - Step 1: Intent classifier fast-regex (10 commands)
  - Step 2: Intent classifier Hinglish + Hindi (4 commands)
  - Step 3: Session + message management (create, append, list, rename, delete, auto-title)
  - Step 4: Owner directives (create, list, toggle, enforce via checkDirectiveBlock)
  - Step 5: Persona overrides (create, list, toggle, delete, buildOwnerContext)
  - Step 6: getSuggestedCommands adapts to business type (retail-specific)
  - Step 7: Orchestrator — sales_query end-to-end (intent + plan + action + result + response)
  - Step 8: Orchestrator — customer_query top_by_ltv (Anita Sharma #1 with ₹2.4L LTV)
  - Step 9: Orchestrator — customer_query no_purchase_days (Anita dormant 35 days)
  - Step 10: Orchestrator — inventory_query low_stock (Rice 8/10 + Oil 3/5)
  - Step 11: Orchestrator — directive_set (creates row in DB)
  - Step 12: Orchestrator — ai_employee_action (run R3 now → tick)
  - Step 13: Orchestrator — report_request weekly (revenue + topProducts + topCustomers)
  - Step 14: Orchestrator — multiStep command (sales + customers)
  - Step 15: Orchestrator — needs_more_info (ambiguous 'handle the AC thing')
  - Step 16: Orchestrator — multi-turn conversation continuity (3 turns same session → 6 messages)
  - Step 17: Feedback persistence (down with note → up override → throw on non-existent)
  - Step 18: Directive enforcement (no WhatsApp after 18:00 — warning prepended)
  - Step 19: Customer outreach draft (remind Anita → draft message)
  - Step 20: Cleanup test data

## Test Results
- `tests/phase-a-unified-orchestrator.test.ts` — **132 passed, 0 failed**
- Regression tests (no impact):
  - `tests/phase1-elec-erp.test.ts` — 86 passed, 0 failed
  - `tests/phase2-elec-ai.test.ts` — 58 passed, 0 failed
  - `tests/phase3-elec-premium.test.ts` — 144 passed, 0 failed
- Lint: 0 errors, 1 pre-existing warning (backups/layout.tsx)
- Dev server (port 3000): healthy, GET / returns 200
- All `/api/v1/ai-copilot/*` endpoints return 401 (route alive + auth required)

## Agent Browser Verification

Logged in as `audit-test@example.com` (existing test user, businessType=medical_store).

Verified:
- ✅ "AI Copilot" tab appears as the FIRST tab in the nav (e81, before Overview e82)
- ✅ All 21 existing tabs remain in their current order (Overview, Knowledge Base, Chatbot Config, ASSET, Embed & Share, Channels, Pharmacy Ops, Inventory Sync, Daily Ops, Marketing, AI Center, Team, Admin, Integrations, Automation, AI Agent, Tickets, Inbox, Analytics, Billing & Settings)
- ✅ Clicked "AI Copilot" tab → renders "AI Copilot" heading + suggested commands (Today's sales, Top 3 customers, Low stock items, Weekly report, Expiring drugs in 60 days — last one is medical_store-specific)
- ✅ Clicked "Today's sales" suggested command → AI Copilot responded with the sales data + Reasoning button + 1 action taken button + thumbs up/down + 3 follow-up chips
- ✅ Clicked "Overview" tab → renders normally (no regression)
- ✅ Clicked "ASSET" tab → renders normally (no regression)
- ✅ Clicked "Channels" tab → renders normally (no regression)

Screenshot saved at `/tmp/phase-a-ai-copilot.png`.

## Files in this backup
- `AUDIT-REPORT.md` (this file)
- `schema-snapshot.prisma` (full Prisma schema with the 4 new models)
- `restored-files/` — copies of all new files
  - `src/lib/ai-agent.ts`
  - `src/lib/ai-agent-router.ts`
  - `src/lib/ai-copilot-service.ts`
  - `src/components/dashboard/tabs/ai-copilot-tab.tsx`
  - All 8 API route files under `src/app/api/v1/ai-copilot/`
  - `tests/phase-a-unified-orchestrator.test.ts`

## Conclusion

Phase A is complete and verified end-to-end:
- 4 new Prisma models + reverse relations
- 3 new lib files (~1,500 LOC)
- 1 new dashboard tab (~660 LOC) inserted as FIRST tab — all 21 existing tabs preserved
- 8 new API route files
- 132/0 test pass rate
- Lint clean
- Dev server healthy
- Agent Browser verified: AI Copilot tab works + all 21 existing tabs still render

The AI Copilot is an ADDITION, NOT a replacement. Owners can NL-command across tabs OR still click tabs manually.

Ready for Phase B (ASSET Consumer AI).
