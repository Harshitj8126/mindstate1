# Phase C — Proactive AI via ASSET Push

**Date:** 2026-10-06 10:59 IST
**Phase:** C (Proactive AI via ASSET Push) — third of 4 phases
**Build prompt:** Recovered from conversation history (prompt file was lost due to `docs/*` gitignore rule; .gitignore now fixed with `!docs/AI-AGENT-BUILD-PROMPTS/` exception)

## What was built

Turns MindStack from "reactive chatbot" to "growth engine" — the AI now acts FIRST, not just responds. 3 new event detectors scan for patterns + fire events. 4 new responsive handlers draft proactive actions (ASSET promos, WhatsApp win-backs, substitute promos, cross-business co-promos) for owner approval. The owner approves/rejects via 4 new API routes.

### Schema changes
Extended `AiActionProposal` model with 8 new fields:
- `proactiveActionType` — inquiry_spike_promo | low_stock_substitute_promo | customer_winback | cross_business_copromo
- `targetConsumerIds` — JSON array of AssetConsumer IDs
- `draftedPromoJson` — JSON: full AssetPromotion draft
- `draftedMessageText` — for win-back WhatsApp messages
- `estimatedCostPaise`, `estimatedReach`, `estimatedConversionPct`
- `ownerApprovedAt`, `ownerRejectedAt`, `rejectionReason`, `executionResultJson`
- New index: `@@index([proactiveActionType, status])`

### Lib files (3 new, ~1,100 LOC)
- `src/lib/ai-employee-asset-detectors.ts` (170 LOC) — 3 event detectors:
  - `detectInquirySpikes` — hourly — fires `asset.inquiry_spike` when a product gets >= 5 inquiries from >= 3 distinct consumers in 24h
  - `detectUnderperformingPromos` — every 6h — fires `asset.promo_underperformed` when a promo's CTR < 1% after 24h (uses `_count` on `sends` + `clicks` relations)
  - `detectWinbackCandidates` — daily 8 AM — fires `asset.winback_candidate` when Gold/Platinum ElecLoyaltyCard customers haven't had activity in 30+ days

- `src/lib/ai-employee-asset-handlers.ts` (400 LOC) — 4 responsive handlers:
  - `handleInquirySpike` — drafts an ASSET promo targeting similar consumers (same city + category), estimates cost + reach, checks wallet balance, sends push notification
  - `handleLowStockPromo` — when stock.critical fires, finds substitute products + drafts a promo for the top substitute
  - `handleCustomerWinBack` — generates a personalized WhatsApp win-back message via LLM with tier-based discount (20% Platinum, 15% Gold, 10% others)
  - `handleCrossBusinessCoPromo` — scans all other tenants for audience overlap (>= 30%), drafts a co-promo if found (batch-fetches storefronts + followers)

- `src/lib/ai-employee-proactive-service.ts` (280 LOC) — list/approve/reject/execute service:
  - `listPendingProactiveActions` — returns all pending proposals with proactiveActionType set
  - `approveProactiveAction` — executes the action (creates ASSET promo + debits wallet OR sends WhatsApp) + marks as executed
  - `rejectProactiveAction` — marks as rejected with reason
  - `executeWinback` — calls `sendMessage` from whatsapp-service with the drafted message
  - `executeAssetPromo` — creates `AssetPromotion` directly + debits wallet + calls `sendAssetPromotion` to send

### Modified files (3)
- `src/lib/ai-employee-event-bus.ts` — added 3 new EventTopic entries: `asset.inquiry_spike`, `asset.promo_underperformed`, `asset.winback_candidate`
- `src/lib/ai-employee-responsive.ts` — `initializeResponsiveSubscriptions` now subscribes the 3 new handlers + extends `stock.critical` to also call `handleLowStockPromo` (total: 5 pre-wired + 3 Phase C = 8 subscriptions)
- `.gitignore` — added `!docs/AI-AGENT-BUILD-PROMPTS/` + `!docs/AI-AGENT-BUILD-PROMPTS/*` exceptions (the Phase C prompt file was silently dropped by the `docs/*` rule — same root cause as the tests issue from earlier audits)

### API routes (4 new files)
- `GET /api/v1/ai-employee/proactive` — list pending proactive actions
- `GET /api/v1/ai-employee/proactive/[id]` — get a single proactive action
- `POST /api/v1/ai-employee/proactive/[id]/approve` — approve + execute (owner-only, 403 for teammates, 409 if already approved)
- `POST /api/v1/ai-employee/proactive/[id]/reject` — reject with reason (owner-only)

### Tests
- `tests/phase-c-proactive-ai.test.ts` (370 LOC, 46 assertions, 16 test steps)
- Tests: 3 detectors (inquiry spikes, underperforming promos, win-back candidates) + 4 handlers (inquiry spike, win-back, cross-business co-promo, low stock) + proactive service (list, approve, reject) + HTTP endpoints (graceful skip if dev server offline)
- All 46 assertions pass

### Key fixes during development
1. **AssetPromotionWalletTxn has no `tenantId` field** — only `walletId` + `promotionId`. Fixed the wallet txn creation to use `walletId` + `promotionId` instead of `tenantId` + `referenceId`.
2. **AssetPromotion has no scalar `sendCount`/`clickCount` fields** — they're computed via `_count` on the `sends` + `clicks` relations. Fixed `detectUnderperformingPromos` to use `_count: { select: { sends: true, clicks: true } }`.
3. **AssetListing/AssetStorefront/AssetConsumerFollow/AssetInquiry have no Prisma relations to Tenant** — same issue as Phase B. Fixed by batch-fetching tenants + storefronts separately.
4. **Cross-business co-promo: 159 active tenants in the DB** — the handler was only scanning the first 50. Increased `take` to 200 + removed the `slice(0, 20)` limit on the inner loop.
5. **WhatsApp `sendMessage` takes `(phoneNumber, message, chatbotId?)` not `(tenantId, phone, message)`** — fixed `executeWinback` to find the tenant's chatbot + pass its ID.
6. **`sendAssetPromotion` takes `(promotionId)` not `(tenantId, promotionId)`** — fixed `executeAssetPromo`.
7. **ElecLoyaltyCard `customerPhone` is `@unique`** — test created a card with a hardcoded phone that collided with previous test runs. Fixed to use a unique phone per test run.
8. **`docs/*` gitignore rule silently dropped the AI-AGENT-BUILD-PROMPTS folder** — same root cause as the tests issue. Fixed with `!docs/AI-AGENT-BUILD-PROMPTS/` + `!docs/AI-AGENT-BUILD-PROMPTS/*` exceptions.

## Test Results
- `tests/phase-c-proactive-ai.test.ts` — **46 passed, 0 failed**
- Regression: phase1-elec-erp (86/0), phase3-elec-premium (144/0), phase-a-unified-orchestrator (132/0) — all pass
- Lint: 0 errors

## Files in this backup
- AUDIT-REPORT.md (this file)
- schema-snapshot.prisma
- restored-files/ (copies of all new source files + test)
