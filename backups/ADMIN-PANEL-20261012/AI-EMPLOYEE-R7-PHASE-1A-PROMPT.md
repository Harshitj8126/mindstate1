# R7 Personal Assistant — Phase 1A Implementation Prompt
## Conversation Foundation — R7 Conversation Manager + Owner Intent Detection + WhatsApp Owner Routing

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.2 (Reactive Conversation), 5.4 (Conversation Layer), 6.1 (Integration with R1), 7 (Per-Vertical Customization) before starting.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** Build R7's Conversation Manager (mirroring R1's structure) + owner-specific intent detector + WhatsApp owner-routing (sender === Tenant.ownerPhone → R7, else → R1) + R7 types + 12 vertical configs. After this phase, the owner can send a WhatsApp message to the business number + R7 detects it's from the owner + routes to the R7 Conversation Manager instead of R1.

---

## MISSION

R7 is currently proactive-only (cron → daily briefing). The owner cannot send a WhatsApp message to R7 and get a response — owner messages go to R1 (customer-facing). This phase builds the reactive conversation layer so the owner can talk to R7 via WhatsApp, just like customers talk to R1.

The architecture mirrors R1's Phase 1A exactly:
- R1 has `src/lib/r1-receptionist/conversation-manager.ts` — R7 has `src/lib/r7-assistant/conversation-manager.ts`
- R1 has `src/lib/r1-receptionist/intent-detector.ts` — R7 has `src/lib/r7-assistant/intent-detector.ts`
- R1 has `src/lib/r1-receptionist/types.ts` — R7 has `src/lib/r7-assistant/types.ts`
- R1 has `src/lib/r1-receptionist/vertical-configs.ts` — R7 has `src/lib/r7-assistant/vertical-configs.ts`

The difference: R7's intents are owner-specific (briefing, query, command, insight, staff, escalation_review, proposal_review, compliance, voice_query), and R7's persona is "Personal Assistant to the Owner" (not "Receptionist for customers").

---

## STEP 1 — R7 Types (`src/lib/r7-assistant/types.ts`)

Mirror `src/lib/r1-receptionist/types.ts`. Define:

```typescript
// R7 owner-specific intents (different from R1's customer intents)
export type R7Intent =
  | "briefing"          // owner asks "brief me" / "what happened today?"
  | "query"             // owner asks a question ("how much revenue this week?")
  | "command"           // owner gives a command ("reorder 50 bags of rice")
  | "insight"           // owner asks for analysis ("who are my top customers?")
  | "staff"             // owner manages staff ("tell Rajesh his shift starts at 10")
  | "escalation_review" // owner reviews escalations ("show me escalated conversations")
  | "proposal_review"   // owner reviews pending proposals ("approve the Diwali promo")
  | "compliance"        // owner asks about compliance ("when is my GST due?")
  | "competitor"        // owner asks about competitors ("what are other salons charging?")
  | "voice_query"       // owner sent a voice note (transcribed to text, then classified)
  | "out_of_scope"      // message R7 can't handle
  | "greeting"          // owner says "hi" / "hello"

export interface R7IntentDetectionResult {
  intent: R7Intent
  confidence: number
  reasoning: string
  extractedEntities?: {
    requestedMetric?: string   // "revenue" / "stock" / "khaata" / "gst"
    requestedAction?: string   // "reorder" / "send" / "create" / "approve"
    requestedTarget?: string   // "rice" / "Priya" / "Diwali promo"
    requestedQuantity?: number // 50
    requestedUnit?: string     // "bags" / "kg" / "liters"
  }
}

// R7 Conversation Context (mirrors R1's ConversationContext)
export interface R7ConversationContext {
  conversationId: string
  tenantId: string
  ownerPhone: string
  ownerName: string | null
  businessType: string
  businessName: string
  recentMessages: { role: string; content: string }[]
  activeFlow: string | null    // "r7_command" | "r7_proposal_review" | "r7_staff" | null
  flowData: any | null
  lastIntent: R7Intent | null
}

// R7 Handler Result (mirrors R1's HandlerResult)
export interface R7HandlerResult {
  response: any  // string OR null (if sent via sendRichResponse)
  escalated: boolean
  updatedFlow?: string | null
  updatedFlowData?: any
}

// R7 Handle Message Params (mirrors R1's HandleMessageParams)
export interface R7HandleMessageParams {
  tenantId: string
  conversationId: string
  ownerPhone: string
  message: string
  channel: "whatsapp" | "dashboard" | "voice"
  isInteractiveReply?: boolean
  interactiveReplyId?: string
  mediaType?: "text" | "image" | "audio" | "document" | "button" | "interactive"
}
```

