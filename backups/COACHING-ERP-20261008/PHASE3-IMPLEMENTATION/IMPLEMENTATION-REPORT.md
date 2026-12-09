# Phase 3 — AI Edge Implementation Report

**Task ID:** COACHING-ERP-PHASE3-IMPL-20261008
**Agent:** full-stack-developer
**Spec:** `/home/z/my-project/backups/COACHING-ERP-20261008/MASTER-PROMPT.md` Steps 3.2–3.11
**Date:** 2026-10-12

## Summary

Implemented the **AI Edge** layer of the Coaching Institute ERP — AI exam paper generation, AI performance analysis with parent narratives, AI doubt-solving with RAG + faculty escalation, parent OTP login via WhatsApp, and a parent-portal read-only view. Schema (4 new Prisma models) was already done by main; this implementation covers all service + API + UI + seed + config + test layers on top of it.

## Reused Infrastructure

| Concern | Library / Helper | Where |
|---|---|---|
| LLM | `createChatWithRetry` from `src/lib/ai.ts` | All Phase 3 services accept an optional `llmOverride` DI parameter for test mocking |
| JWT + password hash | `signToken`, `verifyToken`, `hashPassword`, `verifyPassword` from `src/lib/auth.ts` | Parent OTP → 7-day scoped parent JWT |
| WhatsApp | `sendTemplateMessage` from `src/lib/whatsapp-service.ts` | OTP send, parent narrative, doubt escalation — all dev-mode stubs (`dev: true`) |
| RAG retrieval | `retrieveContext` from `src/lib/retrieval.ts` | Doubt-solving: top-5 textbook chunks |
| Usage tracking | `trackAiUsage` from `src/lib/usage-service-v2.ts` | Metered after every LLM call |
| Audit log | `logEvent` from `src/lib/api-helpers.ts` | Every service writes an analytics event |
| AI proposals | `db.aiActionProposal.create({...})` | Audit trail for parent notifications + escalations |

## Step 3.2 — 8 new lib files (`src/lib/coaching-erp/`)

1. **`ai-paper-service.ts`** (457 LOC) — `generateExamPaper`, `getAiPaper`, `listAiPapers`, `approveAiPaper`, `publishAiPaper`, `computeLlmCost`, `checkBudget`. Validates syllabus + difficulty + questionType + count; allocates questions per chapter by weightage; reuses existing `CoachQuestion` rows where possible; calls LLM per topic; persists each generated question with `aiGenerated=true`; compiles `questionPaperJson` + `answerKeyJson`; saves `CoachAiPaper` with `llmModelUsed`, `llmTokenCount`, `llmCostInr`; creates a `CoachExam` (status=draft) on publish with `aiPaperId` link back.

2. **`ai-analysis-service.ts`** (447 LOC) — `generatePerExamAnalysis`, `generateWeeklyAnalysis`, `getAnalysis`, `listAnalyses`, `recommendDpps`, `sendToParent`. Aggregates `subjectWiseScoreJson` + `topicWiseScoreJson` from `attempt.answersJson` joined to `CoachQuestion.subject+topic`; computes `weakTopicsJson` (<50%) + `strongTopicsJson` (>80%); matches weak topics to `CoachDpp` (top-3 per topic); predicts next-mock rank via linear regression on last 4 attempts' ranks; generates parent narrative via LLM; dispatches `coaching_performance_insight` WhatsApp template + creates `AiActionProposal` (roleId=R3, proposalType=recommendation).

3. **`ai-doubt-service.ts`** (382 LOC) — `createDoubt`, `classifyDoubt`, `ragRetrieve`, `generateAiAnswer`, `escalateToFaculty`, `facultyReply`, `escalate`, `getDoubt`, `listDoubts`, `getDoubtStats`. Auto-classifies subject via LLM if not provided; retrieves top-5 RAG chunks; generates answer with `[chunkN]` citations; confidence = 0.85 if RAG chunks returned, 0.4 otherwise; auto-escalates to faculty when confidence < 0.7; finds `CoachFaculty` whose `subjectsJson` includes the doubt's subject; falls back to owner `AiActionProposal` (priority=high) when no faculty matches.

