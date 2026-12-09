# R1 Receptionist — Phase 1A Implementation Report

> **Phase:** 1A — Conversation Foundation (ConversationState + Conversation Manager + Customer ID + Intent Detection + WhatsApp Webhook Wiring)
> **Source prompt:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/R1-PHASE-1A-PROMPT.md` (1,235 lines)
> **Date executed:** 2026-10-21
> **Status:** ✅ Complete — all acceptance criteria met

---

## Summary

Phase 1A built the foundation for R1 Receptionist: a new Conversation Manager layer between the WhatsApp webhook and the existing ragQuery pipeline. When a customer messages a business on WhatsApp, R1 is now who they're talking to. R1 detects the customer's intent (FAQ, booking, order, waitlist, status, escalation, greeting, out-of-scope), routes to a handler, and persists the conversation state across turns.

Phase 2/3/4/1B will replace the booking/order/waitlist/escalation stubs with real flows. Phase 1A wires the FAQ handler (calls existing ragQuery) and stubs the others (escalate to the owner — the AiEscalationLog row is created with `status: "open"`).

---

## Files Created

| File | Lines | Purpose |
|---|---|---|
| `src/lib/r1-receptionist/types.ts` | 102 | Shared types: `R1Intent`, `IntentDetectionResult`, `ConversationContext`, `HandlerResult`, `HandleMessageParams`, `ResolvedCustomer` |
| `src/lib/r1-receptionist/customer-resolver.ts` | 69 | `resolveCustomer(tenantId, phone, name?)` — finds or creates a `Customer` row by phone; bumps `lastVisitAt` + `visitCount` for returning customers |
| `src/lib/r1-receptionist/intent-detector.ts` | 120 | `detectIntent(...)` — LLM-based 8-intent classifier + entity extractor. Uses `simpleChat` from `ai.ts`. In-flow detection (no LLM call) when `activeFlow` is set |
| `src/lib/r1-receptionist/conversation-manager.ts` | 384 | The router: `handleCustomerMessage(...)` — loads/creates ConversationState, resolves customer, loads last 5 messages, detects intent, routes to handler, sends response via WhatsApp, updates state |
| `tests/r1-conversation-manager.test.ts` | 446 | 16 test scenarios / 49 assertions covering all handlers, customer resolver, intent detector, schema migration, AiEmployeeRoleConfig persistence |

## Files Modified

| File | Lines changed | Change |
|---|---|---|
| `prisma/schema.prisma` | +97 | Added `ConversationState` + `AiReminderLog` + `AiEscalationLog` models; extended `Conversation` with `conversationState` relation; extended `Customer` with `conversationStates` back-relation; extended `AiEmployeeRoleConfig` with `commandTemplateOverride` + `personaOverride` + `preferredLanguage` fields + `@@unique([tenantId, roleId])` constraint |
| `src/lib/whatsapp-service.ts` | +102 | Added `handleCustomerMessage` import; inserted R1 routing block between AI agent lifecycle + ragQuery call — checks `AiEmployeeRoleConfig.findFirst({ roleId: "R1", isActive: true })`, routes to R1 if active, falls through to existing ragQuery for non-R1 tenants (backward compat). R1 branch persists placeholder assistant message (`modelUsed: "r1-conversation-manager"`), updates conversation aggregates, fires opt-out detection, logs `r1_handled` / `r1_escalated` events |
| `.gitignore` | +2 | Added `!tests/r1-conversation-manager.test.ts` exception so the new test file is tracked |

---

## Schema Changes (Prisma)

### New models

```prisma
model ConversationState {
  id              String   @id @default(cuid())
  conversationId  String  @unique
  tenantId        String
  customerPhone   String
  customerId      String?
  activeFlow      String?
  flowData        String?
  cartItemsJson   String?
  lastIntent      String?
  confidenceScore Float?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  conversation    Conversation @relation(...)
  customer        Customer?   @relation("ConversationStateCustomer", ...)
  @@index([conversationId])
  @@index([tenantId, customerPhone])
  @@index([tenantId, lastIntent])
}

model AiReminderLog {  // schema-only — service built in Phase 2
  id, tenantId, appointmentId?, customerPhone, reminderType,
  sentAt, status (default "sent"), messageId?, responseAction?, responseAt?
  @@index([tenantId, sentAt])
  @@index([appointmentId])
  @@index([customerPhone, reminderType])
}

