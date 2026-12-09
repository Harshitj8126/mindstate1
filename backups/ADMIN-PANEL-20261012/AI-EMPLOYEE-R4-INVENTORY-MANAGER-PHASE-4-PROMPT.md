# R4 Inventory Manager — Phase 4 Implementation Prompt
## Slow-Stock + Expiry Clearance + R5 Delegation + Festival Prebuy

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.6 (Cross-Agent Coordination — R4 → R5 delegation), 5.2 (Integration with R5 Marketer), 10 (ROI Tracking — expiry prevented + overstock cleared).
> **Previous phases:** Phase 1A built the stock intelligence engine. Phase 1B added PO/GRN execution. Phase 2 added demand forecasting + event bus. Phase 3 added vertical-specific extensions + R5 → R4 broadcast.sent handler. This phase adds the R4 → R5 delegation flow (slow-stock + expiry clearance → R5 creates the clearance broadcast) + the festival prebuy bulk PO + the every-15-min stock-check cron.
> **Estimated effort:** 1.5 weeks, ~900 LOC, ~35 test assertions.
> **Goal:** After this phase, when R4 detects slow-moving or expiring stock, it delegates to R5 to create a clearance broadcast. When R4 detects a festival prebuy opportunity, it creates a single bulk PO grouped by supplier. R4 also runs an every-15-min cron for urgent stock-out alerts + active PO delivery status checks.

---

## MISSION

Phases 1A-3 gave R4 the ability to detect stock issues, generate reorder proposals, execute PO/GRN, forecast demand, optimize reorder points, handle vertical-specific quirks, and react to R5's broadcasts. But when R4 detects slow-moving or expiring stock, the optimal action is a **clearance broadcast** to the customer base — and R5 is the AI Employee that generates broadcasts. Phase 4 adds the R4 → R5 delegation flow: R4 creates a `slow_stock_discount` (or `expiry_clearance`) AiActionProposal, and on owner approval, R4 calls R5's `generateBroadcastContent` + creates a `broadcast` AiActionProposal on R5's behalf. Phase 4 also adds the festival prebuy bulk PO (group all festival-demand products into one PO per supplier) + the every-15-min stock-check cron for urgent alerts.

This is the **R4 → R5 coordination + festival prebuy + real-time urgent alerts** layer.

---

## STEP 1 — Slow-Stock Handler (`src/lib/r4-inventory/slow-stock-handler.ts`)

### 1.1 `handleSlowStockOpportunity(tenantId, opportunity): Promise<string | null>`