4. **`parent-otp-service.ts`** (195 LOC) — `sendOtp`, `verifyOtp`, `issueParentJwt`, `verifyParentJwt`, `getParentScope`, `extractParentJwtFromRequest`. 6-digit string OTP padded with leading zeros; salted SHA-256 hash via `hashPassword`; 10-min TTL; 5-attempt cap; 7-day parent JWT scoped to one student; scope = read-only + raise-doubt + pay-fees.

5. **`parent-portal-service.ts`** (155 LOC) — `getChildInfo`, `getChildAttendance`, `getChildFees`, `getChildResults`, `getChildDoubts`, `getChildBroadcasts`. All scoped to a single `studentId` (from the verified parent JWT). Fees lazily generate a Razorpay pay link for `pending`/`overdue` records via `fee-extension-service.createRazorpayLink`. Results return only `published` report cards with `pdfUrl`. Broadcasts join through `BroadcastRecipient` → `Broadcast` (filter by tenant).

6. **`copilot-coaching-tools.ts`** (90 LOC) — exports `PHASE3_COACHING_TOOL_SLUGS`, `coachingToolHandlers` map (6 entries), `registerCoachingTools` (idempotent — defers to seed script for full schema), `dispatchCoachingTool`. Does NOT wire into `src/lib/copilot/tool-handlers.ts` (out of Phase 3 scope).

7. **`ai-employee-coaching-config.ts`** (79 LOC) — exports `PHASE3_COACHING_TOOLS` (6 slugs + Phase 4 `coaching.book_doubt_session` slug) + per-role autonomy map. `extendConfigsWithCoachingTools` is a documentation helper (the actual patches are applied directly to `configs.ts` in Step 3.6).

8. **`rag-retrieval.ts`** (78 LOC) — `retrieveRelevantChunks(tenantId, { subject, question, topK })`. Looks up the tenant's default chatbot via `db.chatbot.findFirst({ where: { tenantId } })`; calls `retrieveContext`; optionally filters chunks to those whose `documentName` contains the subject (case-insensitive). Falls back to all top-K if no subject match.

## Step 3.3 — 22 new API routes (`src/app/api/v1/coaching/`)

All follow the existing pattern: `getAuthContext(req)` + `ctx.tenant.businessType === "coaching"` check + service call + `json()` / `errorResponse()`. `[id]` routes use `params: Promise<{ id: string }>` (Next.js 16 async params).

- **AI papers** (5): `GET /ai-papers`, `POST /ai-papers/generate`, `GET /ai-papers/[id]`, `POST /ai-papers/[id]/approve`, `POST /ai-papers/[id]/publish`
- **AI analysis** (4): `GET /ai-analysis`, `POST /ai-analysis/generate`, `GET /ai-analysis/[id]`, `POST /ai-analysis/[id]/send-to-parent`
- **Doubts** (6): `GET/POST /doubts`, `GET /doubts/[id]`, `POST /doubts/[id]/ai-answer`, `POST /doubts/[id]/faculty-reply`, `POST /doubts/[id]/escalate`
- **Parent OTP** (2, public — no `getAuthContext`): `GET /parent-otp/send?tenantId=&parentPhone=`, `POST /parent-otp/verify`
- **Parent portal** (6, parent JWT auth via `verifyParentJwt`): `GET /parent-portal/me`, `GET /parent-portal/attendance?month=YYYY-MM`, `GET /parent-portal/fees`, `GET /parent-portal/results`, `POST /parent-portal/doubt`, `GET /parent-portal/doubts`

## Step 3.4 — 2 new UI sub-tabs + `coaching-tab.tsx` extension

1. **`coach-ai-tab.tsx`** (581 LOC) — 3 sub-tabs: AI Paper Generation (form → generate → approve → publish dialog with questions + answer key), AI Analysis (student selector → per-exam/weekly generation → analysis cards with narrative + DPP recommendations → send-to-parent), AI Doubt Chat (filterable list → conversation view with question + AI answer + faculty reply + escalate button).