model AiEscalationLog {  // Phase 1A writes stub rows; Phase 1B adds the real service
  id, tenantId, conversationId, customerPhone, customerMessage,
  aiConfidence, triggerReason, ticketId?,
  ownerNotifiedAt?, ownerRespondedAt?, ownerResponse?, resolvedAt?,
  status (default "open"), createdAt
  @@index([tenantId, status])
  @@index([conversationId])
  @@index([customerPhone])
}
```

### Extended models

- **`Conversation`** — added `conversationState  ConversationState?` (1:1 relation)
- **`Customer`** — added `conversationStates  ConversationState[] @relation("ConversationStateCustomer")` (back-relation)
- **`AiEmployeeRoleConfig`** — added `commandTemplateOverride  String?`, `personaOverride  String?`, `preferredLanguage  String?` + `@@unique([tenantId, roleId])` constraint (so `upsert({ where: { tenantId_roleId: ... } })` works — the Phase 1A prompt + Phase 5 admin UI rely on this)

Migration applied via `bun run db:push` — no data loss (only new tables + columns + a unique constraint that was verified to have no duplicates).

---

## Architecture Decisions

### 1. R1 routing is a backward-compat conditional in `receiveMessage`

The WhatsApp webhook (`receiveMessage` at line 675 of `whatsapp-service.ts`) checks `db.aiEmployeeRoleConfig.findFirst({ where: { tenantId, roleId: "R1", isActive: true } })`. If R1 is active for the tenant, the message routes through `handleCustomerMessage` (R1 Conversation Manager). If R1 is NOT active, the existing `ragQuery` flow runs unchanged. This means:

- **Zero-risk rollout**: tenants that haven't activated R1 see no behavior change.
- **Per-tenant activation**: the business owner can turn R1 on/off via `AiEmployeeRoleConfig.isActive` (Phase 5 admin UI).

### 2. R1 sends its own response; the webhook persists a placeholder

The R1 Conversation Manager calls `sendMessage` or `sendRichResponse` directly inside `handleCustomerMessage`. The webhook then persists an assistant placeholder message (`content: "[R1 handled — intent: X, escalated: Y]", modelUsed: "r1-conversation-manager"`) for audit. The actual response text is NOT re-persisted — it's already been sent to the customer via WhatsApp. Phase 1B may persist the actual response for the conversation detail view.

### 3. Intent detection is LLM-based + deterministic in-flow

`detectIntent` makes a single LLM call (`simpleChat`) for fresh messages. When `activeFlow` is set (we're in a booking/order/waitlist flow), `detectIntentInFlow` runs deterministically (no LLM call) — it returns the active flow intent + handles cancel keywords. This is the Ada "hybrid AI + Rules" pattern: LLM for classification, deterministic rules for the flow.

### 4. Booking/order/waitlist/status/escalation are stubs that escalate

Phase 1A returns a friendly "coming soon" message + creates an `AiEscalationLog` row with `status: "open"` and the appropriate `triggerReason` (`unsupported_flow` for booking/order/waitlist/status; `explicit_request` for escalation). Phase 1B replaces the escalation stub with the real service (creates a `Ticket` + notifies the owner via WhatsApp + routes the owner response back). Phase 2/3/4 replace the booking/order/waitlist stubs with real deterministic rule flows.

### 5. Greeting is detected with a fast path (no LLM call)

`isGreeting(message)` is a conservative regex check: if the message is short (≤ 10 chars after stripping punctuation) and starts with a known greeting word (`hi`, `hello`, `hey`, `namaste`, etc.), R1 returns the greeting directly — saving an LLM call. Anything longer goes through `detectIntent` (the LLM might still classify a non-trivial "hi, I have a question" as `greeting`, in which case the conversation-manager routes it to `handleFaq` — safer than treating a real question as a bare greeting).

### 6. Customer auto-created on first message

`resolveCustomer` finds the customer by `(tenantId, phone)` and creates a new `Customer` row if missing. The customer's `segment` is set to `"new"`, `firstVisitAt` + `lastVisitAt` are set, `visitCount` starts at 1, and `customerHash` is `sha256(tenantId:phone)` (same pattern as `Conversation.customerIdentifierHash`). Returning customers get `lastVisitAt` bumped + `visitCount` incremented.

---

## Test Results

### New tests (`tests/r1-conversation-manager.test.ts`)

```
=== R1 Phase 1A Tests summary: 49 passed, 0 failed ===
```

16 test scenarios covering:
1. `resolveCustomer` creates new customer on first message (5 assertions)
2. `resolveCustomer` returns existing customer on subsequent messages (3 assertions)
3. `detectIntent` classifies "what are your hours?" as faq (3 assertions)
4. `detectIntent` classifies "book haircut tomorrow 3pm" as booking (2 assertions)
5. `detectIntent` classifies "I want 2kg jeera rice" as order (2 assertions)
6. `detectIntent` classifies "talk to human" as escalation (1 assertion)
7. `detectIntent` classifies "hi" as greeting (1 assertion)
8. `detectIntentInFlow` returns the active flow intent deterministically (3 assertions)
9. `detectIntentInFlow` detects cancel keywords (2 assertions)
10. `handleCustomerMessage` creates ConversationState on first call (6 assertions)
11. `handleCustomerMessage` routes booking intent to escalation stub (7 assertions)
12. ConversationState persists across turns (lastIntent updates) (3 assertions)
13. AiEmployeeRoleConfig extended fields persist (commandTemplateOverride, personaOverride, preferredLanguage) (4 assertions)
14. Schema migration: 3 new tables exist (3 assertions)
15. Conversation.conversationState relation works (3 assertions)
16. handleCustomerMessage handles out_of_scope intent (1 assertion)

### Existing tests — no regression

- `tests/ai-employee-structural.test.ts` — **35/35 passed**
- `tests/admin-ai-employee.test.ts` — **21/21 passed**
- `tests/ai-employee-cross-vertical.test.ts` — **29/29 passed**
- `tests/ai-employee-responsive.test.ts` — **6/6 passed**
- `tests/ai-employee-ticks.test.ts` — **49/49 passed**

The `@@unique([tenantId, roleId])` constraint added to `AiEmployeeRoleConfig` doesn't break any existing tests — all existing rows had unique (tenantId, roleId) pairs.

### Lint

```
$ bun run lint
✖ 1 problem (0 errors, 1 warning)
```

The single warning is in `backups/layout.tsx` (pre-existing, not touched by Phase 1A). Phase 1A code has 0 errors + 0 warnings.

---

## End-to-End Verification

### WhatsApp webhook → R1 → response (dev mode)

Activated R1 for an existing test tenant (`Test Restaurant`, ID `cms4aeuwk0000rcw6utx030fj`) and sent a synthetic WhatsApp message via the webhook:

```bash
$ curl -X POST http://127.0.0.1:3000/api/v1/whatsapp/webhook \
  -H "Content-Type: application/json" \
  -d '{"entry":[{"changes":[{"value":{"metadata":{"phone_number_id":"test"},
    "messages":[{"type":"text","text":{"body":"hi"},"from":"919999900099"}]}}]}]}'

