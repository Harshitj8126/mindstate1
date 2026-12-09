# R4 Inventory Manager — Phase 1B Implementation Prompt
## Reorder Generation + Supplier Selection + PO + GRN Execution

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.2 (Reorder Proposal Generation + Supplier Selection), 3.3 (PO + GRN Execution), 4.3 (Output Model), 6 (Data Models) before starting.
> **Previous phases:** Phase 1A built the stock intelligence engine (context builder, 6 detectors, proposal generator, daily tick cron, bug fixes). This phase adds PO/GRN execution so approved reorder proposals actually create POs + adjust stock.
> **Estimated effort:** 2 weeks, ~1,100 LOC, ~45 test assertions.
> **Goal:** After this phase, when the owner approves an R4 reorder proposal, R4 creates a PurchaseOrder (per-vertical dispatch), emits `po.drafted` (R6) + `review.draft_ready` (R7), and (when the supplier delivers) the owner can record a GRN which adjusts stock on the per-vertical inventory model + logs a StockMovement.

---

## MISSION

Phase 1A built the intelligence + proposal generation. Phase 1B adds the execution half: when the owner approves a reorder proposal, R4 must actually create a PurchaseOrder in the per-vertical PO table, link it to the supplier, mark it "draft" status (so the owner can review line items before sending), and notify R7 (for the daily briefing) + R6 (for compliance). When the supplier delivers, the owner records a GoodsReceivedNote — R4 adjusts the per-vertical inventory stock + logs a StockMovement + tracks the PO delivery status.

This is the **operational backbone** of R4 — without it, the reorder proposals are just suggestions that go nowhere.

---

## STEP 1 — Reorder Proposal Generator (`src/lib/r4-inventory/reorder-proposal-generator.ts`)

### 1.1 `generateReorderProposal(tenantId, opportunity, ctx): Promise<string | null>`

Richer than the Phase 1A generic `generateProposal` — includes supplier selection + cost calculation:

1. **Supplier selection**: call `selectBestSupplier(tenantId, opportunity.actionData.productId, opportunity.actionData.productType, opportunity.actionData.suggestedQty, ctx)` → `{ supplierId, supplierName, leadTimeDays, unitCost }`.
2. **Suggested reorder qty refinement**: if `opportunity.type === "low_stock"` or `"stock_out_imminent"`, recompute `suggestedQty = max(baseline_velocity × leadTimeDays × 1.2 - currentStock, reorderLevel × 2)` (Phase 1A used a simple heuristic; Phase 1B uses the actual supplier lead time).
3. **Estimated cost**: `suggestedQty × unitCost`.
4. **Estimated value (stock-out avoided)**: `baseline_velocity × leadTimeDays × unitPrice × 0.7` (70% stockout probability if not reordered — Phase 2 will compute the actual probability from the demand forecast confidence score).
5. **Create the proposal**: same as Phase 1A's `generateProposal` but with the enriched actionData: `{ source: "r4_inventory", opportunityType, productId, productType, productName, currentStock, suggestedQty, supplierId, supplierName, leadTimeDays, unitCost, estimatedCost, estimatedValue, baselineVelocity, lastSoldAt }`.
6. **Dedup**: check existing `AiActionProposal` rows with same `productId` + same `opportunityType` + within the supplier lead time (not just 24h — closed-loop fix).
7. **Publish events**: `review.draft_ready` (R7 includes in the briefing).

### 1.2 When is this called?