2. **`coach-parent-portal-tab.tsx`** (356 LOC) — Two-state component: OTP login screen (tenant ID + phone → send OTP → 6-digit OTP verify → JWT in localStorage) and logged-in dashboard (4 cards: Attendance monthly / Fees with Pay Now button → Razorpay URL / Results with Download PDF / Doubts with Raise New Doubt dialog). Uses raw `fetch` with `Authorization: Bearer <jwt>` (the shared `api` client uses cookies for the dashboard user, not the parent).

3. **`coaching-tab.tsx`** — added `import { CoachAiTab }` + `import { CoachParentPortalTab }` + 2 new `<TabsTrigger value="ai-tools">` / `value="parent-portal"` + 2 `<TabsContent>` rendering the new components. Existing tabs untouched.

## Step 3.5 — Phase 3 Copilot tools seed

`prisma/seed-coaching-tools-phase3.ts` (235 LOC) — mirrors the Phase 2 seed pattern. Idempotent `db.copilotTool.upsert` for 6 slugs:
1. `coaching.ai_generate_paper` (destructive:false, requiresConfirmation:true, handlerRef `service:coaching-erp/ai-paper-service.generateExamPaper`)
2. `coaching.ai_analyze_performance` (destructive:false, requiresConfirmation:false, `service:coaching-erp/ai-analysis-service.generatePerExamAnalysis`)
3. `coaching.ai_answer_doubt` (destructive:false, requiresConfirmation:false, `service:coaching-erp/ai-doubt-service.generateAiAnswer`)
4. `coaching.send_otp_whatsapp` (destructive:false, requiresConfirmation:false, `service:coaching-erp/parent-otp-service.sendOtp`)
5. `coaching.verify_otp_whatsapp` (destructive:false, requiresConfirmation:false, `service:coaching-erp/parent-otp-service.verifyOtp`)
6. `coaching.recommend_dpp` (destructive:false, requiresConfirmation:false, `service:coaching-erp/ai-analysis-service.recommendDpps`)

Added `db:seed:coaching-tools-phase3` script to `package.json`. Run successfully — 6 rows upserted.

## Step 3.6 — AI Employee config patches

`src/lib/ai-employee/configs.ts` — additive patches only (no existing entries removed):
- **R1 Receptionist**: added `coaching.send_otp_whatsapp` + `coaching.verify_otp_whatsapp` to `tools` array + `"auto"` / `"auto"` to `autonomy`.
- **R3 Customer Service**: added `coaching.recommend_dpp` + `coaching.ai_analyze_performance` to `tools` + `"auto"` / `"auto"` to `autonomy`. Also added `coaching.book_doubt_session` (Phase 4 slug) to `autonomy` with `"auto"`.
- **R6 Back-Office**: added `coaching.ai_generate_paper` to `tools` + `"approve"` to `autonomy`.
- **R7 Personal Assistant**: kept `tools` empty (= all tools) but added all 6 Phase 3 slugs + Phase 4 `coaching.book_doubt_session` to `autonomy` (`coaching.ai_generate_paper: "approve"`, others `"auto"`).

## Step 3.7 — COACHING_CONFIG weekly action

`src/lib/industry-proactive.ts` — added `coaching.weekly_parent_narrative` to `COACHING_CONFIG.weeklyActions` AFTER `coaching.weekly_batch_summary`. cronPattern `"0 9 * * 1"` (Monday 9 AM), category `"communication"`, autonomyTier 1, templatePreview `"Weekly narrative sent to 1,200 parents. Avg AI confidence 0.82. 3 escalated to faculty."`.

## Step 3.10 — 5 test files (214 assertions total, 0 failures)

All tests follow the existing `tests/coaching-academic.test.ts` pattern: import `db` + `hashPassword` + `signToken`, fresh tenant + user + login at top of `run()`, cleanup all created records in `finally` block, `passed/failed` counters + `assert`/`assertEqual` helpers, `process.exit(failed > 0 ? 1 : 0)` at end.

