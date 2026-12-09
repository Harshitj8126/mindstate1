# R4 Inventory Manager — Phase 1A Implementation Prompt
## Stock Intelligence Engine

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.1 (Stock Opportunity Detection), 4 (Architecture), 4.2 (Workspace Access), 4.3 (Output Model), 10 (ROI Tracking) before starting.
> **Previous AI Employees:** R1 Receptionist, R7 Personal Assistant, R5 Marketer (all 6 phases + deep validation — fully built). This is the 4th AI Employee — R4 Inventory Manager.
> **Estimated effort:** 2 weeks, ~1,400 LOC, ~55 test assertions.
> **Goal:** After this phase, R4 has a stock intelligence engine that loads per-vertical inventory context, detects 6 types of stock opportunities, generates AiActionProposal rows, and runs on a daily cron at 10 AM IST. Phase 1B will add PO/GRN execution; Phase 2 will add demand forecasting + event bus subscriptions.

---

## MISSION

R4 Inventory Manager is the AI Inventory & Reorder Manager. Like R5, R4 is **proposal-driven**: it runs on a schedule, analyzes inventory data per vertical, detects stock opportunities, and creates `AiActionProposal` rows (with `roleId: "R4"`) that surface in the owner's Pending Proposals panel for review + approval.

This phase builds the foundation: the per-vertical inventory context builder, 6 stock opportunity detectors (low_stock, stock_out_imminent, expiry_alert, overstock, slow_moving, recall_alert), the proposal generator, and the daily tick cron. Phase 1B will add the actual PO/GRN execution. Phase 2 will add demand forecasting + the remaining 4 detectors (fast_mover_spike, festival_prebuy, bis_expiry, reorder_point_breach) + event bus subscriptions.

This phase also fixes 5 known bugs in the existing `vertical-dispatchers.ts:getStockLevels` (restaurant/medical_store/electronics/msme queries use wrong field names) + the R7 `proactive-detector.ts:detectStockOut` msme bug (uses nonexistent `MsmeProduct.currentStock` field).

---

## STEP 1 — Schema Changes

Add 2 new Prisma models (R4InventoryPreferences now; R4StockForecast is added in Phase 2 but the model is added here so Phase 1A tests can reference it):

```prisma
model R4InventoryPreferences {
  id                    String   @id @default(cuid())
  tenantId              String   @unique
  approvedReorderTypes  String? // JSON: { "low_stock": 0.8, "expiry_clearance": 0.3, "festival_prebuy": 0.6 }
  preferredSupplierIds  String? // JSON: { "<productId>": "<supplierId>" }
  preferredLeadTimeDays Int?
  preferredReorderBuffer Float?
  ignoredDetectors      String? // JSON: ["slow_moving", "overstock"]
  preferredReorderDay   String?
  lastReorderAt        DateTime?
  lastGrnAt            DateTime?
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt
  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

model R4StockForecast {
  id                  String   @id @default(cuid())
  tenantId            String
  productId           String
  productType         String   // inventory_item|rest_inventory|salon_product|med_drug|elec_product|msme_product
  productName         String
  forecastDate        DateTime
  horizonDays         Int      // 7 | 14 | 30
  predictedDemand     Float
  predictedStockoutDate DateTime?
  recommendedReorderQty Float
  recommendedReorderByDate DateTime?
  baselineVelocity    Float
  festivalMultiplier  Float?
  weatherMultiplier   Float?
  confidenceScore     Float
  createdAt           DateTime @default(now())
  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, productId, forecastDate])
  @@index([tenantId, horizonDays])
}
```

Add to Tenant: `r4InventoryPreferences R4InventoryPreferences?` + `r4StockForecasts R4StockForecast[]`.
Run `bun run db:push`.

---

## STEP 2 — Per-Vertical Inventory Dispatchers (`src/lib/r4-inventory/vertical-dispatchers.ts`)

R4 uses its own per-vertical dispatchers (separate from the existing `ai-employee/vertical-dispatchers.ts` which has bugs + lacks the fields R4 needs). The existing file is also fixed (Step 9 — Bug Fixes) for R5/R7's benefit, but R4 uses its own.

