# R4 Inventory Manager — Phase 3 Implementation Prompt
## Multi-Vertical Extensions + Cross-Agent Coordination

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.5 (Multi-Vertical-Specific Logic), 3.6 (Cross-Agent Coordination), 5 (Integration Points), 10 (ROI Tracking).
> **Previous phases:** Phase 1A built the stock intelligence engine. Phase 1B added PO/GRN execution. Phase 2 added demand forecasting + reorder point optimization + event bus subscriptions. This phase adds vertical-specific inventory logic (pharmacy FEFO + DPCO, restaurant perishable + branch-level, salon professional/retail split, MSME BOM, electronics serial + recall + BIS) + cross-agent coordination (R5 → R4 broadcast.sent handler for demand prediction).
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** After this phase, R4 handles each vertical's unique inventory quirks with vertical-specific reorder logic, supplier selection, expiry tracking, and recall handling. R4 also reacts to R5's broadcast.sent events to predict demand spikes from marketing campaigns.

---

## MISSION

Phases 1A-2 gave R4 a generic inventory intelligence engine + PO/GRN execution + demand forecasting + event bus subscriptions. But each vertical has unique quirks (pharmacy has DPCO price control + cold-chain + FEFO batch picking; restaurant has daily perishable + branch-level; salon has professional vs retail split; MSME has BOM-driven raw material reorder; electronics has serial tracking + recall alert + BIS cert expiry). Phase 3 adds vertical-specific extensions + the cross-agent R5 → R4 coordination for demand-spike prediction from broadcasts.

This is the **vertical depth + cross-agent coordination** layer that makes R4 work correctly for each Indian SMB vertical.

---

## STEP 1 — Pharmacy Extensions (`src/lib/r4-inventory/pharmacy-extensions.ts`)

### 1.1 FEFO Batch Picking

`getFefoBatch(tenantId, drugId): Promise<MedBatch | null>` — returns the soonest-expiring batch for a given MedDrug. Used by:
- The `medDrug` case in `vertical-dispatchers.ts:getStockLevels` (so the StockFact's `expiryDate` reflects the soonest-expiring batch, not the drug-level `expiryDate`).
- The `medDrug` case in `vertical-dispatchers.ts:getExpiringItems` (returns per-batch expiry, not drug-level).
- The pharmacy reorder proposal generator (Step 1.2) — when computing `suggestedQty`, account for the existing batch stock that will expire before the new PO arrives.

### 1.2 DPCO Ceiling Price Check

`isDPCOReorderProfitable(tenantId, drugId, suggestedQty, unitCost): Promise<{ profitable: boolean; reason: string }>`:
1. Load the `MedDrug.dpcoScheduled` + `MedDrug.ceilingPrice`.
2. If `dpcoScheduled === false` → return `{ profitable: true, reason: "Not DPCO-scheduled" }`.
3. If `unitCost > ceilingPrice` → return `{ profitable: false, reason: "Unit cost (₹X) > DPCO ceiling price (₹Y) — negative margin" }`.
4. Else → return `{ profitable: true, reason: "Within DPCO ceiling" }`.

Used by `generateReorderProposal` for medical_store: if `isDPCOReorderProfitable` returns `false`, skip the reorder + log an AiActionLog row (actionType: `reorder_skipped_dpco`).

### 1.3 Cold-Chain Shipping Instructions

`getColdChainShippingNote(drugId): string | null`:
1. Load `MedDrug.scheduleC` (cold-chain flag).
2. If `scheduleC === true` → return `"⚠️ Cold-chain item — maintain 2-8°C during transport. Use insulated packaging + ice packs."`.
3. Else → return `null`.

Used by `createPurchaseOrderMulti` for medical_store: if the drug is `scheduleC`, add the cold-chain note to the PO's `notes` field.

### 1.4 Near-Expiry Discount Proposal

`generateNearExpiryDiscountProposal(tenantId, batchId): Promise<string | null>`:
1. Load the `MedBatch` (batchId) + its `MedDrug`.
2. If `batch.expiryDate > now + 30 days` → return null (not near expiry).
3. Compute the discount: `5% if 30-15 days left, 15% if 15-7 days, 30% if ≤7 days`.
4. Create an `AiActionProposal` with `proposalType: "expiry_clearance"`, `actionData: { source: "r4_inventory", opportunityType: "expiry_clearance", productId: drugId, batchId, discount, expiryDate, currentQty: batch.quantity }`.
5. On approval, Phase 4's `executeApprovedExpiryClearanceProposal` delegates to R5 (creates a broadcast on R5's behalf).