**LLM mocking strategy**: Every Phase 3 service that calls the LLM accepts an optional `llmOverride?: (body: any) => Promise<any>` parameter (DI pattern). When `undefined`, the service uses `createChatWithRetry`; when provided (in tests), the service uses the mock. No module-level monkey-patching needed. Mocks return `{ choices: [{ message: { content: "..." } }], usage: { total_tokens: N }, model: "mock-llm" }`.

| Test file | LOC | Assertions | Result |
|---|---|---|---|
| `tests/coaching-ai-paper.test.ts` | 287 | 48 | PASS |
| `tests/coaching-ai-analysis.test.ts` | 285 | 38 | PASS |
| `tests/coaching-ai-doubt.test.ts` | 301 | 44 | PASS |
| `tests/coaching-parent-otp.test.ts` | 239 | 39 | PASS |
| `tests/coaching-parent-portal.test.ts` | 285 | 45 | PASS |
| **Total** | **1397** | **214** | **5/5 PASS** |

### Test coverage highlights

- **AI paper**: input validation (5 throw paths), 10-question generation with mock LLM, 10 `CoachQuestion` rows with `aiGenerated=true`, token count + cost saved, difficulty distribution within ±3, approve + re-approve throws, publish creates `CoachExam` with `aiPaperId` link + matching `questionPaperJson`, re-publish throws.
- **AI analysis**: per-exam subject-wise + topic-wise aggregation, weak topics <50% (Chemistry), strong topics >80% (Biology), DPP recommendation matches weak topics (DPPs for Chemistry, none for Maths), parent narrative non-empty, sendToParent creates `AiActionProposal` (status=executed), weekly analysis aggregates last-7-days attempts (excludes 14-day-old), predicted next mock rank via linear regression, no-attempt throws.
- **AI doubt**: auto-classify subject via LLM, explicit subject preserved, validation (empty question / no studentId+parentPhone), RAG retrieves top-5 chunks (real `retrieveContext` invocation), high-confidence (0.85) → status=ai_answered + 5 citations saved, low-confidence (0.4) → escalate (no faculty for History → owner proposal), faculty assignment for Physics, facultyReply updates status + timestamp, manual escalate creates urgent proposal, getDoubtStats by status + confidence buckets + avg resolution time, parent-channel doubt (parentPhone only, studentId null).
- **Parent OTP**: 6-digit padded string, salted SHA-256 hash ≠ code, 10-min TTL, attemptCount=0 on create, correct OTP issues 7-day JWT scoped to studentId, wrong OTP increments attempt + throws "Invalid OTP", 5 wrong attempts → "Max attempts exceeded", expired OTP → "OTP expired", re-verify → "already used", `verifyParentJwt` returns correct tenantId+studentId, tampered JWT → "Invalid JWT", owner (non-parent) JWT → "Not a parent-portal JWT", scope all 5 booleans true.
- **Parent portal**: parent login flow (sendOtp → verifyOtp → JWT), `getChildInfo` returns child's name + parent + course, `getChildAttendance` for 2026-10 (3 records → 66.67%), `getChildFees` returns pending+paid with payLink field (lazily created), `getChildResults` only returns published (not draft), `getChildDoubts` + createDoubt via portal, `getChildBroadcasts` Phase 3 stub returns empty, scope enforcement: parent A's JWT studentId ≠ studentB.id, tampered JWT (studentId swapped) throws "Invalid JWT" (signature mismatch).

## Step 3.11 — Acceptance results

