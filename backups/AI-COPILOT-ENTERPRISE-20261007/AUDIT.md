# AI Copilot Backend Audit Report

**Source:** agent-4c9dde16-b41e-4a9a-85ad-c5969ecbb94d (parallel research, 2026-10-07)
**Scope:** Read-only audit of `/home/z/my-project` to assess upgrade readiness for an enterprise-grade AI Copilot. No files were modified.

---

## 1. AI Copilot Backend Orchestration

Files audited: `src/lib/ai-agent.ts` (1365 LOC), `src/lib/ai-agent-router.ts` (412 LOC), `src/lib/tool-registry.ts` (594 LOC), `src/lib/ai-employee-agent-loop.ts` (810 LOC), `src/lib/query-classifier.ts` (128 LOC).

### 1.1 How a user's command is routed today

Entry point: `processOwnerCommand(input)` in `ai-agent.ts`. Pipeline (lines 80-222):

1. **Load/create session** — `createSession()` or `getSession()` from `ai-copilot-service.ts`; tenant-bound `AICopilotSession` row.
2. **Persist user message** — `appendMessage(sessionId, tenantId, "user", command, { modality, imageUrl })`.
3. **Load conversation history** — `listMessages(tenantId, sessionId, 10)`, sliced to the last 8 turns.
4. **Classify intent** — `classifyOwnerIntent(tenantId, command, convHistory)` from `ai-agent-router.ts`.
5. **Early returns** — `directive_set` short-circuits to `handleDirectiveSet`; `needs_more_info` or `confidence < 0.5` returns a clarifying question.
6. **Build plan** — `buildPlan(classification)` produces a `PlanStep[]` (each step has `system: direct_db | internal_assistant | ai_employee | customer_agent`, plus `action` + `params`).
7. **Execute each step sequentially** — `executeStep()` dispatches to one of four bridges:
   - `direct_db` → `executeDirectDB` (6 helpers: `querySales`, `queryCustomers`, `queryInventory`, `queryTickets`, `queryAiEmployeeLogs`, `queryReports`)
   - `internal_assistant` → `executeInternalAssistant` (wraps `processRequest` from `internal-assistant-service.ts`)
   - `ai_employee` → `executeAiEmployee` (wraps `runAgentTick` from `ai-employee-agent-loop.ts`)
   - `customer_agent` → `executeCustomerAgent` (currently only `draft_outreach`)
8. **Directive enforcement check** — `checkDirectiveBlock` after each step that emitted a `customer_outreach` or `marketing_action`; prepends a `⚠️` warning.
9. **Response generation** — `generateResponse()` calls `createChatWithRetry` with `thinking: { type: "enabled" }`, an action-summary prompt, and the owner context.
10. **Persist assistant message** — `appendMessage(sessionId, tenantId, "assistant", fullResponse, { intent, plan, actionsTaken, reasoningTrace, followUpSuggestions })`.

**Intent classifier** (`classifyOwnerIntent` in `ai-agent-router.ts`):
- **Step 1** — `fastClassify()` is a regex pre-classifier that avoids the LLM call for ~10 common patterns. Returns one of 12 `OwnerIntent` values: `sales_query | customer_query | inventory_query | marketing_action | order_action | ticket_action | rule_action | ai_employee_action | customer_outreach | report_request | directive_set | needs_more_info`.
- **Step 2** — `detectMultiStep()` splits on ` + `, ` and `, ` और `, ` व `; if > 1 part, each sub-command is classified independently.
- **Step 3** — For non-fast-path commands, `classifySingleIntent()` calls `createChatWithRetry` (Z.AI GLM) with a 12-category system prompt, `temperature: 0`, `max_tokens: 800`, `thinking: { type: "disabled" }`. On parse failure it falls back to `needs_more_info`.

### 1.2 Tools registered in `tool-registry.ts` — exhaustive list

| # | Tool name | Industry scope | `mutates`? | Category |
|---|---|---|---|---|
| 1 | `search_knowledge_base` | `["*"]` | no | RAG / universal |
| 2 | `get_customer` | `["*"]` | no | Customer lookup |
| 3 | `get_business_hours` | `["*"]` | no | Business info |
| 4 | `analyze_image` | `["*"]` | no | Multimodal (Phase D) |
| 5 | `ocr_document` | `["*"]` | no | Multimodal (Phase D) |
| 6 | `identify_product` | `["*"]` | no | Multimodal (Phase D) |
| 7 | `extract_prices_from_flyer` | `["*"]` | no | Multimodal (Phase D) |
| 8 | `parse_bill_to_invoice` | `["*"]` | **yes** | Multimodal — creates draft `UniversalInvoice` |
| 9 | `search_products` | `["retail"]` | no | Retail/kirana catalog |
| 10 | `get_live_stock` | `["retail"]` | no | Retail live stock |
| 11 | `create_order` | `["retail"]` | **yes** | POS order + Razorpay payment link + push notif |
| 12 | `search_menu` | `["restaurant"]` | no | Restaurant menu |
| 13 | `get_todays_specials` | `["restaurant"]` | no | Restaurant specials |
| 14 | `create_reservation` | `["restaurant"]` | **yes** | Restaurant table booking |
| 15 | `search_drugs` | `["medical_store"]` | no | Pharmacy catalog |
| 16 | `search_electronics` | `["electronics"]` | no | Electronics catalog |
| 17 | `search_properties` | `["real_estate"]` | no | Real-estate listings |
| 18 | `match_properties_for_lead` | `["real_estate"]` | no | Real-estate AI match |
| 19 | `calculate_emi_estimate` | `["real_estate"]` | no | Real-estate EMI |
| 20 | `schedule_site_visit` | `["real_estate"]` | **yes** | Real-estate site visit |
| 21 | `send_brochure` | `["real_estate"]` | yes (sends) | Real-estate brochure |
| 22 | `check_unit_availability` | `["real_estate"]` | no | Real-estate availability |
| 23 | `get_project_details` | `["real_estate"]` | no | Real-estate project info |
| 24 | `get_rera_info` | `["real_estate"]` | no | Real-estate RERA lookup |
| 25 | `create_lead` | `["real_estate"]` | **yes** | Real-estate lead creation |
| 26 | `search_vehicles` | `["auto_service"]` | no | Auto service search |
| 27 | `get_vehicle_history` | `["auto_service"]` | no | Auto service history |
| 28 | `create_auto_booking` | `["auto_service"]` | yes | Auto service booking |
| 29 | `create_auto_estimate` | `["auto_service"]` | yes | Auto service estimate |
| 30 | `check_due_services` | `["auto_service"]` | no | Auto due services |
| 31 | `get_job_status` | `["auto_service"]` | no | Auto job status |