### 1.5 Pharmacy Reorder Refinement

Modify `generateReorderProposal` (from Phase 1B) to call:
- `isDPCOReorderProfitable` → skip if not profitable (PRD §13 Do Not #5).
- `getFefoBatch` → if the soonest-expiring batch will expire before the new PO arrives, reduce `suggestedQty` by the expiring batch's quantity (the expiring batch will become dead stock — don't reorder what's already there).

---

## STEP 2 — Restaurant Extensions (`src/lib/r4-inventory/restaurant-extensions.ts`)

### 2.1 Daily Perishable Same-Day Reorder

`detectPerishableSameDayReorder(tenantId, branchId): Promise<R4Opportunity[]>`:
1. Load `RestInventory` rows for the branch where `category = "perishable"` (e.g., fresh produce, dairy, meat).
2. For each item where `currentStock <= reorderPoint` AND the item is needed for today's expected orders (based on the day-of-week average).
3. Return R4Opportunity with `severity: "high"`, `priority: "high"`, `suggestedQty = reorderQty × 2` (double the default — perishables need same-day delivery).
4. The PO's `expectedDate` is set to today (not `now + lead_time_days` — the supplier must deliver same-day).

### 2.2 Branch-Level Inventory

`getStockLevelsForBranch(tenantId, branchId): Promise<StockFact[]>`:
- Filters `RestInventory` by `branchId` (the existing `getStockLevels` returns all branches).
- Used by the daily tick cron when the tenant has multiple branches — R4 generates per-branch reorder proposals (don't reorder for branch A if branch B has surplus).

### 2.3 Par-Level Red Alert

`detectParLevelRedAlert(ctx): R4Opportunity[]`:
- For each `RestInventory` item where `currentStock <= parLevelRed` (the 3-tier par-level system: green/yellow/red).
- Return R4Opportunity with `severity: "high"`, `priority: "high"`, `suggestedQty = parLevelGreen - currentStock` (refill to the green level).

### 2.4 Aggregator-Demand-Driven Reorder (future enhancement — Phase 3 stub)

`detectAggregatorDemandSpike(tenantId, branchId): Promise<R4Opportunity[]>`:
- Stub for Phase 3 — returns `[]`. The full implementation (Phase 4 or later) integrates with Zomato/Swiggy order spikes to predict ingredient demand spikes.
- Document in PRD §12 edge cases: "Aggregator-demand-driven reorder is a future enhancement — R4 will integrate with Zomato/Swiggy webhooks to detect order spikes for ingredients."

---

## STEP 3 — Salon Extensions (`src/lib/r4-inventory/salon-extensions.ts`)

### 3.1 Professional vs Retail Stock Split

`getSalonStockByType(tenantId): Promise<{ professional: StockFact[]; retail: StockFact[] }>`:
- Splits `SalonProduct` rows by `inventoryType` ("professional" vs "retail").
- Professional stock is auto-deducted on service completion (via `SalonStockMovement` with `type: "service_deduct"`).
- Retail stock is POS-deducted (via `SalonStockMovement` with `type: "pos_sale"`).
- Used by `getStockLevels` for salon — returns the union (both types) but the `lastSoldAt` field reflects the most recent movement of either type.

### 3.2 Slow-Moving Retail Detection

`detectSlowMovingRetail(tenantId, days = 60): Promise<R4Opportunity[]>`:
- For each `SalonProduct` where `inventoryType === "retail"` AND `lastSoldAt > now - 60 days` (or null).
- Return R4Opportunity with `type: "slow_moving"`, `actionType: "slow_stock_discount"` (Phase 4 delegates to R5 for the clearance broadcast).

### 3.3 Professional Stock Reorder (different lead time)

`generateSalonProfessionalReorder(tenantId, productId, suggestedQty): Promise<string | null>`:
- Professional salon products (hair color, treatments) often have longer supplier lead times (14-21 days — ordered from specialized distributors).
- The reorder proposal's `leadTimeDays` is set to 21 (not the default 7) — the supplier needs to mix + ship the professional product.
- The proposal description includes: "Professional product — please allow 21 days for delivery from the distributor."

---

## STEP 4 — MSME Extensions (`src/lib/r4-inventory/msme-extensions.ts`)

### 4.1 BOM-Driven Reorder (work-order-triggered)

`generateBomReorder(tenantId, workOrderId): Promise<string[] | null>`:
1. Load the `MsmeWorkOrder` (workOrderId) + its `MsmeProduct` (the finished product).
2. Load the BOM (bill of materials) for the finished product — typically stored as a JSON array on `MsmeProduct.attributes` or a separate `MsmeBom` table (if it exists).
3. For each BOM line item (raw material `MsmeProduct` + `quantityPerUnit`):
   - Compute the required qty: `workOrderQty × quantityPerUnit`.
   - Compute the available qty: `rawMaterial.inventoryItem.quantityInStock - reservedStock`.
   - If `available < required` → generate a reorder proposal for the raw material with `suggestedQty = required - available + safety_stock`.
4. Return the array of proposal IDs.

### 4.2 Variant-Level Inventory Tracking

`getStockLevelsForVariant(tenantId, productId, variantId): Promise<StockFact | null>`:
- For `MsmeProduct` with variants (each `MsmeProductVariant` links to its own `InventoryItem`), returns the stock for a specific variant.
- Used by the daily tick cron when computing reorder proposals — R4 generates per-variant proposals (don't reorder the parent product if only one variant is low).

### 4.3 Work-Order-Triggered Reorder Subscription

R4 subscribes to a new event topic `work_order.created` (or hooks into the existing work-order creation route directly). When a work order is created, R4 calls `generateBomReorder`. (This event topic may not exist in the current EventTopic union — Phase 3 should add it OR hook into the existing `msme.create_work_order` copilot tool handler.)

---

## STEP 5 — Electronics Extensions (`src/lib/r4-inventory/electronics-extensions.ts`)

### 5.1 Serial Tracking (ElecSerial)

`getStockLevelsWithSerials(tenantId): Promise<StockFact[]>`:
- For `ElecProduct` items with serial tracking (`ElecSerial` rows), the `StockFact.quantity` reflects the count of unsold serials (not the `ElecProduct.stockQuantity` field which may include sold serials).
- Used by the daily tick cron for electronics — accurate stock counting.

### 5.2 Recall Alert Quarantine

`quarantineRecallAlert(tenantId, productId): Promise<void>`:
1. Load the `ElecProduct` (productId) with `recallAlert: true`.
2. Set `isAvailable = false` (auto-quarantine — the product can't be sold).
3. Generate a `return_to_supplier` AiActionProposal (Phase 1B added the stub; Phase 3 implements the actual return flow):
   - Create a `PurchaseReturn` record (using `kirana-purchase-returns.ts:createPurchaseReturn`) with `reason: "Manufacturer recall"`.
   - The proposal's `actionData` includes the `recallReason` (from `ElecProduct.recallReason` if it exists, or "Manufacturer recall alert").
   - On approval, R4 calls `approvePurchaseReturn` (marks the return as "approved" → the owner ships the recalled stock back to the supplier).

### 5.3 BIS Certification Expiry → Compliance Alert (delegate to R7)

`generateBisExpiryAlert(tenantId, productId): Promise<string | null>`:
1. Load the `ElecProduct` (productId) with `bisCertExpiry ≤ now + 30 days`.
2. Create an `AiActionProposal` with `proposalType: "compliance_alert"` (new type — or reuse `insight`), `actionData: { source: "r4_inventory", opportunityType: "bis_expiry", productId, bisCertExpiry, daysToExpiry }`.
3. The proposal's `description` includes: "BIS certification for <productName> expires on <date>. Renew before this date to avoid sales restrictions."
4. On approval, R4 publishes `review.draft_ready` (R7 includes in the briefing — R7's compliance tracker will pick it up + add to the compliance dashboard).

### 5.4 Electronics Reorder Refinement

Modify `generateReorderProposal` for electronics:
- Use `getStockLevelsWithSerials` for accurate stock counting.
- The `suggestedQty` is conservative (low-volume high-value): `max(reorderLevel × 2 - current_stock, 0)` (no extra safety stock — electronics are expensive, don't over-order).
- The PO's `notes` includes the warranty terms + the BIS certification status.

---

## STEP 6 — R5 → R4 Broadcast.sent Event Handler (Full Implementation)

### 6.1 `handleBroadcastSentEvent(event)` — Full Implementation

The Phase 2 stub creates reorder proposals for the broadcasted products. Phase 3 implements the full demand-spike prediction:

1. Load the `Broadcast` (event.data.broadcastId) + its `BroadcastRecipient` rows.
2. Compute the response rate: `replies / delivered` (using `R5CampaignPerformance` if available, else count `Message` rows from recipients within 7 days).
3. If response rate > 10% (high engagement):
   a. Load the broadcast's `message` — parse the product names mentioned (using simple string matching against the tenant's `InventoryItem` / per-vertical product names, OR using the `actionData.items` if the broadcast was for specific products).
   b. For each mentioned product, compute the predicted demand spike:
      - `baseline_velocity` (from `forecastDemand`'s 90-day baseline).
      - `spike_multiplier = 1 + (response_rate × 10)` (e.g., 20% response rate → 3× spike multiplier).
      - `predicted_demand_during_spike = baseline_velocity × 7 × spike_multiplier` (7-day post-broadcast spike).
   c. If `current_stock < predicted_demand_during_spike` → call `generateReorderProposal` with `opportunityType: "demand_spike_reorder"`, `suggestedQty = predicted_demand_during_spike - current_stock + safety_stock`, `severity: "medium"`.
4. If response rate < 10% → no demand spike predicted (log "Broadcast response rate too low for demand spike prediction").

### 6.2 Dedup

Don't create duplicate demand_spike_reorder proposals within 7 days (the post-broadcast spike window) for the same product. Check `AiActionProposal` rows with `opportunityType: "demand_spike_reorder"` + `productId` + within 7 days.

---

## STEP 7 — Tests

Create `tests/r4-phase-3.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `getFefoBatch` returns the soonest-expiring MedBatch for a drug | 3 (correct batch, expiryDate, quantity) |
| 2 | `isDPCOReorderProfitable` returns false when unitCost > ceilingPrice | 3 (correct check, reason includes both prices, profitable=true when not DPCO) |
| 3 | `getColdChainShippingNote` returns the cold-chain note for scheduleC drugs | 2 (note for scheduleC, null for non-scheduleC) |
| 4 | `generateReorderProposal` for medical_store skips DPCO-unprofitable reorders | 3 (proposal not created, AiActionLog row with `reorder_skipped_dpco`, no error) |
| 5 | `generateReorderProposal` for medical_store includes cold-chain note in the PO | 2 (PO notes field includes cold-chain warning, only for scheduleC) |
| 6 | `generateReorderProposal` for medical_store reduces suggestedQty by expiring batch qty | 2 (correct reduced qty, no over-order of dead stock) |
| 7 | `generateNearExpiryDiscountProposal` creates an expiry_clearance proposal with the right discount | 3 (5% for 30-15d, 15% for 15-7d, 30% for ≤7d) |
| 8 | `detectPerishableSameDayReorder` returns high-priority reorders for restaurant perishables | 3 (severity high, priority high, expectedDate = today) |
| 9 | `getStockLevelsForBranch` returns only the specified branch's RestInventory | 2 (correct branchId filter, no other branches) |
| 10 | `detectParLevelRedAlert` returns items where currentStock <= parLevelRed | 2 (correct threshold, suggestedQty refills to parLevelGreen) |
| 11 | `detectAggregatorDemandSpike` returns [] (Phase 3 stub) | 1 |
| 12 | `getSalonStockByType` splits professional vs retail correctly | 3 (correct split, professional has service_deduct movements, retail has pos_sale movements) |
| 13 | `detectSlowMovingRetail` returns slow-moving salon retail products | 2 (only retail type, lastSoldAt > 60 days) |
| 14 | `generateSalonProfessionalReorder` sets leadTimeDays to 21 for professional products | 2 (correct lead time, description mentions professional product) |
| 15 | `generateBomReorder` generates reorders for raw materials below required qty | 4 (correct BOM parsing, correct required qty, correct available qty, reorder proposal for each short raw material) |
| 16 | `getStockLevelsForVariant` returns stock for a specific MsmeProductVariant | 2 (correct variant, correct linked InventoryItem) |
| 17 | `getStockLevelsWithSerials` counts only unsold serials for electronics | 2 (correct count, excludes sold serials) |
| 18 | `quarantineRecallAlert` sets `isAvailable = false` + creates a return_to_supplier proposal | 4 (product quarantined, proposal created, PurchaseReturn created on approval, reason = "Manufacturer recall") |
| 19 | `generateBisExpiryAlert` creates a compliance_alert proposal for BIS expiring in 30 days | 3 (only electronics, daysToExpiry computed, review.draft_ready published for R7) |
| 20 | `generateReorderProposal` for electronics uses conservative suggestedQty (no extra safety stock) | 2 (suggestedQty = max(reorderLevel × 2 - current_stock, 0), no × 1.2 buffer) |
| 21 | `handleBroadcastSentEvent` predicts demand spike when response rate > 10% | 5 (response rate computed, spike multiplier = 1 + responseRate × 10, predicted_demand computed, reorder proposed for each product, dedup within 7 days) |
| 22 | `handleBroadcastSentEvent` skips demand spike prediction when response rate < 10% | 2 (no proposal created, AiActionLog row with `broadcast_low_response`) |
| 23 | End-to-end: R5 broadcast → R4 demand spike prediction → R4 reorder proposal → owner approves → PO created | 6 (broadcast.sent event emitted by R5, R4 receives + computes spike, reorder proposal created, PO created on approval, R4InventoryPerformance row tracks the spike-driven reorder, review.draft_ready published) |
| 24 | All source files exist + exports | 8 (pharmacy-extensions, restaurant-extensions, salon-extensions, msme-extensions, electronics-extensions, handleBroadcastSentEvent full impl, 5 new exports) |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT break the existing per-vertical inventory queries.** Phase 3 extensions are ADDITIVE — they add vertical-specific logic on top of the generic Phase 1A-2 code. Don't modify the generic `getStockLevels` or `generateReorderProposal` signatures — extend them with optional vertical-specific parameters.
2. **Do NOT auto-create PurchaseReturns for recall alerts without owner approval.** The `return_to_supplier` proposal is `autonomyTier: 2` (approval_gated). The owner verifies the recall reason + the qty before approving the return.
3. **Do NOT skip the BIS cert expiry alert.** Even though BIS renewal is a compliance task (R6/R7 territory), the source of truth is `ElecProduct.bisCertExpiry` — only R4 reads this field. R4 creates the proposal + delegates the compliance tracking to R7 (via `review.draft_ready`).
4. **Do NOT over-predict demand spikes from broadcasts.** The spike multiplier is capped at 5× (response rate > 40% → multiplier = 1 + 0.4 × 10 = 5×). Don't suggest reordering 50× the baseline — that would create massive overstock.
5. **Do NOT generate BOM reorders for MsmeProducts without a BOM.** If the BOM JSON is null or empty, skip the BOM reorder (the product is a simple assembly, not a manufactured product with raw materials).
6. **Do NOT quarantine non-recall electronics.** Only `ElecProduct.recallAlert === true` triggers the quarantine. Don't quarantine based on `bisCertExpiry` (BIS expiry is a compliance issue, not a sales issue — the product can still be sold until the BIS cert actually expires).
7. **Do NOT break the salon "manual reorder" flow.** Salon has no PO model — Phase 3 extensions (slow-moving retail, professional reorder) still create "manual reorder" proposals (the owner handles the PO externally). Don't try to create a PurchaseOrder for salon.

---

## NEXT PHASE HANDOFF

Phase 4 (Slow-Stock + Expiry Clearance + R5 Delegation + Festival Prebuy) depends on:
- The pharmacy extensions from Phase 3 (for DPCO + cold-chain in expiry clearance).
- The restaurant extensions from Phase 3 (for branch-level slow-stock handling).
- The salon extensions from Phase 3 (for slow-moving retail detection).
- The R5 → R4 broadcast.sent handler from Phase 3 (so Phase 4 can do the reverse — R4 → R5 slow_stock_discount delegation).

Phase 4 will:
1. Add `slow-stock-handler.ts` (creates a `slow_stock_discount` AiActionProposal → on approval, calls R5's `generateBroadcastContent` + creates a `broadcast` AiActionProposal on R5's behalf).
2. Add `expiry-clearance-handler.ts` (same pattern, steeper discount + urgency).
3. Add `festival-prebuy-handler.ts` (creates a bulk PO grouped by supplier for festival-demand products).
4. Add the `r4-stock-check` every-15-min cron (urgent stock-out-imminent alerts + active PO delivery status).

---

**END OF PHASE 3 PROMPT**