{"status":"ok","processed":true,"tenantId":"cms4aeuwk0000rcw6utx030fj",
 "chatbotId":"cms4aeuwn0004rcw6on1esy5q",
 "conversationId":"cmvhpcxm80001ou7u4ugeg7jz",
 "customerPhone":"919999900099","responseSent":true,"dev":true}
```

Verified in the DB:
- `ConversationState` row created with `lastIntent: "greeting"`, `confidenceScore: 1`, `customerId` set
- User message persisted (`role: user`, `content: "hi"`)
- Assistant placeholder persisted (`modelUsed: "r1-conversation-manager"`, content `[R1 handled — intent: greeting, escalated: false]`)
- Customer auto-created (`segment: "new"`, `visitCount: 1`)

### Booking intent → escalation stub

```bash
$ curl -X POST http://127.0.0.1:3000/api/v1/whatsapp/webhook \
  -d '{"entry":[{"changes":[{"value":{"metadata":{"phone_number_id":"test"},
    "messages":[{"type":"text","text":{"body":"book a table for tomorrow 3pm"},"from":"919999900100"}]}}]}]}'

{"status":"ok","processed":true,...,"responseSent":true}
```

Verified in the DB:
- `ConversationState.lastIntent = "booking"`
- `AiEscalationLog` row created with `triggerReason: "unsupported_flow"`, `status: "open"`, `aiConfidence: 1`, `ownerNotifiedAt: null` (Phase 1B will set)

### Agent Browser verification

Opened `http://127.0.0.1:3000/` in the browser via `agent-browser`:
- Dashboard loads cleanly (200 OK)
- No console errors
- No hydration crashes
- All interactive elements present

---

## Critical "Do Not" Rules Followed