- From the daily tick cron, for `low_stock` + `stock_out_imminent` + `recall_alert` opportunities (the 3 that create reorders — the other 3 are handled by Phase 4's slow-stock/expiry/overstock handlers).
- From the Phase 2 event-subscription handlers (when R7 emits `stock.critical` or `festival.upcoming`).

---

## STEP 2 — Supplier Selector (`src/lib/r4-inventory/supplier-selector.ts`)

### 2.1 `selectBestSupplier(tenantId, productId, productType, suggestedQty, ctx): Promise<{ supplierId, supplierName, leadTimeDays, unitCost } | null>`

Per-vertical dispatch:

| Vertical | Source of supplier | Selection criteria |
|---|---|---|
| retail | `InventoryItem.supplierId` → `Supplier` | Use the linked supplier if set; otherwise pick the `Supplier` with the lowest `unitCost` for this product (lookup via `InventoryItem` rows for the same `name` across the tenant) + active status |
| restaurant | `RestInventory.vendorId` → `RestVendor` | Use the linked vendor; fallback to the vendor with shortest `leadTimeDays` |
| salon | `SalonProduct.supplier` (free-text) | Return `{ supplierId: null, supplierName: <free-text>, leadTimeDays: 7, unitCost: costPrice }` — no FK; the owner handles the PO externally |
| medical_store | `MedBatch.supplierId` (most recent batch) → `MedSupplier` | Use the most recent batch's supplier; verify `MedSupplier.drugLicenseNumber` is set + `MedSupplier.status` is active |
| electronics | `ElecProduct.supplierId` → `Supplier` | Use the linked supplier; fallback to the Supplier with the lowest `unitCost` |
| msme | `MsmeProduct.inventoryItem.supplierId` → `Supplier` | Use the linked supplier (via the InventoryItem JOIN) |
| services | (same as retail — if InventoryItem rows exist for spare parts) | (same as retail) |

For all verticals, also check:
- **Outstanding balance**: if `Supplier.outstandingBalance > 0.8 × Supplier.creditPeriod × averageMonthlyPurchase` (i.e., overdue), skip this supplier + try the next-best one. If no alternative, include a warning in the proposal description.
- **Lead time**: if `suggestedQty × leadTimeDays > 14` (i.e., the reorder will arrive too late for the predicted stockout), escalate severity to "high" + suggest an alternative supplier with shorter lead time.

---

## STEP 3 — PO Creator (`src/lib/r4-inventory/po-creator.ts`)

### 3.1 `createPurchaseOrderMulti(tenantId, businessType, items, supplierId, options): Promise<{ poId, poType }>`

Per-vertical dispatch:

| Vertical | PO model | Reuse existing service |
|---|---|---|
| retail/electronics/msme/services | `PurchaseOrder` | `kirana-purchase-orders.ts:createPurchaseOrder` |
| restaurant | `RestPurchaseOrder` | Create directly via `db.restPurchaseOrder.create` (no existing service — restaurant POs are created inline in the restaurant-tab.tsx) |
| salon | (none — manual reorder) | Skip; return `{ poId: null, poType: "manual" }` |
| medical_store | `MedPurchaseOrder` + `MedPurchaseOrderItem[]` | Create directly via `db.medPurchaseOrder.create` + `db.medPurchaseOrderItem.create` (line items with `scheme`, `schemeQuantity`, `lineTotal` for pharma schemes) |

### 3.2 PO payload (per-vertical)

For retail/electronics/msme (reuses `createPurchaseOrder`):

```typescript
{
  supplierId,
  supplierName,
  poNumber: auto-generated (e.g., "PO-2026-001"),
  orderDate: new Date(),
  expectedDate: new Date(Date.now() + leadTimeDays × 86400000),
  items: [
    { itemId: productId, name: productName, quantity: suggestedQty, unitPrice: unitCost, taxRate: gstRate, total: suggestedQty × unitCost × (1 + gstRate/100) }
  ],
  subtotal: suggestedQty × unitCost,
  taxAmount: suggestedQty × unitCost × gstRate/100,
  totalAmount: suggestedQty × unitCost × (1 + gstRate/100),
  status: "draft",
  notes: `Auto-generated by R4 Inventory Manager for ${opportunityType}`,
  createdBy: "R4"
}
```

For restaurant: similar but uses `RestPurchaseOrder` fields (`branchId`, `vendorId`, `generatedBy: "demand_forecast"` or `"reorder_point"`, `forecastConfidence`).

For medical_store: similar but uses `MedPurchaseOrder` + `MedPurchaseOrderItem` (separate table) + `scheme` + `schemeQuantity` fields (pharma schemes like "10+1 free").

### 3.3 Salon manual reorder

For salon: no PO is created. R4 sets the proposal's `executionResultJson` to `{ manual: true, supplierName, suggestedQty, unitCost, note: "Owner to handle PO externally" }` + emits `review.draft_ready` (R7 briefs the owner "Manual reorder suggested for <productName> — contact <supplierName>").

---

## STEP 4 — GRN Creator (`src/lib/r4-inventory/grn-creator.ts`)

### 4.1 `createGoodsReceivedNoteMulti(tenantId, businessType, poId, receivedItems, options): Promise<{ grnId, stockAdjusted }>`

Per-vertical dispatch:

| Vertical | GRN model | Stock adjust | Reuse existing service |
|---|---|---|---|
| retail/electronics/msme/services | `GoodsReceivedNote` | `InventoryItem.quantityInStock += receivedQty` + `StockMovement` log | `kirana-purchase-orders.ts:createGoodsReceivedNote` (already does both atomically) |
| restaurant | `RestGoodsReceiptNote` | `RestInventory.currentStock += receivedQty` (per branch) | Create directly via `db.restGoodsReceiptNote.create` + `db.restInventory.update` |
| salon | (none — manual) | (owner adjusts via `SalonStockMovement`) | Skip; return `{ grnId: null, stockAdjusted: false }` |
| medical_store | `MedGoodsReceivedNote` + `MedGoodsReceivedNoteItem[]` | `MedDrug.stockQuantity += acceptedQty` + create `MedBatch` rows (batch + expiry) per accepted item | Create directly via `db.medGoodsReceivedNote.create` + `db.medGoodsReceivedNoteItem.create` + `db.medBatch.create` + `db.medDrug.update` |

### 4.2 GRN payload (per-vertical)

For retail/electronics/msme (reuses `createGoodsReceivedNote`):

```typescript
{
  purchaseOrderId: poId,
  supplierId,
  grnNumber: auto-generated,
  receivedDate: new Date(),
  items: receivedItems.map(item => ({
    itemId: item.itemId,
    name: item.name,
    orderedQty: item.orderedQty,
    receivedQty: item.receivedQty,
    acceptedQty: item.acceptedQty,
    rejectedQty: item.rejectedQty,
    unitCost: item.unitCost,
    batchNumber: item.batchNumber,
    expiryDate: item.expiryDate
  })),
  status: "received"
}
```

The `kirana-purchase-orders.ts:createGoodsReceivedNote` function does the stock adjustment + StockMovement log atomically (in a transaction). For restaurant + medical_store, R4 wraps the GRN creation + stock adjustment in a `db.$transaction` for atomicity.

### 4.3 GRN proposal creation (for the owner to record a delivery)

When a PO is sent + the supplier delivers, the owner records the GRN via the dashboard. R4 makes this easy by creating a **GRN proposal** (proposalType: "grn") with the PO context pre-filled:

- `generateGrnProposal(tenantId, poId)`: loads the PO, creates an `AiActionProposal` with `proposalType: "grn"`, `actionData: { source: "r4_inventory", poId, supplierId, expectedItems: [...], expectedDeliveryDate }`, `priority: "medium"`.
- When the owner approves the GRN proposal (after verifying the delivery), R4's `executeR4GrnProposal` (Step 5) calls `createGoodsReceivedNoteMulti` with the received items.

Alternatively, the owner can record the GRN directly via the dashboard's "Record Delivery" button (which calls `/api/v1/r4/grns` POST — added in Phase 6).

---

## STEP 5 — PO + GRN Executors (`src/lib/r4-inventory/po-executor.ts` + `grn-executor.ts`)

### 5.1 `executeApprovedReorderProposal(tenantId, proposalId): Promise<{ poId?, poType, error? }>`

Called from `approval-workflow.ts:routeExecution` when `actionData.source === "r4_inventory"` + `proposalType === "reorder"`:

1. Load the proposal + parse `actionData`.
2. Load the tenant's `businessType`.
3. Call `createPurchaseOrderMulti(tenantId, businessType, [{ itemId: productId, name: productName, quantity: suggestedQty, unitPrice: unitCost, taxRate: gstRate }], supplierId, { createdBy: "R4" })`.
4. Update the proposal: `status: "executed"`, `executedAt: new Date()`, `executionResultJson: JSON.stringify({ poId, poType, sent: false })`.
5. Create `R4InventoryPerformance` row: `{ tenantId, proposalId, purchaseOrderId: poId, poType, productId, orderedQty: suggestedQty, stockBefore: currentStock, orderedAt: new Date(), expectedLeadTimeDays: leadTimeDays, unitCostPaise: Math.round(unitCost × 100), totalCostPaise: Math.round(suggestedQty × unitCost × 100) }`.
6. Update `R4InventoryPreferences.lastReorderAt = new Date()`.
7. **Publish events**: `po.drafted` (R6 will check compliance — Phase 3 of R6's PRD) + `review.draft_ready` (R7 includes "PO created: <productName> <qty> from <supplierName>" in the next briefing).
8. Return `{ poId, poType }`.

### 5.2 `executeApprovedGrnProposal(tenantId, proposalId): Promise<{ grnId?, stockAdjusted, error? }>`

Called from `routeExecution` when `proposalType === "grn"`:

1. Load the proposal + parse `actionData` (poId, supplierId, expectedItems).
2. Load the PO (per-vertical dispatch) to get the ordered items.
3. The owner has reviewed the GRN proposal + set the actual received qty per item (via the dashboard's GRN form — Phase 6 adds this UI; Phase 1B's executeApprovedGrnProposal uses the `actionData.receivedItems` if the owner pre-filled them, otherwise assumes `receivedQty = orderedQty` for all items).
4. Call `createGoodsReceivedNoteMulti(tenantId, businessType, poId, receivedItems)`.
5. Update the proposal: `status: "executed"`, `executionResultJson: JSON.stringify({ grnId, stockAdjusted: true })`.
6. Update the PO status: `partially_received` if any item has `receivedQty < orderedQty`, `received` if all items fully received.
7. Update `R4InventoryPerformance` row (linked by `proposalId` or `purchaseOrderId`): `receivedQty`, `discrepancyQty = orderedQty - receivedQty`, `stockAfter = stockBefore + receivedQty`, `receivedAt = new Date()`, `actualLeadTimeDays = days between orderedAt and receivedAt`.
8. Update `R4InventoryPreferences.lastGrnAt = new Date()`.
9. **Publish event**: `review.draft_ready` with `proposalType: "grn"` (R7 includes "Stock received: <productName> <receivedQty> <unit>" in the briefing).
10. Return `{ grnId, stockAdjusted: true }`.

### 5.3 `executeApprovedSlowStockDiscountProposal` + `executeApprovedExpiryClearanceProposal` + `executeApprovedFestivalPrebuyProposal` + `executeApprovedOverstockClearanceProposal` + `executeApprovedReturnToSupplierProposal`

Phase 1B adds stubs for these (return `"Execution handler for type '<type>' not implemented yet — Phase 4 will add this"`). Phase 4 implements them. This is intentional — Phase 1B is focused on the reorder → PO → GRN closed loop only.

---

## STEP 6 — Approval Workflow Hook (`src/lib/approval-workflow.ts:routeExecution`)

### 6.1 Modify `routeExecution` (around line 384)

Add R4 dispatch (same pattern as R5's dispatch at lines 388-402):

```typescript
async function routeExecution(proposal: ProposalRecord): Promise<string> {
  const actionData = JSON.parse(proposal.actionData || "{}")

  // Existing R5 dispatch
  if (actionData.source === "r5_marketer") { /* ... existing ... */ }

  // NEW: R4 dispatch
  if (actionData.source === "r4_inventory") {
    switch (proposal.proposalType) {
      case "reorder":
      case "festival_prebuy": // Phase 4
      case "demand_spike_reorder": // Phase 2
        return executeR4ReorderProposal(proposal, actionData)
      case "grn":
        return executeR4GrnProposal(proposal, actionData)
      case "slow_stock_discount":
      case "expiry_clearance":
      case "overstock_clearance":
        return executeR4DelegatedBroadcastProposal(proposal, actionData) // Phase 4
      case "return_to_supplier":
        return executeR4ReturnToSupplierProposal(proposal, actionData) // Phase 4
      default:
        break
    }
  }

  // Existing legacy dispatch
  switch (proposal.proposalType) { /* ... existing ... */ }
}
```

### 6.2 `executeR4ReorderProposal(proposal, actionData): Promise<string>`

Wrapper around `executeApprovedReorderProposal` (Step 5.1) — returns a human-readable result string for the `routeExecution` contract.

### 6.3 `executeR4GrnProposal(proposal, actionData): Promise<string>`

Wrapper around `executeApprovedGrnProposal` (Step 5.2).

### 6.4 Hook `trackProposalOutcome` (Phase 5 will add the full learning service)

For Phase 1B, add a placeholder `trackProposalOutcome` call in `approveProposal` + `rejectProposal` (same pattern as R5 at lines 149-155 + 199-205) — guarded by `if (proposal.roleId === "R4")`. Phase 5 will implement the actual `trackProposalOutcome` function; Phase 1B's call is a no-op stub that logs "Phase 5 will implement learning".

---

## STEP 7 — R4InventoryPerformance Model (added in Phase 5 but schema change here)

Add the `R4InventoryPerformance` model (the schema is in the PRD §6.2) — Phase 1B creates rows in it; Phase 5 reads them for ROI + forecast accuracy. Run `bun run db:push`.

---

## STEP 8 — Tests

Create `tests/r4-phase-1b.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `selectBestSupplier` returns the InventoryItem's linked supplier for retail | 3 (correct supplierId, supplierName joined, leadTimeDays from Supplier.creditPeriod) |
| 2 | `selectBestSupplier` returns RestVendor for restaurant | 2 (vendorId lookup, leadTimeDays) |
| 3 | `selectBestSupplier` returns free-text supplier for salon | 2 (supplierId null, supplierName from free-text) |
| 4 | `selectBestSupplier` returns MedSupplier via MedBatch for medical_store | 3 (most recent batch's supplier, drugLicenseNumber verified, status active) |
| 5 | `selectBestSupplier` skips overdue suppliers + suggests alternative | 2 (overdue check, fallback to next-best) |
| 6 | `createPurchaseOrderMulti` creates PurchaseOrder for retail (reuses kirana-purchase-orders.ts) | 4 (poNumber auto-gen, status="draft", items JSON, totalAmount computed) |
| 7 | `createPurchaseOrderMulti` creates RestPurchaseOrder for restaurant | 3 (branchId set, generatedBy="reorder_point", vendorId linked) |
| 8 | `createPurchaseOrderMulti` creates MedPurchaseOrder + MedPurchaseOrderItem for medical_store | 4 (separate line-item table, scheme/schemeQuantity fields, supplierId linked, expectedDeliveryDate) |
| 9 | `createPurchaseOrderMulti` returns `{ poId: null, poType: "manual" }` for salon | 2 (no PO created, manual flag set) |
| 10 | `createGoodsReceivedNoteMulti` creates GRN + adjusts stock + logs StockMovement for retail | 5 (GRN row, InventoryItem.quantityInStock increased, StockMovement row type=PURCHASE, referenceType=PurchaseRecord, atomicity in transaction) |
| 11 | `createGoodsReceivedNoteMulti` creates RestGoodsReceiptNote + adjusts RestInventory for restaurant | 3 (per-branch stock, RestInventory.currentStock increased, RestGoodsReceiptNote row) |
| 12 | `createGoodsReceivedNoteMulti` creates MedGoodsReceivedNote + MedBatch + adjusts MedDrug for medical_store | 5 (GRN row, line-item rows, MedBatch rows per accepted item with batch + expiry, MedDrug.stockQuantity increased, atomicity) |
| 13 | `executeApprovedReorderProposal` creates a PO + updates proposal status + creates R4InventoryPerformance row | 5 (PO created, proposal status="executed", executionResultJson set, R4InventoryPerformance row created with orderedQty + stockBefore, lastReorderAt updated) |
| 14 | `executeApprovedReorderProposal` publishes `po.drafted` + `review.draft_ready` events | 3 (po.drafted published, review.draft_ready published, AiActionLog rows created for both events) |
| 15 | `executeApprovedGrnProposal` creates a GRN + adjusts stock + updates PO status + updates R4InventoryPerformance | 6 (GRN created, stock adjusted, PO status updated, R4InventoryPerformance receivedQty + stockAfter + actualLeadTimeDays set, lastGrnAt updated, review.draft_ready published with proposalType="grn") |
| 16 | `approval-workflow.ts:routeExecution` dispatches R4 proposals (actionData.source === "r4_inventory") | 4 (reorder dispatches to executeR4ReorderProposal, grn dispatches to executeR4GrnProposal, slow_stock_discount returns Phase 4 stub, unknown type falls through to legacy) |
| 17 | `approval-workflow.ts:approveProposal` calls `trackProposalOutcome` for R4 proposals | 2 (roleId check, stub called) |
| 18 | `approval-workflow.ts:rejectProposal` calls `trackProposalOutcome` for R4 proposals | 2 (roleId check, stub called) |
| 19 | End-to-end: low_stock detector → proposal → owner approves → PO created → GRN proposal created → owner approves GRN → stock adjusted | 8 (proposal created, PO created after approval, GRN proposal created, stock adjusted after GRN approval, R4InventoryPerformance row complete, both review.draft_ready events published, proposal statuses transition correctly, no errors) |
| 20 | All source files exist + exports | 10 (reorder-proposal-generator, supplier-selector, po-creator, grn-creator, po-executor, grn-executor, approval-workflow R4 dispatch, 3 new exports) |

Total: ~45 assertions.

---

## CRITICAL — Do Not

1. **Do NOT create the PO with `status: "sent"` automatically.** R4 creates POs with `status: "draft"` so the owner can review the line items (price, quantity, tax) before sending to the supplier. The owner sends the PO manually via the dashboard's "Send PO" button (Phase 6) or via the `/api/v1/r4/pos/[id]/send` route.
2. **Do NOT skip the salon "manual reorder" case.** Salon has no PO model — R4 creates the proposal with `executionResultJson: { manual: true }` + the owner handles the PO externally. This is documented in PRD §12 edge case #2.
3. **Do NOT break the existing `kirana-purchase-orders.ts` consumers.** R4 reuses `createPurchaseOrder` + `createGoodsReceivedNote` directly. Don't modify these functions — wrap them in `po-creator.ts` + `grn-creator.ts`.
4. **Do NOT forget the `MedBatch` creation on GRN for pharmacy.** Every accepted MedGoodsReceivedNoteItem creates a `MedBatch` row with the batch number + expiry date + supplier link. This is critical for FEFO (First Expiry First Out) picking in Phase 3.
5. **Do NOT create `R4InventoryPerformance` rows for salon manual reorders.** There's no PO + no GRN, so there's no performance to track. The proposal's `executionResultJson` carries the manual reorder context for the owner.
6. **Do NOT auto-execute the GRN.** The GRN proposal requires owner approval — the owner verifies the delivery (received qty, batch number, expiry date) before approving. R4 does NOT auto-create the GRN from the PO alone.
7. **Do NOT forget the cross-cron event subscription registration.** Add `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()` (still a Phase 1A no-op stub) at the top of the daily tick cron — the serverless cold-start fix.

---

## NEXT PHASE HANDOFF

Phase 2 (Demand Forecast + Reorder Optimization + Event Bus) depends on:
- The reorder proposal generator from Phase 1B (so Phase 2 can use the demand forecast to refine `suggestedQty`).
- The PO/GRN executors from Phase 1B (so Phase 2's forecast accuracy tracker can read the `R4InventoryPerformance` rows).
- The per-vertical dispatchers from Phase 1A (so Phase 2's reorder point optimizer can update `InventoryItem.reorderLevel` / `RestInventory.reorderPoint` / `MedDrug.reorderPoint`).

Phase 2 will:
1. Add `demand-forecaster.ts` (simple moving average + festival/weather multipliers — replaces the `kirana-demand-forecast.ts` stub).
2. Add `reorder-point-optimizer.ts` (adjusts reorder points based on actual demand + supplier lead time).
3. Add `event-subscriptions.ts` + `event-publishing.ts` (subscribe to `stock.critical`, `stock.low`, `festival.upcoming`, `demand.spike_predicted`; publish `po.drafted` + `review.draft_ready`).
4. Add the `r4-forecast-sync` hourly cron (recompute demand forecasts + detect fast-mover spikes).
5. Add 4 more detectors: `detectFastMoverSpike`, `detectFestivalPrebuy`, `detectBisExpiry`, `detectReorderPointBreach`.

---

**END OF PHASE 1B PROMPT**
