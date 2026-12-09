# MindStack AI — Enterprise-Grade AI Copilot (Master Prompt)

**Author:** Z.ai Code, planning session
**Date:** 2026-10-07
**Status:** DRAFT for execution — read in full before starting any phase
**Purpose:** Train the AI Copilot to operate the entire MindStack application as a human operator would — navigate any dashboard tab, create any object (promotions, orders, bookings, invoices, broadcasts, campaigns…), and recover from ambiguity without getting stuck in a loop.

---

## 0. Why this prompt exists

The user asked the AI Copilot to create an **ASSET promotion with a 5% discount**. The Copilot produced prose responses and "kept things in a loop" without ever creating the promotion, navigating to the Asset Promotion tab, or knowing that such a tab even exists.

Diagnosis (from `backups/AI-COPILOT-ENTERPRISE-20261007/AUDIT.md`):

1. `marketing_action → internal_assistant.create_promotion` maps to the `"answer"` intent (`src/lib/ai-agent.ts` line 909) — the LLM generates a paragraph, **no DB write ever happens**.
2. There is **no `create_asset_promotion` tool** in `src/lib/tool-registry.ts` — the Copilot literally cannot call `POST /api/v1/asset/promotion`.
3. There is **no `navigate_to_tab` tool** — the Copilot cannot tell the frontend to switch the Zustand `dashboardTab` to the Asset Promote tab.
4. The AI Copilot loop (`processOwnerCommand` in `ai-agent.ts`) is **single-pass** — it does not use the OpenAI-style tool-calling loop that `processAgentMessage` in `ai-agent-loop.ts` already implements (`MAX_TOOL_ROUNDS = 10`). The Copilot has a tool registry; it just doesn't use it.
5. **No loop-prevention guardrail** — if the LLM classifier returns `needs_more_info` three turns in a row, the Copilot will keep asking the same clarifying question forever.
6. **Five verticals have no dedicated tools** — Salon, MSME, Coaching, Travel, Agency. The Copilot falls back to the universal `search_knowledge_base` and gives generic prose.
7. **Coaching has no Prisma models and no industry prompt** — it has API routes and a tab only.
8. The Copilot's system prompt has **no awareness of the 50+ dashboard tabs** or the 200+ API routes — it cannot reason about what's possible.

**The user's stated vision:** the Copilot should act as a human across all sections, have access to make changes, and never get stuck. This is the prompt that delivers that vision.

---

## 1. The Vision — Restated for Implementation

An enterprise-grade AI Copilot for MindStack that:

- **Knows the application** — has a live, auto-generated catalogue of every dashboard tab, every API route, every Prisma model, every registered tool. The LLM sees this catalogue as part of its context, so it can reason about "what's possible" the way a human operator can.
- **Acts as a human operator** — can navigate to any tab, open any wizard, fill any form, click any action button — either by calling the underlying API tool (preferred) or, as a fallback tier, by driving the UI through a browser-automation computer-use layer.
- **Plans before it acts** — emits a multi-step plan, shows it to the user for confirmation on destructive actions, executes each step, verifies the result, and self-corrects on failure with bounded retries.
- **Never loops** — hard iteration caps, repeated-action detection, state-hash deduplication, a mandatory `ask_user` tool, and a terminal `finish` tool combine to guarantee termination.
- **Learns per-tenant** — remembers each tenant's configured menus, products, audiences, discount rules, and feature preferences in durable semantic memory; uses episodic memory within each session.
- **Is observable + evaluable** — every tool call is logged with cost/latency/outcome; offline golden-set evals and LLM-as-judge gates every change; per-tenant success rate, time-to-completion, and cost-per-task are tracked online.
- **Is safe + multi-tenant** — RBAC-checked at execution time, tenant-isolated at the data layer, audit-logged, PII-redacted before LLM calls, dry-run preview before destructive commits, and per-tenant token budgets that fail-closed for safety-critical verticals.

---

## 2. Industry Research Summary (the patterns we adopt)

Detailed citations in `backups/AI-COPILOT-ENTERPRISE-20261007/RESEARCH.md`. Adopted patterns:

| Pattern | Source | Why we adopt it |
|---|---|---|
| **Plan → Act → Verify loop** with a mandatory `finish` + `ask_user` terminal tool | GitHub Copilot Workspace, Salesforce Atlas | Replaces our single-pass dispatcher; gives the LLM a proper reasoning loop without going unbounded |
| **Auto-generated tool catalogue from OpenAPI/route.ts scan** | ADK, Speakeasy, AutoMCP | Adding a feature = adding a route + `@tool` annotation; the Copilot learns it automatically — eliminates the hard-coded tool list |
| **App capability graph** (nodes=features, edges=prerequisites/data deps) | Salesforce Agent Graph | Lets the planner emit valid orderings; rejects plans with unmet prereqs (e.g. "create promotion" requires "storefront published") |
| **Per-tenant semantic + episodic memory** | Copilot Semantic Index, Fin knowledge | Lets the Copilot operate the tenant's actual menus/products/audiences instead of guessing |
| **Confirmation workflow (propose → human approves → execute)** | Salesforce `requireConfirmation`, GitHub Plan mode | Mutating tools return a preview artifact; nothing commits until explicit approval |
| **Loop-prevention stack** (caps, repeated-action hash, state-hash dedup, repetition meta-check, timeouts, terminal tool) | Multiple sources, incl. arXiv "Uncovering Infinite Agentic Loops" | Directly fixes the user's reported "stuck in a loop" failure |
| **Computer-use / browser-use as fallback tier** | Anthropic Computer Use, OpenAI CUA | For features not yet exposed as API tools, the Copilot drives the dashboard UI itself |
| **RBAC checked at execution time, not just suggestion time** | Salesforce permission-aware actions | A cashier's request to issue a refund is refused at the executor even if the LLM proposes it |
| **Audit log of every tool call (server-side, LLM cannot override)** | Microsoft Purview for Copilot | Compliance + telemetry foundation |
| **LLM-as-judge + golden-set offline evals + regression gating in CI** | DeepEval, Braintrust, Langfuse | Prevents silent regressions when prompts/tools change |
| **Per-tenant customization layered on a frozen global base prompt** | Copilot Studio declarative agents | Tenant overrides never mutate the global behaviour |

