# R4 Inventory Manager — Phase 5 Implementation Prompt
## Analytics + ROI + Learning + Stock Optimization

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.7 (ROI Tracking + Learning Service), 10 (ROI Tracking formulas), 11 (Success Metrics).
> **Previous phases:** Phases 1A-4 built the full inventory intelligence + execution + cross-agent coordination + vertical-specific extensions. This phase adds the analytics + learning layer: monthly ROI computation, learning service (tracks per-detector-type approval rate + suppresses low-approval detectors), forecast accuracy tracking (compares R4StockForecast.predictedDemand vs actual demand), + stock optimization (adjusts safety stock based on forecast error).
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** After this phase, R4 tracks the ROI of its actions (₹ saved by avoiding stock-outs + ₹ saved by clearing near-expiry), learns from owner approval patterns (suppresses low-approval detectors + adjusts reorder qty + supplier selection based on past outcomes), tracks forecast accuracy (so Phase 5's stock optimizer can adjust safety stock), and the closed loop is complete (detection → proposal → approval → execution → performance → ROI → learning → suppression → detection).

---

## MISSION

Phases 1A-4 gave R4 the full execution pipeline. But R4 doesn't yet **learn from results** — it doesn't track which detectors the owner approves vs rejects, which suppliers deliver on time vs late, whether the demand forecasts were accurate, or how much money R4 has saved the owner by preventing stock-outs + clearing near-expiry. Phase 5 adds the analytics + learning layer that makes R4 smarter over time + proves its ROI to the owner.

This is the **closed loop** layer — without it, R4 is a static threshold-based reorder system. With it, R4 continuously improves its reorder quantity + supplier selection + detector tuning based on actual outcomes.

---

## STEP 1 — R4InventoryPerformance Model Finalization

The `R4InventoryPerformance` model was added in Phase 1B (schema only). Phase 5 finalizes the fields + indexes:

```prisma
model R4InventoryPerformance {
  id                  String   @id @default(cuid())
  tenantId            String
  proposalId          String?
  purchaseOrderId     String?
  poType              String?  // "general"|"rest"|"med"|"manual"
  productId           String
  productType         String
  productName         String
  orderedQty          Float    @default(0)
  receivedQty         Float    @default(0)
  discrepancyQty      Float    @default(0)
  stockBefore         Float    @default(0)
  stockAfter          Float    @default(0)
  orderedAt           DateTime?
  receivedAt          DateTime?
  actualLeadTimeDays  Int?
  expectedLeadTimeDays Int?
  unitCostPaise       Int      @default(0)
  totalCostPaise      Int      @default(0)
  // Forecast accuracy
  forecastedDemand    Float?
  actualDemand        Float?
  forecastErrorPct    Float?
  // ROI (computed in Phase 5)
  stockoutAvoidedValue Float?  // predicted_demand × unitPrice × stockout_probability
  expiryPreventedValue Float? // clearedQty × unitCost (for expiry_clearance proposals)
  overstockClearedValue Float? // clearedQty × unitCost (for overstock_clearance proposals)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(...)
  @@index([tenantId, productId])
  @@index([tenantId, poType])
  @@index([proposalId])
}
```

Run `bun run db:push` (the new fields `stockoutAvoidedValue`, `expiryPreventedValue`, `overstockClearedValue` are nullable so existing rows are not affected).

---

## STEP 2 — ROI Service (`src/lib/r4-inventory/roi-service.ts`)

### 2.1 `getR4MonthlyROI(tenantId, month?): Promise<R4InventoryROI>`

```typescript
export interface R4InventoryROI {
  month: string                      // "YYYY-MM"
  stockoutsAvoided: number           // count of stock_out_imminent + low_stock proposals approved + received before stockout
  stockoutAvoidedValue: number       // ₹ value (sum of R4InventoryPerformance.stockoutAvoidedValue)
  expiryPrevented: number            // count of expiry_clearance proposals approved
  expiryPreventedValue: number       // ₹ value (sum of expiryPreventedValue)
  overstockCleared: number           // count of overstock_clearance + return_to_supplier proposals approved
  overstockClearedValue: number      // ₹ value (sum of overstockClearedValue)
  totalProposals: number             // total R4 proposals created this month
  approvedProposals: number          // approved
  rejectedProposals: number          // rejected
  approvalRate: number               // approved / total
  aiCost: number                     // LLM token cost (estimate: ₹0.50 per proposal title generation) + cron compute time (negligible)
  netROI: number                     // stockoutAvoidedValue + expiryPreventedValue + overstockClearedValue - aiCost
  roiPercentage: number              // (netROI / aiCost) × 100
  manualEffortSavedHours: number     // estimated hours saved by auto-generating proposals vs manual PO creation (3 hours/week × 4.33 weeks/month = 13 hours/month)
  manualEffortSavedRupees: number    // hours × ₹100/hour = ₹1,300/month
  dataAvailable: boolean             // false → dashboard shows "Not yet available"
}
```

### 2.2 Implementation

1. Load all `R4InventoryPerformance` rows for the month (or current month if `month` is null).
2. Aggregate:
   - `stockoutsAvoided` = count of rows where `proposalId` links to an `AiActionProposal` with `opportunityType` in `["stock_out_imminent", "low_stock", "demand_spike_reorder"]` + `status: "executed"` + `receivedAt !== null` + `stockAfter > 0` (i.e., the PO was received before the stock hit 0).
   - `stockoutAvoidedValue` = sum of `stockoutAvoidedValue` (computed in Step 3 — `forecastedDemand × unitPrice × 0.7`).
   - `expiryPrevented` = count of `R4InventoryPerformance` rows linked to `expiry_clearance` proposals with `status: "executed"`.
   - `expiryPreventedValue` = sum of `expiryPreventedValue`.
   - `overstockCleared` + `overstockClearedValue` = same pattern for `overstock_clearance` + `return_to_supplier`.
3. Load `AiActionLog` rows for R4 this month (actionType in `["proposal_approved", "proposal_rejected"]`) → compute `totalProposals`, `approvedProposals`, `rejectedProposals`, `approvalRate`.
4. `aiCost` = `totalProposals × 0.50` (₹0.50 per LLM call for proposal title/description).
5. `netROI` = `stockoutAvoidedValue + expiryPreventedValue + overstockClearedValue - aiCost`.
6. `roiPercentage` = `aiCost > 0 ? (netROI / aiCost) × 100 : 0`.
7. `manualEffortSavedHours` = 13 (fixed — 3 hours/week × 4.33).
8. `manualEffortSavedRupees` = 1300 (13 × ₹100).
9. `dataAvailable` = `totalProposals > 0 || stockoutsAvoided > 0 || expiryPrevented > 0 || overstockCleared > 0`.

### 2.3 `getR4ROITrend(tenantId, months = 6): Promise<R4InventoryROI[]>`

Returns the last 6 months of inventory ROI for the dashboard's ROI chart (mirrors R5's `getR5ROITrend`).

