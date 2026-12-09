# Session ID Mismatch Fix — RCA + Resolution

## Root Cause Analysis (RCA)

**Error:** `Internal assistant failed: Session not found`
**Trigger:** When the AI Copilot receives a marketing/order/ticket/rule command (e.g., "create me the promotion for ASSET")
**Root cause:** The AI Copilot (Phase A) creates an `AICopilotSession` for its chat. When it routes a command to the internal assistant (Phase 1's `processRequest()`), it passes the `AICopilotSession` ID as the `sessionId` parameter. But `processRequest()` looks up that ID in the `InternalAssistantSession` table — a DIFFERENT table — and throws "Session not found" when it's not found.

**Call chain:**
1. User types "create me the promotion for ASSET" in the AI Copilot tab
2. `processOwnerCommand()` creates/reuses an `AICopilotSession` (Phase A)
3. Intent is classified as `marketing_action` → plan step routes to `internal_assistant`
4. `executeInternalAssistant(tenantId, userId, action, params, sessionId)` is called
5. It calls `processRequest(tenantId, userId, syntheticCommand, sessionId)` — passing the `AICopilotSession` ID
6. `processRequest()` does `db.internalAssistantSession.findFirst({ where: { id: sessionId } })` — looks in the WRONG table
7. Session not found → throws "Session not found"
8. The error is caught by `executeInternalAssistant` → returns `{ error: "Internal assistant failed: Session not found" }`
9. The AI Copilot formats the error into a polite response: "I encountered a session error..."

**Features affected (all route through executeInternalAssistant):**
1. `marketing_action` (create WhatsApp broadcast, create ASSET promo) ← the one in the screenshot
2. `order_action` (create invoice, create purchase order)
3. `ticket_action` (create ticket, audit tickets)
4. `rule_action` (build rule, edit rule, activate rule, pause rule, delete rule)

## Fix Applied (2 changes)

### Fix 1: `src/lib/ai-agent.ts` — `executeInternalAssistant()`
Changed `processRequest(tenantId, userId, syntheticCommand, sessionId)` to `processRequest(tenantId, userId, syntheticCommand, undefined)` — passing `undefined` instead of the `AICopilotSession` ID so the internal assistant creates its own `InternalAssistantSession`.

### Fix 2: `src/lib/internal-assistant-service.ts` — `processRequest()`
Changed the "Session not found" throw to auto-create a new session. This is a safety net — even if a wrong session ID is passed in the future, the system won't crash. It creates a new `InternalAssistantSession` and continues processing.

## Verification
- E2E test: Called `processOwnerCommand("create me the promotion for ASSET")` with the test user
- Before fix: `Internal assistant failed: Session not found`
- After fix: `Namaste Ji! I started creating the promotion for ASSET, but I need a bit more details...` — the internal assistant processes the request successfully and asks a clarifying question (expected behavior for a generic command)
- All 296 tests pass (86 + 132 + 47 + 32)
- Lint clean