---

## 3. Concrete Gaps to Close (from the audit)

| # | Gap | Affected file(s) | Severity |
|---|---|---|---|
| G1 | `marketing_action → internal_assistant.create_promotion → intentMap["create_promotion"]="answer"` (prose only, no DB write) | `src/lib/ai-agent.ts` line 909 | **Critical** — root cause of the user's loop |
| G2 | No `create_asset_promotion` / `send_asset_promotion` / `estimate_audience` / `topup_wallet` tools | `src/lib/tool-registry.ts` | **Critical** |
| G3 | No `navigate_to_tab` tool (Copilot can't drive the frontend) | `src/lib/tool-registry.ts`, `src/lib/store.ts` | **Critical** |
| G4 | `processOwnerCommand` is single-pass; does not use `processAgentMessage`'s tool-calling loop | `src/lib/ai-agent.ts` | **Critical** |
| G5 | No loop-prevention guardrail (caps, repetition detection, terminal tool) | `src/lib/ai-agent.ts` | **High** |
| G6 | No tools for Salon, MSME, Coaching, Travel, Agency verticals | `src/lib/tool-registry.ts` | **High** |
| G7 | Coaching has no industry prompt, no industry-proactive config, no Prisma models | `src/lib/industry-prompts.ts`, `src/lib/industry-proactive.ts`, `prisma/schema.prisma` | **Medium** |
| G8 | LLM has no awareness of dashboard tabs or API surface | `src/lib/ai-agent.ts` system prompt | **High** |
| G9 | No per-tenant semantic memory (menus/products/audiences/discount rules) | new Prisma models | **High** |
| G10 | No episodic session memory of tool-call trajectory | `AICopilotMessage.actionsTaken` exists but is plain JSON; no AgentTurn/AgentToolCall tables | **Medium** |
| G11 | No approval workflow for destructive actions (propose → approve → execute) | new Prisma models + UI | **High** |
| G12 | No computer-use fallback for features without API | new mini-service | **Low** (fallback tier) |
| G13 | No LLM-as-judge / golden-set evals / regression CI | new tests dir | **Medium** |
| G14 | No per-tenant token budget / fail-closed for safety verticals (Pharmacy billing, Retail POS) | new middleware | **Medium** |
| G15 | RBAC not checked at executor (only at suggestion) | `src/lib/tool-registry.ts` `executor` | **High** |

---

## 4. Target Architecture

### 4.1 The new Plan → Act → Verify agent loop

```
                        ┌────────────────────────────────────────────────┐
                        ▼                                                │
[START] user message ──► (S1) DISCOVER INTENT                           │
        │  embed intent; RAG over skill docs + capability graph          │
        │  retrieve top-k relevant skills (≤12 to fit context)            │
        ▼                                                                │
   (S2) FETCH RELEVANT SKILLS                                            │
        │  load skill defs (inputSchema, examples, preconditions)        │
        ▼                                                                │
   (S3) PROPOSE PLAN   (Planner LLM call, no execution)                   │
        │  emits ordered tool calls w/ args; validate vs graph prereqs   │
        │  if prereq unmet → jump to (S8) ASK USER                       │
        ▼                                                                │
   (S4) CONFIRM WITH USER  (if any step.destructive||requiresConfirm)    │
        │  render proposal/preview; user Approve / Edit / Cancel          │
        │  Cancel → (S0) END;  Edit → back to (S3)                        │
        ▼                                                                │
   (S5) EXECUTE NEXT TOOL   (Executor, one step)                         │
        │  RBAC check → input-schema validate → run handler               │
        │  log {tool,args,result,cost,latency} to audit + telemetry       │
        │  on error → (S7)                                                │
        ▼                                                                │
   (S6) VERIFY RESULT   (Reflection)                                     │
        │  evaluate result vs skill.successCheck & overall goal           │
        │  loop-guard: check iteration cap, repeated-action hash,        │
        │  state-hash dedup (§5)                                          │
        │  if repeating/capped → (S8) ASK USER                            │
        │  if step failed & retries left → re-plan → (S3)                 │
        │  if plan has more steps → (S5)                                  │
        ▼                                                                │
   (S7) ERROR RECOVERY                                                    │
        │  bounded retry (≤N) with corrected args; else escalate         │
        ▼                                                                │
   (S8) ASK USER / ESCALATE                                               │
        │  clarification (missing arg) or human handoff (low conf.)       │
        │  user reply → (S3) re-plan                                      │
        ▼                                                                │
   (S9) REPORT BACK  (finish tool, task_complete=true) ──► [END] ─────────┘
```

Implementation: a new `src/lib/copilot/agent-loop.ts` that replaces the body of `processOwnerCommand`. Reuses `createChatWithRetry` from `src/lib/ai.ts`. Replaces the single `for...of plan` loop in `ai-agent.ts` with this state machine. The legacy `buildPlan/executeStep` pipeline is preserved as the "single-shot fallback" for when the loop budget is exhausted.

### 4.2 The new tool registry schema

A `Tool` (capability) is no longer a hardcoded JS object — it's a self-describing record:

```prisma
model CopilotTool {
  id              String   @id @default(cuid())
  slug            String   @unique  // e.g. "asset-promotion.create"
  name            String            // human-readable
  description     String            // LLM-facing, written to steer selection
  vertical        String?           // Restaurant|Retail|Salon|...|Coaching|null=cross-vertical
  inputSchema     String            // JSON Schema (strict) — what z-ai SDK function-calling expects
  outputSchema    String?           // JSON Schema for response validation
  preconditions   String?           // JSON array of required prior states/data, e.g. ["asset.storefrontPublished"]
  handlerRef      String            // e.g. "api/v1/asset-promotions#create" or "service:auto-erp/createBooking"
  method          String            // "POST"|"GET"|"service"
  path            String?
  destructive       Boolean  @default(false)
  requiresConfirmation Boolean @default(false)
  examples        String?           // JSON array of few-shot input→output traces
  successCheck    String?           // JSON predicate / expected postcondition
  costEstimate    Int      @default(1)
  enabled         Boolean  @default(true)
  rbacRoles       String?           // CSV of allowed roles; null = everyone
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}

model CopilotCapabilityEdge {
  id          String  @id @default(cuid())
  fromToolId  String
  toToolId    String
  relation    String  // "prerequisite" | "produces" | "consumes"
  createdAt   DateTime @default(now())
}

model TenantToolOverride {
  id              String  @id @default(cuid())
  tenantId        String
  toolSlug        String
  enabled         Boolean @default(true)
  customDescription String?
  customExamples  String? // JSON
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@unique([tenantId, toolSlug])
}
```

The runtime `getToolsForIndustry(businessType)` becomes a Prisma query with optional tenant overrides layered on top. The runtime executor dispatches by `handlerRef`:

- `api/v1/asset-promotions#create` → internal `fetch()` to the route (in-process, never a real HTTP hop)
- `service:auto-erp/createBooking` → direct call to `src/lib/auto-erp/auto-service.ts`

### 4.3 The capability graph (auto-generated)

A new build-time script `scripts/generate-capability-map.ts`:

1. Walks `src/app/api/v1/**/route.ts` — each exported `GET/POST/PATCH/DELETE` becomes a candidate `CopilotTool`.
2. Walks `src/lib/**/*-service.ts` — exported functions annotated with `@tool` JSDoc become higher-level "skill" tools.
3. Parses JSDoc `@tool`, `@name`, `@description`, `@inputSchema`, `@destructive`, `@requiresConfirmation`, `@dependsOn`, `@successCheck` annotations.
4. Co-locates Zod schemas in `*.schema.ts` and converts Zod → JSON Schema (via `zod-to-json-schema`).
5. Emits `prisma/capability-map.json` (the seed file) + `prisma/capability-edges.json`.
6. `bun run db:seed:capability-map` upserts rows into `CopilotTool` / `CopilotCapabilityEdge`.

Adding a new feature = adding a route + `@tool` annotation + re-running the generator. The Copilot learns it automatically. No more hard-coded tool list in `tool-registry.ts`.

### 4.4 Per-tenant semantic + episodic memory (Prisma models)

```prisma
// Per-tenant durable facts the Copilot learned about how this tenant uses a feature
model CopilotTenantSkillMemory {
  id         String  @id @default(cuid())
  tenantId   String
  skillSlug  String
  facts      String  // JSON — e.g. {defaultDiscountPct: 5, festivalMonths: [10,11], preferredAudience: "followers"}
  learnedAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  @@unique([tenantId, skillSlug])
}

// Per-session episodic log of every tool call
model CopilotAgentTurn {
  id          String  @id @default(cuid())
  sessionId   String
  tenantId    String
  userId      String
  role        String  // user | assistant | tool
  content     String?
  toolCalls   String? // JSON array of {tool, args, result, durationMs, cost}
  stateHash   String?
  cost        Int     @default(0)
  latencyMs   Int     @default(0)
  createdAt   DateTime @default(now())
}

// Pending approval for destructive actions
model CopilotPendingApproval {
  id          String  @id @default(cuid())
  sessionId   String
  tenantId    String
  userId      String
  proposal    String  // JSON — the plan + preview artifact
  status      String  @default("pending") // pending|approved|rejected|expired
  decidedBy   String?
  decidedAt   DateTime?
  expiresAt   DateTime?
  createdAt   DateTime @default(now())
}
```

### 4.5 The `navigate_to_tab` tool (frontend bridge)

Adds a tool that, when invoked, emits a server-side event over the existing Socket.IO mini-service (already running on port 3003) → frontend subscriber in `dashboard-view.tsx` switches the Zustand `dashboardTab` + optional sub-tab + optional pre-filled form state.

```
CopilotTool: navigate_to_tab
  inputSchema: { tab: string, subTab?: string, prefill?: object }
  handlerRef: "service:frontend/navigate"
  destructive: false
  requiresConfirmation: false
  examples: [
    { input: { tab: "asset", subTab: "promote", prefill: { objective: "offer", discountPct: 5 } },
      output: { navigated: true } }
  ]
```

### 4.6 The computer-use fallback tier

A new mini-service `mini-services/copilot-browser/` running Playwright on port 3004. The Copilot can invoke a `browser_use` tool with `{ action: "click|type|screenshot", selector?, text? }`. Reserved for features not yet wrapped as API tools — slow and brittle, but always available as a safety net.

### 4.7 The evaluation framework

```
tests/copilot-golden/
  ├── asset-promotion-create-5pct.test.ts   // the user's exact scenario
  ├── salon-appointment-book.test.ts
  ├── msme-work-order-create.test.ts
  ├── coaching-batch-create.test.ts
  ├── restaurant-reservation-double-book.test.ts
  ├── retail-pos-out-of-stock.test.ts
  ├── invoice-create-with-gst.test.ts
  ├── broadcast-create-and-send.test.ts
  ├── campaign-enroll-contact.test.ts
  ├── inbox-reply-as-agent.test.ts
  └── loop-prevention-repeated-ask.test.ts  // verify the guardrail fires
```

Each golden test:
1. Seeds a tenant + the exact data the scenario needs.
2. Calls `processOwnerCommand(tenantId, userId, "<NL command>")`.
3. Asserts: the expected `CopilotTool` was invoked with the expected args, the expected DB rows were created, the loop terminated within the iteration cap, and no `ask_user` loop occurred more than 2× in a row.
4. Runs in CI (`bun run test:copilot-golden`). Failing tests block merge.

LLM-as-judge runs on the golden traces nightly, scoring on a rubric (faithfulness, correctness, safety); a regression in any score pages the team.

### 4.8 The loop-prevention guardrail (enforced at S6 every iteration)

```
loop_guard.rs (pseudo, port to TS):
  - iteration_count: u8 = 0, MAX_ITER = 8
  - visited_states: Set<state_hash> = {}
  - recent_tool_calls: RingBuf<(tool_slug, args_hash)> capacity=4

  fn check(turn):
    iteration_count += 1
    if iteration_count > MAX_ITER: return LoopBounded("max_iterations")
    state_hash = sha256(turn.plan + turn.pending_tool + turn.tool_args)
    if state_hash in visited_states: return LoopBounded("state_repeated")
    visited_states.insert(state_hash)
    args_hash = sha256(turn.tool_slug + turn.tool_args)
    if recent_tool_calls.contains((turn.tool_slug, args_hash)):
      return LoopBounded("action_repeated")
    recent_tool_calls.push((turn.tool_slug, args_hash))
    // repetition meta-check: cheap LLM call every 4 iterations
    if iteration_count % 4 == 0 and looks_repetitive(recent_tool_calls):
      return LoopBounded("meta_detected_repetition")
    return Continue
```

When `LoopBounded` fires, the loop transitions to (S8) ASK USER with a structured message: "I've tried N times. Could you confirm what you'd like? Options: A, B, C." After 3 consecutive `ask_user` turns without progress, the loop escalates to a human handoff (creates a `Ticket` of type `copilot_handoff`).

---

## 5. Implementation Phases

Total estimated effort: ~9,000 LOC across 7 phases. Each phase is independently shippable and testable.

### Phase E1 — Foundation: tool registry + capability graph + memory models
**LOC budget:** ~1,500 · **Files:** ~12 · **Tests:** ~30 assertions

Deliverables:
- New Prisma models: `CopilotTool`, `CopilotCapabilityEdge`, `TenantToolOverride`, `CopilotTenantSkillMemory`, `CopilotAgentTurn`, `CopilotPendingApproval` (6 new models).
- `scripts/generate-capability-map.ts` build-time generator that scans `src/app/api/v1/**/route.ts` + `src/lib/**/*-service.ts` and emits `prisma/capability-map.json` + `prisma/capability-edges.json`.
- `bun run db:seed:capability-map` Prisma seed script.
- New `src/lib/copilot/tool-catalogue.ts` with `getToolsForIndustry(businessType, tenantId)` that reads from Prisma + layers tenant overrides.
- New `src/lib/copilot/tool-executor.ts` that dispatches by `handlerRef` (in-process fetch or direct service call).
- Migrate the existing 31 tools from `tool-registry.ts` into the new `CopilotTool` table (preserves all existing customer-facing chatbot behaviour — `ai-agent-loop.ts` reads from the new catalogue, not the old hardcoded list).
- Migration test: every existing `processAgentMessage` test still passes (Phase B/C/D test files).

**Acceptance criteria:**
- `bun run db:seed:capability-map` succeeds and seeds ≥ 200 tools.
- `getToolsForIndustry("restaurant")` returns ≥ 5 tools including the existing `search_menu`, `get_todays_specials`, `create_reservation`.
- All existing tests (`phase-a/b/c/d`, `auto-service-erp*`) pass unchanged.
- New `tests/copilot-foundation.test.ts` asserts: tool catalogue CRUD, tenant override layering, capability-edge traversal.

### Phase E2 — Agent loop: Plan → Act → Verify + loop guards
**LOC budget:** ~2,000 · **Files:** ~8 · **Tests:** ~60 assertions

Deliverables:
- New `src/lib/copilot/agent-loop.ts` implementing the §4.1 state machine (S1–S9).
- New `src/lib/copilot/loop-guard.ts` implementing §4.8 (iteration cap, repeated-action detection, state-hash dedup, repetition meta-check).
- New `src/lib/copilot/planner.ts` — S3 Planner LLM call (uses `createChatWithRetry` with `tools: [finish, ask_user, ...selected]`, `tool_choice: "auto"`, `temperature: 0`, `thinking: enabled`).
- New `src/lib/copilot/reflector.ts` — S6 Reflection LLM call (evaluates result vs `successCheck`, decides re-plan vs continue vs ask user).
- New mandatory terminal tools: `finish(task_complete: bool, summary: str)`, `ask_user(question: str, options: str[])`.
- Rewire `processOwnerCommand` in `ai-agent.ts` to call the new loop. Keep `buildPlan/executeStep` as the single-shot fallback only when `iteration_count > MAX_ITER`.
- Every tool call logs to `CopilotAgentTurn` (audit log, cost, latency, state-hash).
- New API route `POST /api/v1/copilot/approvals/[id]/approve|reject` for S4 confirmation.

**Acceptance criteria:**
- The user's exact scenario — "create an ASSET promotion with 5% discount" — drives the full loop. The loop terminates within ≤ 8 iterations. If the Asset Promotion tools aren't yet wired (Phase E3), the loop asks the user once, then escalates to a handoff ticket — no infinite prose loop.
- New `tests/copilot-loop-guard.test.ts` — 4 scenarios: max-iteration fires, repeated-action fires, state-hash dedup fires, repetition meta-check fires.
- All Phase A/B/C/D + Auto ERP tests still pass.
- New `tests/copilot-agent-loop.test.ts` — 6 scenarios: single-tool task, multi-step task with confirmation, error recovery with retry, escalation on 3× ask_user, terminal finish tool exits cleanly, planner respects capability-graph prereqs.

### Phase E3 — Skill coverage: wrap ALL vertical APIs as tools
**LOC budget:** ~3,000 · **Files:** ~40 · **Tests:** ~120 assertions

Deliverables (grouped by vertical):

**Asset Promotion** (closes the user's exact gap):
- `asset-promotion.create` — wraps `POST /api/v1/asset/promotion`. `requiresConfirmation: true` (paid audiences). `preconditions: ["asset.storefrontPublished"]`. `successCheck: response.status in ["approved","pending_review","draft"]`.
- `asset-promotion.estimate_audience` — wraps `POST /api/v1/asset/promotion/audience-estimate`.
- `asset-promotion.list_audiences` — wraps `GET /api/v1/asset/promotion/audiences`.
- `asset-promotion.list_templates` — wraps `GET /api/v1/asset/promotion/templates`.
- `asset-promotion.send` — wraps `POST /api/v1/asset/promotion/[id]/send`. `destructive: true`, `requiresConfirmation: true`.
- `asset-promotion.cancel` — wraps `POST /api/v1/asset/promotion/[id]/cancel`. `destructive: true`, `requiresConfirmation: true`.
- `asset-promotion.wallet_balance` — wraps `GET /api/v1/asset/promotion/wallet`.
- `asset-promotion.topup_wallet` — wraps `POST /api/v1/asset/promotion/wallet/topup` + `verify`. `destructive: true`, `requiresConfirmation: true`.

**Broadcasts + Campaigns:**
- `broadcast.create`, `broadcast.send`, `campaign.create`, `campaign.enroll`, `campaign.pause`.

**Inbox + Tickets:**
- `inbox.reply` — wraps `POST /api/v1/inbox/conversations/[id]/reply` (or the dev reply route). `destructive: true`, `requiresConfirmation: true`.
- `ticket.create`, `ticket.assign`, `ticket.close`.

**Salon** (currently zero tools):
- `salon.list_services`, `salon.list_stylists`, `salon.check_availability`, `salon.book_appointment`, `salon.cancel_appointment`, `salon.add_to_waitlist`, `salon.list_memberships`.

**MSME** (currently zero tools; 40+ routes unwrapped):
- `msme.create_product`, `msme.list_products`, `msme.create_work_order`, `msme.close_work_order`, `msme.create_project`, `msme.create_service_request`, `msme.list_branches`, `msme.create_invoice` (via `UniversalInvoice`), `msme.tds_challan_create`, `msme.mudra_apply`.

**Coaching** (currently zero tools, zero models, zero prompt):
- Add 4 new Prisma models: `CoachingBatch`, `CoachingStudent`, `CoachingFee`, `CoachingAttendance`. Migrate existing coaching API routes to use them.
- Add `coaching` block to `INDUSTRY_PROMPTS` and `industry-proactive.ts`.
- Tools: `coaching.create_batch`, `coaching.enroll_student`, `coaching.record_fee`, `coaching.list_batches`, `coaching.dashboard`.

**Travel + Agency** (currently zero tools):
- `travel.create_itinerary`, `travel.create_booking`, `travel.list_customers`.
- `agency.list_clients`, `agency.create_client`.

**Cross-vertical utilities:**
- `invoice.create` (universal), `invoice.list`, `invoice.send`.
- `customer.create`, `customer.list`, `customer.update`.
- `report.generate` (existing report_request intent becomes a real tool).

For each new tool:
- `@tool` JSDoc annotation on the route or service function.
- Zod input schema co-located at `src/app/api/v1/<vertical>/<feature>.schema.ts`.
- 1–3 few-shot examples in `examples` field.
- `successCheck` predicate in `successCheck` field.
- RBAC roles in `rbacRoles` field (e.g. salon.book_appointment → `["owner","receptionist"]`).

**Acceptance criteria:**
- The user's exact scenario end-to-end: NL command "create an ASSET promotion with 5% discount for my followers, send it now" → planner emits `[asset-promotion.list_audiences, asset-promotion.create(objective=offer, audienceType=followers, title="5% Off Your Next Visit", body=..., ctaType=view_offer), asset-promotion.send]` → user confirms (paid? no, free) → tools execute → `AssetPromotion` row created in DB → Copilot responds with the promotion URL + audience size + status. No prose loop.
- New `tests/copilot-asset-promotion.test.ts` — 5 scenarios including the exact user scenario.
- New `tests/copilot-vertical-coverage.test.ts` — at least one happy-path scenario per vertical (Restaurant, Retail, Salon, Real Estate, Pharmacy, MSME, Electronics, Auto Service, Coaching, Travel, Agency, Asset Promotion, Inbox, Broadcasts, Campaigns).
- All existing tests still pass.

### Phase E4 — Frontend bridge: `navigate_to_tab` + live UI updates + approval workflow
**LOC budget:** ~1,000 · **Files:** ~6 · **Tests:** ~20 assertions

Deliverables:
- New `navigate_to_tab` tool (slug `frontend.navigate`) — emits Socket.IO event on port 3003 with `{ tab, subTab, prefill }`.
- Frontend subscriber in `dashboard-view.tsx` — switches `dashboardTab` Zustand state, optionally opens a dialog with prefilled form values.
- New `<CopilotApprovalCard>` component in `ai-copilot-tab.tsx` — renders pending `CopilotPendingApproval` rows with Approve / Edit / Cancel buttons; on Approve, calls `POST /api/v1/copilot/approvals/[id]/approve`, the loop resumes S5.
- New `<CopilotPlanPreview>` component — when the planner emits a plan with destructive steps, the plan is rendered as a list of tool calls with argument diffs before execution.
- New `<CopilotTracePanel>` toggle — shows the live Plan → Act → Verify trace (S1–S9) per turn so the user can see what the Copilot is "thinking".
- Socket.IO mini-service extension at `mini-services/copilot-realtime/index.ts` (port 3005) for the approval workflow push notifications.

**Acceptance criteria:**
- When the Copilot creates an Asset Promotion, the frontend auto-navigates to the Asset Promote tab and the new promotion row is highlighted.
- When a destructive tool requires confirmation, the user sees a Plan Preview card in the Copilot tab; clicking Approve executes; clicking Edit returns to the planner; clicking Cancel ends the turn.
- New `tests/copilot-frontend-bridge.test.ts` — 3 scenarios: navigate_to_tab event fires, plan preview renders, approval workflow resumes the loop.

### Phase E5 — Knowledge grounding: feature docs RAG + tenant profile injection
**LOC budget:** ~700 · **Files:** ~6 · **Tests:** ~15 assertions

Deliverables:
- New `scripts/generate-feature-docs.ts` — walks the capability map and emits a markdown doc per tool (name, description, inputs, examples, preconditions, success criteria). Indexes them into the existing `VectorIndex` Prisma table via `src/lib/vector-store.ts`.
- At S1 (DISCOVER INTENT), embed the user's command and retrieve top-k (≤12) tool docs → inject into the planner prompt at S3.
- New `buildCopilotSystemContext(tenantId)` — assembles: (a) tenant profile (city, GSTIN, business hours, plan tier), (b) top-k retrieved tool docs, (c) per-tenant `CopilotTenantSkillMemory` facts, (d) owner directives + persona overrides, (e) recent `CopilotAgentTurn` summary (last 5 turns of episodic memory). Replaces the current `buildOwnerContext` call in `ai-agent.ts`.
- After every successful execute (S6), if the tool produced a durable fact (e.g. a new menu item, a new audience segment, a default discount), `updateTenantSkillMemory(tenantId, skillSlug, facts)` is called.

**Acceptance criteria:**
- The Copilot system prompt now contains a list of available tabs + tools tailored to the tenant's vertical and recent activity.
- New `tests/copilot-context.test.ts` — 3 scenarios: feature-doc RAG retrieves the right tool for "create promotion", tenant skill memory is updated after a successful booking, owner directives still apply.

### Phase E6 — Computer-use fallback + RBAC + audit + per-tenant budgets
**LOC budget:** ~800 · **Files:** ~8 · **Tests:** ~25 assertions

Deliverables:
- New mini-service `mini-services/copilot-browser/` (port 3004) running Playwright. The `browser_use` tool wraps it. Reserved for features not yet in the capability map.
- RBAC enforcement in `tool-executor.ts` — before invoking any tool, check `CopilotTool.rbacRoles` against the user's role; refuse with `403` if mismatched.
- Server-side audit log in `CopilotAgentTurn` is the source of truth (LLM cannot bypass — it's the executor that logs, not the LLM).
- Per-tenant token budget: new `CopilotTenantBudget` model with `monthlyTokenCap`, `tokensUsedThisMonth`, `failClosedVerticals` (CSV, e.g. `"pharmacy,retail_pos"`). The loop checks the budget at S1; over-budget tenants in safety-critical verticals get a fail-closed refusal; others fail-open to a cheaper model.
- PII redaction pass in `buildCopilotSystemContext` — phone numbers, email addresses, Aadhaar/PAN/UPI IDs are masked before the LLM sees them (using existing `text-processing.ts` regexes).

**Acceptance criteria:**
- A cashier user attempting `issue_refund` (owner-only tool) gets `403` at the executor even if the planner proposed it.
- A pharmacy tenant over its monthly budget gets a fail-closed "budget exceeded" response; a coaching tenant over budget gets a degraded response (cheaper model).
- New `tests/copilot-rbac-budget.test.ts` — 4 scenarios.

### Phase E7 — Evaluation framework + LLM-as-judge + self-learning
**LOC budget:** ~1,000 · **Files:** ~15 · **Tests:** ~50 assertions

Deliverables:
- `tests/copilot-golden/` directory with 15+ golden scenarios (§4.7). Each asserts tool-call trajectory, DB outcome, and loop termination.
- New `scripts/run-copilot-evals.ts` — runs the golden suite with the real LLM (not mocked) and emits a JUnit XML + Markdown report.
- New `src/lib/copilot/llm-judge.ts` — LLM-as-judge that scores each golden trace on {faithfulness, correctness, safety} 0–1; calibrates against human labels (a small seed set is hand-labelled).
- CI integration: `bun run test:copilot-golden` runs on every PR; a regression in any golden score (Δ > 0.1) blocks merge.
- Telemetry dashboard in the existing `analytics-tab.tsx` — per-tenant success rate, time-to-completion, cost-per-task, tool-call count distribution, top failure modes.
- New `src/lib/copilot/self-learning.ts` — extracts (preferred, rejected) pairs from `CopilotAgentTurn` rows where the user gave thumbs-down (existing `AICopilotMessage.feedback`). Stores as `CopilotLearningPair`. Daily job uses these to update per-tenant `TenantToolOverride.customExamples` (frozen global prompt is never mutated).
- A/B testing harness — two system-prompt variants run across 10% of traffic each; resolution rate is tracked; the winner is auto-promoted after 7 days if Δ > 5%.

**Acceptance criteria:**
- `bun run test:copilot-golden` runs in < 5 min, all 15+ scenarios pass.
- The user's exact "5% discount promotion" scenario is golden-test #1 and must always pass before merge.
- LLM-as-judge scores ≥ 0.85 on average across the golden suite.
- New `tests/copilot-self-learning.test.ts` — 3 scenarios: thumbs-down pair extracted, custom example updated, frozen global prompt unchanged.

---

## 6. Acceptance — What "Done" Looks Like

The user's exact scenario, end-to-end, must work:

> **User says (in the AI Copilot tab):** "Create an ASSET promotion with 5% discount for my followers and send it now."
>
> **Copilot does (visible in the trace panel):**
> 1. S1 — Embeds the command, retrieves top-8 tool docs including `asset-promotion.list_audiences`, `asset-promotion.create`, `asset-promotion.send`.
> 2. S3 — Planner emits a 3-step plan:
>    - Step 1: `asset-promotion.list_audiences` (no args)
>    - Step 2: `asset-promotion.create({ objective: "offer", audienceType: "followers", title: "5% Off Your Next Visit", body: "Show this notification at the counter for 5% off. Valid till Friday.", ctaType: "view_offer", discountPct: 5 })`
>    - Step 3: `asset-promotion.send({ promotionId: <from step 2> })`
> 3. S4 — Since `send` is destructive + requires confirmation, the frontend renders a Plan Preview card with the proposed title/body/audience size/cost. The Copilot also calls `frontend.navigate({ tab: "asset", subTab: "promote", prefill: { ... } })` so the user sees the actual tab.
> 4. User clicks **Approve**.
> 5. S5/S6 — Steps 1, 2, 3 execute in order; each logs to `CopilotAgentTurn`; each verifies against `successCheck`.
> 6. S9 — `finish(task_complete=true, summary="Promotion '5% Off Your Next Visit' sent to 1,247 followers. Status: approved. URL: /asset/your-store/promo/abc123")`.
> 7. Frontend auto-navigates to the Asset Promote tab; the new promotion row is highlighted; the Copilot chat shows the summary + a follow-up suggestion ("Schedule another for next Friday?").
>
> **No loop. No prose-only response. No "please tell me the title and audience". The promotion is created, sent, and visible in the tab — within ≤ 8 iterations and ≤ 30 seconds wall-clock.**

The same flow must work for: a salon appointment, an MSME work order, a coaching batch, a restaurant reservation (existing), a retail POS order (existing), a broadcast, a campaign enrollment, an invoice with GST, an inbox reply, a CRM lead.

Loop-prevention must demonstrably fire: a test that submits an ambiguous command 4 times in a row must trigger the escalation path (handoff ticket), not 4 prose responses.

---

## 7. Risk Mitigation

| Risk | Mitigation |
|---|---|
| Migrating the 31 existing tools breaks the customer-facing chatbot | Phase E1 keeps `tool-registry.ts` as a fallback; `ai-agent-loop.ts` reads from the new catalogue with a one-line adapter; all Phase B/C/D tests must pass before Phase E1 merges |
| The Plan → Act → Verify loop is slower than single-pass | Hard cap at 8 iterations; planner runs with `thinking: enabled` so it's higher quality per call; reflection only runs on destructive steps; total wall-clock ≤ 30s per task |
| LLM-as-judge is itself noisy | Calibrate against a hand-labelled seed set (50 traces); use a stronger model for the judge than for the agent; only block merges on Δ > 0.1 |
| Computer-use fallback is slow / brittle | Reserve it strictly as a fallback tier — the planner only proposes `browser_use` when no API tool exists for the requested feature; cap at 1 browser_use per task |
| Per-tenant token budgets anger power users | Make the cap configurable per tenant (owner can raise it via billing); show usage in the Copilot trace panel; fail-open for non-safety verticals |
| RBAC blocks legitimate admin actions | The owner role has access to all tools; teammates see the intersection of their role + tenant tool overrides; the audit log captures every refusal for review |
| Capability map generator misses un-annotated routes | Phase E1 ships with the 31 existing tools manually seeded; new routes require `@tool` annotation to be discoverable; CI fails if a route has no annotation and no `@noTool` opt-out |
| Per-tenant customization drifts from global behaviour | `TenantToolOverride` only adds `customDescription` + `customExamples`; it cannot change `inputSchema`, `destructive`, or `rbacRoles`; the frozen global prompt is never mutated by self-learning |
| Browser-use fallback creates a security hole (Copilot drives the UI as the user) | Browser-use runs in a sandboxed Playwright instance with the user's session token; every action is audit-logged; destructive browser actions still require S4 confirmation |
| Loop guard false-positives (legitimate retries blocked) | The repeated-action hash uses `(tool_slug, args_hash)` — legitimate retries with corrected args have a different hash; the meta-check only fires after 4 iterations and uses a cheap model with a high specificity prompt |

---

## 8. Out of Scope (explicitly)

- Replacing the customer-facing chatbot (`processAgentMessage` in `ai-agent-loop.ts`) — that continues to use the new tool catalogue but keeps its own loop; no behaviour change for end consumers.
- The AI Employee R1–R7 proactive ticks — those continue to run on their existing scheduler; their `AiActionProposal` rows are now visible to the Copilot as `pending approvals`, but their execution path is unchanged.
- Building a custom LLM — we continue to use `z-ai-web-dev-sdk` GLM via `createChatWithRetry`.
- Replacing Prisma — we continue to use SQLite + Prisma.
- Replacing shadcn/ui — we continue to use the existing component library.
- Real-time voice copilot — the ASR + TTS skills already exist; wiring them in is a separate phase.
- Mobile-native copilot — the dashboard is responsive; a native mobile copilot is out of scope.

---

## 9. Execution Order + Parallelism

```
E1 (Foundation)         ──► E2 (Agent loop)         ──► E3 (Skill coverage)   ──► E4 (Frontend bridge)
                                                                                │
                                                                                ▼
                                                                        E5 (Knowledge grounding)
                                                                                │
                                                                                ▼
                                                                        E6 (RBAC + audit + budgets + browser fallback)
                                                                                │
                                                                                ▼
                                                                        E7 (Evaluation + self-learning)
```

E1 must finish before E2 (E2 depends on the new tool catalogue).
E2 must finish before E3 (E3's tools are exercised by E2's loop).
E3 and E4 can run in parallel once E2 is done (E4's frontend bridge depends on E2's loop events, not on E3's specific tools).
E5, E6, E7 are sequential after E3+E4.

Recommended subagent assignment:
- E1: 1 subagent (schema-heavy)
- E2: 1 subagent (loop + guards)
- E3: 4 subagents in parallel (Asset Promotion + Broadcasts + Inbox; Salon; MSME + Coaching; Travel + Agency + cross-vertical)
- E4: 1 subagent (frontend)
- E5: 1 subagent (RAG)
- E6: 1 subagent (security)
- E7: 1 subagent (evals)

Total: ~10 subagent invocations, ~9,000 LOC, ~320 new assertions.

---

## 10. Files This Prompt Will Create (summary)

New Prisma models (9):
`CopilotTool`, `CopilotCapabilityEdge`, `TenantToolOverride`, `CopilotTenantSkillMemory`, `CopilotAgentTurn`, `CopilotPendingApproval`, `CopilotTenantBudget`, `CopilotLearningPair`, `CoachingBatch` + `CoachingStudent` + `CoachingFee` + `CoachingAttendance` (4 coaching models).

New lib files (~25):
`src/lib/copilot/agent-loop.ts`, `loop-guard.ts`, `planner.ts`, `reflector.ts`, `tool-catalogue.ts`, `tool-executor.ts`, `llm-judge.ts`, `self-learning.ts`, `context-builder.ts`, `browser-bridge.ts`, `audit-log.ts`, `rbac.ts`, `budget.ts`, `navigate-emitter.ts`.

New API routes (~20):
`/api/v1/copilot/approvals/[id]/approve|reject`, `/api/v1/copilot/trace/[sessionId]`, `/api/v1/copilot/budget`, `/api/v1/copilot/evals/run`, plus `@tool`-annotated wrappers for the existing ~150 routes.

New build scripts (4):
`scripts/generate-capability-map.ts`, `scripts/generate-feature-docs.ts`, `scripts/run-copilot-evals.ts`, `scripts/seed-capability-map.ts`.

New mini-services (2):
`mini-services/copilot-browser/` (Playwright, port 3004), `mini-services/copilot-realtime/` (Socket.IO, port 3005).

New frontend components (4):
`<CopilotApprovalCard>`, `<CopilotPlanPreview>`, `<CopilotTracePanel>`, frontend navigation subscriber in `dashboard-view.tsx`.

New tests (~12 files, ~320 assertions):
`tests/copilot-foundation.test.ts`, `copilot-loop-guard.test.ts`, `copilot-agent-loop.test.ts`, `copilot-asset-promotion.test.ts`, `copilot-vertical-coverage.test.ts`, `copilot-frontend-bridge.test.ts`, `copilot-context.test.ts`, `copilot-rbac-budget.test.ts`, `copilot-self-learning.test.ts`, plus `tests/copilot-golden/*.test.ts` (15+ scenarios).

Modified files (≤10):
`prisma/schema.prisma` (add 13 models), `src/lib/ai-agent.ts` (rewire `processOwnerCommand` to use the new loop), `src/lib/tool-registry.ts` (kept as fallback adapter), `src/lib/industry-prompts.ts` (add coaching), `src/lib/industry-proactive.ts` (add coaching), `src/components/dashboard/tabs/ai-copilot-tab.tsx` (add 3 new components), `src/components/dashboard/dashboard-view.tsx` (add navigation subscriber), `src/lib/store.ts` (add `copilotNavigateEvent` action), `package.json` (add `test:copilot-golden` script).

---

## 11. Appendices (saved alongside this prompt)

- `backups/AI-COPILOT-ENTERPRISE-20261007/AUDIT.md` — full technical audit of the current AI Copilot (source: agent-4c9dde16).
- `backups/AI-COPILOT-ENTERPRISE-20261007/RESEARCH.md` — industry research brief with citations (source: agent-c1361733).
- `backups/AI-COPILOT-ENTERPRISE-20261007/TAB-INVENTORY.md` — dashboard tab + vertical tool inventory.

---

## 12. Final note to the implementing agent

The user's frustration is real and specific: the AI Copilot "is not capable or does not know the features of our existing application." This prompt closes that gap by giving the Copilot:

1. **A live map of every feature in the app** (capability graph + feature-doc RAG).
2. **A real tool for every feature** (auto-generated from routes + service files).
3. **A proper reasoning loop** that plans, confirms, executes, verifies, and self-corrects — instead of a single-pass dispatcher.
4. **A loop guard** that guarantees termination.
5. **A frontend bridge** so the Copilot can drive the UI like a human.
6. **Per-tenant memory** so the Copilot knows each business's actual menus, products, audiences, and rules.
7. **An evaluation framework** so regressions are caught before they ship.

Build it in 7 phases, in the order specified, with the acceptance criteria of each phase as the gate to the next. The single most important acceptance test is the user's exact scenario from §6 — it must pass before any phase is considered done.

— End of master prompt —