### 2.4 `formatR4ROISummary(roi: R4InventoryROI): string`

Returns a human-readable summary for the dashboard card:
- If `!dataAvailable` → "Not yet available — needs more data."
- Else → "R4 saved you ₹<netROI> this month (<stockoutsAvoided> stock-outs avoided, ₹<expiryPreventedValue> expiry prevented, ₹<overstockClearedValue> overstock cleared, ₹<aiCost> AI cost)."

---

## STEP 3 — Compute stockoutAvoidedValue + expiryPreventedValue on GRN

Modify `executeApprovedGrnProposal` (from Phase 1B) to compute + write the ROI fields on the `R4InventoryPerformance` row:

1. After the GRN is created + stock is adjusted:
   - Load the linked `AiActionProposal` (via `proposalId`).
   - If `opportunityType` is `"stock_out_imminent"`, `"low_stock"`, or `"demand_spike_reorder"`:
     - `stockoutAvoidedValue = forecastedDemand × unitPrice × 0.7` (70% stockout probability if not reordered — Phase 2's forecast confidence could refine this in the future).
   - If `opportunityType` is `"expiry_clearance"`:
     - `expiryPreventedValue = clearedQty × unitCost` (the qty that was sold via the clearance broadcast before expiry × the unit cost = the value saved).
   - If `opportunityType` is `"overstock_clearance"` or `"return_to_supplier"`:
     - `overstockClearedValue = clearedQty × unitCost`.
2. Update the `R4InventoryPerformance` row with these values.

---

## STEP 4 — Learning Service (`src/lib/r4-inventory/learning-service.ts`)

### 4.1 `trackProposalOutcome(tenantId, proposalId, outcome: "approved" | "rejected"): Promise<void>`

Mirrors R5's `trackProposalOutcome` (from `r5-marketer/learning-service.ts`):

1. Load the proposal to extract `proposalType` + `opportunityType` (from `actionData`).
2. Write an `AiActionLog` row with:
   - `roleId: "R4"`
   - `actionType: outcome === "approved" ? "proposal_approved" : "proposal_rejected"`
   - `proposalId`
   - `behaviorMode: "responsive"`
   - `authorityTier: "notify_only"`
   - `reasoningTrace: JSON.stringify({ itemType: proposalType, actionId: opportunityType, outcome, proposalId, timestamp })`

### 4.2 `computeR4Preferences(tenantId): Promise<R4Preferences>`

Mirrors R5's `computeR5Preferences`:

1. Load 30 days of R4 `AiActionLog` rows (actionType in `["proposal_approved", "proposal_rejected"]`).
2. Tally approvals + rejections per `opportunityType` (from `reasoningTrace.actionId`).
3. Compute approval rate per `opportunityType`:
   - `approvedReorderTypes` JSON: `{ "<opportunityType>": <rate> }` (e.g., `{ "low_stock": 0.85, "festival_prebuy": 0.6, "slow_moving": 0.15 }`).
4. Suppress detectors with `<10% approval rate over 5+ occurrences` (Phase 5 Do Not #1 from R5's pattern — minimum 5 occurrences):
   - Add to `ignoredDetectors` JSON array.
   - Also auto-suppress for 30 days (the daily tick cron's `shouldSuppressDetector` check).
5. Learn the preferred supplier per product (from approved POs): if a particular supplier consistently delivers on time (low `discrepancyQty` + low `actualLeadTimeDays` vs `expectedLeadTimeDays`), set `preferredSupplierIds[productId] = supplierId`.
6. Learn the preferred lead time (from actual PO deliveries): `preferredLeadTimeDays = avg(actualLeadTimeDays)`.
7. Learn the preferred reorder buffer (from approved vs rejected reorder qty): if the owner consistently approves high-qty reorders + rejects low-qty, increase the `preferredReorderBuffer` (e.g., from 1.2 to 1.3 — order 30% above the computed reorder level).
8. Upsert `R4InventoryPreferences` with the computed values.

### 4.3 `shouldSuppressDetector(tenantId, detectorType): Promise<boolean>`

Used by the daily tick cron before generating a proposal:

1. Load `R4InventoryPreferences`.
2. If `detectorType` is in `ignoredDetectors` → return true.
3. If `approvedReorderTypes[detectorType]` is < 0.10 AND the occurrence count (re-derived from AiActionLog) is >= 5 → return true.
4. Else → return false.

### 4.4 `getR4Preferences(tenantId): Promise<R4Preferences>`

Helper for the dashboard + other modules — loads `R4InventoryPreferences` + re-derives the occurrence count.

---

## STEP 5 — Forecast Accuracy Tracker (`src/lib/r4-inventory/forecast-accuracy-tracker.ts`)

### 5.1 `trackForecastAccuracy(tenantId, productId): Promise<{ forecastedDemand, actualDemand, forecastErrorPct } | null>`

1. Load the `R4StockForecast` for the product + the most recent forecast horizon (7 days).
2. If the forecast was made ≥ 7 days ago (so the 7-day horizon has elapsed):
   - Compute `actualDemand` from `OrderEvent` (sum of quantities sold in the 7 days since the forecast).
   - `forecastErrorPct = abs(actualDemand - forecastedDemand) / forecastedDemand × 100`.
3. Update the linked `R4InventoryPerformance` row (if a PO was created based on this forecast) with `forecastedDemand`, `actualDemand`, `forecastErrorPct`.
4. Return the values (or null if the forecast hasn't elapsed yet).

### 5.2 `trackForecastAccuracyForAllProducts(tenantId): Promise<{ tracked, skipped }>`

Called from the `r4-forecast-sync` hourly cron (Phase 2). Loops through all `R4StockForecast` rows for the tenant where the 7-day horizon has elapsed + `actualDemand` is null → calls `trackForecastAccuracy` for each.

---

## STEP 6 — Stock Optimizer (`src/lib/r4-inventory/stock-optimizer.ts`)

### 6.1 `optimizeStockLevels(tenantId, productId): Promise<{ oldSafetyStock, newSafetyStock, oldReorderLevel, newReorderLevel, reason }>`

Uses `R4InventoryPerformance.forecastErrorPct` to adjust the safety stock:

1. Load the product's `forecastErrorPct` (avg of the last 5 elapsed forecasts from `R4InventoryPerformance`).
2. If `forecastErrorPct < 10` → low error → `safetyStockMultiplier = 1.0` (no change).
3. If `forecastErrorPct` is between 10-30 → medium error → `safetyStockMultiplier = 1.2` (20% more safety stock).
4. If `forecastErrorPct > 30` → high error → `safetyStockMultiplier = 1.5` (50% more safety stock — the forecast is unreliable, add more buffer).
5. Compute the new safety stock: `newSafetyStock = 1.65 × σ × sqrt(lead_time) × safetyStockMultiplier`.
6. Compute the new reorder level: `newReorderLevel = baseline_velocity × lead_time + newSafetyStock`.
7. Call `optimizeReorderPoint` (from Phase 2) with the new reorder level (override the Phase 2 computation with the stock-optimizer-adjusted value).
8. Return the old + new values + the reason (e.g., "Forecast error 35% — increased safety stock by 50%").

### 6.2 When is this called?

- From the `r4-forecast-sync` hourly cron, for products where `forecastErrorPct` has been computed (i.e., at least one elapsed forecast) AND the error is > 10% (don't optimize if the forecast is already accurate).
- Manually from the dashboard (Phase 6 adds an "Optimize stock" button per product).

---

## STEP 7 — Approval Workflow Hook (Replace Phase 1B Stub)

### 7.1 Modify `approval-workflow.ts:approveProposal` + `rejectProposal`

Replace the Phase 1B stub `trackProposalOutcome` call (which was a no-op log) with the real implementation:

```typescript
// In approveProposal, after routeExecution succeeds (before logEvent):
try {
  if (proposal.roleId === "R4") {
    const { trackProposalOutcome } = await import("./r4-inventory/learning-service")
    await trackProposalOutcome(proposal.tenantId, proposalId, "approved")
  }
} catch {}

// In rejectProposal, after status update (before logEvent):
try {
  if (proposal.roleId === "R4") {
    const { trackProposalOutcome } = await import("./r4-inventory/learning-service")
    await trackProposalOutcome(proposal.tenantId, proposalId, "rejected")
  }
} catch {}
```

(Same pattern as R5's hooks at lines 149-155 + 199-205 of `approval-workflow.ts`.)

### 7.2 Daily tick cron: call `computeR4Preferences` + `shouldSuppressDetector`

Modify the daily tick cron (Phase 1A) to:
1. Call `computeR4Preferences(tenantId)` BEFORE detection (so the suppression uses fresh data).
2. After `detectAllOpportunities`, filter out opportunities where `shouldSuppressDetector(tenantId, opportunity.type)` returns true (same pattern as R5's `shouldSuppressOpportunity` filter).

---

## STEP 8 — Tests

Create `tests/r4-phase-5.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `getR4MonthlyROI` computes all 14 fields | 5 (month, stockoutsAvoided, stockoutAvoidedValue, expiryPrevented, approvalRate) |
| 2 | `getR4MonthlyROI` computes ROI correctly | 3 (netROI = stockouts + expiry + overstock - aiCost, roiPercentage = netROI/aiCost × 100, aiCost = proposals × 0.50) |
| 3 | `getR4MonthlyROI` returns `dataAvailable: false` when no proposals + no POs this month | 2 (dataAvailable false, formatR4ROISummary returns "Not yet available") |
| 4 | `getR4ROITrend` returns 6 months | 2 (array of 6, each has the right month string) |
| 5 | `trackProposalOutcome` writes AiActionLog row with the correct shape | 3 (actionType, roleId=R4, reasoningTrace has itemType + actionId + outcome) |
| 6 | `computeR4Preferences` computes approval rate per opportunity type | 3 (correct rate per type, suppressed types added to ignoredDetectors, preferredSupplierIds learned from approved POs) |
| 7 | `computeR4Preferences` suppresses low-approval detectors with >= 5 occurrences | 3 (5+ rejections → suppressed, < 5 occurrences → not suppressed, >= 10% approval → not suppressed) |
| 8 | `computeR4Preferences` learns the preferred lead time from actual PO deliveries | 2 (correct avg of actualLeadTimeDays, written to R4InventoryPreferences.preferredLeadTimeDays) |
| 9 | `shouldSuppressDetector` returns true for ignored detectors | 2 (in ignoredDetectors list → true, not in list → false) |
| 10 | `shouldSuppressDetector` returns true for < 10% approval + >= 5 occurrences | 2 (correct suppression, no suppression for unknown types) |
| 11 | `trackForecastAccuracy` computes forecast error after the 7-day horizon elapses | 3 (actualDemand computed, forecastErrorPct = abs(actual - forecast)/forecast × 100, R4InventoryPerformance row updated) |
| 12 | `trackForecastAccuracy` returns null when the horizon hasn't elapsed | 1 (null) |
| 13 | `trackForecastAccuracyForAllProducts` skips already-tracked forecasts | 2 (skipped count, tracked count) |
| 14 | `optimizeStockLevels` increases safety stock by 50% when forecast error > 30% | 3 (safetyStockMultiplier = 1.5, newSafetyStock = old × 1.5, newReorderLevel increased) |
| 15 | `optimizeStockLevels` doesn't optimize when forecast error < 10% | 2 (safetyStockMultiplier = 1.0, newReorderLevel ≈ oldReorderLevel) |
| 16 | `executeApprovedGrnProposal` computes + writes stockoutAvoidedValue on R4InventoryPerformance | 3 (value = forecastedDemand × unitPrice × 0.7, only for stockout-opportunity POs, written to the row) |
| 17 | `executeApprovedGrnProposal` computes + writes expiryPreventedValue for expiry_clearance POs | 2 (value = clearedQty × unitCost, only for expiry_clearance) |
| 18 | `approval-workflow.ts:approveProposal` calls `trackProposalOutcome` for R4 proposals (replaces Phase 1B stub) | 2 (roleId=R4 check, real trackProposalOutcome called — not a no-op) |
| 19 | `approval-workflow.ts:rejectProposal` calls `trackProposalOutcome` for R4 proposals | 2 (roleId=R4 check, real trackProposalOutcome called) |
| 20 | Daily tick cron calls `computeR4Preferences` BEFORE detection | 2 (computeR4Preferences called, called before detectAllOpportunities) |
| 21 | Daily tick cron filters out suppressed opportunities via `shouldSuppressDetector` | 3 (suppressed opportunities removed from the array, count tracked, AiActionLog row created for suppression) |
| 22 | Closed-loop end-to-end: detect low_stock → proposal → owner rejects 5× → learning service suppresses → daily tick skips → no more low_stock proposals for 30 days | 6 (5 rejections tracked, computeR4Preferences suppresses, shouldSuppressDetector returns true, daily tick filters, no new proposal created, AiActionLog row with `detector_suppressed`) |
| 23 | Closed-loop end-to-end: forecast predicts 100 units → actual demand 130 → forecastErrorPct = 30% → stock optimizer increases safety stock by 50% → next reorder has higher qty | 6 (forecast tracked, error computed, optimizer called, safety stock increased, reorder level increased, next proposal has higher suggestedQty) |
| 24 | All source files exist + exports | 8 (roi-service, learning-service, forecast-accuracy-tracker, stock-optimizer, 4 new exports) |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT suppress detectors with < 5 occurrences.** Need enough data to make a suppression decision (same as R5's Phase 5 Do Not #1). A detector with 2 rejections + 0 approvals has a 0% approval rate, but it's only 2 occurrences — don't suppress yet.
2. **Do NOT compute ROI with estimated values.** Use actual `R4InventoryPerformance` data (stockoutAvoidedValue, expiryPreventedValue, overstockClearedValue). If the data isn't there yet (no GRNs received), show "Not yet available" (PRD §10 Do Not #2 mirrors R5's pattern).
3. **Do NOT apply A/B test insights with < 3 tests** — this is R5's rule, not R4's. R4 doesn't run A/B tests. R4's learning is per-detector-type approval rate + per-supplier lead-time accuracy. Don't confuse the two.
4. **Do NOT pause detection without the owner's knowledge.** When the learning service suppresses a detector, log an `AiActionLog` row (actionType: `detector_suppressed`) + include in the next daily briefing (R7 reads `pending_in_briefing`).
5. **Do NOT over-optimize reorder points based on a single forecast error.** Use the average of the last 5 elapsed forecasts (Step 6.1) — a single bad forecast could be a one-off (e.g., a festival the forecast didn't account for).
6. **Do NOT break the Phase 1B stub's `trackProposalOutcome` call.** The Phase 1B stub was a no-op log. Phase 5 replaces it with the real implementation. The replacement must be backward-compatible — the call site (in `approveProposal` + `rejectProposal`) doesn't change; only the imported function changes from a stub to the real one.
7. **Do NOT forget to write `stockoutAvoidedValue` etc. on the `R4InventoryPerformance` row when the GRN is created.** This is the source of truth for the ROI computation. If you forget, the ROI dashboard will show 0 even when R4 has clearly saved the owner money.

---

## NEXT PHASE HANDOFF

Phase 6 (Dashboard + Multilingual + Edge Cases + Copilot Tools) depends on:
- The ROI service from Phase 5 (for the dashboard's ROI sub-tab).
- The learning service from Phase 5 (for the dashboard's preferences display + the suppression indicator).
- The forecast accuracy tracker from Phase 5 (for the dashboard's forecast confidence display).
- The stock optimizer from Phase 5 (for the dashboard's "Optimize stock" button).

Phase 6 will:
1. Add `src/components/dashboard/tabs/r4-inventory-sub-tab.tsx` (the 6 sub-tabs: Overview, Proposals, Purchase Orders, Stock Snapshot, Demand Forecast, ROI).
2. Add the "AI Inventory" sub-tab to each vertical's main tab (kirana-tab, restaurant-tab, medical-tab, electronics-tab, salon-tab, msme-tab, auto-tab).
3. Add the remaining 14 API routes (Phase 1A had 3; Phase 6 adds 14 → 17 total per PRD §7).
4. Add multilingual support for proposal titles + descriptions (12 Indian languages via `multilingual.ts`).
5. Register 10+ copilot tools (for R7 to call when the owner asks "what do I need to reorder?").
6. Implement the 14 edge cases from PRD §12.

---

**END OF PHASE 5 PROMPT**