**Conspicuous gaps** (no registered tool wraps these even though the routes exist):
- `POST /api/v1/asset/promotion` (the user's specific failure case) — no `create_asset_promotion`, no `send_promotion`, no `get_audiences`, no `audience_estimate`, no `topup_wallet`.
- `POST /api/v1/broadcasts/v2/*` (WhatsApp broadcasts) — only the deprecated `/broadcasts/*` routes exist; no tool.
- `POST /api/v1/campaigns/*` (campaign sequences + enrollments).
- `POST /api/v1/invoices/*` (manual invoice creation).
- `POST /api/v1/inbox/conversations/[id]/reply` (agent reply).
- `POST /api/v1/salon/appointments`, `POST /api/v1/kirana/checkout`, `POST /api/v1/msme/*`, `POST /api/v1/coaching/*`, `POST /api/v1/travel/bookings`, `POST /api/v1/medical/refills`, `POST /api/v1/pharmacy/*`.
- No `navigate_to_tab` tool — there's no mechanism to tell the frontend to switch dashboard tabs from a tool result.
- No `update_owner_directive` / `update_persona` tool.

### 1.3 Agent-loop pattern

**Important architectural finding:** There are *two* distinct agent loops and the AI Copilot uses the *simpler* one:

- **`ai-agent.ts` → `processOwnerCommand` (the AI Copilot loop)** — single-pass pipeline. It classifies once, builds a fixed plan, executes each step **in a `for...of` loop with no re-plan / no re-classification**, generates one final LLM response, returns. **There is no multi-round tool-calling, no LLM-driven replanning, no max-iteration counter.** No retry on `needs_more_info` — it just emits the clarifying question and ends.

- **`ai-agent-loop.ts` → `processAgentMessage` (the customer-facing chatbot loop)** — this is the *proper* OpenAI-style tool-calling loop with `MAX_TOOL_ROUNDS = 10`, `CONVERSATION_MEMORY = 12`, native `tools:` array passed to `createChatWithRetry`, `tool_choice: "auto"`, and a `for (let round = 0; round < MAX_TOOL_ROUNDS; round++)` loop. Mutating tools require confirmation. **The AI Copilot does not use this loop at all.**

- **`ai-employee-agent-loop.ts`** — different again. Six role-specific tick functions plus `tickPersonalAssistant` (R7). Each tick runs a fixed list of tasks, creates `AiActionProposal` rows, and logs to `AiActionLog`. **No LLM tool-calling loop here either.**

### 1.4 Where the "loop" problem comes from

Four concrete infinite-loop / stuck-repetition risks:

1. **The `marketing_action` intent is a no-op for asset promotions.** In `ai-agent.ts` `buildStepsForIntent` (line 316-323), `marketing_action` produces one step: `internal_assistant.create_promotion` with `params: { type, theme, targetSegment }`. Then `executeInternalAssistant` translates that to a synthetic command (line 940) `"Create a broadcast for Diwali targeting all buyers"` and calls `processRequest`. But the `intentMap` (line 909) maps `create_promotion` → `"answer"` (i.e. let the internal-assistant LLM respond with prose, no DB write). **So the AI Copilot literally *cannot* create an Asset Promotion — it just generates a paragraph asking for more details.** This is the "loop" the user is hitting.

2. **`needs_more_info` repeats if the LLM router keeps returning low confidence.** No conversation memory of the previous clarifying question is used to bias the next classification.

3. **`processOwnerCommand` has no max-iteration / timeout / "give up" path.** The *conversational* loop across calls is unbounded — there's no "if I've asked 3 clarifying questions for the same goal, hand off to a human" guardrail.

4. **`detectMultiStep` over-splits.** It splits on every ` and `, ` + `, ` और `, ` व ` — so "create a promotion for Diwali and send it to all customers" gets split into two sub-intents, each routed separately, and the second `send` half has no promotion to send.

No explicit infinite-loop protection exists in the code I read.

---

## 2. AI Copilot API Routes

### 2.1 `/api/v1/ai-copilot/*` (8 endpoints across 9 files)

| Method | Path | Body / Params | What it does |
|---|---|---|---|
| POST | `/api/v1/ai-copilot` | `{command, imageUrl?, sessionId?, modality?}` | Main entry — calls `processOwnerCommand`. `maxDuration = 60`. |
| POST | `/api/v1/ai-copilot/multimodal` | multipart `{image, command, sessionId}` | Validates file → `saveUploadedImage` → calls `processOwnerCommand` with `imageUrl`. `maxDuration = 120`. |
| GET | `/api/v1/ai-copilot/suggestions` | — | Returns `getSuggestedCommands(tenantId)`. |
| GET/POST | `/api/v1/ai-copilot/sessions` | POST `{title?}` | Lists the user's sessions; POST creates a new session. |
| GET/DELETE | `/api/v1/ai-copilot/sessions/[id]` | — | GET returns session + up to 200 messages; DELETE deletes session + messages. |
| POST | `/api/v1/ai-copilot/feedback` | `{messageId, feedback: "up"|"down", note?}` | Records thumbs up/down. |
| GET/POST | `/api/v1/ai-copilot/directives` | POST `{directive, category, isHardLimit?, rule?}` | Lists/creates owner directives. |
| PATCH/DELETE | `/api/v1/ai-copilot/directives/[id]` | PATCH `{isActive}` | Toggle active/inactive. |
| GET/POST/PATCH/DELETE | `/api/v1/ai-copilot/persona` | POST `{overrideText, category}`, PATCH/DELETE via `?id=…` | Persona-override management. |

### 2.2 `/api/v1/ai-employee/*` (4 endpoints — all under `proactive/`)

| Method | Path | Auth | What it does |
|---|---|---|---|
| GET | `/api/v1/ai-employee/proactive` | tenant JWT | Lists pending proactive `AiActionProposal` rows. |
| GET | `/api/v1/ai-employee/proactive/[id]` | tenant JWT | Fetches one proactive action detail. |
| POST | `/api/v1/ai-employee/proactive/[id]/approve` | **owner-only (403 for teammates)** | `approveProactiveAction()` — executes the proposal: creates `AssetPromotion` + debits wallet OR sends WhatsApp. |
| POST | `/api/v1/ai-employee/proactive/[id]/reject` | **owner-only** | Body `{reason}`. Marks proposal rejected. |

---

## 3. Asset Promotion — the user's specific failure case

### 3.1 Inputs required to create an Asset Promotion

Frontend wizard (`src/components/dashboard/tabs/asset-promote-view.tsx`) is a **5-step dialog** (Phase 3). POST `/api/v1/asset/promotion` body schema:

Required / highly-recommended:
- `title` (1-50 chars, required)
- `body` (1-150 chars, required)
- `ctaType`: `visit_storefront | order_whatsapp | call_now | view_offer` (default `visit_storefront`)
- `audienceType`: `followers | past_inquirers | combined | targeted | lookalike | ab_test` (required)
- `objective`: `footfall | offer | listing_spotlight | event` (default `footfall`) — locked at launch
- For `targeted`: `audienceCriteria` `{city?, categories? (≤20), recencyDays? (1-365), excludeFollowers?, excludeInquirers?, excludeRecentClicks?}`
- For `lookalike`: `lookalikeId`
- For `ab_test`: `abTestVariants[]` (must sum to 100)
- For paid audiences (`targeted | lookalike | ab_test`): `imageUrl` is required by `autoScanPromotion` (Phase 3 rule).
- Optional: `scheduledAt` (ISO datetime), `templateKey`, `isRecurring + recurrenceRule`, `personalizationFields`.

Prerequisites enforced server-side:
1. `ctx.tenant.id` is not in `isTenantSuspended` list.
2. `AssetStorefront.isPublished === true` (else 422 "Publish your ASSET storefront first").
3. Audience size > 0 (else 422).
4. For paid audiences: wallet balance ≥ `calculatePromoCost(audienceSize).totalPaise` (else 422 with top-up amount).
5. For free audiences: `getMonthlySendUsage(tenant) + audienceSize ≤ getPlanConfig(tenant.planTier).assetPromoSendLimit` (else 422).
6. `autoScanPromotion({title, body, ctaUrl, ctaType, imageUrl, audienceType})` must pass (else 422).
7. Status computation: trusted tenants OR audienceSize < 10000 → `status:"approved"` (auto-approve, send now); else `status:"pending_review"`.

Related routes the wizard calls:
- `GET /api/v1/asset/promotion/audiences` — followers / past_inquirers / combined sizes + monthly send limit/used/remaining.
- `POST /api/v1/asset/promotion/audience-estimate` — live cost+reach estimate for `targeted` audiences.
- `GET /api/v1/asset/promotion/templates` — 6 prebuilt templates.
- `GET /api/v1/asset/promotion/wallet` — wallet balance + 20 recent transactions.
- `POST /api/v1/asset/promotion/wallet/topup` + `POST /api/v1/asset/promotion/wallet/topup/verify` — Razorpay prepaid top-up.
- `POST /api/v1/asset/promotion/[id]/send` — manually send a draft/scheduled promo.
- `POST /api/v1/asset/promotion/[id]/cancel`.
- `GET /api/v1/asset/promotion/[id]` (detail), `GET /api/v1/asset/promotion` (list), `GET /api/v1/asset/promotion/[id]/analytics`, `GET /api/v1/asset/promotion/[id]/report`, `POST /api/v1/asset/promotion/[id]/ab-test-winner`, `POST /api/v1/asset/promotion/cross-channel`, `POST /api/v1/asset/promotion/lookalike`, `POST /api/v1/asset/promotion/click-track`.

### 3.2 The "happy path" a human walks to create a 5%-discount offer promotion

1. Open the dashboard → click the **ASSET** tab → click the **Promote** sub-tab → component `AssetPromoteView` mounts. It pulls `GET /audiences`, `GET /asset/promotion?limit=20`, `GET /wallet` in parallel.
2. Click **"Create promotion"** → opens the `CreatePromotionDialog` (5-step wizard).
3. **Step 1 — Objective** — choose `offer` (matches "discount / coupon").
4. **Step 2 — Audience** — choose one of `followers / past_inquirers / combined / targeted`. For free promo, pick `followers` (or `combined`). For targeted (paid), enter `city`, `categories`, `recencyDays`, and the three exclude checkboxes; the dialog fires `POST /audience-estimate` (debounced 500ms).
5. **Step 3 — Creative** — enter `title` (≤50 chars), `body` (≤150 chars), upload `imageUrl` (required for paid, optional for free), pick `ctaType` (`view_offer` for a discount).
6. **Step 4 — Schedule** — pick `now` or `later` (datetime picker).
7. **Step 5 — Review + Pay** — click "Send now" or "Save as draft". `handleCreate(sendNow=true)` POSTs to `/api/v1/asset/promotion` with the assembled payload. On success, the server may auto-send (if `status="approved"` and `isScheduledNow`). For paid promos, the wallet is debited atomically.
8. The new promotion appears in the list. If `status="draft"` or `"approved"`, the row has a **Send** button → `POST /asset/promotion/[id]/send`. If something went wrong, **Cancel** button → `POST /asset/promotion/[id]/cancel`.

### 3.3 What the AI Copilot can do today on its own

**Almost nothing on this happy path.** Concretely:

- The AI Copilot's `marketing_action` intent maps to `executeInternalAssistant → create_promotion → intentMap["create_promotion"] = "answer"` (line 909 of `ai-agent.ts`). The synthetic command becomes `"Create a broadcast for Diwali targeting all buyers"` and the internal assistant returns an LLM-generated text answer. **No `AssetPromotion` row is ever created.**
- There is **no tool** registered in `tool-registry.ts` that calls `POST /api/v1/asset/promotion` (or any of the supporting routes — `audiences`, `audience-estimate`, `wallet`, `templates`, `[id]/send`).
- The only path that actually creates an `AssetPromotion` programmatically is **Phase C's `approveProactiveAction`** in `ai-employee-proactive-service.ts` (line 142 `executeAssetPromo(tenantId, proposal)`). This is fired by an AI Employee detector which creates an `AiActionProposal` with `proactiveActionType` + `draftedPromoJson`. The owner must then POST to `/api/v1/ai-employee/proactive/[id]/approve`. So the AI can only create a promo *as a proactive suggestion the owner approves*, not in response to "create me a 5%-discount offer promotion now".
- The AI Copilot **cannot navigate the frontend to the Asset Promote tab** — there is no `navigate_to_tab` tool, no event emitted to the frontend dashboard, no shared store update from a tool result. The frontend tab switch lives entirely in `src/lib/store.ts` (Zustand `dashboardTab`) and is set by user click handlers in `dashboard-view.tsx` only.

So the answer to "Which steps can the AI Copilot do on its own?" is: **none of the 8 happy-path steps.** It can produce a text description of a promotion; it cannot create, send, schedule, estimate, top-up, or navigate to the promotion tab.

---

## 4. Industry / vertical coverage

From `src/lib/industry-prompts.ts` (10 prompt blocks in `INDUSTRY_PROMPTS`):
`restaurant`, `medical_store`, `msme`, `other`, `real_estate`, `electronics`, `salon`, `retail`, `auto_service`, `travel`, `agency`. (11 keys; the `other` block is a fallback.) Plus `BASE_SECURITY_RULES` applied to all.

From `src/lib/industry-proactive.ts` (9 typed `IndustryProactiveConfig` blocks): `restaurant`, `medical_store`, `electronics`, `salon`, `real_estate`, `auto_service`, `travel`, `retail`, `agency`. Each declares `dailyActions`, `weeklyActions`, `broadcastTemplates`, `recommendationPatterns`. Runtime entry is `runIndustryDailyActions(tenantId, businessType?)`.

Cross-reference with the tool registry:

| Vertical | Industry prompt | Industry-proactive config | Dedicated tools in `tool-registry.ts`? |
|---|---|---|---|
| Restaurant | ✓ | ✓ | ✓ `search_menu`, `get_todays_specials`, `create_reservation` |
| Medical store | ✓ | ✓ | ✓ `search_drugs` only — no `verify_prescription`, `create_refill`, `record_sale` |
| MSME | ✓ | ✗ (uses generic) | ✗ no MSME-specific tools (40+ MSME API routes under `/msme/*` are uncovered) |
| Real estate | ✓ | ✓ | ✓ 9 tools: `search_properties`, `match_properties_for_lead`, `calculate_emi_estimate`, `schedule_site_visit`, `send_brochure`, `check_unit_availability`, `get_project_details`, `get_rera_info`, `create_lead` |
| Electronics | ✓ | ✓ | ✓ `search_electronics` + universal multimodal tools (warranty OCR, identify product) |
| Salon | ✓ | ✓ | ✗ **No salon-specific tools** — `POST /api/v1/salon/appointments`, `availability`, `waitlist`, etc. are all unwrapped. |
| Retail/Kirana | ✓ | ✓ | ✓ `search_products`, `get_live_stock`, `create_order` |
| Auto service | ✓ | ✓ | ✓ 6 tools: `search_vehicles`, `get_vehicle_history`, `create_auto_booking`, `create_auto_estimate`, `check_due_services`, `get_job_status` |
| Travel | ✓ | ✓ | ✗ no travel-specific tools (`/api/v1/travel/bookings`, `/itineraries`, `/customers` are unwrapped) |
| Agency | ✓ | ✓ | ✗ no agency-specific tools |
| Coaching | ✗ **No `coaching` block in industry-prompts.ts**; ✗ no industry-proactive config | ✗ no tools (`/api/v1/coaching/*` exists: `batches`, `students`, `fees`, `dashboard`). This vertical has API routes and a tab but no AI prompt AND no tools — the AI Copilot will fall through to the `other` prompt. |

**Mismatch summary:** The system claims 10 verticals. `industry-prompts.ts` actually covers 10 distinct verticals. `industry-proactive.ts` covers 9 (no `msme`/`coaching`/`other`). `tool-registry.ts` has *dedicated* tools for only 6 verticals: restaurant, medical_store, electronics, real_estate, retail, auto_service. Salon, travel, agency, msme, coaching have *no registered tools*.

---

## 5. Frontend tab inventory

57 files under `src/components/dashboard/tabs/`. Key tabs:

| File | User-facing feature |
|---|---|
| `overview-tab.tsx` | Home/overview dashboard — KPI cards, recent conversations, alerts |
| `ai-copilot-tab.tsx` | The AI Copilot chat tab (Phase A) — inserted as the first tab |
| `ai-agent-tab.tsx` | AI Agent config tab — agent persona, activation mode, response delay, cooldown, engagement rules |
| `ai-center-tab.tsx` | AI center — central hub for AI features / model status |
| `ai-employee-tab.tsx` | AI Employee roster — 7 roles (R1-R7) with autonomy tiers, monthly fees, activation toggles |
| `approvals-tab.tsx` | Approval queue — `AiActionProposal` rows pending owner approve/reject |
| `asset-tab.tsx` | ASSET storefront root — manages storefront + listings + promote sub-tabs |
| `asset-promote-view.tsx` | ASSET Promote sub-tab — 5-step promotion wizard (the user's failure case) |
| `marketing-tab.tsx` | Marketing campaign templates + content drafts |
| `campaigns-tab.tsx` | Multi-step WhatsApp campaign sequences + enrollments |
| `broadcasts-tab.tsx` | WhatsApp broadcast list + recipient lists + templates |
| `channels-tab.tsx` | Channel connection manager (WhatsApp, Instagram, Website widget) |
| `conversations-tab.tsx` | Conversation log — paginated list of conversations across channels |
| `inbox-tab.tsx` | Unified inbox — two-pane list/detail with SSE live updates |
| `tickets-tab.tsx` | Helpdesk tickets — two sub-tabs (list + detail with TicketEvent timeline) |
| `automation-tab.tsx` | Automation rules engine — rules list, executions, editor |
| `crm-tab.tsx` | CRM — leads, properties, bookings, follow-ups (real-estate-heavy) |
| `knowledge-base-tab.tsx` | Knowledge base manager — upload + index documents, Q&A pairs |
| `restaurant-tab.tsx` | Restaurant ERP — menu, reservations, KDS, aggregator reconciliation |
| `salon-tab.tsx` | Salon ERP — stylists, appointments, packages, memberships, walk-in queue |
| `medical-tab.tsx` | Medical/clinic dashboard — prescriptions, refills, ABHA, cold chain |
| `electronics-tab.tsx` | Electronics ERP — sales, warranty, EMI, AMC, brand service requests |
| `retail-tab.tsx` | Retail/Kirana dashboard — POS, products, suppliers, expenses |
| `msme-tab.tsx` | MSME ERP — products, jobs, work orders, projects, TDS, Mudra, Udyam |
| `auto-tab.tsx` | Auto service ERP — vehicles, job cards, bookings, technicians, parts |
| `coaching-tab.tsx` | Coaching institute — batches, students, fees, dashboard |
| `travel-tab.tsx` | Travel agency — itineraries, bookings, customers |
| `agency-tab.tsx` | Agency / reseller — multi-client management |
| `real-estate-*` (8 files) | Real-estate sub-tabs: dashboard, projects, bookings, brokers, visits, rera, emi, leases, postsales, reports, ai |

---

## 6. Knowledge / context given to the LLM

### 6.1 RAG (`src/lib/retrieval.ts` + `src/lib/vector-store.ts`)

`retrieveContext(tenantId, chatbotId, query, k, threshold)` is the main RAG entry. Architecture:
- **Hybrid retrieval** — BM25 (sparse, from `text-processing.ts`) + real dense embeddings (`all-MiniLM-L6-v2` via `@xenova/transformers`) fused with **Reciprocal Rank Fusion (RRF)**.
- **Two-stage rerank** — `rerank()` from `reranker.ts` (cross-encoder `bge-reranker-base` with LLM-as-judge fallback).
- **Persistent vector store** — `VectorIndex` SQLite table + in-memory LRU cache keyed by `chunkId`, with per-tenant+chatbot reverse index.
- **Semantic cache** — `semantic-cache.ts`.
- **Tenant isolation** — every query scoped to one tenant's chunks.

### 6.2 Memory (`src/lib/mag.ts`, `UserMemory`, `ConversationSummary`)

- `UserMemory` — per-customer PII-free memory entries.
- `ConversationSummary` — rolling summary of long conversations.
- `magMemory` (passed to `buildFullSystemPrompt` as `options.magMemory`).
- `ConversationHistory.slice(-8)` is passed to the router LLM call.

### 6.3 Owner context (`buildOwnerContext` in `ai-copilot-service.ts`)

`ownerContext = await buildOwnerContext(tenantId)`. The system prompt template inserts `# Owner directives + persona (MUST follow)\n${ownerContext}` when present. Owner context = active `OwnerDirective` rows + active `AIPersonaOverride` rows.

### 6.4 Rich responses (`src/lib/rich-response.ts`)

Channel-agnostic envelope: `RichResponse { text, rich?: RichBlock[], suggestions?, cta?, meta? }`. Block types: `carousel`, `product_card`, `image`, `buttons`, `list`, `offer`. The AI Copilot does NOT use this — only the customer-facing chatbot does. The AI Copilot emits plain text only.

### 6.5 Self-learning (`src/lib/self-learning-service.ts`)

`runSelfLearningPass(tenantId)` runs weekly (Monday 2 AM): extracts `{question, answer, confidence, reasoning}` triples from resolved conversations, creates `SelfLearningProposal` rows for owner review.

### 6.6 What the LLM does NOT see today

- No tab/feature inventory (the AI doesn't know what dashboard tabs exist or what each does).
- No "available tools" list (the Copilot loop doesn't use `getToolsForIndustry` — only the customer-facing chatbot does).
- No recent `AiActionLog` entries.
- No tenant profile fields (city, GSTIN, drug license, FSSAI, RERA number, customSector) — the Copilot response generator only inserts `businessName` and `businessType`.
- No `AssetPromotionWallet` balance, no `AssetStorefront` published status, no current plan tier — none of the inputs needed to plan a promotion are visible to the LLM when it tries to fulfill "create a 5% offer promotion".

---

## 7. Prisma schema models — counts per prefix + AI-related models

Source: `prisma/schema.prisma` (10,765 lines, 251+ models).

### 7.1 Counts per requested prefix

| Prefix | Count | Notes |
|---|---|---|
| `Auto*` | **11** | `AutoVehicle`, `AutoJobCard`, `AutoServiceRecord`, `AutoServicePackage`, `AutoServiceBooking`, `AutoTechnician`, `AutoSparePart`, `AutoServiceReminder`, `AutoServiceEstimate`, `AutoBay`, `AutoLoyaltyCard` |
| `Msme*` | **41** | `MsmeProduct`, `MsmeWorkOrder`, `MsmeProject`, `MsmeServiceRequest`, `MsmeEcomOrder`, `MsmeCashFlowForecast`, ... |
| `Crm*` | **43** | `CrmLead`, `CrmProperty`, `CrmBooking`, `CrmProject`, `CrmLease`, `CrmHandover`, ... |
| `Asset*` | **19** | `AssetStorefront`, `AssetListing`, `AssetInquiry`, `AssetConsumer`, `AssetPromotion`, `AssetPromotionWallet`, `AssetConsumerAiSession`, ... |
| `Rest*` | **20** | `RestMenuItem`, `RestReservation`, `RestOrder`, `RestKdsTicket`, `RestInventory`, ... |
| `Salon*` | **30** | `SalonService`, `SalonStylist`, `SalonAppointment`, `SalonMembership`, `SalonWaitlist`, ... |
| `Med*` | **21** | `MedDrug`, `MedPrescription`, `MedRefill`, `MedBatch`, `MedChronicPatient`, ... |
| `Clinic*` | **11** | `ClinicDoctor`, `ClinicSchedule`, `ClinicAppointment`, `ClinicWaitlist`, ... |
| `Elec*` | **43** | `ElecProduct`, `ElecSale`, `ElecWarrantyCard`, `ElecServiceRequest`, `ElecAmcContract`, ... |
| `Travel*` | **3** | `TravelCustomer`, `TravelItinerary`, `TravelBooking` |
| `Coaching*` | **0** | **No `Coaching*`-prefixed models exist.** Coaching data is stored in shared `Customer`/`UniversalInvoice` models with a `businessType === "coaching"` filter implied. |

### 7.2 AI-related models (named list)

| Model | Purpose |
|---|---|
| `AICopilotSession` | One chat session per user — `tenantId`, `userId`, `title?`, `isActive`, `lastMessageAt`. |
| `AICopilotMessage` | One message — `sessionId`, `role` (user/assistant/system), `content`, `modality`, `intent?`, `plan` (JSON), `actionsTaken` (JSON), `reasoningTrace`, `feedback`, `followUpSuggestions`, `imageUrl?`, `imageAnalysisJson?`. |
| `OwnerDirective` | Owner-set hard/soft rules — `directive`, `category`, `ruleJson?`, `isHardLimit`, `isActive`. |
| `AIPersonaOverride` | Tone/language/formality/formatting persona overrides. |
| `AssetConsumerAiSession` | Per-consumer AI chat session (Phase B). |
| `AssetConsumerAiMessage` | One consumer-AI message. |
| `AssetConsumerAiToolCall` | Audit log of one tool invocation by the consumer AI. |
| `AIAgentConfig` | Per-tenant customer-facing AI agent config — `agentName`, `agentRole`, `activationMode`, `responseDelaySec`, `cooldownSec`, `engagementRules`, `isActive`. 1:1 with `Tenant`. |
| `AIAgentState` | Per-conversation lifecycle state — `state` (`watching | about_to_answer | composing | paused`), `pausedAt`, `pausedBy`, `pausedReason`, `resumeAt`. 1:1 with `Conversation`. |
| `AiActionProposal` | AI Employee proposal — `roleId?`, `proposalType`, `title`, `description`, `actionData`, `status` (`pending | approved | rejected | executed | expired`), `autonomyTier` (0/1/2), `behaviorMode`, `priority`, `reasoningTrace`. Phase C extensions: `proactiveActionType`, `targetConsumerIds`, `draftedPromoJson`, `draftedMessageText`, `estimatedCostPaise`, `estimatedReach`, `estimatedConversionPct`, `ownerApprovedAt`, `ownerRejectedAt`, `rejectionReason`, `executionResultJson`. |
| `AiActionLog` | Execution audit trail — `roleId?`, `proposalId?`, `actionType`, `behaviorMode`, `authorityTier`, `reasoningTrace`, `result`, `duration`. |
| `AiEmployeeRoleConfig` | Per-tenant activation + autonomy config for each role R1-R7. |
| `SelfLearningProposal` | Pending Q&A pair extracted from a resolved conversation. |
| `InsightReport` | AI-generated daily/weekly/monthly summaries. |
| `OwnerCommand` | Legacy NL command log (pre-Copilot). |
| `AgentAction` | Generic agent-action record (used by the customer-facing AI agent). |
| `ScheduledJob` | Cron job registry. |
| `VectorIndex` | Persistent vector-store table backing `vector-store.ts`. |
| `InternalAssistantSession` | Per-user internal-assistant chat history. |

**Note on `AiEmployeeProactiveAction`:** This exact model name does **not** exist in the schema. The functionality is provided by `AiActionProposal` with the Phase C extension fields. The proactive-action API routes all read/write `AiActionProposal` rows filtered by `proactiveActionType: { not: null }`.

---

## 8. Existing tests that constrain the AI Copilot

### 8.1 `tests/phase-a-unified-orchestrator.test.ts` (693 LOC, 132 assertions, 20 scenarios)

End-to-end test of the AI Copilot orchestrator. Scenarios:
1. Seed retail tenant + 5 customers + 3 invoices + 3 inventory items.
2. Fast-regex intent classification (12 patterns including `directive_set` time-restriction `noWhatsAppAfter`).
3. Hinglish + Hindi intent classification (`aaj ki sales dikhao`, `आज की सेल्स दिखाओ`).
4. Session + message management.
5. Owner directives — create, list, toggle, enforce.
6. Persona overrides — create, list, toggle, delete.
7. `getSuggestedCommands` adapts to business type.
8. `sales_query` end-to-end.
9. `customer_query` (top by LTV).
10. `customer_query` (no purchase in 30 days).
11. `inventory_query` (low stock).
12. `directive_set` (creates directive row mentioning "competitors").
13. `ai_employee_action` (run R3 now).
14. `report_request` (weekly).
15. `multiStep` (sales + customers in one command).
16. `needs_more_info` (ambiguous "handle the AC thing").
17. Multi-turn conversation continuity.
18. Directive enforcement blocks marketing at restricted time.
19. Customer outreach draft.
20. Cleanup.

### 8.2 `tests/phase-b-asset-consumer-ai.test.ts` (560 LOC, 85 assertions, 31 steps)

Tests the consumer-side AI in the ASSET app.

### 8.3 `tests/phase-c-proactive-ai.test.ts` (358 LOC, 46 assertions, 16 steps)

Tests Phase C proactive AI via ASSET push.

### 8.4 `tests/phase-d-multimodal.test.ts` (407 LOC, 32 assertions, 16 steps)

Tests Phase D image + document understanding.

**Net effect on upgrades:** Any change to `processOwnerCommand`, the `marketing_action`/`order_action`/`ticket_action`/`rule_action` intentMap, the `internal_assistant` bridge, the AI Employee tick functions, the proactive handlers, or the multimodal tool signatures will trip these tests. Phase A's Step 7-14 effectively pins the *single-pass* orchestrator behaviour — there is no test asserting that the Copilot can create a real `AssetPromotion`, so adding that capability will be additive (no regression risk). Phase C test Step 9 *does* assert that `approveProactiveAction` creates a real `AssetPromotion` — that test will continue to pass provided `executeAssetPromo` keeps its current contract.

---

## 9. Worklog + Vision

### 9.1 `PROJECT_VISION.md` (99 LOC)

**Mission:** "Connect India's local businesses with customers in their nearby vicinity — through AI." Ten verticals: restaurant, medical store, retail/kirana, electronics, salon, coaching, real estate, auto service, travel, agency. Four channels: ASSET app, WhatsApp, Instagram, personal website widget. The chatbot is "the front door" — RAG-grounded, never hallucinates stock/price, routes to human escalation. Each business gets 7 AI Employees (R1 Receptionist → R7 Personal Assistant) working 24/7 with 3-tier autonomy (auto / notify / approve). Success metric: "a customer on ASSET/WhatsApp/Instagram places an order, the AI chatbot accepts it, the inventory decrements, the business owner sees it on their phone, and the customer gets a confirmation + UPI link."

Explicit non-goals: not a payment gateway, not an ERP (yet), not a POS replacement, not a chatbot builder.

### 9.2 `worklog.md` — Key milestones

- **Phase A — Unified Agent Orchestrator** — Built the AI Copilot: `ai-agent-router.ts` (12-intent classifier), `ai-copilot-service.ts`, `ai-agent.ts` (orchestrator + 6 direct_db helpers + 3 bridges), `ai-copilot-tab.tsx`, 8 API routes, 132 assertions.
- **Phase B — ASSET Consumer AI** — Consumer-side AI on the ASSET mobile app. 3 Prisma models, `asset-consumer-ai.ts` orchestrator, 10 consumer tools, 6 API routes, 85 assertions.
- **Phase C — Proactive AI via ASSET push** — 3 detectors, 4 handlers, proactive service, 4 API routes, 46 assertions.
- **Phase D — Multi-modal input** — 5 multimodal tools, 3 multipart API routes, image upload UI, 32 assertions.
- **Total 4-Phase AI Agent Build: ~7,800 LOC, 295 new test assertions.**
- **AI-AGENT-GAP-AUDIT-20261007** — Found 7 coding gaps across Phases A-D. All fixed.
- **AI-AGENT-END-TO-END-FEATURES-20261007** — Closed all 10 gaps.
- **SESSION-ID-MISMATCH-FIX-20261007** — Root cause of the user's "Internal assistant failed: Session not found" error when AI Copilot tried to create an ASSET promotion. Fix: pass `undefined` so a new `InternalAssistantSession` is auto-created. All 297 tests pass.
- **AUTO-ERP-PHASE1 / PHASE2-3-20261007** — Built Auto Service ERP: 11 `Auto*` Prisma models, 1100+ LOC lib, 51 API routes, 7 dashboard sub-tabs, 6 AI tools, 168 + 49 assertions.

**State as of latest worklog entry:** The 4-phase AI Agent build (A/B/C/D) is "complete" per the worklog. Auto Service ERP Phases 1-3 are complete. The worklog explicitly notes that `marketing_action → create_promotion` falls through to the internal-assistant `answer` intent (which only generates prose, doesn't write to the DB) — this is the underlying cause of the user's "loop" experience and was not closed by Phase A-D work; the `SESSION-ID-MISMATCH-FIX-20261007` task only stopped the crash, not the functional gap.

---

## Appendix — Findings relevant to the enterprise-grade upgrade request

The user wants the Copilot to "act as a human across sections, navigate to specific tabs, and create promotions/objects as requested, without getting stuck in loops." Based on this audit, the concrete gaps to close are:

1. **No `create_asset_promotion` / `send_asset_promotion` / `estimate_audience` / `topup_wallet` tools in `tool-registry.ts`.** This is the single biggest gap — the AI Copilot literally cannot write to `AssetPromotion`.
2. **No `navigate_to_tab` tool.** There is no mechanism to switch the frontend Zustand `dashboardTab` from a tool result.
3. **The AI Copilot loop (`processOwnerCommand`) is single-pass** — it does not use the OpenAI-style tool-calling loop that `processAgentMessage` already implements with `MAX_TOOL_ROUNDS = 10`.
4. **No conversational-loop circuit breaker.** Adding a "if I've returned `needs_more_info` 3 times in a row for the same session, escalate to a human / show all available tools / offer to navigate to the tab" guardrail would address the loop directly.
5. **No tool wraps `/api/v1/broadcasts/v2/*`, `/api/v1/campaigns/*`, `/api/v1/invoices/*`, `/api/v1/salon/appointments`, `/api/v1/coaching/*`, `/api/v1/travel/*`, `/api/v1/medical/*`, `/api/v1/msme/*`, `/api/v1/inbox/conversations/[id]/reply`.**
6. **The `marketing_action` intent in `buildStepsForIntent` routes to `internal_assistant.create_promotion`, which maps to the `"answer"` intent** — i.e. it asks the LLM to generate prose, not to call a tool.
7. **Salon, travel, agency, MSME, coaching verticals have no dedicated tools** — the Copilot will give generic answers for these verticals even though API routes exist.
8. **Coaching has no Prisma models and no industry prompt** — it has API routes and a tab only.

No files were modified during this audit.