---

## STEP 2 — R7 Intent Detector (`src/lib/r7-assistant/intent-detector.ts`)

Mirror `src/lib/r1-receptionist/intent-detector.ts` (which uses `simpleChat` from `src/lib/ai.ts` for LLM-based intent classification). Build:

### 2.1 System prompt (owner-specific, different from R1's customer-facing prompt)

```typescript
const R7_INTENT_SYSTEM_PROMPT = `You are an intent classifier for an AI Personal Assistant to a small business owner on WhatsApp.
Classify the owner's message into exactly one of these intents:

- briefing: Owner asks for a daily briefing or summary. Includes "brief me", "what happened today", "दिन का सारांश", "summary", "how was today", "any updates".
- query: Owner asks a factual question about their business. Includes "how much revenue", "what's my stock", "GST कितना बकाया", "how many customers", "what's selling well".
- command: Owner gives a direct command to take an action. Includes "reorder", "send a broadcast", "create an invoice", "approve", "reject", "cancel", "remind Priya".
- insight: Owner asks for analysis or recommendations. Includes "who are my top customers", "what's my profit margin", "which products are expiring", "what should I do".
- staff: Owner manages staff. Includes "tell Rajesh", "who's on leave", "schedule a meeting", "shift reminder", "staff schedule".
- escalation_review: Owner reviews escalated customer conversations. Includes "show me escalations", "what did R1 escalate", "escalated conversations".
- proposal_review: Owner reviews pending AI proposals. Includes "show me proposals", "approve the promo", "reject the reorder", "pending actions".
- compliance: Owner asks about compliance. Includes "GST due", "FSSAI expiry", "license renewal", "compliance items", "TDS payment".
- competitor: Owner asks about competitors. Includes "competitor prices", "what are others charging", "market rates".
- voice_query: The message is a transcribed voice note. Classify it into one of the above intents (not "voice_query" — that's a meta-intent set by the voice handler before classification).
- out_of_scope: Message that R7 can't handle (personal question, unrelated to business).
- greeting: Owner says "hi", "hello", "namaste", "hey".

Also extract entities if present:
- requestedMetric: "revenue" / "stock" / "khaata" / "gst" / "profit" / "customers" / "sales"
- requestedAction: "reorder" / "send" / "create" / "approve" / "reject" / "cancel" / "remind"
- requestedTarget: product name, customer name, proposal name
- requestedQuantity: number
- requestedUnit: "bags" / "kg" / "liters" / "pieces" / "units"

Respond as JSON only:
{"intent": "<one of the 12>", "confidence": <0.0-1.0>, "reasoning": "<one sentence>", "extractedEntities": {...}}`
```

### 2.2 detectR7Intent function

```typescript
export async function detectR7Intent(params: {
  tenantId: string
  message: string
  history: { role: string; content: string }[]
  businessType: string
  businessName: string
  activeFlow: string | null
}): Promise<R7IntentDetectionResult>
```

- Uses `simpleChat` from `src/lib/ai.ts` (same as R1's `detectIntent`).
- If `activeFlow` is set (e.g. "r7_command"), bias the detection toward continuing that flow (same as R1's `detectIntentInFlow`).
- Per-vertical system context: inject `getR7VerticalSystemContext(businessType)` (from `vertical-configs.ts`) into the system prompt (same as R1's `getVerticalSystemContext`).

### 2.3 detectR7IntentInFlow (deterministic, no LLM call)

Same pattern as R1's `detectIntentInFlow` — if the owner is in an active flow (e.g. "r7_command" for a multi-step command), the message is a continuation (e.g. "yes", "5000", "Sharma Distributors"). Return the flow intent + extract any entities.

---

## STEP 3 — R7 Vertical Configs (`src/lib/r7-assistant/vertical-configs.ts`)

Mirror `src/lib/r1-receptionist/vertical-configs.ts` (420 LOC, 12 vertical configs). Build 12 configs for R7 — one per businessType. Each config has:

```typescript
export interface R7VerticalConfig {
  businessType: string
  // Injected into the intent detection system prompt
  systemContext: string
  // Example messages for each intent (helps the LLM classify correctly per vertical)
  intentExamples: Partial<Record<R7Intent, string[]>>
  // Persona keywords injected into the conversation manager's system prompt
  personaKeywords: string[]
  // Key data sources R7 should load for this vertical (used by Phase 1B's context builder)
  keyDataSources: string[]
}
```

Build configs for all 12 verticals per PRD §7:
- **retail**: systemContext = "You are the Personal Assistant to a kirana store owner. You understand Indian retail — kirana dynamics, khata (credit accounts), festival-driven commerce, UPI payments, local supplier relationships.", intentExamples for query = ["How much khaata is outstanding?", "What's my stock status?", "GST कितना बकाया है?"], personaKeywords = ["kirana", "khata", "UPI", "festival", "local suppliers"], keyDataSources = ["InventoryItem", "OrderEvent", "Customer.khaataBalance", "Supplier", "Bill", "StockMovement"]
- **restaurant**: systemContext = "You are the Personal Assistant to a restaurant owner. You understand F&B — table management, aggregator reconciliation (Zomato/Swiggy), kitchen display, food cost %, daily specials, festival menus, staff shifts.", keyDataSources = ["RestOrder", "RestMenuItem", "RestReservation", "RestInventory", "RestAggregatorReconciliation", "RestStaffShift", "RestFeedback"]
- **medical_store**: keyDataSources = ["MedDrug", "MedPrescription", "MedRefill", "UniversalInvoice", "ClinicAppointment"]
- **salon**: keyDataSources = ["SalonAppointment", "SalonService", "SalonStylist", "SalonFeedback", "SalonMembership", "SalonWaitlist"]
- **electronics**: keyDataSources = ["ElecProduct", "ElecSerial", "ElecWarrantyCard", "ElecServiceRequest", "ElecAmcContract", "ElecReview"]
- **auto_service**: keyDataSources = ["AutoVehicle", "AutoJobCard", "AutoServiceBooking", "AutoSparePart", "AutoBay"]
- **travel**: keyDataSources = ["TravelBooking", "TravelItinerary", "TravelCustomer"]
- **real_estate**: keyDataSources = ["CrmLead", "CrmProperty", "CrmSiteVisit", "CrmBooking", "CrmPaymentPlan", "CrmReraQuarterlyUpdate"]
- **coaching**: keyDataSources = ["CoachingStudent", "CoachingBatch", "CoachingAttendance", "CoachingFeeRecord", "CoachExam", "CoachAttempt", "CoachReportCard", "CoachPayroll", "CoachLeaveRequest"]
- **msme**: keyDataSources = ["MsmeProduct", "MsmeWorkOrder", "MsmePayroll", "MsmeTdsChallan", "MsmeSamadhaanFiling", "MsmeCashFlowForecast"]
- **agency**: keyDataSources = ["AgencyClient"]
- **other**: keyDataSources = ["Customer", "OrderEvent", "UniversalInvoice", "Bill"]

Export `getR7VerticalConfig(businessType: string): R7VerticalConfig` + `getR7VerticalSystemContext(businessType: string): string` + `getR7VerticalIntentExamples(businessType: string): string`.

---

## STEP 4 — R7 Conversation Manager (`src/lib/r7-assistant/conversation-manager.ts`)

Mirror `src/lib/r1-receptionist/conversation-manager.ts` (899 LOC). This is the core orchestrator. Build:

### 4.1 `handleOwnerMessage(params: R7HandleMessageParams): Promise<{ responseSent: boolean; intent: R7Intent }>`

This is the entry point — called when a WhatsApp message is detected as coming from the owner (Step 5 wires the routing). The flow:

1. **Load conversation state** — find or create a `ConversationState` row (reuse the existing Prisma model) with `activeFlow = "r7_assistant"` (for the owner's conversation) or `activeFlow = null` (if no prior flow).
2. **Build conversation context** — `R7ConversationContext` (from Step 1) with tenant data, owner phone, business type, recent messages, active flow, flow data.
3. **Detect intent** — call `detectR7Intent` (from Step 2) with the message + context + history + business type.
4. **Route to handler** — `switch (intentResult.intent)`:
   - `briefing` → Phase 1B's briefing generator (for now, a stub that says "Daily briefing will be available after Phase 1B is complete")
   - `query` → Phase 2's query handler (for now, a stub)
   - `command` → Phase 2's command handler (for now, a stub)
   - `insight` → Phase 2's insight handler (for now, a stub)
   - `staff` → Phase 5's staff coordinator (for now, a stub)
   - `escalation_review` → handler that lists the day's `AiEscalationLog` rows (reuses existing `src/lib/r1-receptionist/escalation-service.ts` data)
   - `proposal_review` → handler that lists pending `AiActionProposal` rows (reuses existing `src/lib/ai-employee-proactive-service.ts:listPendingProactiveActions`)
   - `compliance` → Phase 5's compliance tracker (for now, a stub)
   - `competitor` → Phase 5's competitor monitor (for now, a stub)
   - `voice_query` → Phase 4's voice handler (for now, a stub)
   - `greeting` → return the welcome message: "Namaste! I'm your AI Personal Assistant. Ask me anything about your business — 'brief me', 'what's my revenue today', 'reorder rice', or 'who's on leave tomorrow'."
   - `out_of_scope` → "I'm not sure about that. I can help with your business — revenue, stock, khaata, GST, staff, customers, compliance. What would you like to know?"
   - `default` → treat as a query (fallback)
5. **Send response** — if the handler returned a response (string or RichResponse), send it via `whatsapp-service.ts:sendMessage` or `sendRichResponse` to the owner's phone.
6. **Update conversation state** — update `ConversationState` with `lastIntent`, `activeFlow`, `flowData`.

### 4.2 Stubs for Phase 2+ handlers

Each stub returns a simple string like "This feature will be available after Phase 2/3/4/5 is complete." This is intentional — Phase 1A builds the foundation, the handlers are filled in by later phases.

### 4.3 `escalation_review` handler (can be fully built in Phase 1A)

Lists the day's `AiEscalationLog` rows for the tenant (using `db.aiEscalationLog.findMany({ where: { tenantId, createdAt: { gte: startOfDay } } })`). Formats as a WhatsApp message:

```
📋 Today's escalations (3):

1. Priya Sharma (919876543210)
   "I want to return my order — the rice was stale"
   Status: open — Reply to address

2. Rajesh Kumar (919876543211)
   "Can I talk to the owner?"
   Status: open — Reply to address

3. Anita Patel (919876543212)
   "The delivery was late by 2 hours"
   Status: resolved

Reply with a number to respond to an escalation.
```

### 4.4 `proposal_review` handler (can be fully built in Phase 1A)

Lists pending `AiActionProposal` rows for the tenant. Formats as a WhatsApp message with buttons:

```
📋 Pending proposals (2):

1. 📊 Diwali Festival Promo
   Target: 100 VIP customers, 15% discount on snacks + sweets
   [Approve] [Reject]

2. 📦 Reorder: Basmati Rice (50 bags)
   Supplier: Sharma Distributors, ₹4,500
   [Approve] [Reject]

Reply with a number + approve/reject.
```

Uses `listPendingProactiveActions` from `src/lib/ai-employee-proactive-service.ts` + `approveProactiveAction` / `rejectProactiveAction` from the same file.

---

## STEP 5 — WhatsApp Owner Routing (`src/lib/whatsapp-service.ts`)

Modify `whatsapp-service.ts:receiveMessage` to detect owner messages + route to R7.

### 5.1 Current routing (before this phase)

```
WhatsApp webhook → receiveMessage(...)
  → find tenant by phone_number_id
  → find or create Conversation
  → if AiEmployeeRoleConfig { roleId: "R1", isActive: true } → route to R1 Conversation Manager
  → else → route to old ragQuery (backward-compat)
```

### 5.2 New routing (after this phase)

```
WhatsApp webhook → receiveMessage(...)
  → find tenant by phone_number_id
  → find or create Conversation
  → CHECK: is sender phone === Tenant.ownerPhone?
    → YES: if AiEmployeeRoleConfig { roleId: "R7", isActive: true } → route to R7 Conversation Manager (handleOwnerMessage)
            else → route to R1 (owner doesn't have R7 active → falls back to R1 customer flow — rare)
    → NO: if AiEmployeeRoleConfig { roleId: "R1", isActive: true } → route to R1 Conversation Manager (existing)
          else → route to old ragQuery (existing)
```

### 5.3 Implementation

In `whatsapp-service.ts:receiveMessage`, after finding the tenant:

```typescript
// ─── R7: Check if the sender is the owner (Tenant.ownerPhone)
const senderPhone = message.from // E.164 format
const tenant = await db.tenant.findUnique({
  where: { id: tenantId },
  select: { ownerPhone: true, businessType: true, name: true },
})

if (tenant?.ownerPhone && normalizePhone(senderPhone) === normalizePhone(tenant.ownerPhone)) {
  // ─── Owner message → route to R7
  const r7Config = await db.aiEmployeeRoleConfig.findUnique({
    where: { tenantId_roleId: { tenantId, roleId: "R7" } },
    select: { isActive: true, personaOverride: true, preferredLanguage: true },
  })
  if (r7Config?.isActive) {
    // Route to R7 Conversation Manager
    const { handleOwnerMessage } = await import("./r7-assistant/conversation-manager")
    await handleOwnerMessage({
      tenantId,
      conversationId: conversation.id,
      ownerPhone: senderPhone,
      message: message.text?.body || "",
      channel: "whatsapp",
      mediaType: message.type,
    })
    return // R7 handled it — don't fall through to R1
  }
}

// ─── Customer message → route to R1 (existing logic, unchanged)
if (r1Config?.isActive) {
  // ... existing R1 routing
}
```

Add a `normalizePhone` helper (strip non-digits, normalize to E.164) to handle phone number format differences.

---

## STEP 6 — Tests

Create `tests/r7-phase-1a.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R7Intent type has all 12 intents | 12 (one per intent) |
| 2 | R7ConversationContext has all fields | 8 |
| 3 | R7HandlerResult has all fields | 4 |
| 4 | detectR7Intent classifies "brief me" as "briefing" | 2 (intent + confidence > 0.5) |
| 5 | detectR7Intent classifies "how much revenue this week" as "query" | 2 |
| 6 | detectR7Intent classifies "reorder 50 bags of rice" as "command" | 2 |
| 7 | detectR7Intent classifies "who are my top customers" as "insight" | 2 |
| 8 | detectR7Intent classifies "tell Rajesh his shift starts at 10" as "staff" | 2 |
| 9 | detectR7Intent classifies "show me escalations" as "escalation_review" | 2 |
| 10 | detectR7Intent classifies "approve the Diwali promo" as "proposal_review" | 2 |
| 11 | detectR7Intent classifies "when is my GST due" as "compliance" | 2 |
| 12 | detectR7Intent classifies "what are other salons charging" as "competitor" | 2 |
| 13 | getR7VerticalConfig returns config for all 12 verticals | 12 |
| 14 | getR7VerticalSystemContext returns non-empty string for all 12 verticals | 12 |
| 15 | handleOwnerMessage returns a response for "greeting" intent | 3 (responseSent + intent + response contains "Namaste") |
| 16 | handleOwnerMessage routes "escalation_review" to the escalation handler | 3 (response contains "escalations" + lists count + format) |
| 17 | handleOwnerMessage routes "proposal_review" to the proposal handler | 3 (response contains "proposals" + lists count + format) |
| 18 | handleOwnerMessage stub for "query" returns "Phase 2" message | 2 (response + contains "Phase 2") |
| 19 | handleOwnerMessage stub for "command" returns "Phase 2" message | 2 |
| 20 | WhatsApp owner routing: sender === Tenant.ownerPhone → R7 (not R1) | 3 (routed to R7 + R7 config checked + not R1) |
| 21 | WhatsApp customer routing: sender !== Tenant.ownerPhone → R1 (unchanged) | 2 (routed to R1 + not R7) |
| 22 | R7 not active: owner message falls back to R1 | 2 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT modify R1's conversation-manager.ts.** R7 is a separate module (`src/lib/r7-assistant/`). R1's code is untouched.
2. **Do NOT route customer messages to R7.** The routing is strictly by phone match with `Tenant.ownerPhone`. If the owner's phone changes, R7 picks up the new phone.
3. **Do NOT break the existing WhatsApp webhook.** The owner-routing check is added BEFORE the existing R1 routing. If R7 is not active (AiEmployeeRoleConfig.roleId="R7".isActive=false), the owner's message falls back to R1.
4. **Do NOT use R7 for customer-facing conversations.** R7's persona is "Personal Assistant to the Owner." If a customer somehow gets the owner's phone, R7 should redirect: "I'm the owner's personal assistant. For customer queries, please message the business WhatsApp number."
5. **Do NOT implement Phase 2+ handlers in Phase 1A.** Use stubs ("This feature will be available after Phase X"). Phase 1A is about the conversation foundation only.

---

## NEXT PHASE HANDOFF

Phase 1B (Daily Briefing + Context Building) depends on:
- R7 Conversation Manager (Phase 1A) — the briefing intent handler in Phase 1A is a stub; Phase 1B replaces it with the real briefing generator.
- R7 Vertical Configs (Phase 1A) — the context builder uses `keyDataSources` from the vertical config to know which tables to query.

Phase 1B will:
1. Build the cross-vertical context builder (loads data from the vertical's ERP tables)
2. Build the LLM-powered daily briefing generator
3. Add the R7BriefingHistory Prisma model
4. Add the daily briefing cron endpoint
5. Replace Phase 1A's "briefing" stub with the real generator

---

**END OF PHASE 1A PROMPT**
