# R4 Inventory Manager — Phase 2 Implementation Prompt
## Demand Forecast + Reorder Point Optimization + Event Bus Subscriptions

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.4 (Demand Forecasting + Reorder Point Optimization), 3.6 (Cross-Agent Coordination), 4.4 (Technical Stack — Demand Forecast = simple moving average + festival/weather multipliers, NO LLM).
> **Previous phases:** Phase 1A built the stock intelligence engine (context builder, 6 detectors, proposal generator, daily tick cron, bug fixes). Phase 1B added PO/GRN execution (reorder → PO → GRN → stock adjust closed loop). This phase adds the predictive layer: demand forecasting, reorder point optimization, + real-time event-driven reorder proposals.
> **Estimated effort:** 2 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** After this phase, R4 predicts demand per product (7/14/30-day horizon), optimizes reorder points based on actual demand + supplier lead time, subscribes to R7's `stock.critical` + `stock.low` + `festival.upcoming` events (and R5's `broadcast.sent`), and publishes `po.drafted` + `review.draft_ready` events. R4 also adds 4 more detectors: `fast_mover_spike`, `festival_prebuy`, `bis_expiry`, `reorder_point_breach`.

---

## MISSION

Phases 1A-1B gave R4 the ability to detect stock issues + generate reorder proposals + execute them via PO/GRN. But Phase 1B uses a simple heuristic for `suggestedQty` (max of `reorderLevel × 2` + `baseline_velocity × lead_time × 1.2`). Phase 2 replaces this with a proper demand forecaster (simple moving average + festival/weather multipliers — NO LLM, pure math), adds reorder point optimization (so the inventory's `reorderLevel` automatically adjusts based on actual demand + supplier lead time), and wires R4 into the cross-agent event bus so R7's real-time stock-out + festival detection triggers R4's reorder proposals in real-time (not just on the daily tick).

This is the **predictive + real-time** layer that makes R4 a true AI Inventory Manager rather than a simple threshold-based reorder system.

---

## STEP 1 — Demand Forecaster (`src/lib/r4-inventory/demand-forecaster.ts`)

### 1.1 `forecastDemand(tenantId, productId, productType, horizonDays): Promise<R4StockForecast>`

Pure math — NO LLM. Implementation:

```typescript
export async function forecastDemand(
  tenantId: string,
  productId: string,
  productType: string,
  horizonDays: 7 | 14 | 30
): Promise<R4StockForecast> {
  // 1. Load historical sales (last 90 days) from OrderEvent.items JSON
  //    - For retail/electronics/msme: db.orderEvent.findMany where items contains productName
  //    - For restaurant: db.orderEvent.findMany where items contains the RestInventory.name
  //    - For salon: db.salonStockMovement.findMany where type = "pos_sale" or "service_deduct"
  //    - For medical_store: db.medBatch rows (compute consumption = batchOpenQty - currentQty)
  // 2. Compute baseline_velocity = total_units_sold / 90 (units/day)
  // 3. Compute weekly_pattern = [units sold on Mon, Tue, ..., Sun] / 13 (avg per weekday over 13 weeks)
  // 4. Compute festival_multiplier:
  //    - Find the next festival within horizonDays from kirana-festivals.ts
  //    - If the product's category matches the festival's demandSignals → multiplier = festival.multiplier (e.g., 3.0 for Diwali)
  //    - Else → multiplier = 1.0
  // 5. Compute weather_multiplier:
  //    - Current month → season (summer/monsoon/winter)
  //    - If the product's category matches WEATHER_DEMAND_MATRIX[season] → multiplier = weather_multiplier (e.g., 1.5 for cold drinks in summer)
  //    - Else → multiplier = 1.0
  // 6. Compute predicted_demand = baseline_velocity × horizonDays × festival_multiplier × weather_multiplier
  // 7. Compute predicted_stockout_date:
  //    - current_stock / baseline_velocity (in days)
  //    - If current_stock / baseline_velocity > horizonDays → null (no stockout predicted in horizon)
  // 8. Compute recommended_reorder_qty:
  //    - lead_time = R4InventoryPreferences.preferredLeadTimeDays || Supplier.creditPeriod || 7
  //    - safety_stock = 1.65 × σ × sqrt(lead_time)  where σ = std-dev of daily demand (computed from the 90-day history)
  //    - reorder_qty = max(baseline_velocity × lead_time × 1.2 + safety_stock - current_stock, 0)
  // 9. Compute recommended_reorder_date:
  //    - predicted_stockout_date - lead_time (so the PO arrives just before stockout)
  // 10. Compute confidence_score:
  //    - 0.9 if 90 days of history + low σ (σ < 0.3 × mean)
  //    - 0.5 if 30-90 days of history
  //    - 0.2 if < 30 days of history
  // 11. Persist to R4StockForecast (upsert by tenantId + productId + horizonDays + forecastDate)
  // 12. Return the R4StockForecast row
}
```

### 1.2 `forecastDemandForAllProducts(tenantId, horizonDays): Promise<{ forecast, skipped }>`

Loops through all `stockLevels` items from `buildInventoryContext` + calls `forecastDemand` for each. Skips items with no sales history (confidence_score < 0.2 → forecast is unreliable). Returns aggregate counts.

### 1.3 Replace `kirana-demand-forecast.ts` stub

The existing `src/lib/kirana-demand-forecast.ts:forecastDemand(tenantId, horizonDays)` is a stub (57 LOC). Replace its body with a call to `forecastDemandForAllProducts(tenantId, horizonDays)` (delegate to R4's real implementation). Keep the function signature the same so existing callers (e.g., the kirana dashboard) still work.

---

## STEP 2 — Reorder Point Optimizer (`src/lib/r4-inventory/reorder-point-optimizer.ts`)

### 2.1 `optimizeReorderPoint(tenantId, productId, productType): Promise<{ oldReorderLevel, newReorderLevel, reason }>`

Adjusts the per-vertical reorder point based on actual demand + supplier lead time:

1. Load the 90-day sales velocity + σ (from `forecastDemand`'s baselineVelocity + σ computation).
2. Load the supplier lead time (from `selectBestSupplier` or `R4InventoryPreferences.preferredLeadTimeDays`).
3. Compute the new reorder level: `new_reorder_level = baseline_velocity × lead_time + safety_stock` where `safety_stock = 1.65 × σ × sqrt(lead_time)`.
4. Apply the `R4InventoryPreferences.preferredReorderBuffer` if set (e.g., 1.2 → reorder at 20% above the computed level — owner's safety preference).
5. Update the per-vertical reorder field:
   - retail/electronics/msme: `db.inventoryItem.update({ where: { id: productId }, data: { reorderLevel: new_reorder_level } })`.
   - restaurant: `db.restInventory.update({ where: { id: productId }, data: { reorderPoint: new_reorder_level } })`.
   - salon: `db.salonProduct.update({ where: { id: productId }, data: { lowStockThreshold: new_reorder_level } })` (salon uses `lowStockThreshold` as the reorder level — no separate `reorderLevel` field).
   - medical_store: `db.medDrug.update({ where: { id: productId }, data: { reorderPoint: new_reorder_level } })` (update the hard trigger — `reorderLevel` is the soft alert).
6. Log the change in `AiActionLog` (actionType: `reorder_point_optimized`, reasoningTrace: JSON with old/new/lead_time/velocity/σ).
7. Return the old + new values + the reason.

### 2.2 When is this called?

- From the `r4-forecast-sync` hourly cron (Step 5), for products where the forecast confidence_score > 0.5 AND the current reorder level differs from the computed value by > 20% (don't optimize if the difference is small — avoids churn).
- Manually from the dashboard (Phase 6 adds a "Optimize reorder point" button per product).

---

## STEP 3 — Event Subscriptions (`src/lib/r4-inventory/event-subscriptions.ts`)

### 3.1 `initializeR4EventSubscriptions(): void`

Idempotent (uses a module-level `initialized` flag — same pattern as R5's `initializeR5EventSubscriptions`). Subscribes R4 to 4 event bus topics:

```typescript
let initialized = false

export function initializeR4EventSubscriptions(): void {
  if (initialized) { console.log("[r4-events] Already initialized — skipping"); return }
  initialized = true

  // 1. stock.critical (from R7's detectStockOut) → R4 generates an urgent reorder proposal
  eventBus.subscribe("stock.critical", async (event: AgentEvent) => {
    try {
      await handleStockCriticalEvent(event)
    } catch (err: any) {
      console.error("[r4-events] stock.critical handler failed:", err?.message || err)
    }
  })

  // 2. stock.low (from R7's detectExpiryAlert) → R4 generates an expiry clearance proposal
  eventBus.subscribe("stock.low", async (event: AgentEvent) => {
    try {
      await handleStockLowEvent(event)
    } catch (err: any) {
      console.error("[r4-events] stock.low handler failed:", err?.message || err)
    }
  })

  // 3. festival.upcoming (from R7's detectFestivalOpportunity, via campaign.proposed) → R4 generates a festival prebuy PO
  //    Note: R7 emits "campaign.proposed" with opportunityType="festival" in the payload — R4 checks for this
  eventBus.subscribe("campaign.proposed", async (event: AgentEvent) => {
    try {
      if (event.data?.opportunityType === "festival") {
        await handleFestivalPrebuyEvent(event)
      }
    } catch (err: any) {
      console.error("[r4-events] festival handler failed:", err?.message || err)
    }
  })

  // 4. broadcast.sent (from R5's broadcast executor) → R4 predicts demand spike from response rate
  eventBus.subscribe("broadcast.sent", async (event: AgentEvent) => {
    try {
      await handleBroadcastSentEvent(event)
    } catch (err: any) {
      console.error("[r4-events] broadcast.sent handler failed:", err?.message || err)
    }
  })

  // 5. demand.spike_predicted (from any source) → R4 generates a fast-mover reorder
  eventBus.subscribe("demand.spike_predicted", async (event: AgentEvent) => {
    try {
      await handleDemandSpikeEvent(event)
    } catch (err: any) {
      console.error("[r4-events] demand.spike_predicted handler failed:", err?.message || err)
    }
  })

  console.log("[r4-events] Subscribed to: stock.critical, stock.low, campaign.proposed (festival), broadcast.sent, demand.spike_predicted")
}
```

### 3.2 Event handlers

Each handler is idempotent (checks for duplicate proposals within 24h, like R5's event handlers):

- `handleStockCriticalEvent(event)`: load the tenant's `businessType` + the product (per-vertical dispatch via `event.data.productId` + the `R7ProblemType` if available). Call `generateReorderProposal` with `opportunityType: "low_stock"`, severity: "high", actionData includes `daysToOut: event.data.daysToOut`. The proposal's `priority: "high"` because R7's stock.critical is a 15-min-detected urgent issue.
- `handleStockLowEvent(event)`: this is R7's expiry alert. Call a Phase 4 handler `generateExpiryClearanceProposal` (Phase 4 implements the slow-stock + expiry clearance delegation to R5). Phase 2's handler is a placeholder that creates a `slow_stock_discount` proposal (Phase 4 will refactor to the proper expiry_clearance flow).
- `handleFestivalPrebuyEvent(event)`: load the festival's `demandSignals` + `multiplier` from `kirana-festivals.ts`. Find products in the tenant's inventory whose `category` matches the demand signals. Call `generateFestivalPrebuyProposal` (Phase 4 implements the full festival prebuy flow — Phase 2's handler creates a single reorder proposal per matching product for now).
- `handleBroadcastSentEvent(event)`: load the broadcast + its recipients. Compute the response rate (replies / delivered). If response rate > 10% (high engagement), predict a demand spike for the broadcasted products + call `generateReorderProposal` with `opportunityType: "demand_spike_reorder"` for each product in the broadcast's `actionData.items`.
- `handleDemandSpikeEvent(event)`: call `generateReorderProposal` with `opportunityType: "demand_spike_reorder"` for the product in the event payload.

### 3.3 `resetR4EventSubscriptions(): void`

Test helper — resets the `initialized` flag (mirrors R5's `resetR5EventSubscriptions`).

---

## STEP 4 — Event Publishing (`src/lib/r4-inventory/event-publishing.ts`)

### 4.1 `publishR4Event(tenantId, topic, data): Promise<void>`

Wrapper around `eventBus.emit` that also writes an `AiActionLog` row (mirrors R5's `publishR5Event`):

```typescript
export async function publishR4Event(
  tenantId: string,
  topic: EventTopic,
  data: Record<string, any>,
): Promise<void> {
  try {
    await eventBus.emit(topic, { tenantId, roleId: "R4", data })
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: `event:${topic}`,
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ topic, dataKeys: Object.keys(data) }),
        result: `Published event: ${topic}`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r4-events] publishR4Event failed:", err?.message || err)
  }
}
```

### 4.2 Convenience functions

- `publishPodDrafted(tenantId, poId, supplierId, totalAmount, items)`: publishes `po.drafted` (R6 will subscribe — when R6 is built).
- `publishReviewDraftReady(tenantId, proposalId, proposalType, title)`: publishes `review.draft_ready` (R7 subscribes — already wired in the cross-role subscription).
- `publishStockReceived(tenantId, grnId, productName, receivedQty)`: publishes `review.draft_ready` with `proposalType: "grn"` (R7 includes "Stock received" in the briefing).

---

## STEP 5 — Hourly Forecast Sync Cron (`src/app/api/v1/cron/r4-forecast-sync/route.ts`)

### 5.1 `runCron()`

Auth via `?secret=R4_CRON_SECRET`. For each tenant with R4 active:

1. **Re-register event subscriptions** (idempotent — serverless cold-start fix): `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()`.
2. **Forecast demand for all products**: `forecastDemandForAllProducts(tenantId, 7)` + `forecastDemandForAllProducts(tenantId, 14)` + `forecastDemandForAllProducts(tenantId, 30)`.
3. **Detect fast-mover spikes**: for each product where `last_7_days_velocity > 2 × last_90_days_velocity`, call `generateReorderProposal` with `opportunityType: "fast_mover_spike"` (Phase 2 detector added in Step 6).
4. **Optimize reorder points**: for each product where the forecast confidence_score > 0.5 AND the current reorder level differs from the computed value by > 20%, call `optimizeReorderPoint`.
5. **Return** `{ ok, tenantsProcessed, forecastsComputed, reorderPointsOptimized, fastMoverSpikesDetected, errors }`.

---

## STEP 6 — Four More Detectors (`src/lib/r4-inventory/opportunity-detector.ts`)

Add 4 more detectors to the existing file (Phase 1A had 6; Phase 2 adds 4; total 10 per the PRD §3.1):

### 6.1 `detectFastMoverSpike(ctx): R4Opportunity[]`

For each product where `ctx.salesVelocity` shows `last_7_days_units > 2 × last_90_days_avg_units_per_week` (i.e., 2× spike in the last week), return R4Opportunity with `type: "fast_mover_spike"`, `actionType: "reorder"`, `severity: "high"`, `suggestedQty = max(suggestedQty × 1.5, reorderLevel × 3)` (increase the reorder qty by 50% to cover the spike + extra safety stock).

### 6.2 `detectFestivalPrebuy(ctx): R4Opportunity[]`

For each product where `ctx.upcomingFestival !== null` AND `ctx.upcomingFestival.daysUntil <= 14` (festival prebuy window) AND the product's `category` matches the festival's `demandSignals`, return R4Opportunity with `type: "festival_prebuy"`, `actionType: "reorder"`, `severity: "medium"`, `suggestedQty = baseline_velocity × (festival.daysUntil + 7) × festival.multiplier - current_stock` (cover the festival + 7-day post-festival demand × the festival multiplier).

### 6.3 `detectBisExpiry(ctx): R4Opportunity[]`

For electronics only — for each `ctx.stockLevels` item where `productType === "elec_product"` AND `bisCertExpiry !== null` AND `bisCertExpiry <= now + 30 days`, return R4Opportunity with `type: "bis_expiry"`, `actionType: "return_to_supplier"` (placeholder — Phase 3 will refine to a compliance alert delegated to R7), `severity: "high"`.

### 6.4 `detectReorderPointBreach(ctx): R4Opportunity[]`

For each `ctx.stockLevels` item where the `quantity` has just crossed below `reorderLevel` (MedDrug has a distinct `reorderPoint` field — use that) AND `quantity > lowStockThreshold` (i.e., not yet a "low stock" issue but a "reorder point breach"), return R4Opportunity with `type: "reorder_point_breach"`, `actionType: "reorder"`, `severity: "medium"`.

### 6.5 Update `detectAllOpportunities`

Add the 4 new detectors to the `detectAllOpportunities` aggregator (now runs all 10). Sort by severity, return max 10 (was 10 in Phase 1A — increase to 15 to accommodate the 4 new ones).

---

## STEP 7 — Cross-Cron Subscription Re-Registration

Add `initializeR4EventSubscriptions()` calls (alongside the existing `initializeCrossRoleSubscriptions()`) to:
- `src/app/api/v1/cron/r7-proactive-check/route.ts` (R7 emits stock.critical + festival events — R4 must be subscribed when these fire)
- `src/app/api/v1/cron/r7-daily-briefing/route.ts` (R4 publishes review.draft_ready — R7 must be subscribed to consume it)
- `src/app/api/v1/cron/r5-daily-tick/route.ts` (R5 publishes broadcast.sent — R4 must be subscribed)
- `src/app/api/v1/cron/r4-daily-tick/route.ts` (Phase 1A — already calls `initializeR4EventSubscriptions` as a no-op stub; Phase 2 makes it real)
- `src/app/api/v1/cron/r4-forecast-sync/route.ts` (new — Step 5)

All calls are idempotent.

---

## STEP 8 — Tests

Create `tests/r4-phase-2.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `forecastDemand` computes baseline velocity from 90 days of OrderEvent | 3 (correct units/day, correct weekly_pattern, correct horizon) |
| 2 | `forecastDemand` applies festival multiplier when product category matches festival demand signals | 3 (multiplier = 3.0 for Diwali, predicted_demand = baseline × horizon × multiplier, recommended_reorder_qty increased) |
| 3 | `forecastDemand` applies weather multiplier when product matches seasonal demand | 2 (multiplier = 1.5 for cold drinks in summer, predicted_demand adjusted) |
| 4 | `forecastDemand` computes predicted_stockout_date from current_stock / baseline_velocity | 3 (correct date, null when stock covers horizon, confidence_score reflects history length) |
| 5 | `forecastDemand` returns low confidence (< 0.3) when < 30 days of history | 2 (confidence = 0.2, recommended_reorder_qty falls back to reorderLevel × 2) |
| 6 | `forecastDemandForAllProducts` skips items with no sales history | 2 (skipped count, forecast count) |
| 7 | `optimizeReorderPoint` updates `InventoryItem.reorderLevel` for retail | 3 (old value, new value = baseline × lead_time + safety_stock, AiActionLog row created) |
| 8 | `optimizeReorderPoint` updates `RestInventory.reorderPoint` for restaurant | 2 (per-vertical field, branchId preserved) |
| 9 | `optimizeReorderPoint` updates `MedDrug.reorderPoint` (hard trigger, not `reorderLevel` soft) | 2 (correct field, distinct from soft alert) |
| 10 | `optimizeReorderPoint` applies `preferredReorderBuffer` (1.2 → 20% above computed) | 1 (new value = computed × 1.2) |
| 11 | `initializeR4EventSubscriptions` subscribes to 5 topics | 5 (stock.critical, stock.low, campaign.proposed, broadcast.sent, demand.spike_predicted) |
| 12 | `initializeR4EventSubscriptions` is idempotent (no duplicate subscriptions) | 1 (subscriber count before === after second call) |
| 13 | `handleStockCriticalEvent` generates an urgent reorder proposal | 4 (proposal created, opportunityType=low_stock, severity=high, priority=high, dedup within 24h) |
| 14 | `handleStockLowEvent` generates an expiry clearance proposal (Phase 2 placeholder) | 3 (proposal created, opportunityType=slow_moving, dedup) |
| 15 | `handleFestivalPrebuyEvent` generates reorder proposals for products matching festival demand signals | 4 (festival name in title, suggestedQty = baseline × (days + 7) × multiplier, only matching products, dedup) |
| 16 | `handleBroadcastSentEvent` generates reorders for broadcasted products when response rate > 10% | 3 (response rate computed, reorder proposed for each item, skipped when response rate < 10%) |
| 17 | `handleDemandSpikeEvent` generates a fast-mover reorder proposal | 2 (proposal created, opportunityType=demand_spike_reorder) |
| 18 | All event handlers are idempotent (don't create duplicate proposals within 24h) | 3 (stock.critical dedup, stock.low dedup, festival dedup) |
| 19 | `publishR4Event` writes an AiActionLog row | 2 (actionType=`event:${topic}`, roleId=R4) |
| 20 | `publishPodDrafted` emits `po.drafted` event | 2 (event emitted, AiActionLog row created) |
| 21 | `publishReviewDraftReady` emits `review.draft_ready` event | 2 (event emitted, R7 cross-role subscriber creates a `pending_in_briefing` row) |
| 22 | `publishStockReceived` emits `review.draft_ready` with proposalType="grn" | 2 (event emitted, R7 will include "Stock received" in the briefing) |
| 23 | Hourly forecast sync cron recomputes forecasts for all products | 3 (7-day, 14-day, 30-day horizons computed, R4StockForecast rows upserted) |
| 24 | Hourly forecast sync cron detects fast-mover spikes | 2 (2× velocity spike triggers a reorder proposal, no spike = no proposal) |
| 25 | Hourly forecast sync cron optimizes reorder points | 2 (only when confidence > 0.5 AND difference > 20%, AiActionLog row created) |
| 26 | `detectFastMoverSpike` returns opportunities for 2× velocity spikes | 2 (correct products, suggestedQty = 1.5 × normal) |
| 27 | `detectFestivalPrebuy` returns opportunities for festival-matching products | 3 (festival name in title, daysUntil ≤ 14, multiplier applied) |
| 28 | `detectBisExpiry` returns ElecProducts with BIS cert expiring in 30 days | 2 (only electronics, severity high) |
| 29 | `detectReorderPointBreach` returns items where quantity crossed below reorderLevel (but not yet low stock) | 2 (correct threshold, severity medium) |
| 30 | Cross-cron subscription re-registration: all 5 crons call `initializeR4EventSubscriptions` | 5 (r4-daily-tick, r4-forecast-sync, r7-proactive-check, r7-daily-briefing, r5-daily-tick) |
| 31 | All source files exist + exports | 10 (demand-forecaster, reorder-point-optimizer, event-subscriptions, event-publishing, r4-forecast-sync route, 4 new detectors in opportunity-detector) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT use the LLM for demand forecasting.** The PRD §4.4 explicitly states this. The forecast is pure math (simple moving average + festival/weather multipliers + safety stock formula). The LLM is used only for proposal title/description (already done in Phase 1A).
2. **Do NOT optimize reorder points too aggressively.** Only optimize when (a) confidence_score > 0.5 (need ≥ 30 days of history) AND (b) the difference between current + computed reorder level is > 20% (avoid churn from small fluctuations).
3. **Do NOT break the existing `kirana-demand-forecast.ts` callers.** The function signature must remain the same — only the body changes to delegate to R4's real implementation. Existing callers (e.g., the kirana dashboard) should still work.
4. **Do NOT subscribe to `po.drafted` in R4.** R4 PUBLISHES `po.drafted` (for R6 to consume). R6 will subscribe when it's built. R4 subscribing to its own published event would create an infinite loop.
5. **Do NOT forget the cross-cron subscription re-registration.** Add `initializeR4EventSubscriptions()` to all 5 R4+R7+R5 crons (Step 7) — without this, the in-process EventEmitter loses R4's subscribers on serverless cold-starts.
6. **Do NOT skip the salon forecast.** Salon has `SalonStockMovement` (a separate ledger) — use it for the 90-day sales history. Don't fall back to OrderEvent (salon service sales may not create OrderEvent rows).
7. **Do NOT auto-create festival prebuy POs for ALL matching products.** Only propose reorders for products where the current stock wouldn't cover the predicted festival demand (i.e., `current_stock < baseline × (days + 7) × multiplier`). Skip products with sufficient stock.
8. **Do NOT add new EventTopic types.** All 5 topics R4 subscribes to (`stock.critical`, `stock.low`, `campaign.proposed`, `broadcast.sent`, `demand.spike_predicted`) + the 2 it publishes (`po.drafted`, `review.draft_ready`) are existing EventTopic union members. Don't add `"stock.received"` (use `review.draft_ready` with `proposalType: "grn"` instead).

---

## NEXT PHASE HANDOFF

Phase 3 (Multi-Vertical Extensions + Cross-Agent Coordination) depends on:
- The demand forecaster from Phase 2 (so Phase 3 can use the forecast for vertical-specific reorder logic — e.g., pharmacy DPCO ceiling price check, restaurant perishable same-day reorder).
- The reorder point optimizer from Phase 2 (so Phase 3 can apply vertical-specific safety stock formulas).
- The event subscriptions from Phase 2 (so Phase 3 can add the R5 → R4 broadcast.sent handler for demand prediction).

Phase 3 will:
1. Add `pharmacy-extensions.ts` (FEFO batch picking, DPCO ceiling price check, near-expiry discount, cold-chain shipping instructions).
2. Add `restaurant-extensions.ts` (daily perishable same-day reorder, branch-level inventory, par-level red alert, aggregator-demand-driven reorder).
3. Add `salon-extensions.ts` (professional vs retail stock split, slow-moving retail detection).
4. Add `msme-extensions.ts` (BOM-driven reorder for raw materials — work-order-triggered).
5. Add `electronics-extensions.ts` (serial tracking, recall alert quarantine, BIS cert expiry → compliance alert to R7).
6. Wire the R5 → R4 broadcast.sent event handler (already stubbed in Phase 2 — Phase 3 implements the full demand-spike prediction).

---

**END OF PHASE 2 PROMPT**
