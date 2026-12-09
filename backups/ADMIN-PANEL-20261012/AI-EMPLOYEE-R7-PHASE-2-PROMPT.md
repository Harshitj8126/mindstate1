# R7 Personal Assistant — Phase 2 Implementation Prompt
## Query + Command Execution — Owner Can Ask Questions + Give Commands via WhatsApp

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.2 (Reactive Conversation), 4.1 (Reasoning Engine + Tool Grounding), 6.2 (Integration with Copilot) before starting.
> **Previous phases:** Phase 1A built R7's Conversation Manager + intent detection + WhatsApp owner routing. Phase 1B built the daily briefing + cross-vertical context builder. The "query", "command", and "insight" intent handlers in Phase 1A are stubs. This phase replaces them with real handlers.
> **Estimated effort:** 2-3 weeks, ~1,500 LOC, ~50 test assertions.
> **Goal:** After this phase, the owner can send WhatsApp messages like "how much revenue this week?" (query), "reorder 50 bags of rice from Sharma Distributors" (command), or "who are my top customers?" (insight) — and R7 answers or executes via the Copilot's 50+ tool catalogue.

---

## MISSION

Phase 1B gave the owner a daily briefing. But the owner also needs to ask ad-hoc questions and give commands. This phase builds three handlers:

1. **Query Handler** — answers factual questions ("how much revenue this week?", "what's my stock status?", "GST कितना बकाया है?") by querying the R7 context builder (from Phase 1B) + the vertical ERP.

2. **Command Handler** — parses + executes commands ("reorder 50 bags of rice", "send a broadcast to all VIP customers", "create an invoice for ₹5,000") via the Copilot's 50+ wired tools (`src/lib/copilot/tool-handlers.ts`).

3. **Insight Handler** — runs analytics queries ("who are my top customers?", "what's selling well?", "which products are expiring?") + formats the answer as a rich WhatsApp message (table, list, or summary).

---

## STEP 1 — Query Handler (`src/lib/r7-assistant/query-handler.ts`)

### 1.1 `handleR7Query(ctx: R7ConversationContext, params: R7HandleMessageParams, intentResult: R7IntentDetectionResult): Promise<R7HandlerResult>`

The query handler answers the owner's factual questions. The flow:

1. Load the R7 briefing context (from Phase 1B's `buildR7BriefingContext`) — this gives the current state (revenue, stock, khaata, etc.).
2. Detect what the owner is asking about using `intentResult.extractedEntities.requestedMetric` (from Phase 1A's intent detector):
   - "revenue" → query the revenue source per vertical (yesterday, this week, this month)
   - "stock" → query the stock source per vertical
   - "khaata" → query `getCustomersWithDues` from `kirana-customer-ledger.ts`
   - "gst" → query `kirana-gst-report.ts:generateGstReport` or `gst-report.ts`
   - "customers" → query `Customer` table (count, new, churned)
   - "profit" → query `kirana-reports.ts:getProfitReport` or vertical equivalent
   - "sales" → query the revenue source (same as "revenue")
3. Determine the time range from the owner's message:
   - "today" → today (00:00 to now)
   - "yesterday" → yesterday (00:00 to 23:59)
   - "this week" → Monday 00:00 to now
   - "this month" → 1st of month to now
   - Default → today
4. Query the relevant service with the time range.
5. Format the answer as a WhatsApp message:
   ```
   💰 Revenue this week: ₹45,200
   📦 Orders: 67
   👥 New customers: 8
   📊 Avg order value: ₹674
   ```
6. Send via `sendMessage`.

### 1.2 Per-vertical query dispatch

The query handler dispatches to the right service based on `ctx.businessType`:

| Metric | Retail/Kirana | Restaurant | Salon | Coaching | MSME | Other |
|---|---|---|---|---|---|---|
| Revenue | `OrderEvent` (sum totalAmount) + `MarketplaceOrder` (sum grandTotalPaise/100) | `RestOrder` (sum totalAmount) | `SalonInvoice` (sum totalAmount) | `CoachingFeeRecord` (sum amountPaid) | `UniversalInvoice` (sum grandTotalPaise/100) | `OrderEvent` |
| Stock | `InventoryItem` (where quantityInStock < 5) | `RestInventory` | `SalonProduct` | — | `MsmeProduct` | `InventoryItem` |
| Khaata | `getCustomersWithDues` from `kirana-customer-ledger.ts` | — | — | — | — | — |
| GST | `kirana-gst-report.ts:generateGstReport` | `gst-report.ts` | `gst-report.ts` | `gst-report.ts` | `gst-report.ts` | `gst-report.ts` |
| Customers | `Customer` (count, new, churned) | `Customer` | `SalonCustomer` | `CoachingStudent` | `Customer` | `Customer` |
| Profit | `kirana-reports.ts:getProfitReport` | `restaurant-erp/reports.ts` | `salon-revenue.ts` | — | — | `kirana-reports.ts` |

### 1.3 LLM fallback for unstructured queries

If the owner asks something the structured dispatcher can't handle (e.g. "how did my business do last Diwali?"), fall back to an LLM call:
- System prompt: "You are the Personal Assistant to a {businessType} owner. Answer their question based on the business context provided. If you don't know, say 'I'm not sure about that — let me check and get back to you.'"
- User prompt: JSON.stringify the briefing context + the owner's message.
- Use Claude 3.5 Sonnet (complex reasoning — but rare, so cost is acceptable).

---

## STEP 2 — Command Handler (`src/lib/r7-assistant/command-handler.ts`)

### 2.1 `handleR7Command(ctx: R7ConversationContext, params: R7HandleMessageParams, intentResult: R7IntentDetectionResult): Promise<R7HandlerResult>`

The command handler parses the owner's natural-language command + executes it via the Copilot's tool catalogue. The flow:

1. Parse the command using the enhanced `owner-command-parser.ts` (Step 4 below) → get the action type + parameters.
2. Map the action to a Copilot tool:
   - "reorder" → `msme.create_work_order` or direct `PurchaseRecord` creation (for retail)
   - "send broadcast" → `broadcast.create` + `broadcast.send`
   - "create invoice" → `invoice.create`
   - "approve proposal" → `approveProactiveAction` from `ai-employee-proactive-service.ts`
   - "reject proposal" → `rejectProactiveAction`
   - "send reminder" → `khata-reminder-service.ts:sendKhataPaymentReminders` (for a specific customer)
   - "settle khaata" → `POST /api/v1/kirana/khata/settle` (the khata-specific settle route from Phase 3 gap-fix)
   - "create promotion" → `asset-promotion.create` or `kirana-promotions.ts:createPromotion`
   - "generate report" → `report.generate`
3. Check the autonomy tier for the action (from `src/lib/ai-employee/configs.ts`):
   - If autonomy = "auto" → execute immediately via the Copilot's `tool-executor.ts`.
   - If autonomy = "approve" → create an `AiActionProposal` + ask the owner to confirm: "I'll {action}. Confirm? [Yes] [No]"
   - If autonomy = "never" → refuse: "I can't {action} without you doing it manually. Here's how..."
4. Execute the tool:
   - Call `tool-executor.ts:executeTool(toolSlug, args, tenantId, userId)` (the existing Copilot executor).
   - The executor handles RBAC, budget, PII redaction, and loop guard (existing Copilot infrastructure).
5. Format the result as a WhatsApp message:
   ```
   ✅ Reorder placed. 50 bags of Basmati Rice from Sharma Distributors.
      Expected delivery Thursday. PO #PO-2026-0042 sent via WhatsApp.
   ```
   Or on failure:
   ```
   ❌ I couldn't place the reorder: {error message}. Please try again or
      visit the dashboard → Purchases tab to order manually.
   ```

### 2.2 Multi-step command flow

Some commands require multiple steps (e.g. "reorder rice" needs: which rice? how much? from which supplier?):
1. R7 detects "reorder" intent + extracts "rice" as the target.
2. R7 queries the inventory for rice products: `db.inventoryItem.findMany({ where: { tenantId, name: { contains: "rice" } } })`.
3. If multiple matches → R7 sends a WhatsApp list: "Which rice? 1. Basmati (₹80/kg, stock: 4 bags) 2. Sona Masoori (₹60/kg, stock: 8 bags)".
4. Owner replies "1" → R7 sets `flowData.step = "awaiting_quantity"` + asks "How many bags?"
5. Owner replies "50" → R7 sets `flowData.step = "awaiting_supplier"` + asks "From which supplier?" + sends a list of suppliers (from `db.supplier.findMany`).
6. Owner replies "1" → R7 has all the parameters → creates a `PurchaseRecord` or calls `msme.create_work_order`.
7. R7 confirms + clears the flow.

This multi-step flow uses `ConversationState.activeFlow = "r7_command"` + `flowData` (same pattern as R1's booking flow).

### 2.3 Briefing action button handling

Phase 1B added action buttons to the daily briefing (`r7_action:reorder`, `r7_action:khaata_remind`, `r7_action:gst_review`, `r7_action:festival_prep`). This phase handles those buttons:

```typescript
// In conversation-manager.ts, handle interactive replies
if (params.isInteractiveReply && params.interactiveReplyId?.startsWith("r7_action:")) {
  const action = params.interactiveReplyId.split(":")[1]
  switch (action) {
    case "reorder":
      // Start the reorder command flow (Step 2.2)
      return handleR7Command(ctx, params, { intent: "command", confidence: 1, reasoning: "briefing_action", extractedEntities: { requestedAction: "reorder" } })
    case "khaata_remind":
      // Send khaata reminders to all overdue customers
      const { sendKhataPaymentReminders } = await import("../kirana/khata-reminder-service")
      const result = await sendKhataPaymentReminders({ tenantId: ctx.tenantId })
      return { response: `✅ Sent ${result.remindersSent} khaata reminders (${result.whatsappSent} WhatsApp delivered).`, escalated: false }
    case "gst_review":
      // Load the GST report + send it
      return handleR7Query(ctx, params, { intent: "query", confidence: 1, reasoning: "briefing_action", extractedEntities: { requestedMetric: "gst" } })
    case "festival_prep":
      // Start the festival promo creation flow (uses R5's campaign tools)
      return handleR7Command(ctx, params, { intent: "command", confidence: 1, reasoning: "briefing_action", extractedEntities: { requestedAction: "create", requestedTarget: "festival promo" } })
  }
}
```

---

## STEP 3 — Insight Handler (`src/lib/r7-assistant/insight-handler.ts`)

### 3.1 `handleR7Insight(ctx: R7ConversationContext, params: R7HandleMessageParams, intentResult: R7IntentDetectionResult): Promise<R7HandlerResult>`

The insight handler runs analytics queries + formats the answer as a rich WhatsApp message. Different from the query handler (which answers factual questions like "how much revenue?") — the insight handler answers analytical questions like "who are my top customers?" or "what's selling well?".

### 3.2 Supported insights

| Insight | What R7 does | Data source |
|---|---|---|
| "Who are my top customers?" | Queries `Customer` by `lifetimeValue` DESC, top 10. Formats as a list. | `Customer.lifetimeValue` |
| "What's selling well?" | Queries `OrderEvent` for top 10 products by quantity in the last 30 days. | `OrderEvent.items` (JSON) → aggregate by product name |
| "Which products are expiring?" | Queries `MedDrug` or `InventoryItem` for `expiryDate < 30 days from now`. | `MedDrug.expiryDate` / `InventoryItem.expiryDate` |
| "What's my profit margin?" | Queries revenue vs COGS for the current month. | `kirana-reports.ts:getProfitReport` or vertical equivalent |
| "Who hasn't visited in 3 months?" | Queries `Customer` where `lastVisitAt < 90 days ago`. | `Customer.lastVisitAt` |
| "What's my churn risk?" | Queries `Customer` where `churnRiskScore > 70`. | `Customer.churnRiskScore` (from `customer-scoring.ts`) |
| "What's my khaata aging?" | Calls `khata-analytics-service.ts:getKhataAging`. | Existing Phase 3 analytics service |
| "How's my cash flow?" | Calls `msme-cash-flow-forecast` or `kirana-reports.ts:getCashFlowReport`. | Vertical-specific |
| "What are my staff performance metrics?" | Queries staff sales/attendance/feedback. | `SalonStaff` / `RestStaffShift` / `CoachFaculty` (per vertical) |

### 3.3 Formatting

Format insights as a WhatsApp message with a summary line + a list:

```
🏆 Top 10 Customers:
1. Priya Sharma — ₹45,200 (23 orders)
2. Rajesh Kumar — ₹38,100 (19 orders)
3. Anita Patel — ₹32,500 (16 orders)
...
```

For longer insights (>1024 chars), send a summary + a dashboard link: "Full list in the dashboard → Customers tab."

---

## STEP 4 — Enhanced Owner Command Parser

Enhance the existing `src/lib/owner-command-parser.ts` to support R7's command intents. The existing parser handles 5 intents (broadcast, reminder, insight, reorder, query). Add:

| New intent | Trigger keywords | Mapped action |
|---|---|---|
| "settle_khaata" | "settle", "pay khaata", "collect dues" | Calls `settleDue` or `POST /api/v1/kirana/khata/settle` |
| "send_reminder" | "remind {customer}", "send reminder to {customer}" | Calls `sendMessage` to the customer with a payment reminder |
| "approve_proposal" | "approve {proposal}", "approve the {type}" | Calls `approveProactiveAction` from `ai-employee-proactive-service.ts` |
| "reject_proposal" | "reject {proposal}", "reject the {type}" | Calls `rejectProactiveAction` |
| "create_promotion" | "create promo", "festival promo", "discount" | Calls `kirana-promotions.ts:createPromotion` or `asset-promotion.create` |
| "generate_report" | "generate report", "monthly report", "sales report" | Calls `report.generate` Copilot tool |
| "staff_reminder" | "remind staff", "tell {staff} about {shift}" | Sends WhatsApp to staff phone |
| "check_compliance" | "GST due", "FSSAI", "compliance" | (Phase 5 — stub for now) |
| "check_competitor" | "competitor prices", "market rates" | (Phase 5 — stub for now) |

The parser uses the existing heuristic + LLM fallback pattern (from `owner-command-parser.ts`). For the LLM fallback, use Gemini Flash (fast + cheap — the parser is called on every command).

---

## STEP 5 — Tests

Create `tests/r7-phase-2.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | handleR7Query "how much revenue today" for retail | 3 (response is string + contains ₹ + revenue matches seeded OrderEvent) |
| 2 | handleR7Query "what's my stock status" for retail | 3 (response + contains stock item name + quantity) |
| 3 | handleR7Query "GST कितना बकाया है" for retail | 2 (response + contains GST amount) |
| 4 | handleR7Query "how much revenue this week" for salon | 2 (response + revenue from SalonInvoice) |
| 5 | handleR7Query "how many customers this month" | 2 (response + customer count) |
| 6 | handleR7Query with unstructured question → LLM fallback | 2 (response + contains "I'm not sure" or a real answer) |
| 7 | handleR7Command "reorder 50 bags of rice" starts multi-step flow | 3 (updatedFlow="r7_command" + flowData.step="awaiting_quantity" + response asks for quantity) |
| 8 | handleR7Command multi-step: rice → quantity → supplier → PurchaseRecord created | 4 (PurchaseRecord created + confirmation message + flow cleared + response contains PO number) |
| 9 | handleR7Command "send broadcast to all VIP customers" creates AiActionProposal | 3 (proposal created + proposalType="broadcast" + owner asked to confirm) |
| 10 | handleR7Command "approve the Diwali promo" approves the proposal | 3 (proposal status="executed" + broadcast created + confirmation message) |
| 11 | handleR7Command "reject the reorder" rejects the proposal | 2 (proposal status="rejected" + confirmation message) |
| 12 | handleR7Command "settle khaata for Priya" calls settleDue | 3 (settleDue called + ledger entry written + confirmation message) |
| 13 | handleR7Command with autonomy="approve" creates proposal (not auto-execute) | 2 (proposal created + not executed) |
| 14 | handleR7Command with autonomy="auto" executes immediately | 2 (no proposal + action executed) |
| 15 | handleR7Command with autonomy="never" refuses | 2 (response contains "can't" + no action taken) |
| 16 | handleR7Insight "who are my top customers" returns top 10 | 3 (response + contains customer names + sorted by LTV DESC) |
| 17 | handleR7Insight "what's selling well" returns top products | 3 (response + contains product names + quantities) |
| 18 | handleR7Insight "who hasn't visited in 3 months" returns churned customers | 2 (response + customer names with lastVisitAt > 90 days ago) |
| 19 | handleR7Insight "what's my khaata aging" calls khata-analytics | 2 (response + contains aging buckets) |
| 20 | Briefing action button "r7_action:reorder" starts the reorder flow | 2 (updatedFlow="r7_command" + response asks for product) |
| 21 | Briefing action button "r7_action:khaata_remind" sends reminders | 2 (reminders sent + confirmation message) |
| 22 | Briefing action button "r7_action:gst_review" returns GST info | 2 (response + contains GST amount) |
| 23 | Enhanced owner-command-parser parses "settle khaata for Priya" | 2 (intent="settle_khaata" + target="Priya") |
| 24 | Enhanced owner-command-parser parses "approve the Diwali promo" | 2 (intent="approve_proposal" + target="Diwali promo") |
| 25 | Enhanced owner-command-parser LLM fallback for ambiguous commands | 2 (intent detected + confidence > 0.5) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT auto-execute financial commands without owner approval.** Commands that involve money (create invoice > ₹10,000, pay supplier, file GST return) MUST have autonomy="approve" — the owner must confirm before execution. The autonomy map is in `src/lib/ai-employee/configs.ts` (R7's config).
2. **Do NOT bypass the Copilot's tool executor.** All command execution goes through `tool-executor.ts` — which handles RBAC, budget tracking, PII redaction, and loop guard. R7 does NOT call `db.*` directly for command execution.
3. **Do NOT send customer phone numbers in query/insight responses without redaction.** Show "Priya S. (+91****6543)" not the full number.
4. **Do NOT forget the multi-step flow state.** If the owner starts a "reorder" flow + then asks "what's my revenue today?" (a query), R7 should answer the query + then return to the reorder flow (or ask "Do you want to continue the reorder?"). The flow state is in `ConversationState.flowData`.
5. **Do NOT use expensive LLMs for simple queries.** "How much revenue today?" is a structured query — no LLM needed (just a DB query). Use the LLM only for unstructured queries that the dispatcher can't handle.

---

## NEXT PHASE HANDOFF

Phase 3 (Proactive Detection + Multi-Agent Orchestration) depends on:
- R7 Context Builder (Phase 1B) — the proactive detector uses the context to detect problems
- R7 Conversation Manager (Phase 1A) — the orchestrator routes detected problems to R1-R6

Phase 3 will:
1. Build 12 problem-type detectors (stock-out, khaata overdue, revenue anomaly, etc.)
2. Build the proactive cron endpoint (runs every 15 min)
3. Build the multi-agent orchestrator (publishes events to the AI Employee event bus → routes to R1-R6)
4. Build cross-vertical anomaly detection (replaces salon-only `detectAnomalies`)

---

**END OF PHASE 2 PROMPT**