1. ✅ Did NOT modify `ragQuery` signature (Phase 1B will add `conversationContext`)
2. ✅ Did NOT touch `src/lib/ai-employee/configs.ts` (only read R1's config)
3. ✅ Did NOT touch `src/lib/ai-employee/employee-loop.ts` (Phase 4 will fix proactive ticks)
4. ✅ Did NOT touch `src/lib/copilot/` (R1 reactive flow doesn't use the Copilot planner)
5. ✅ Did NOT break non-R1 tenants — the webhook rewire checks `r1Active` and falls through to `ragQuery` for non-R1 tenants (verified: existing `ai-employee-ticks.test.ts` 49/49 passed)
6. ✅ Did NOT add dev-mode branching to R1 code (`sendMessage` + `sendRichResponse` already handle dev mode — return synthetic `dev_msg_*` IDs)
7. ✅ Did NOT persist the full R1 response in `db.message` (placeholder only — Phase 1B may persist the actual response)
8. ✅ Did NOT skip LLM intent detection for short messages (the `isGreeting` fast path catches bare greetings; everything else goes through `detectIntent`)
9. ✅ Did NOT create `AiEscalationLog` with `ownerNotifiedAt` set (Phase 1A only writes `status: "open"`; Phase 1B adds the real owner notification)

---

## Next Phase Handoff

Phase 1B (RAG Enhancements + Escalation) can now build on:
- ✅ `ConversationState` model (created in 1A) — Phase 1B reads/writes `cartItemsJson`, `activeFlow`, `flowData`
- ✅ `AiEscalationLog` model (created in 1A) — Phase 1B builds the real escalation service on top
- ✅ `handleCustomerMessage` router (created in 1A) — Phase 1B enhances `handleFaq` with conversation context + replaces `createEscalationStub` with the real service
- ✅ `resolveCustomer` function (created in 1A) — Phase 1B uses the resolved customer's history (last 3 orders + last appointment) in the RAG context

Phase 1B will:
1. Enhance `ragQuery` with a `conversationContext` param (recent messages + customer + active flow + cart)
2. Build product catalog RAG (index AssetListings, fuzzy match title + tags + category)
3. Format RAG responses as `RichResponse` with `product_card` blocks + "Add to Cart" buttons
4. Build the real escalation service (create `Ticket` + notify owner via WhatsApp + route owner response back)
5. Replace `createEscalationStub` in 1A with the real service
6. Add owner phone detection in `receiveMessage` (when sender = tenant owner phone, treat as owner response to an open escalation)

---

## Implementation Notes

### Adaptations from the original prompt

1. **`simpleChat` signature**: The prompt assumed `simpleChat(messages: [], options)` but the actual signature is `simpleChat(systemPrompt: string, message: string, history?: [])`. Adapted `intent-detector.ts` to call `simpleChat(INTENT_SYSTEM_PROMPT, userPrompt)` — the history is folded into `userPrompt` as text.

2. **`RAGResult.richResponse` vs `RAGResult.rich`**: The prompt referenced `result.richResponse` but the actual field is `result.rich` (a `RichResponse` object). Fixed in `handleFaq`.

3. **`getPlanConfig` location**: The prompt assumed it's in `@/lib/plans` but it's actually in `@/lib/api-helpers`. Fixed the import.

4. **`AiEmployeeRoleConfig` unique constraint**: The prompt's `upsert({ where: { tenantId_roleId: ... } })` requires a `@@unique([tenantId, roleId])` constraint that didn't exist on the model. Added it as part of the Phase 1A schema change — verified no existing rows had duplicates before the constraint was applied.

5. **`ConversationState.customer` relation**: The prompt's schema used an unnamed relation `customer Customer? @relation(fields: [customerId], references: [id], onDelete: SetNull)` but Prisma requires the back-relation on `Customer` to use the same name. Used the named relation `"ConversationStateCustomer"` on both sides.

6. **Test runner pattern**: The prompt used `bun:test` (describe/test/expect from `bun:test`) but the existing project uses a custom `assert(cond, label)` pattern with `bun tests/X.test.ts` directly. Adapted the test file to match the existing pattern (same as `tests/ai-employee-responsive.test.ts`).

7. **WhatsApp webhook `phone_number_id` location**: The Meta webhook payload puts `phone_number_id` at `value.metadata.phone_number_id`, not `value.phone_number_id`. The synthetic test payload was adjusted to match Meta's actual shape.

---

**Phase 1A — COMPLETE.**

Total: 5 new files (4 source + 1 test), 2 modified files (schema + webhook), 1 .gitignore update. 49 new test assertions, 0 regressions in existing tests. End-to-end WhatsApp webhook → R1 → response verified in dev mode.
