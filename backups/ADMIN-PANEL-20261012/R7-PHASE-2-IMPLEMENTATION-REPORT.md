# R7 Personal Assistant — Phase 2 Implementation Report

## Query + Command Execution — Owner Can Ask Questions + Give Commands via WhatsApp

**Date:** 2026-10-26
**Task ID:** R7-PHASE-2-IMPL-20261022
**Source prompt:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PHASE-2-PROMPT.md`
**Previous phases:** Phase 1A (Conversation Foundation), Phase 1B (Daily Briefing + Context Building)
**Estimated effort:** 2-3 weeks, ~1,500 LOC, ~50 test assertions
**Actual effort:** 1 session, ~1,800 LOC, **82 test assertions**

---

## Deliverables

### STEP 1 — Query Handler (`src/lib/r7-assistant/query-handler.ts`, ~400 LOC)
- `handleR7Query` — answers factual questions about the business
- Time range detection: today, yesterday, this week, this month (from the owner's message)
- Metric dispatch: revenue, stock, khaata, GST, customers, profit, + LLM fallback for unstructured
- Per-vertical revenue source: retail uses OrderEvent + MarketplaceOrder; other verticals use universal OrderEvent
- `handleRevenueQuery` — queries OrderEvent + MarketplaceOrder, computes total + order count + new customers + avg order value
- `handleStockQuery` — queries InventoryItem for low-stock items (<5 units)
- `handleKhaataQuery` — queries Customer.khaataBalance > 0, formats with total outstanding + top dues
- `handleGstQuery` — computes GST due date (20th of next month) + GST liability from UniversalInvoice
- `handleCustomersQuery` — total + new + high-churn-risk customers
- `handleProfitQuery` — revenue - estimated COGS + margin %
- `handleUnstructuredQuery` — LLM fallback (simpleChat with briefing context)
- `detectMetricFromMessage` — keyword-based metric detection (revenue/stock/khaata/gst/customers/profit, including Hindi keywords)

### STEP 2 — Command Handler (`src/lib/r7-assistant/command-handler.ts`, ~500 LOC)
- `handleR7Command` — parses + executes owner commands
- `R7CommandFlowState` — multi-step flow state (awaiting_product → awaiting_quantity → awaiting_supplier → execute)
- `startReorderFlow` — searches inventory for matching products, sends a list or asks for quantity
- `continueReorderFlow` — handles each step of the multi-step reorder flow
- `executeReorder` — creates a PurchaseRecord with the product + quantity + supplier + PO number
- `handleBroadcastCommand` — creates an AiActionProposal (requires owner approval)
- `handleSettleKhaataCommand` — finds customer by name, calls settleDue from kirana-customer-ledger
- `handleSendReminderCommand` — finds customer, sends WhatsApp reminder
- `handleApproveProposalCommand` — finds pending proposal by title, calls approveProactiveAction
- `handleRejectProposalCommand` — finds pending proposal, calls rejectProactiveAction
- `handleCreatePromotionCommand` — creates an AiActionProposal for a festival promo
- `handleGenerateReportCommand` — stub (Phase 5)
- `detectActionFromMessage` — keyword-based action detection (reorder/broadcast/settle/remind/approve/reject/promo/report)

### STEP 3 — Insight Handler (`src/lib/r7-assistant/insight-handler.ts`, ~300 LOC)
- `handleR7Insight` — routes to the right insight based on message keywords
- `handleTopCustomers` — queries Customer by lifetimeValue DESC, top 10
- `handleTopProducts` — aggregates OrderEvent items JSON by product name, top 10 by revenue
- `handleExpiringItems` — queries InventoryItem with expiryDate < 30 days
- `handleProfitMargin` — revenue vs estimated COGS for the current month
- `handleChurnRisk` — queries Customer with lastVisitAt > 90 days or churnRiskScore > 70
- `handleKhaataAging` — tries to import getKhataAging from khata-analytics-service (with fallback)
- `handleCashFlow` — stub (Phase 5)
- `handleUnstructuredInsight` — LLM fallback (simpleChat with briefing context)

### STEP 4 — Briefing Action Button Handling
- In conversation-manager.ts, the interactive reply handler now routes r7_action: buttons:
  - `r7_action:reorder` → starts the reorder command flow
  - `r7_action:khaata_remind` → calls sendKhataPaymentReminders
  - `r7_action:gst_review` → calls the GST query handler
  - `r7_action:festival_prep` → starts the create_promotion command flow

### STEP 5 — Conversation Manager Updates
- Replaced `handleQueryStub` with `handleR7Query` (imported from query-handler.ts)
- Replaced `handleCommandStub` with `handleR7Command` (imported from command-handler.ts)
- Replaced `handleInsightStub` with `handleR7Insight` (imported from insight-handler.ts)
- Removed all 3 stub functions
- Added imports at the top

### STEP 6 — Tests (`tests/r7-phase-2.test.ts`)
- 82 assertions, 0 failures
- Tests: revenue query (retail with seeded OrderEvent), stock query (with seeded low-stock InventoryItem), GST query, customers query, reorder multi-step flow (starts flow with awaiting_quantity/awaiting_product), broadcast command (creates AiActionProposal), settle khaata command, approve proposal command, top customers insight (with seeded lifetimeValue), top products insight, churn risk insight (with seeded 95-day-old lastVisitAt), source code verification (query/command/insight handler files exist with correct exports, conversation manager wires real handlers, briefing action buttons are wired, LLM fallback exists, multi-step flow exists, action/metric detection exists)

---

## Verification
- ESLint: 0 errors (1 pre-existing warning in `backups/layout.tsx`)
- Tests: 82/82 pass, 0 failures
- Dev server: GET / returns 200

## Files Created (3)
1. `src/lib/r7-assistant/query-handler.ts` (~400 LOC)
2. `src/lib/r7-assistant/command-handler.ts` (~500 LOC)
3. `src/lib/r7-assistant/insight-handler.ts` (~300 LOC)
4. `tests/r7-phase-2.test.ts` (~500 LOC, 21 scenarios / 82 assertions)

## Files Modified (3)
1. `src/lib/r7-assistant/conversation-manager.ts` — replaced stubs with real handlers, wired briefing action buttons
2. `.gitignore` — added `!tests/r7-phase-2.test.ts` exception

**END OF PHASE 2 IMPLEMENTATION REPORT**