### 2.1 `getStockLevels(tenantId, businessType): Promise<StockFact[]>`

Returns a normalized `StockFact` per vertical:

```typescript
export interface StockFact {
  productId: string
  productType: "inventory_item" | "rest_inventory" | "salon_product" | "med_drug" | "elec_product" | "msme_product"
  productName: string
  quantity: number                  // net stock (quantity - reservedStock)
  reorderLevel: number             // per-vertical field
  lowStockThreshold: number         // per-vertical field (may equal reorderLevel)
  expiryDate: Date | null
  lastSoldAt: Date | null
  batchNumber: string | null        // for MedDrug (per-batch) — use the soonest-expiring batch
  unitCost: number | null           // costPrice / unitCost / cost (per-vertical)
  unitPrice: number                 // sell price
  supplierId: string | null
  supplierName: string | null
  branchId: string | null           // for restaurant only
  category: string | null
  isLow: boolean                    // quantity <= lowStockThreshold
  isCritical: boolean               // quantity <= lowStockThreshold * 0.5
  daysToOut: number | null          // null if no sales velocity (no historical data)
}
```

Per-vertical queries:
- **retail** (kirana): `db.inventoryItem.findMany({ where: { tenantId, isAvailable: true }, select: { id, name, quantityInStock, reservedStock, reorderLevel, lowStockThreshold, expiryDate, costPrice, unitPrice, supplierId, category } })` + JOIN with `Supplier` for `supplierName` + `db.stockMovement.findFirst` for `lastSoldAt`.
- **restaurant**: `db.restInventory.findMany({ where: { tenantId }, select: { id, name, currentStock, reorderPoint, reorderQty, expiryDate, batchNumber, unitCost, vendorId, branchId, category } })` + JOIN with `RestVendor` for `supplierName`.
- **salon**: `db.salonProduct.findMany({ where: { tenantId, isActive: true }, select: { id, name, quantity, lowStockThreshold, reorderQty, expiryDate, batchNumber, lastSoldAt, costPrice, sellPrice, supplier, category } })`. No FK — `supplier` is free-text.
- **medical_store**: `db.medDrug.findMany({ where: { tenantId, isAvailable: true }, select: { id, name, stockQuantity, reorderLevel, reorderPoint, maxStockLevel, expiryDate, batchNumber, manufacturingDate, ptr, mrp, scheduleC, dpcoScheduled, ceilingPrice, category } })` + JOIN with `MedBatch` (soonest-expiring batch) + `MedSupplier` for `supplierName`.
- **electronics**: `db.elecProduct.findMany({ where: { tenantId, isAvailable: true }, select: { id, name, brand, stockQuantity, reorderLevel, reservedStock, costPrice, price, supplierId, recallAlert, bisCertExpiry, category } })` + JOIN with `Supplier`.
- **msme**: `db.msmeProduct.findMany({ where: { tenantId, isActive: true, inventoryItemId: { not: null } }, select: { id, name, reorderLevel, reorderQty, reservedStock, isPerishable, shelfLifeDays, inventoryItem: { select: { id, quantityInStock, expiryDate, costPrice, unitPrice, supplierId, category } } } })` + JOIN with `Supplier`. Skip MsmeProducts with null `inventoryItemId` (service products have no stock).
- **services**: same as retail (uses InventoryItem if the owner has spare-parts inventory).
- **coaching/travel/agency/real_estate**: return [] (no inventory).

For `lastSoldAt`: query `db.stockMovement.findFirst({ where: { tenantId, productId, type: "POS_SALE" }, orderBy: { createdAt: "desc" } })` for retail/electronics/msme. For restaurant: `db.orderEvent` last item containing the product name. For salon: the `lastSoldAt` field on SalonProduct (already exists).