Called from the daily tick cron for `slow_moving` opportunities (Phase 1A's `detectSlowMoving`):

1. Compute the discount: `15% if lastSoldAt > 60-90 days, 25% if 90-180 days, 40% if > 180 days`.
2. Determine the target audience:
   - For salon retail products: customers who previously bought this product (query `OrderEvent.items` for the product name + return the customer IDs).
   - For retail/electronics/msme: the "Regular" + "High-LTV" segments (from R5's auto-segmentation).
   - For restaurant: skip (restaurant slow-moving = wastage, not a discount broadcast).
3. Create an `AiActionProposal` with:
   - `proposalType: "slow_stock_discount"`
   - `roleId: "R4"`
   - `actionData: { source: "r4_inventory", opportunityType: "slow_moving", productId, productName, productType, currentStock, discount, targetAudience, estimatedValue: currentStock × unitCost × (1 - discount/100) }`
   - `priority: "low"`
4. Publish `review.draft_ready` (R7 includes in the briefing).

### 1.2 `executeApprovedSlowStockDiscountProposal(tenantId, proposalId): Promise<{ broadcastProposalId?, error? }>`

Called from `approval-workflow.ts:routeExecution` when `actionData.source === "r4_inventory"` + `proposalType === "slow_stock_discount"`:

1. Load the R4 proposal + parse `actionData` (productId, productName, discount, targetAudience).
2. Construct an `R5Opportunity` (R5's opportunity type) with:
   - `type: "slow_stock"` (R5's slow_stock opportunity type)
   - `actionType: "broadcast"`
   - `actionData: { productId, productName, offer: "${discount}% off ${productName}", audienceType: "segment", audienceFilter: { segment: targetAudience } }`
3. Call R5's `generateBroadcastContent(tenantId, r5Opportunity, businessName, language)` (from `r5-marketer/broadcast-generator.ts`) to generate the WhatsApp broadcast content.
4. Create an `AiActionProposal` on R5's behalf with:
   - `roleId: "R5"`
   - `proposalType: "broadcast"`
   - `actionData: { source: "r5_marketer", opportunityType: "slow_stock", content: <generated content>, productId, productName, audienceType, audienceFilter }`
   - `autonomyTier: 2` (still approval-gated — the owner must approve the broadcast separately)
   - `priority: "medium"`
5. Update the R4 proposal: `status: "executed"`, `executionResultJson: { delegatedToR5: true, r5ProposalId }`.
6. Publish `review.draft_ready` for the R5 proposal (R7 includes "New slow-stock clearance broadcast ready for review" in the next briefing).
7. Return `{ broadcastProposalId: r5ProposalId }`.

### 1.3 Why delegate instead of R4 creating the broadcast directly?

R5 owns the broadcast infrastructure (broadcast-service, broadcast-executor, performance-tracker, learning-service for broadcast approval rates). R4 doesn't duplicate this. By creating an R5 proposal on R5's behalf, R4 reuses R5's entire broadcast pipeline + R5's learning service tracks the broadcast's approval rate (so R5 learns which clearance broadcasts the owner approves vs rejects).

---

## STEP 2 — Expiry Clearance Handler (`src/lib/r4-inventory/expiry-clearance-handler.ts`)

### 2.1 `handleExpiryClearanceOpportunity(tenantId, opportunity): Promise<string | null>`

Called from the daily tick cron for `expiry_alert` opportunities:

1. Compute the discount: `10% if 30-15 days left, 20% if 15-7 days, 40% if ≤7 days`.
2. For medical_store: per-batch expiry clearance (use the `batchId` from Phase 1A's `getExpiringItems`).
3. Determine the target audience: customers who previously bought this product (query `OrderEvent.items`).
4. Create an `AiActionProposal` with `proposalType: "expiry_clearance"`, `priority: "high"` if ≤7 days else `"medium"`.
5. Publish `review.draft_ready`.

### 2.2 `executeApprovedExpiryClearanceProposal(tenantId, proposalId): Promise<{ broadcastProposalId?, error? }>`

Same pattern as `executeApprovedSlowStockDiscountProposal` (Step 1.2):
1. Construct an R5Opportunity with `type: "slow_stock"` (R5's slow_stock handler covers both slow-moving + expiry clearance — the offer wording differs but the broadcast pipeline is the same).
2. The R5Opportunity's `actionData.offer` includes the urgency: `"⚠️ Limited time: ${discount}% off ${productName} — expires in ${days} days. Reply YES to claim."`.
3. Call `generateBroadcastContent` + create an R5 broadcast proposal.
4. Update the R4 proposal + publish `review.draft_ready` for the R5 proposal.

### 2.3 Pharmacy-specific: per-batch expiry clearance

For medical_store, the `expiry_clearance` proposal includes the `batchId`. The R5 broadcast message mentions the specific batch (e.g., "Batch BX234 expires in 7 days — 40% off"). After the broadcast is sent + the batch is cleared (sold out via the broadcast), R4 marks the `MedBatch` as `cleared: true` + adjusts the `MedDrug.stockQuantity` (deduct the cleared batch's quantity).

---

## STEP 3 — Festival Prebuy Handler (`src/lib/r4-inventory/festival-prebuy-handler.ts`)

### 3.1 `handleFestivalPrebuyOpportunity(tenantId, opportunity): Promise<string | null>`

Called from the daily tick cron for `festival_prebuy` opportunities (Phase 2's `detectFestivalPrebuy`):

1. Load the festival from `kirana-festivals.ts` (match by `festivalName` from the opportunity's `actionData`).
2. Find all products in the tenant's inventory whose `category` matches the festival's `demandSignals` AND `current_stock < baseline_velocity × (festival.daysUntil + 7) × festival.multiplier` (insufficient stock for the festival).
3. Group the products by `supplierId` (so R4 creates one PO per supplier, not one PO per product).
4. For each supplier group, create a single `festival_prebuy` AiActionProposal:
   - `proposalType: "festival_prebuy"`
   - `actionData: { source: "r4_inventory", opportunityType: "festival_prebuy", festivalName, daysUntil, multiplier, supplierId, supplierName, items: [{ productId, productName, suggestedQty, unitCost, lineTotal }], totalCost }`
   - `priority: "medium"` (festival prebuy is important but not urgent — the owner has 14 days to approve).
5. Publish `review.draft_ready` (R7 includes "Festival prebuy PO ready for <festivalName>: <N> items from <supplierName>, total ₹<X>" in the briefing).

### 3.2 `executeApprovedFestivalPrebuyProposal(tenantId, proposalId): Promise<{ poId?, error? }>`

Called from `routeExecution` when `proposalType === "festival_prebuy"`:

1. Load the R4 proposal + parse `actionData` (supplierId, items, festivalName).
2. Call `createPurchaseOrderMulti(tenantId, businessType, items, supplierId, { createdBy: "R4", notes: "Festival prebuy for <festivalName>" })`.
3. Update the proposal: `status: "executed"`, `executionResultJson: { poId, festivalName }`.
4. Create `R4InventoryPerformance` rows for each product in the PO (linked by `purchaseOrderId`).
5. Publish `po.drafted` (R6 will check compliance) + `review.draft_ready` (R7 includes "Festival prebuy PO created: <festivalName> — ₹<total> from <supplierName>" in the briefing).
6. Return `{ poId }`.

### 3.3 Dedup

Don't create duplicate `festival_prebuy` proposals for the same festival + same supplier within 7 days. Check `AiActionProposal` rows with `opportunityType: "festival_prebuy"` + `festivalName` + `supplierId` + within 7 days.

---

## STEP 4 — Overstock Clearance Handler (`src/lib/r4-inventory/overstock-handler.ts`)

### 4.1 `handleOverstockOpportunity(tenantId, opportunity): Promise<string | null>`

Called from the daily tick cron for `overstock` opportunities:

1. Compute the discount: `30% if stock > 3× reorderLevel + 60-90 days no sale, 50% if > 90 days, 70% if > 180 days`.
2. Determine the action: clearance broadcast (delegate to R5) OR return-to-supplier (if the supplier accepts returns — check `Supplier.returnPolicy` if it exists, or default to clearance broadcast).
3. Create an `AiActionProposal` with `proposalType: "overstock_clearance"` (for clearance) OR `"return_to_supplier"` (for return), `priority: "low"`.
4. Publish `review.draft_ready`.

### 4.2 `executeApprovedOverstockClearanceProposal` + `executeApprovedReturnToSupplierProposal`

Same R5 delegation pattern as slow-stock (Step 1.2). For return-to-supplier: create a `PurchaseReturn` (using `kirana-purchase-returns.ts:createPurchaseReturn`) with `reason: "Overstock return"`.

---

## STEP 5 — Every-15-Min Stock-Check Cron (`src/app/api/v1/cron/r4-stock-check/route.ts`)

### 5.1 `runCron()`

Auth via `?secret=R4_CRON_SECRET`. For each tenant with R4 active:

1. **Re-register event subscriptions** (idempotent): `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()`.
2. **Urgent stock check**: for each `stockLevels` item where `daysToOut < 3` (urgent — stock-out within 3 days) AND no pending PO exists for this product → call `generateReorderProposal` with `opportunityType: "stock_out_imminent"`, `priority: "high"`.
3. **Active PO delivery status check**: for each `PurchaseOrder` (per-vertical dispatch) with `status: "sent"` + `expectedDate < now + 1 day` (due to arrive today or tomorrow) → check if a `GoodsReceivedNote` exists. If not, create a `grn` AiActionProposal (the owner can record the delivery — Phase 1B's `executeApprovedGrnProposal` handles the actual GRN).
4. **Recall alert check**: for each `ElecProduct` with `recallAlert: true` + no existing `return_to_supplier` proposal → call `quarantineRecallAlert` (Phase 3) + create a return_to_supplier proposal.
5. **BIS cert expiry check**: for each `ElecProduct` with `bisCertExpiry < now + 7 days` (urgent — expiring within a week) + no existing `bis_expiry` proposal → call `generateBisExpiryAlert` (Phase 3).
6. **Return** `{ ok, tenantsProcessed, urgentReordersProposed, grnProposalsCreated, recallAlertsHandled, bisExpiryAlertsHandled, errors }`.

### 5.2 Why every 15 min?

R7's `proactive-detector.ts:detectStockOut` already runs every 15 min + emits `stock.critical` events (which R4 subscribes to in Phase 2). But R7's stock.critical handler in R4 (Phase 2) generates reorders for `stock_out_imminent` (days-to-out < supplier lead time, typically 7+ days). The Phase 4 every-15-min cron catches the **urgent** case (days-to-out < 3 days) — where the stock-out is imminent + the owner needs a same-day decision. This is a defense-in-depth layer on top of R7's events + R4's Phase 2 event handler.

---

## STEP 6 — Tests

Create `tests/r4-phase-4.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `handleSlowStockOpportunity` creates a slow_stock_discount proposal with the right discount | 3 (15% for 60-90d, 25% for 90-180d, 40% for >180d) |
| 2 | `handleSlowStockOpportunity` determines the target audience correctly | 3 (salon = previous buyers, retail = Regular+High-LTV segments, restaurant = skipped) |
| 3 | `executeApprovedSlowStockDiscountProposal` calls R5's `generateBroadcastContent` + creates an R5 broadcast proposal | 6 (R5 opportunity constructed correctly, R5's generateBroadcastContent called, R5 broadcast proposal created with roleId=R5, R4 proposal marked executed, review.draft_ready published for R5, R4 executionResultJson has delegatedToR5=true) |
| 4 | `handleExpiryClearanceOpportunity` creates an expiry_clearance proposal with the right discount | 3 (10% for 30-15d, 20% for 15-7d, 40% for ≤7d) |
| 5 | `handleExpiryClearanceOpportunity` for medical_store includes the batchId | 2 (per-batch proposal, batch number in description) |
| 6 | `executeApprovedExpiryClearanceProposal` creates an R5 broadcast with urgency wording | 4 (R5 broadcast content includes "Limited time", "expires in N days", discount %, productId) |
| 7 | `handleFestivalPrebuyOpportunity` groups products by supplier into a single PO | 5 (correct festival match, products filtered by demand signals, grouped by supplier, single proposal per supplier, items array has all products) |
| 8 | `handleFestivalPrebuyOpportunity` dedup within 7 days for same festival + supplier | 2 (skips duplicate, existing proposal not duplicated) |
| 9 | `executeApprovedFestivalPrebuyProposal` creates a PO with all items + R4InventoryPerformance rows | 5 (PO created, all items in one PO, notes includes festival name, R4InventoryPerformance row per item, po.drafted + review.draft_ready published) |
| 10 | `handleOverstockOpportunity` chooses clearance vs return-to-supplier based on supplier policy | 3 (clearance broadcast when no return policy, return_to_supplier when supplier accepts returns, correct discount) |
| 11 | `executeApprovedOverstockClearanceProposal` delegates to R5 (clearance broadcast) | 2 (R5 proposal created, R4 proposal executed) |
| 12 | `executeApprovedReturnToSupplierProposal` creates a PurchaseReturn | 3 (PurchaseReturn created, reason="Overstock return", stock adjusted on approval) |
| 13 | Every-15-min stock-check cron generates urgent reorders for days-to-out < 3 | 3 (only urgent items, priority=high, no pending PO exists) |
| 14 | Every-15-min cron creates grn proposals for POs due to arrive today/tomorrow | 3 (correct PO filter, grn proposal created, no duplicate grn proposal if one already exists) |
| 15 | Every-15-min cron handles recall alerts | 3 (product quarantined, return_to_supplier proposal created, no duplicate if existing) |
| 16 | Every-15-min cron handles BIS cert expiry within 7 days | 2 (only ≤7d urgency, no duplicate if existing) |
| 17 | Every-15-min cron re-registers event subscriptions (serverless cold-start fix) | 2 (initializeCrossRoleSubscriptions called, initializeR4EventSubscriptions called) |
| 18 | End-to-end: slow-moving detector → R4 proposal → owner approves → R5 broadcast proposal → owner approves R5 broadcast → broadcast sent → R4 receives broadcast.sent → R4 demand spike prediction → R4 reorder proposal | 8 (R4 slow_stock proposal created, R5 broadcast proposal created on R4 approval, R5 broadcast sent on owner approval, R4 receives broadcast.sent event, R4 demand spike computed, R4 reorder proposal created, closed loop verified) |
| 19 | All source files exist + exports | 8 (slow-stock-handler, expiry-clearance-handler, festival-prebuy-handler, overstock-handler, r4-stock-check route, 4 new executor functions in approval-workflow) |

Total: ~35 assertions.

---

## CRITICAL — Do Not

1. **Do NOT create the R5 broadcast proposal with `status: "executed"`.** R4 creates the R5 proposal with `status: "pending"` — the owner must approve the R5 broadcast separately (the broadcast goes to customers — it's a customer-facing action that requires explicit approval). R4's `slow_stock_discount` approval creates the R5 proposal; the owner then approves the R5 broadcast to actually send it.
2. **Do NOT delegate to R5 for restaurant slow-moving stock.** Restaurant slow-moving stock is wastage (perishable) — the action is a wastage log + menu update, not a clearance broadcast. Skip restaurant in `handleSlowStockOpportunity`.
3. **Do NOT over-discount.** The maximum clearance discount is 70% (overstock > 180 days). Don't go higher — the margin would be negative.
4. **Do NOT create duplicate festival prebuy POs.** Dedup within 7 days for the same festival + supplier (Step 3.3). The owner has 14 days to approve; the dedup window of 7 days prevents R4 from creating a new proposal every day until the owner approves.
5. **Do NOT auto-execute the recall alert return.** The `return_to_supplier` proposal for recall alerts is `autonomyTier: 2` — the owner must verify the recall reason + the qty before approving the return to the supplier.
6. **Do NOT skip the every-15-min cron's event subscription re-registration.** This cron runs most frequently — it's the primary defense against serverless cold-start losing the in-process EventEmitter subscribers.
7. **Do NOT break R5's broadcast pipeline.** R4's delegation to R5 uses R5's public API (`generateBroadcastContent` + `createProposal`). Don't modify R5's internal functions. If R5's API changes in the future, R4's delegation should still work via the public API.

---

## NEXT PHASE HANDOFF

Phase 5 (Analytics + ROI + Learning + Stock Optimization) depends on:
- The proposal execution history from Phases 1B-4 (for ROI computation + learning).
- The R4InventoryPerformance rows from Phases 1B-4 (for forecast accuracy + stock optimization).
- The festival prebuy + slow-stock + expiry clearance flows from Phase 4 (for ROI tracking — stock-outs avoided, expiry prevented, overstock cleared).

Phase 5 will:
1. Add `roi-service.ts` (monthly inventory ROI computation).
2. Add `learning-service.ts` (trackProposalOutcome + computeR4Preferences + shouldSuppressDetector).
3. Add `forecast-accuracy-tracker.ts` (compares R4StockForecast.predictedDemand vs actual demand → updates R4InventoryPerformance.forecastErrorPct).
4. Add `stock-optimizer.ts` (uses forecastErrorPct to adjust safety stock → adjusts reorder points).
5. Hook `trackProposalOutcome` into `approval-workflow.ts:approveProposal` + `rejectProposal` (for R4 proposals — replaces the Phase 1B stub).

---

**END OF PHASE 4 PROMPT**