| Check | Command | Result |
|---|---|---|
| Schema push | `bun run db:push` | ✓ PASS (already in sync — schema was done by main) |
| Phase 3 tools seed | `bun run db:seed:coaching-tools-phase3` | ✓ PASS (6 tools upserted) |
| Lint | `bun run lint` | ✓ PASS (0 errors, 1 pre-existing warning in `backups/layout.tsx`) |
| AI paper test | `bun tests/coaching-ai-paper.test.ts` | ✓ PASS (48/48) |
| AI analysis test | `bun tests/coaching-ai-analysis.test.ts` | ✓ PASS (38/38) |
| AI doubt test | `bun tests/coaching-ai-doubt.test.ts` | ✓ PASS (44/44) |
| Parent OTP test | `bun tests/coaching-parent-otp.test.ts` | ✓ PASS (39/39) |
| Parent portal test | `bun tests/coaching-parent-portal.test.ts` | ✓ PASS (45/45) |
| Dev server | `tail dev.log` + curl smoke test | ✓ PASS — server Ready, `GET /api/v1/coaching/parent-otp/send?tenantId=test` returned 400 (expected — parentPhone missing) after compile |

## Deliverables Summary

| Category | Count | LOC |
|---|---|---|
| New Prisma models | 0 (schema was already done) | — |
| New lib files | 8 | 1883 |
| New API routes | 22 | 462 |
| New UI sub-tabs | 2 | 937 |
| Extended files | 3 (`coaching-tab.tsx`, `configs.ts`, `industry-proactive.ts`, `package.json`) | ~50 (additive) |
| New Copilot tools seeded | 6 | 235 (seed script) |
| AI Employee configs patched | R1, R3, R6, R7 | — |
| COACHING_CONFIG extended | +1 weekly action (`coaching.weekly_parent_narrative`) | — |
| Test files | 5 | 1397 |
| **Total new LOC** | | **~4934** |
| **Total assertions** | | **214 (all passing)** |

## What was NOT done (by design)

- Did NOT touch `prisma/schema.prisma` — schema was already done by main (Phase 3 models at lines 11651-11749 + reverse relations on `Tenant` at 167-171 + `CoachingStudent.aiAnalysis`/`doubts` back-relations + `CoachExam.aiAnalysis` back-relation).
- Did NOT modify any Phase 1/2 file's behavior — only additive changes: `coaching-tab.tsx` (2 new tabs), `configs.ts` (4 roles patched), `industry-proactive.ts` (1 new weekly action), `package.json` (1 new script).
- Did NOT wire Phase 3 tool handlers into `src/lib/copilot/tool-handlers.ts` — that's a separate refactor out of Phase 3 scope (the `coachingToolHandlers` map + `dispatchCoachingTool` are exported for future use).
- Did NOT use `bun run build`.
- Did NOT call real WhatsApp / Razorpay / Jitsi APIs — all dev-mode stubs (`WHATSAPP_DEV_MODE`, `RAZORPAY_DEV_MODE` env flags).

## Critical decisions

1. **LLM DI over module monkey-patching**: Phase 3 services accept `llmOverride?: (body: any) => Promise<any>` so tests can inject a deterministic mock without `bun:test`'s `mock.module`. This keeps the test files plain scripts (`bun tests/foo.test.ts`) that match the existing Phase 1/2 pattern.
2. **Parent JWT shape**: Used the existing `TokenPayload` (`{ userId, tenantId, email, role, exp, iat }`) with `userId: studentId` + extra `studentId` field for clarity. `verifyParentJwt` extracts `studentId` (falling back to `userId` for legacy tokens) + enforces `role === "parent_portal"`.
3. **Confidence threshold 0.7**: RAG chunks present → 0.85 → ai_answered; no RAG chunks → 0.4 → escalate to faculty. Faculty match by `subjectsJson` includes (case-insensitive). No matching faculty → owner `AiActionProposal` (priority=high).
4. **Cost model mock**: `computeLlmCost(tokenCount) = max(0.05, tokenCount * 0.0001)`. `checkBudget` always returns `true` (Phase 3 mock — production would query `CopilotTenantBudget`).
5. **Smart LLM mock in AI paper test**: The mock parses the prompt for `"Generate N DIFFICULTY QTYPE questions on TOPIC"` and returns a matching JSON array. This lets the difficulty-distribution test verify that the service correctly extracts + persists the LLM's difficulty (rather than the mock's fixed distribution).