For `daysToOut`: if `lastSoldAt` is null or no stock movement in the last 30 days, return `null` (can't predict). Otherwise: `quantity / (units_sold_last_30_days / 30)`.

### 2.2 `getExpiringItems(tenantId, businessType, days = 30): Promise<ExpiryFact[]>`

Returns items where `expiryDate <= now + days`. Same per-vertical dispatch. For MedDrug: returns per-batch expiry (soonest-expiring batch per drug).

### 2.3 `getSlowMovingItems(tenantId, businessType, days = 60): Promise<SlowMovingFact[]>`

Returns items with no sale in `days` days. Uses `lastSoldAt` (salon), `StockMovement` query (retail/electronics/msme), `OrderEvent` items search (restaurant), `MedBatch` last sale (pharmacy).

### 2.4 `getOverstockItems(tenantId, businessType): Promise<OverstockFact[]>`

Returns items where `quantity > reorderLevel × 3` AND `lastSoldAt > 30 days` (combines overstock + slow-moving).

---

## STEP 3 — Inventory Context Builder (`src/lib/r4-inventory/inventory-context-builder.ts`)

### 3.1 `buildInventoryContext(tenantId): Promise<R4InventoryContext>`

Loads all the data R4 needs to make reorder decisions:

```typescript
export interface R4InventoryContext {
  tenantId: string
  businessType: string
  businessName: string
  // Stock snapshot
  stockLevels: StockFact[]
  // Expiring items (next 30 days)
  expiringItems: ExpiryFact[]
  // Slow-moving items (no sale in 60 days)
  slowMovingItems: SlowMovingFact[]
  // Overstock items (stock > 3x reorderLevel + no sale in 30 days)
  overstockItems: OverstockFact[]
  // Recent POs (last 90 days — for dedup)
  recentPOs: Array<{ id: string; supplierId: string; status: string; createdAt: Date; items: Array<{ productId: string; quantity: number }> }>
  // Festival data
  upcomingFestival: { name: string; daysUntil: number; demandSignals: string[]; multiplier: number } | null
  // Sales velocity per product (last 90 days, from OrderEvent items JSON)
  salesVelocity: Array<{ productId: string; productName: string; unitsPerDay: number; weeklyPattern: number[] }>
  // Supplier list (per-vertical)
  suppliers: Array<{ id: string; name: string; leadTimeDays: number; outstandingBalance: number; creditPeriod: number }>
  // R4 preferences (learning)
  preferences: R4InventoryPreferences | null
}
```

### 3.2 Implementation

1. Load `tenant.businessType` + `tenant.name`.
2. Call `getStockLevels(tenantId, businessType)` → `stockLevels`.
3. Call `getExpiringItems(tenantId, businessType, 30)` → `expiringItems`.
4. Call `getSlowMovingItems(tenantId, businessType, 60)` → `slowMovingItems`.
5. Call `getOverstockItems(tenantId, businessType)` → `overstockItems`.
6. Load recent POs (per-vertical dispatch — query `db.purchaseOrder` for retail/electronics/msme, `db.restPurchaseOrder` for restaurant, `db.medPurchaseOrder` for medical_store, take 20, last 90 days). Parse `items` JSON.
7. Call `detectUpcomingFestival()` (reuse from `marketing-context-builder.ts` or inline — same logic).
8. Compute `salesVelocity` per product from `OrderEvent.items` JSON (last 90 days, group by product name, compute units/day + weekly pattern). For MedDrug: also include `MedBatch` consumption.
9. Load suppliers (per-vertical dispatch — `db.supplier` for retail/electronics/msme, `db.restVendor` for restaurant, `db.medSupplier` for medical_store; salon has no supplier model).
10. Load `R4InventoryPreferences` (or null if not yet created).

---

## STEP 4 — Opportunity Detector (`src/lib/r4-inventory/opportunity-detector.ts`)

### 4.1 R4Opportunity type

```typescript
export interface R4Opportunity {
  type: "low_stock" | "stock_out_imminent" | "expiry_alert" | "overstock" | "slow_moving" | "recall_alert"
  severity: "high" | "medium" | "low"
  title: string
  description: string
  actionType: "reorder" | "expiry_clearance" | "slow_stock_discount" | "overstock_clearance" | "return_to_supplier"
  actionData: {
    productId: string
    productType: string
    productName: string
    currentStock: number
    suggestedQty?: number
    supplierId?: string
    supplierName?: string
    expiryDate?: string
    daysToExpiry?: number
    daysToOut?: number
    lastSoldAt?: string
    recallReason?: string
  }
  estimatedReach: number  // 1 for single-item proposals; N for batch POs
  estimatedRevenue: number  // stock-out avoided value (predicted demand × unitPrice × stockout_probability)
  estimatedCost: number  // suggestedQty × unitCost
}
```

### 4.2 Six detectors

1. `detectLowStock(ctx)`: For each `stockLevels` item where `isLow === true` AND no pending PO exists for this product (check `recentPOs`) → return R4Opportunity with `type: "low_stock"`, `actionType: "reorder"`, `severity: "high"` if `isCritical` else `"medium"`, `suggestedQty = max(reorderLevel × 2, baseline_velocity × 7)`, `estimatedCost = suggestedQty × unitCost`, `estimatedRevenue = baseline_velocity × 7 × unitPrice × 0.7` (70% stockout probability if not reordered).
2. `detectStockOutImminent(ctx)`: For each `stockLevels` item where `daysToOut !== null AND daysToOut < (supplier.leadTimeDays or 7)` → return R4Opportunity with `type: "stock_out_imminent"`, `severity: "high"`, `priority: "high"`.
3. `detectExpiryAlert(ctx)`: For each `expiringItems` item → return R4Opportunity with `type: "expiry_alert"`, `actionType: "expiry_clearance"`, `severity: "high"` if `daysToExpiry <= 7` else `"medium"`.
4. `detectOverstock(ctx)`: For each `overstockItems` item → return R4Opportunity with `type: "overstock"`, `actionType: "overstock_clearance"`, `severity: "low"`.
5. `detectSlowMoving(ctx)`: For each `slowMovingItems` item → return R4Opportunity with `type: "slow_moving"`, `actionType: "slow_stock_discount"`, `severity: "low"`.
6. `detectRecallAlert(ctx)`: For electronics only — for each `stockLevels` item where `productType === "elec_product"` AND `recallAlert === true` → return R4Opportunity with `type: "recall_alert"`, `actionType: "return_to_supplier"`, `severity: "high"`.

### 4.3 `detectAllOpportunities(ctx): R4Opportunity[]`

Runs all 6 detectors, filters nulls, sorts by severity (high → medium → low), returns max 10. (`detectSentimentDecline`-style intentional exclusion is not needed here — R4 has no equivalent of R5's Phase 5 sentiment check that pre-empts detection.)

---

## STEP 5 — Proposal Generator (`src/lib/r4-inventory/proposal-generator.ts`)

### 5.1 `generateProposal(tenantId, opportunity): Promise<string | null>`

Mirrors R5's `proposal-generator.ts:generateProposal`:
1. Check for duplicates: same `productId` + same `opportunityType` + within 24 hours (across ALL statuses — closed-loop fix from R5).
2. Use the LLM (Gemini Flash via `simpleChat`) to generate a human-readable `title` + `description` in the owner's preferred language (from `R7OwnerPreferences.preferredLanguage`).
3. Create `AiActionProposal` with `roleId: "R4"`, `proposalType: opportunity.actionType`, `actionData: JSON.stringify({ source: "r4_inventory", opportunityType: opportunity.type, ...opportunity.actionData })`, `autonomyTier: 2`, `priority: opportunity.severity === "high" ? "high" : "medium"`, `estimatedReach`, `estimatedValuePaise: Math.round(opportunity.estimatedRevenue * 100)`, `estimatedCostPaise: Math.round(opportunity.estimatedCost * 100)`.

### 5.2 `generateAllProposals(tenantId, opportunities): Promise<{ created, skipped }>`

Loops through opportunities + calls `generateProposal` for each. On creation, publishes `review.draft_ready` event (R7 includes in the next briefing) — same as R5.

---

## STEP 6 — Initialization (`src/lib/r4-inventory/initialization.ts`)

### 6.1 `initializeR4OnActivation(tenantId): Promise<void>`

Called when R4 is activated for a tenant (from the subscription activation route or the first daily tick). Idempotent. Mirrors R5's `initializeR5OnActivation`:
1. `db.r4InventoryPreferences.upsert({ where: { tenantId }, create: { tenantId }, update: {} })` — creates the preferences row with defaults.
2. `initializeR4EventSubscriptions()` — subscribe to the event bus topics (Phase 2 implements the actual subscriptions; Phase 1A creates the function as a no-op stub that logs "Phase 2 will add subscriptions").
3. Log `AiActionLog` row (actionType: `r4_activated`, roleId: "R4").

---

## STEP 7 — Daily Tick Cron (`src/app/api/v1/cron/r4-daily-tick/route.ts`)

### 7.1 GET/POST handler

Auth via `?secret=R4_CRON_SECRET` (401 if missing or wrong).

### 7.2 `runCron()`

For each tenant with `AiEmployeeRoleConfig { roleId: "R4", isActive: true }` + `status: "active"`:

1. **Initialize R4 if not yet** (idempotent): check if `R4InventoryPreferences` exists; if not, call `initializeR4OnActivation`.
2. **Re-register event subscriptions** (idempotent — serverless cold-start fix): call `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()` (the latter is a no-op in Phase 1A; Phase 2 will add the actual subscribers).
3. **Build context**: `buildInventoryContext(tenantId)` → `ctx`.
4. **Detect opportunities**: `detectAllOpportunities(ctx)` → `opportunities`.
5. **Filter suppressed detectors** (Phase 5 will add `shouldSuppressDetector`; Phase 1A is a no-op).
6. **Generate proposals**: `generateAllProposals(tenantId, opportunities)` → `{ created, skipped }`.
7. **Return** `{ ok, tenantsProcessed, opportunitiesDetected, proposalsGenerated, tenantResults }`.

---

## STEP 8 — API Routes (Phase 1A subset)

Phase 1A creates 3 of the 17 API routes (the rest are added in Phase 6):

- `src/app/api/v1/r4/proposals/route.ts` — GET list pending R4 proposals.
- `src/app/api/v1/r4/proposals/[id]/approve/route.ts` — POST approve (calls `approveProposal` from `approval-workflow.ts`). Phase 1B will add `routeExecution` dispatch for R4; Phase 1A's approve route will succeed but `result` will be "Execution handler for type 'reorder' not implemented" (Phase 1B fixes this).
- `src/app/api/v1/r4/proposals/[id]/reject/route.ts` — POST reject (calls `rejectProposal`).

All routes use `getAuthContext` (401 if not authenticated) + are tenant-scoped (`ctx.tenantId`).

---

## STEP 9 — Bug Fixes (Existing Code)

### 9.1 Fix `src/lib/ai-employee/vertical-dispatchers.ts:getStockLevels`

Fix the 4 known bugs (restaurant/medical_store/electronics/msme use wrong field names). Use the correct field names per the prisma schema:
- restaurant: query `RestInventory.currentStock` (not InventoryItem); use `reorderPoint` (not `lowStockThreshold`).
- medical_store: query `MedDrug.stockQuantity` (not `quantityInStock`); `isAvailable` (not `isActive`).
- electronics: query `ElecProduct.stockQuantity` (not `stockQty`); use `isAvailable` (not `isActive` — ElecProduct has both, use `isAvailable`).
- msme: JOIN through `MsmeProduct.inventoryItem.quantityInStock` (MsmeProduct has no `stockQty` field).

### 9.2 Fix `src/lib/r7-assistant/proactive-detector.ts:detectStockOut`

Fix the msme case (uses nonexistent `MsmeProduct.currentStock` field). JOIN through `MsmeProduct.inventoryItem.quantityInStock` (only for MsmeProducts with non-null `inventoryItemId`).

### 9.3 Why fix in Phase 1A?

The existing `vertical-dispatchers.ts:getStockLevels` is used by R5's `marketing-context-builder.ts:detectSlowMovingStock` + R7's `proactive-detector.ts:detectStockOut`. Without these fixes, R7 + R5 will silently return wrong data for restaurant/pharmacy/electronics/msme tenants, and R4 will inherit the same bugs if it reuses the dispatchers. Fix the existing file + write R4's own dispatchers (Step 2) that use the correct field names from the start.

---

## STEP 10 — Tests

Create `tests/r4-phase-1a.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `getStockLevels` returns InventoryItem for retail | 4 (correct fields, isLow computed, daysToOut null when no sales, supplierName joined) |
| 2 | `getStockLevels` returns RestInventory for restaurant (after bug fix) | 3 (correct field name `currentStock`, `reorderPoint`, `branchId` populated) |
| 3 | `getStockLevels` returns MedDrug for medical_store (after bug fix) | 4 (`stockQuantity` Int, `isAvailable` flag, soonest-expiring batch from MedBatch, `scheduleC` flag) |
| 4 | `getStockLevels` returns ElecProduct for electronics (after bug fix) | 3 (`stockQuantity`, `recallAlert`, `bisCertExpiry`) |
| 5 | `getStockLevels` JOINs MsmeProduct → InventoryItem (after bug fix) | 3 (skip null `inventoryItemId`, JOIN `quantityInStock`, correct `reorderLevel`) |
| 6 | `getStockLevels` returns [] for coaching/travel/agency (no inventory) | 1 |
| 7 | `getExpiringItems` returns items expiring within 30 days | 3 (correct items, `daysToExpiry` computed, MedBatch soonest-expiring picked) |
| 8 | `getSlowMovingItems` returns items with no sale in 60 days | 3 (salon uses `lastSoldAt`, retail uses StockMovement, restaurant uses OrderEvent) |
| 9 | `getOverstockItems` returns items with stock > 3× reorderLevel + no sale in 30d | 2 (correct threshold, combines overstock + slow-moving) |
| 10 | `buildInventoryContext` loads all 8 context fields | 8 (stockLevels, expiringItems, slowMovingItems, overstockItems, recentPOs, upcomingFestival, salesVelocity, suppliers, preferences) |
| 11 | `detectLowStock` returns opportunities for `isLow` items | 3 (correct severity, suggestedQty formula, dedup against recentPOs) |
| 12 | `detectStockOutImminent` returns items where `daysToOut < supplier lead time` | 2 (correct severity="high", correct daysToOut computation) |
| 13 | `detectExpiryAlert` returns items expiring within 30 days | 2 (high severity if ≤7d, medium otherwise) |
| 14 | `detectOverstock` returns items with stock > 3× reorderLevel | 1 |
| 15 | `detectSlowMoving` returns items with no sale in 60 days | 1 |
| 16 | `detectRecallAlert` returns ElecProducts with `recallAlert = true` | 2 (only electronics, severity high) |
| 17 | `detectAllOpportunities` runs all 6, filters nulls, sorts by severity, max 10 | 4 (all 6 run, sorted, capped at 10, dedup) |
| 18 | `generateProposal` creates AiActionProposal with `roleId: "R4"` + correct `proposalType` | 5 (roleId, proposalType, actionData has source="r4_inventory" + opportunityType, autonomyTier=2, priority based on severity) |
| 19 | `generateProposal` dedup checks ALL statuses within 24h (not just pending) | 2 (skips if existing pending; skips if existing executed within 24h) |
| 20 | `generateAllProposals` publishes `review.draft_ready` event per proposal created | 2 (event published, AiActionLog row created) |
| 21 | `initializeR4OnActivation` creates R4InventoryPreferences row (idempotent) | 2 (creates on first call, no-op on second call) |
| 22 | Daily tick cron runs for tenants with R4 active, skips others | 3 (correct tenant filter, runs all 7 steps, returns aggregate totals) |
| 23 | Daily tick cron calls `initializeCrossRoleSubscriptions` + `initializeR4EventSubscriptions` at the top (serverless cold-start fix) | 2 (both called, idempotent) |
| 24 | API route `/api/v1/r4/proposals` returns 401 without auth | 1 |
| 25 | API route `/api/v1/r4/proposals` returns pending R4 proposals | 2 (only R4 proposals, only pending) |
| 26 | Bug fix: `vertical-dispatchers.ts:getStockLevels` for restaurant now queries RestInventory | 2 (no longer falls through to InventoryItem, returns RestInventory rows) |
| 27 | Bug fix: `vertical-dispatchers.ts:getStockLevels` for medical_store uses `stockQuantity` + `isAvailable` | 2 (no longer uses `quantityInStock` + `isActive`, returns MedDrug rows) |
| 28 | Bug fix: `vertical-dispatchers.ts:getStockLevels` for msme JOINs through `inventoryItem` | 2 (no longer uses nonexistent `stockQty`, returns MsmeProducts with inventoryItem) |
| 29 | Bug fix: `proactive-detector.ts:detectStockOut` for msme JOINs through `inventoryItem` | 2 (no longer uses nonexistent `currentStock`, returns correct stock-out items) |
| 30 | All source files exist + exports | 10 (vertical-dispatchers, inventory-context-builder, opportunity-detector, proposal-generator, initialization, daily-tick route, 3 API routes + key exports) |

Total: ~55 assertions.

---

## CRITICAL — Do Not

1. **Do NOT execute reorders in Phase 1A.** The approve route calls `approveProposal` which marks "approved" but `routeExecution` returns "Execution handler for type 'reorder' not implemented" — Phase 1B adds the actual execution. This is intentional + correct (Phase 1A is the foundation only).
2. **Do NOT use the LLM for demand forecasting.** Phase 1A uses simple heuristics (`suggestedQty = max(reorderLevel × 2, baseline_velocity × 7)`). Phase 2 adds the proper demand forecaster (simple moving average + festival/weather multipliers — NO LLM).
3. **Do NOT create duplicate proposals.** Dedup checks ALL statuses (pending, approved, executed, rejected) within 24 hours — closed-loop fix from R5.
4. **Do NOT break the existing `vertical-dispatchers.ts` consumers (R5, R7).** The bug fixes (Step 9) must be backward-compatible — R5 + R7 should still get the same return type (`StockLevel[]`), just with correct field values for restaurant/pharmacy/electronics/msme.
5. **Do NOT add new EventTopic types in Phase 1A.** R4 uses the existing 24 topics. `review.draft_ready` (R7) + `po.drafted` (R6) are existing topics R4 will publish. Phase 2 subscribes to `stock.critical` + `stock.low` + `festival.upcoming` + `demand.spike_predicted` (all existing topics).
6. **Do NOT skip the bug fixes (Step 9).** Without them, R4 inherits the existing bugs + R5/R7's slow-stock + stock-out detection returns wrong data for 4 of the 6 inventory verticals.

---

## NEXT PHASE HANDOFF

Phase 1B (Reorder Generation + PO + GRN) depends on:
- The 6 detectors from Phase 1A (so the reorder proposals have full actionData).
- The proposal generator from Phase 1A (so Phase 1B can extend `generateReorderProposal` with full PO context).
- The `R4InventoryPreferences` model from Phase 1A (so Phase 1B can read `preferredSupplierIds` + `preferredLeadTimeDays`).
- The per-vertical dispatchers from Phase 1A (so Phase 1B can create POs/GRNs per vertical).

Phase 1B will:
1. Add `reorder-proposal-generator.ts` (richer than the Phase 1A generic proposal generator — includes supplier selection + cost calculation).
2. Add `supplier-selector.ts` (per-vertical dispatch).
3. Add `po-creator.ts` + `grn-creator.ts` (per-vertical dispatch — reuse `kirana-purchase-orders.ts` for retail/electronics/msme; create `RestPurchaseOrder` for restaurant; create `MedPurchaseOrder` + `MedBatch` for medical_store).
4. Add `po-executor.ts` + `grn-executor.ts` (called from `approval-workflow.ts:routeExecution` when `actionData.source === "r4_inventory"`).
5. Modify `approval-workflow.ts:routeExecution` to dispatch R4 proposals (same pattern as R5's dispatch at lines 388-402).

---

**END OF PHASE 1A PROMPT**
