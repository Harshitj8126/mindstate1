# R4 Inventory Manager — PRD Research Report

**Task ID:** R4-PRD-RESEARCH-20261028
**Date:** 2026-10-28
**Agent:** general-purpose (R4 Inventory Manager PRD research)
**Scope:** Gather ALL context needed to write the R4 PRD + 6 phase-wise implementation prompts.
**Source PRD pattern:** R5 Marketer (`/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md`, 547 LOC, 15 numbered sections)

---

## 1. PRD Pattern Analysis (from R5 + R7 PRDs)

### 1.1 R5 PRD structure (15 numbered sections)

```
1.  Executive Summary
2.  Product Vision
3.  Core Capabilities (8 sub-sections — one per capability, e.g. 3.1, 3.2, …, 3.8)
4.  Architecture
    4.1 High-Level Architecture (ASCII diagram)
    4.2 How R5 accesses the business workspace (4 channels: vertical dispatchers, copilot tool catalogue, shared context, direct DB)
    4.3 How R5 generates output (proposal-driven: detection → proposal → review → approval → execution → performance → learning)
    4.4 Technical Stack (table of layers: language, framework, DB, AI/LLM, WhatsApp, event bus, cron, dashboard, etc.)
5.  Integration Points (per sibling AI Employee — 5.1 R1, 5.2 R7, 5.3 R3, 5.4 R6, 5.5 Copilot, 5.6 Dashboard)
6.  Data Models
    6.1 Existing Models (reused) — table
    6.2 New Models — Prisma code blocks
7.  API Routes (13 routes table)
8.  Cron Endpoints (3 crons: daily-tick, every-15-min check, hourly sync)
9.  Dashboard Integration (9.1 sub-tabs × 6, 9.2 Pending Proposals integration)
10. ROI Tracking (10.1 per-unit, 10.2 monthly aggregate)
11. Success Metrics (table: metric, target, measurement)
12. Edge Cases (table)
13. Do Not Rules (numbered list — 7 rules)
14. Multilingual Support (12 Indian languages + Hinglish)
15. Phase Breakdown (Summary) — table with Phase, Name, LOC, Tests, Focus
```

R7 PRD is longer (1072 LOC, 15 numbered sections) but with much more domain research (sections 0, 1, 2 are domain + current-state research). R5 PRD is the right pattern for R4 because R4 is also proposal-driven (just like R5).

### 1.2 R5 phase-prompt structure

Every phase prompt file follows the same 6-block template:

```
# R5 Marketer — Phase {N} Implementation Prompt
## {Phase Name}

> Source PRD: <path>
> Previous phases: <what's done>
> Estimated effort: <weeks>, ~<LOC> LOC, ~<tests> test assertions
> Goal: After this phase, <what works>

## MISSION
<3-5 sentences: why this phase exists + what it unlocks>

## STEP 1 — <module name> (`src/lib/r5-marketer/<file>.ts`)
### 1.1 <function signature>
### 1.2 <sub-feature>

## STEP 2 — <module name>
…

## STEP N — <last module / cron / wiring>

## STEP N+1 — Tests
Create `tests/r5-phase-<n>.test.ts`:
| # | Scenario | Assertions |
| 1 | <name> | <count> |
…
Total: ~N assertions.

## CRITICAL — Do Not
1. <rule>
…
N. <rule>

## NEXT PHASE HANDOFF
Phase {N+1} depends on: <module names>
Phase {N+1} will: <what it builds>

**END OF PHASE N PROMPT**
```

### 1.3 LOC + test count per phase (R5 baseline)

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Marketing Intelligence Engine | ~1,200 | ~50 | Context builder, opportunity detector (8 types), proposal generator, daily tick cron |
| 1B | Broadcast Generation + Segmentation | ~1,000 | ~40 | AI content generation, auto-segmentation, broadcast execution, performance tracking |
| 2 | Campaign Planning + Multi-Step Drip | ~1,200 | ~50 | Campaign proposal generator, enrollment engine, campaign templates, performance tracker |
| 3 | Proactive Detection + Orchestration | ~1,000 | ~40 | 8 opportunity detectors, event bus integration, cross-agent coordination |
| 4 | ASSET Promotions + A/B Testing | ~800 | ~30 | ASSET promotion proposals, A/B test framework, audience targeting |
| 5 | Analytics + ROI + Optimization | ~1,000 | ~40 | Marketing ROI dashboard, A/B test analyzer, learning service, sentiment monitor |
| 6 | Dashboard + Multilingual + Edge Cases | ~1,200 | ~50 | Marketing dashboard tab, 12-language support, edge case handling |
| **Total** | | **~7,400** | **~300** | |

The actual R5 implementation came in slightly higher (~7,800 LOC after the closed-loop + deep-validation fixes), but the per-phase budget is a useful planning anchor.

### 1.4 Key principles that make R5 enterprise-grade (carry over to R4)

1. **Proposal-driven** — never executes without owner approval. All proposals use `autonomyTier: 2` (approval_gated).
2. **Approval-gated** — reuses the central `approval-workflow.ts` with `routeExecution` dispatching by `actionData.source === "r5_marketer"`. R4 should do the same with `actionData.source === "r4_inventory"`.
3. **Cross-agent event bus** — subscribes to events from sibling AI Employees (festival.upcoming, sentiment.trend_down, churn.risk from R7/R3) + publishes events back (review.draft_ready → R7 briefing; campaign.proposed → R6).
4. **Learning service** — tracks per-proposal-type approval rate; auto-suppresses opportunity types with <10% approval rate over 5+ occurrences (30-day window). Mirrors R7's learning service pattern.
5. **ROI tracking** — per-action ROI: `estimatedCostPaise`, `estimatedValuePaise`, `estimatedReach`, `estimatedConversionPct` fields on `AiActionProposal`; monthly ROI rollup via `R5CampaignPerformance` aggregation. R4 needs the same: `R4InventoryPerformance` or similar.
6. **Daily tick cron + 2 helper crons** — daily tick (intelligence + detection), every-15-min check (execution + performance), hourly sync (metrics sync). All 3 crons re-register event subscriptions on every invocation (serverless cold-start fix from R5 P0-8).
7. **Idempotent initialization** — `initializeR5OnActivation` is idempotent; `initializeR5EventSubscriptions` is idempotent (uses a module-level flag).
8. **Dashboard tab with 6 sub-tabs** — Overview, Proposals, Active <X>, Segments/Inventory, Tests/Analytics, ROI. Added as a NEW sub-tab to the existing consolidated tab (marketing-tab.tsx → r5-marketing-sub-tab.tsx).
9. **Per-vertical dispatch** — context builder + detectors use `vertical-dispatchers.ts` to query the correct table per businessType. R7 invented this pattern; R5 reuses it; R4 will need to extend it (see §11).
10. **Multilingual** — uses `multilingual.ts` from R7 Phase 6 for language detection + system prompt suffixes.
11. **Cross-cron event subscription re-registration** — every cron route calls `initializeCrossRoleSubscriptions()` + `initializeR5EventSubscriptions()` at the top. Without this, the in-process EventEmitter loses subscriptions on serverless cold-starts (R5 P0-8 closed-loop bug).

---

## 2. R7's Existing R4-Targeting Events

### 2.1 R7's problem-to-event mapping (`src/lib/r7-assistant/orchestrator.ts` lines 43-58)

```typescript
const PROBLEM_TO_EVENT_TOPIC: Record<R7ProblemType, EventTopic | null> = {
  stock_out:            "stock.critical",
  khaata_overdue:       "payment.failed",
  customer_churn:       "churn.risk",        // R7 → R5
  festival_opportunity: "campaign.proposed", // R7 → R5
  negative_review:      "complaint.logged", // R7 → R3
  refund_spike:         "anomaly.detected",  // R7 → R3
  expiry_alert:        "stock.low",         // R7 → R4
  compliance_deadline:  "po.drafted",        // R7 → R6 (NOT R4!)
  revenue_anomaly:      null,                // R7 handles itself
  staff_no_show:       null,                // R7 handles itself
  aggregator_dispute:  null,                // R7 handles itself
  cash_flow_negative:  null,                // R7 handles itself
}
```

### 2.2 R7 detectors that target R4 (`src/lib/r7-assistant/proactive-detector.ts`)

**A. `detectStockOut(tenantId)` → emits `stock.critical` (lines 96-190)**
- Target: `targetRoleId: "R4"`
- Trigger: per-vertical inventory model queries where stock < 5 (restaurant: RestInventory.quantity < 5; salon: SalonProduct.stockQuantity < 5; medical_store: MedDrug.stockQuantity < 10; msme: MsmeProduct.currentStock < 5 — **bug: MsmeProduct has no currentStock field**; electronics: ElecProduct.stockQuantity < 5; default retail: InventoryItem.quantityInStock < 5).
- Severity: `critical` if daysToOut ≤ 1 else `high`.
- eventPayload:
  ```json
  { "productId": "<id>", "productName": "<name>", "currentStock": <n>, "daysToOut": <n>, "suggestedQty": 50 }
  ```
- actionButton: `{ label: "Reorder Now", action: "r7_action:reorder" }`
- Interval: every 15 minutes (`DETECTOR_INTERVALS.stock_out = 15`)
- Max 5 problems per detection cycle (sliced at 155).

**B. `detectExpiryAlert(tenantId)` → emits `stock.low` (lines 870-953)**
- Target: `targetRoleId: "R4"`
- Trigger: per-vertical inventory model queries where expiryDate is within next 30 days (medical_store: MedDrug.expiryDate ≤ 30d; default retail: InventoryItem.expiryDate ≤ 30d).
- Severity: `high` if days ≤ 7 else `medium`.
- eventPayload:
  ```json
  { "productId": "<id>", "productName": "<name>", "daysToExpiry": <n>, "quantity": <n> }
  ```
- actionButton: `{ label: "Create Discount", action: "r7_action:create_discount" }`
- Interval: daily (`DETECTOR_INTERVALS.expiry_alert = 1440`)

### 2.3 The `po.drafted` event routes to R6 (NOT R4)

The `compliance_deadline` problem type routes to R6 (Back-Office) — `targetRoleId: "R6"` at line 469. The event payload is:
```json
{ "complianceType": "gst_return|tds_payment|...", "complianceId": "<id>", "dueDate": "<ISO>", "daysUntil": <n> }
```

This is correct: compliance deadlines are a back-office concern (GST/TDS/FSSAI renewals), not an inventory concern. R4 will subscribe to `stock.critical` + `stock.low` only.

### 2.4 Other R7 detectors that SHOULD target R4 but currently DON'T

None. R7's 12 detectors cover all 12 problem types — the 2 inventory problems (`stock_out`, `expiry_alert`) are correctly routed to R4. R4 should additionally create its own detectors (slow-moving, overstock, fast-mover spikes, reorder-point-breach) that don't rely on R7 — see §11 + §12.

### 2.5 Existing event-bus subscribers (`src/lib/ai-employee-event-bus.ts` lines 192-304)

| # | Topic | Subscriber | What it does |
|---|---|---|---|
| 1 | `stock.critical` | Sales Associate (placeholder) | Console.log only — `// The Sales Associate role will see this in shared context and avoid pitching` |
| 2 | `sentiment.trend_down` | Marketing Manager (placeholder) | Console.log only — `// TODO: pause scheduled campaigns for this tenant` |
| 3 | `complaint.logged` | Operations Manager (placeholder) | Console.log only — `// TODO: open structured internal review item` |
| 4 | `payment.failed` | Receptionist (placeholder) | Console.log only — `// TODO: flag the appointment as payment pending` |
| 5 | `po.drafted` | Operations Manager (placeholder) | Console.log only — `// TODO` |
| 6 | `booking.cancelled` | Receptionist (real) | Calls `notifyWaitlistOnCancellation` from salon-waitlist |
| 7 | `review.draft_ready` | R7 Personal Assistant (real) | Writes a `pending_in_briefing` AiActionLog row that R7's briefing-generator reads |

**Gap:** The `stock.critical` + `stock.low` subscribers are placeholders. R4 Phase 3 must register REAL subscribers that call `generateReorderProposal` (from Phase 1A/1B). R5 already registers its own subscribers via `initializeR5EventSubscriptions()` — R4 will follow the same pattern with `initializeR4EventSubscriptions()`.

### 2.6 Full EventTopic union (24 topics, `src/lib/ai-employee-event-bus.ts` lines 32-61)

```typescript
export type EventTopic =
  | "booking.created" | "booking.cancelled" | "booking.no_show"
  | "payment.failed" | "payment.reconciled"
  | "stock.low" | "stock.critical"
  | "complaint.logged" | "sentiment.trend_down"
  | "campaign.proposed" | "po.drafted"
  // Phase 4 extensions
  | "no_show.risk_high" | "bundle.pattern_found" | "cashflow.shortfall_predicted"
  | "anomaly.detected" | "demand.spike_predicted" | "bottleneck.detected"
  | "sentiment.declining" | "waitlist.slot_opened" | "review.draft_ready"
  // Phase C — ASSET push
  | "asset.inquiry_spike" | "asset.promo_underperformed" | "asset.winback_candidate"
  // R5 Phase 3 — added
  | "broadcast.sent" | "churn.risk" | "festival.upcoming"
```

For R4, the relevant existing topics are: `stock.critical` (consume), `stock.low` (consume), `review.draft_ready` (publish, like R5 does), `po.drafted` (publish when R4 creates a PO — R6 can use it for compliance), `demand.spike_predicted` (consume — already exists, perfect for R4 reorder point optimization).

R4 does NOT need to add new EventTopics — the existing 24 are sufficient. (Optional: a new `"stock.received"` topic for GRN events could be useful but R4 can also just publish `review.draft_ready` with `proposalType: "grn"`.)

---

## 3. Inventory Models Audit (per vertical)

### 3.1 `InventoryItem` — kirana / retail / grocery / coaching / travel / agency (lines 800-851)

```prisma
model InventoryItem {
  id                String   @id @default(cuid())
  tenantId          String
  skuId             String
  name              String
  category          String   @default("General")
  description       String?
  unitPrice         Float    @default(0)          // sell price (MRP or below)
  quantityInStock   Float    @default(0)
  unitOfMeasure     String   @default("unit")     // piece|kg|litre|dozen|carton|box|pack
  isAvailable       Boolean  @default(true)
  lowStockThreshold Float    @default(5)
  lastSyncedAt      DateTime?
  // Kirana vertical
  mrp               Float?
  hsnCode           String?
  gstRate           Float?
  brand             String?
  barcode           String?
  expiryDate        DateTime?
  costPrice         Float?                       // wholesale price
  packSize          String?
  source            String   @default("manual") // manual|bill_scan
  linkedBillScanId  String?
  tags              String?                      // JSON array
  // Super POS + BizzAI
  barcodeType       String?
  imageUrl          String?
  reorderLevel      Float    @default(10)
  supplierId        String?
  reservedStock     Float    @default(0)
  isActive          Boolean  @default(true)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation(...)
  supplier          Supplier? @relation(...)
  msmeProducts       MsmeProduct[]
  msmeProductVariants MsmeProductVariant[]
  @@unique([tenantId, barcode])
  @@index([tenantId, skuId, source, brand, barcode, supplierId, category, isActive])
}
```

**Reorder + expiry fields:** `lowStockThreshold`, `reorderLevel`, `expiryDate`, `reservedStock` (deducted for net stock).
**Net stock formula:** `quantityInStock - reservedStock` (used by `sharedContext.getStockLevels`).
**Supplier link:** `supplierId` → `Supplier` (general kirana supplier model).

### 3.2 `RestInventory` — restaurant (lines 3009-3046)

```prisma
model RestInventory {
  id              String   @id @default(cuid())
  tenantId        String
  branchId        String?
  name            String                     // "Basmati Rice"
  category        String   @default("dry")  // perishable|dry|packaging|beverage
  unitOfMeasure   String   @default("kg")   // kg|g|L|ml|piece|pack|box
  currentStock    Float    @default(0)
  reorderPoint    Float    @default(5)        // auto-reorder threshold
  reorderQty      Float    @default(10)      // default qty to reorder
  unitCost        Float    @default(0)       // drives recipe_cost calculation
  expiryDate      DateTime?
  batchNumber     String?
  vendorId        String?                     // supplier link
  parLevelGreen   Float?                      // par-level alerts (green/yellow/red)
  parLevelYellow  Float?
  parLevelRed     Float?
  lastCostChange  DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(...)
  branch          RestBranch? @relation(...)
  @@index([tenantId, branchId, category, name, expiryDate])
}
```

**Reorder + expiry fields:** `reorderPoint`, `reorderQty`, `expiryDate`, `batchNumber`, `parLevelGreen/Yellow/Red` (3-tier par-level system).
**Supplier link:** `vendorId` → `RestVendor` (restaurant-specific supplier model, NOT the general `Supplier`).
**No `isAvailable` flag — queries filter by `tenantId` only.**

### 3.3 `SalonProduct` — salon (lines 5006-5046)

```prisma
model SalonProduct {
  id                String   @id @default(cuid())
  tenantId          String
  name              String
  brand             String?
  category          String?                  // Hair Color|Shampoo|Conditioner|Styling|Skin Care|Tools
  inventoryType     String   @default("retail") // professional|retail
  sku               String?
  barcode           String?
  unit              String   @default("pcs") // pcs|ml|gm|tube
  quantity          Float    @default(0)      // NOTE: "quantity", not "quantityInStock"
  lowStockThreshold Float    @default(5)
  costPrice         Float?
  sellPrice         Float?
  mrp               Float?
  reorderQty        Float    @default(10)     // no reorderLevel — uses lowStockThreshold
  supplier          String?                    // free-text supplier name (no FK)
  hsnCode           String?
  gstRate           Float    @default(18)
  expiryDate        DateTime?
  batchNumber       String?
  lastSoldAt        DateTime?                  // for slow-moving detection
  isActive          Boolean  @default(true)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation(...)
  stockMovements    SalonStockMovement[]
  serviceProducts   SalonServiceProduct[]
  @@index([tenantId, sku, barcode, category, inventoryType, expiryDate])
}
```

**Reorder + expiry fields:** `lowStockThreshold` (also serves as reorder level), `reorderQty`, `expiryDate`, `batchNumber`, `lastSoldAt` (for slow-moving detection — already exists!).
**Supplier link:** `supplier` is a free-text field — no FK to a Supplier model. **Gap:** R4 cannot auto-select a supplier for salon products unless the owner manually maintains a supplier list.
**Stock movements:** separate `SalonStockMovement` ledger (audit trail).

### 3.4 `MedDrug` — pharmacy (lines 3491-3540)

```prisma
model MedDrug {
  id                   String    @id @default(cuid())
  tenantId             String
  name                 String                     // brand name
  genericName          String?
  manufacturer         String?
  category             String    @default("General")
  form                 String    @default("tablet") // tablet|capsule|syrup|injection|cream|drops|powder
  strength             String?                     // "500mg"
  packSize             String?                     // "10 tablets"
  price                Float
  stockQuantity        Int       @default(0)         // NOTE: Int, not Float
  reorderLevel         Int       @default(10)
  schedule             String    @default("OTC")    // OTC|H|H1|X
  requiresPrescription Boolean   @default(false)
  isAvailable          Boolean   @default(true)
  expiryDate           DateTime?
  batchNumber          String?
  storageCondition     String?
  sideEffects          String?                     // JSON array
  contraindications    String?                     // JSON array
  // P3 Pharmacy ERP Phase 1 — batch + GST + DPCO + compliance
  manufacturingDate    DateTime?
  mrp                  Float?
  ptr                  Float?                      // Price to Retailer
  pts                  Float?                      // Price to Stockist
  tp                   Float?                      // Trade Price
  hsnCode              String?
  gstRate              Float    @default(12)
  dpcoScheduled        Boolean  @default(false)     // DPCO price control
  ceilingPrice         Float?
  scheduleC            Boolean  @default(false)     // biological/vaccine (cold chain)
  stripsPerBox         Int?
  rackLocation         String?
  genericEquivalentId  String?                     // self-ref to another MedDrug.id
  reorderPoint         Int?                        // distinct from reorderLevel (soft alert)
  maxStockLevel        Int?                        // overstock threshold
  pharmacistRegNumber  String?
  createdAt            DateTime  @default(now())
  updatedAt            DateTime  @updatedAt
  tenant               Tenant    @relation(...)
  batches              MedBatch[]
  @@index([tenantId, category, name, schedule, isAvailable])
}
```

**Reorder + expiry fields:** `reorderLevel` (soft alert), `reorderPoint` (hard reorder trigger — distinct!), `maxStockLevel` (overstock threshold), `expiryDate`, `batchNumber`, `manufacturingDate`, `scheduleC` (cold-chain flag).
**Batch tracking:** `MedBatch` model (separate) for multi-batch per drug — FEFO (First Expiry First Out) picking.
**Supplier link:** via `MedBatch.supplierId` → `MedSupplier` (pharmacy-specific supplier model with GSTIN + drugLicenseNumber + outstandingBalance).

### 3.5 `ElecProduct` — electronics (lines 4323-4385)

```prisma
model ElecProduct {
  id                   String   @id @default(cuid())
  tenantId             String
  name                 String
  brand                String
  model                String?
  category             String   @default("General")
  description          String?
  price                Float
  costPrice            Float?
  stockQuantity        Int      @default(0)         // NOTE: Int, not Float
  reorderLevel         Int      @default(5)
  isAvailable          Boolean  @default(true)
  warrantyMonths       Int      @default(12)
  specs                String?
  imageId              String?
  // Phase 1 catalog enrichment
  specsJson            String?
  hsnCode              String?
  gstRate              Float?
  mrp                  Float?
  barcode              String?
  brandCode            String?
  subCategory          String?
  energyRating         Int?
  batchNo              String?
  supplierId           String?                     // FK to general Supplier (NOT a separate electronics supplier model)
  reservedStock        Int      @default(0)
  imageUrls            String?
  isReturnable         Boolean  @default(true)
  returnWindowDays     Int      @default(7)
  isActive             Boolean  @default(true)
  metaTitle            String?
  metaDescription      String?
  extendedWarrantyOptionJson String?
  recallAlert          Boolean  @default(false)
  bisCertNo            String?
  bisCertExpiry        DateTime?
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt
  tenant               Tenant   @relation(...)
  sales                ElecSale[]
  serials              ElecSerial[]
  warrantyCards         ElecWarrantyCard[]
  ...
  @@index([tenantId, category, brand, isAvailable, hsnCode, batchNo, energyRating, supplierId, recallAlert])
}
```

**Reorder + expiry fields:** `reorderLevel`, `reservedStock`, `recallAlert` (product recall flag), `bisCertExpiry` (BIS certification expiry — separate from product expiry).
**No product-level expiry date** — electronics typically don't expire (just warranty). But `recallAlert` is a key inventory concern.
**Supplier link:** `supplierId` → general `Supplier` model.

### 3.6 `MsmeProduct` — MSME (lines 9384-9446)

```prisma
model MsmeProduct {
  id                String   @id @default(cuid())
  tenantId          String
  categoryId        String                     // FK to MsmeProductCategory
  inventoryItemId   String?                    // FK to InventoryItem (optional)
  name              String
  slug              String
  description       String?
  shortDescription  String?
  brand             String?
  manufacturer      String?
  model             String?
  skuCode           String?
  barcode           String?
  mrp               Float?
  salePrice         Float    @default(0)
  costPrice         Float?
  wholesalePrice    Float?
  distributorPrice  Float?
  hsnCode           String?
  gstRate           Float?
  unitOfMeasure     String   @default("piece")
  packSize          String?
  // Inventory (only if linked to InventoryItem)
  reorderLevel      Float    @default(10)
  reorderQty        Float    @default(50)
  reservedStock     Float    @default(0)
  tags              String?
  attributes        String?
  isReturnable      Boolean  @default(true)
  returnWindowDays  Int      @default(7)
  warrantyMonths    Int      @default(0)
  isPerishable      Boolean  @default(false)
  shelfLifeDays     Int?
  metaTitle         String?
  metaDescription   String?
  isSearchable      Boolean  @default(true)
  isActive          Boolean  @default(true)
  sortOrder         Int      @default(0)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  category          MsmeProductCategory @relation(...)
  inventoryItem     InventoryItem? @relation(fields: [inventoryItemId], references: [id], onDelete: SetNull)
  variants          MsmeProductVariant[]
  images            MsmeProductImage[]
  priceLists        MsmePriceList[]
  ecomListings      MsmeEcomListing[]
  tenant            Tenant   @relation(...)
  @@unique([tenantId, slug])
  @@index([tenantId, categoryId, isActive, skuCode, barcode])
}
```

**Reorder + expiry fields:** `reorderLevel`, `reorderQty`, `reservedStock`, `isPerishable`, `shelfLifeDays`.
**KEY GAP:** `MsmeProduct` does NOT have a `quantityInStock` field — it stores stock on the linked `InventoryItem` via `inventoryItemId`. R4 must JOIN through `MsmeProduct.inventoryItem.quantityInStock` (and handle null `inventoryItemId` for service products — they have no stock).
**The current `vertical-dispatchers.ts:getStockLevels` queries `MsmeProduct.stockQty` which doesn't exist → returns 0 → `isLow: true` always — a real bug.**

### 3.7 `AssetListing` (not "AssetItem") — ASSET consumer marketplace (lines 8254-8310)

**There is NO `AssetItem` model.** The ASSET (consumer marketplace) flow uses `AssetListing` (what the business publishes for sale) + `MarketplaceOrder` (what the consumer buys). R4 might monitor `AssetListing.quantityInStock` for ASSET-published items (so R4 can flag low-stock items that are also published on the marketplace).

```prisma
model AssetListing {
  id          String   @id @default(cuid())
  tenantId    String
  storefrontId String?
  title       String
  description String?
  category    String?
  price       Float
  currency    String   @default("INR")
  unit        String?
  images      String?
  sourceType  String   @default("manual") // manual|inventory_item|rest_menu_item|med_drug|elec_product|salon_service|salon_product|travel_itinerary
  sourceId    String?                       // FK to the source record (polymorphic)
  isPublished Boolean  @default(false)
  publishedAt DateTime?
  viewCount   Int      @default(0)
  inquiryCount Int     @default(0)
  tags        String?
  whatsappProductId String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  // Phase 1A commerce fields
  mrp               Float?
  sellingPrice      Float    @default(0)
  discountPct      Float?
  discountAmount   Float?
  hsnCode           String?
  gstRate           Float?
  isInclusiveGst    Boolean  @default(true)
  quantityInStock   Float?                       // Live stock. NULL = unlimited. Auto-synced from InventoryItem.
  unitOfMeasure     String?
  minOrderQty       Float    @default(1)
  maxOrderQty       Float?
  variantsJson      String?
  refundPolicyId    String?
  fulfillmentModesJson String?
  deliveryRadiusKm  Int?
  preparationTimeMin Int?
  countryOfOrigin   String?
  manufacturerName  String?
  manufacturerAddress String?
  warrantyMonths    Int?
  isReturnable      Boolean  @default(true)
  returnWindowDays  Int?
  restockingFeePct  Float?
  ingredientsJson   String?
  nutritionalInfoJson String?
  storageInstructions String?
  batchNumber       String?
  expiryDate        DateTime?
  @@index([tenantId, isPublished, sourceType, sourceId, category])
}
```

**Reorder + expiry fields:** `quantityInStock` (live stock, NULL = unlimited), `expiryDate`, `batchNumber`.
**Sync:** Auto-synced from the source record (e.g. InventoryItem via `sourceType: "inventory_item"` + `sourceId: <inventoryItem.id>`).

### 3.8 Summary table — which inventory model per business type

| Business type | Inventory model | Reorder fields | Expiry fields | Supplier link | Stock-movement ledger |
|---|---|---|---|---|---|
| `retail` (kirana) | `InventoryItem` | `lowStockThreshold`, `reorderLevel` | `expiryDate` | `supplierId` → `Supplier` (general) | `StockMovement` (general) |
| `restaurant` | `RestInventory` | `reorderPoint`, `reorderQty`, `parLevelGreen/Yellow/Red` | `expiryDate`, `batchNumber` | `vendorId` → `RestVendor` (restaurant-specific) | (none — wastage logged via `RestWastageLog`) |
| `salon` | `SalonProduct` | `lowStockThreshold`, `reorderQty` | `expiryDate`, `batchNumber`, `lastSoldAt` | free-text `supplier` (no FK!) | `SalonStockMovement` |
| `medical_store` | `MedDrug` | `reorderLevel` (soft), `reorderPoint` (hard), `maxStockLevel` | `expiryDate`, `batchNumber`, `manufacturingDate`, `scheduleC` | via `MedBatch.supplierId` → `MedSupplier` | `MedBatch` (per-batch tracking, FEFO) |
| `electronics` | `ElecProduct` | `reorderLevel`, `reservedStock` | `recallAlert`, `bisCertExpiry` | `supplierId` → `Supplier` (general) | (none) |
| `msme` | `MsmeProduct` (+ linked `InventoryItem`) | `reorderLevel`, `reorderQty`, `reservedStock`, `isPerishable`, `shelfLifeDays` | (via linked InventoryItem) | (via linked InventoryItem.supplierId) | (none) |
| `auto_service` | `AutoSparePart` (separate model — not audited in this pass) | (TBD) | (TBD) | (TBD) | (TBD) |
| `coaching`, `travel`, `agency`, `real_estate`, `services` | (use `InventoryItem` if any — most are service businesses with no inventory) | — | — | — | — |

---

## 4. Missing Models (that R4 will need)

### 4.1 Supplier model — EXISTS

**General (kirana/retail/electronics/MSME):** `Supplier` (line 5790)
- Fields: `businessName`, `supplierCode`, `contactPersonName`, `contactNo`, `email`, `physicalAddress`, `city`, `state`, `gstNo`, `supplierType` (wholesaler/distributor/manufacturer), `outstandingBalance`, `advanceBalance`, `totalPurchases`, `creditPeriod` (days), `status`.
- Back-relations: `products InventoryItem[]`, `purchases PurchaseRecord[]`, `bills Bill[]`, `purchaseReturns PurchaseReturn[]`, `purchaseOrders PurchaseOrder[]`, `goodsReceivedNotes GoodsReceivedNote[]`.

**Pharmacy-specific:** `MedSupplier` (line 3642) — richer: adds `drugLicenseNumber`, `paymentTerms` (text).

**Restaurant-specific:** `RestVendor` (separate model, used via `RestInventory.vendorId`).

**Salon:** No supplier model — `SalonProduct.supplier` is free-text. **Gap:** R4 cannot auto-select a salon supplier; the owner must either re-key supplier info OR R4 must create a new `SalonSupplier` model (optional Phase 4 enhancement).

### 4.2 PurchaseOrder model — EXISTS (3 variants)

**General (kirana/retail/electronics/MSME):** `PurchaseOrder` (line 7139)
- Fields: `tenantId`, `supplierId`, `supplierName`, `poNumber`, `orderDate`, `expectedDate`, `items` (JSON array of `{itemId?, name, quantity, unitPrice, taxRate, total}`), `subtotal`, `taxAmount`, `totalAmount`, `status` (draft|sent|partially_received|received|cancelled), `notes`, `createdBy`.

**Restaurant-specific:** `RestPurchaseOrder` (line 3289) — adds `branchId`, `vendorId`, `generatedBy` (manual|demand_forecast|reorder_point), `forecastConfidence`, `approvedBy`, `sentAt`, `expectedDeliveryAt`, `approvedAt`.

**Pharmacy-specific:** `MedPurchaseOrder` (line 3668) — adds `supplierId`, `schemeDiscount`, `netAmount`, `expectedDeliveryDate`, with `MedPurchaseOrderItem[]` (separate table with `scheme`, `schemeQuantity`, `lineTotal` — richer line-item model for pharma schemes like "10+1 free").

### 4.3 GoodsReceivedNote model — EXISTS (3 variants)

**General:** `GoodsReceivedNote` (line 7166) — `purchaseOrderId`, `supplierId`, `grnNumber`, `receivedDate`, `items` (JSON), `status` (received|inspected|stocked|rejected).

**Restaurant:** `RestGoodsReceiptNote` (line 3319) — adds `branchId`, `hasDiscrepancy` flag, `receivedBy`, `totalReceivedAmount`.

**Pharmacy:** `MedGoodsReceivedNote` (line 3712) + `MedGoodsReceivedNoteItem` (line 3736) — adds `invoiceNumber`, `invoiceDate`, `quantityAccepted`, `quantityRejected` per line; creates `MedBatch` rows for each accepted item with batch number + expiry.

### 4.4 StockMovement model — EXISTS (2 variants)

**General:** `StockMovement` (line 5738) — `productId`, `productName`, `type` (POS_SALE|RETURN|PURCHASE|ADJUSTMENT|DAMAGE|WASTAGE|INITIAL), `quantityChange`, `previousStock`, `newStock`, `reason`, `referenceType` (OrderEvent|ReturnRecord|PurchaseRecord|BillScan|Manual), `referenceId`, `createdBy`.

**Salon-specific:** `SalonStockMovement` (line 5049) — `productId`, `type` (in|out|adjustment|wastage|service_deduct|pos_sale), `quantity` (signed), `referenceType` (appointment|purchase|adjustment|pos_sale|wastage), `referenceId`, `createdBy`.

### 4.5 R4InventoryPreferences model — DOES NOT EXIST (R4 will need to add)

Mirror the R5 pattern (`R5MarketingPreferences` at line 6461):

```prisma
model R4InventoryPreferences {
  id                    String   @id @default(cuid())
  tenantId              String   @unique
  // Learning-derived preferences
  approvedReorderTypes  String? // JSON: { "low_stock": 0.8, "expiry_clearance": 0.3, "festival_prebuy": 0.6 }
  preferredSupplierIds  String? // JSON: { "<productId>": "<supplierId>" } — owner's preferred supplier per product
  preferredLeadTimeDays Int?    // typical supplier lead time
  preferredReorderBuffer Float? // % above reorderLevel to actually reorder (e.g. 1.2 = reorder at 20% above reorderLevel)
  ignoredDetectors      String? // JSON: ["slow_moving", "overstock"] — detectors the owner ignores
  preferredReorderDay    String? // "monday" — preferred day to send POs
  lastReorderAt         DateTime?
  lastGrnAt             DateTime?
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt
  tenant                Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}
```

Add to Tenant: `r4InventoryPreferences R4InventoryPreferences?`.

### 4.6 R4StockForecast / R4ReorderProposal — should R4 reuse AiActionProposal?

**Recommendation:** Reuse `AiActionProposal` for reorders (don't create a separate `R4ReorderProposal` model). The R5 pattern shows this works well — `AiActionProposal` already has `estimatedCostPaise`, `estimatedValuePaise`, `estimatedReach`, `estimatedConversionPct`, `executionResultJson`, `proactiveActionType`, etc. The `actionData` JSON carries R4-specific payload (productId, suggestedQty, supplierId, etc.). Just set `roleId: "R4"` + `proposalType: "reorder"|"po"|"grn"|"slow_stock_discount"|"expiry_clearance"`.

For demand forecasting, R4 should add a separate `R4StockForecast` model (so forecasts are persistent across cron ticks and the dashboard can show trends):

```prisma
model R4StockForecast {
  id                  String   @id @default(cuid())
  tenantId            String
  productId           String                      // FK to the vertical-specific product (polymorphic via productType)
  productType         String                      // inventory_item|rest_inventory|salon_product|med_drug|elec_product|msme_product
  productName         String
  // Forecast
  forecastDate        DateTime                    // when the forecast was computed
  horizonDays         Int                         // 7 | 14 | 30
  predictedDemand     Float                       // expected units sold in horizon
  predictedStockoutDate DateTime?                 // when stock will hit 0
  recommendedReorderQty Float                     // suggested PO qty
  recommendedReorderByDate DateTime?              // latest date to place the PO
  // Drivers (what informed the forecast)
  baselineVelocity    Float                        // units/day from last 90 days
  festivalMultiplier  Float?                       // 1.0 = no festival, 3.0 = Diwali
  weatherMultiplier   Float?                       // 1.0 = moderate, 1.5 = heatwave
  confidenceScore     Float                        // 0-1
  createdAt           DateTime @default(now())
  tenant              Tenant   @relation(...)
  @@index([tenantId, productId, forecastDate])
  @@index([tenantId, horizonDays])
}
```

### 4.7 R4POPerformance / R4ReorderOutcome — for closed-loop learning

Mirror R5's `R5CampaignPerformance` pattern (line 6480):

```prisma
model R4InventoryPerformance {
  id                  String   @id @default(cuid())
  tenantId            String
  proposalId          String?  // FK to AiActionProposal
  purchaseOrderId     String?  // FK to PurchaseOrder (or RestPurchaseOrder / MedPurchaseOrder — store the ID + a `poType` discriminator)
  poType              String?  // "general"|"rest"|"med" — which PO table
  productId           String
  productType         String   // inventory_item|rest_inventory|salon_product|med_drug|elec_product|msme_product
  productName         String
  // PO metrics
  orderedQty          Float    @default(0)
  receivedQty         Float    @default(0)
  discrepancyQty      Float    @default(0)
  // Stock metrics (before + after)
  stockBefore         Float    @default(0)
  stockAfter          Float    @default(0)
  // Lead time
  orderedAt           DateTime?
  receivedAt          DateTime?
  actualLeadTimeDays  Int?
  expectedLeadTimeDays Int?
  // Cost
  unitCostPaise       Int      @default(0)
  totalCostPaise      Int      @default(0)
  // Forecast accuracy (closed-loop learning)
  forecastedDemand    Float?   // from R4StockForecast at PO time
  actualDemand        Float?   // sold between PO and 7 days after receipt
  forecastErrorPct    Float?   // (actual - forecast) / forecast × 100
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(...)
  @@index([tenantId, productId])
  @@index([tenantId, poType])
  @@index([proposalId])
}
```

This is the closed-loop data R4 needs to learn whether its reorder suggestions were accurate. Mirrors R5's `R5CampaignPerformance` (which tracks broadcast delivery + reply + revenue + ROI per campaign).

---

## 5. Existing Inventory Services + Functions

### 5.1 `src/lib/kirana-inventory.ts` (1036 LOC) — for retail/kirana only

Exports:
- `addScannedProductsToInventory(tenantId, scannedItems: ScannedItemInput[]): Promise<InventoryUpsertResult>`
- `recordKiranaSale(tenantId, items, options): Promise<KiranaSaleResult>` — deducts stock + creates StockMovement + creates OrderEvent
- `getKiranaDashboard(tenantId): Promise<KiranaDashboard>` — summary metrics
- `adjustStock(tenantId, productId, newQty, reason)` — manual stock adjustment

### 5.2 `src/lib/kirana-purchase-orders.ts` (655 LOC) — for retail/kirana only

Exports (key for R4):
- `createPurchaseOrder(tenantId, input: CreatePurchaseOrderInput): Promise<PurchaseOrderRow>`
- `sendPurchaseOrder(tenantId, poId): Promise<PurchaseOrderRow>` — marks `status: "sent"`
- `getPurchaseOrders(tenantId, filters): Promise<PurchaseOrderRow[]>`
- `getPurchaseOrder(tenantId, poId): Promise<PurchaseOrderRow>`
- `createGoodsReceivedNote(tenantId, input: CreateGoodsReceivedNoteInput): Promise<CreateGrnResult>` — **also adjusts stock on InventoryItem + logs StockMovement** (does both GRN + stock-in atomically)
- `getGoodsReceivedNotes(tenantId, filters): Promise<GoodsReceivedNoteRow[]>`
- `getGoodsReceivedNote(tenantId, grnId): Promise<GoodsReceivedNoteRow>`

**R4 can reuse these DIRECTLY for retail/kirana vertical.** For other verticals, R4 will need per-vertical dispatchers (or new service files mirroring this pattern).

### 5.3 `src/lib/kirana-supplier.ts` (401 LOC)

Exports:
- `createSupplier(tenantId, input: SupplierInput)`
- `getSuppliers(tenantId, filters?)`
- `updateSupplier(tenantId, supplierId, input)`
- `deleteSupplier(tenantId, supplierId)`
- `createPurchase(input: CreatePurchaseInput): Promise<CreatePurchaseResult>` — creates PurchaseRecord + adjusts stock (direct stock-in without a PO — "direct purchase" flow)

### 5.4 `src/lib/kirana-stock-ledger.ts` (207 LOC)

Exports:
- `logStockMovement(input: LogStockMovementInput): Promise<StockMovementLog>`
- `getStockMovements(tenantId, filters): Promise<StockMovementList>`
- `reconcileInventory(tenantId, productId): Promise<ReconciliationResult>` — compares ledger-computed stock vs InventoryItem.quantityInStock

### 5.5 `src/lib/kirana-purchase-returns.ts` (569 LOC)

Exports (for completeness — R4 may use for expiry returns to supplier):
- `createPurchaseReturn(tenantId, input)`
- `approvePurchaseReturn(tenantId, returnId)`
- `rejectPurchaseReturn(tenantId, returnId)`
- `getPurchaseReturns(tenantId, filters)`
- `getPurchaseReturn(tenantId, returnId)`
- `createQualityInspection(tenantId, input)`
- `getQualityInspections(tenantId, filters)`

### 5.6 `src/lib/reorder-service.ts` (311 LOC) — NOT for R4

**This is the ASSET marketplace reorder service** (consumer "Buy it again" flow). R4 should NOT use this. Functions:
- `canReorder(orderId, consumerId)` — pre-check past delivered order items
- `reorder(orderId, consumerId)` — creates a fresh draft cart
- `getReorderSuggestions(consumerId, pagination)` — "Buy it again" carousel

R4 needs to build its OWN reorder service in `src/lib/r4-inventory/reorder-proposal-generator.ts` (Phase 1A/1B). The kirana-purchase-orders.ts is the actual "reorder to supplier" service R4 will reuse.

### 5.7 `src/lib/kirana-demand-forecast.ts` (57 LOC) — STUB

Currently a stub: `forecastDemand(tenantId, horizonDays)` returns `{ status: "stub", message, estimatedProductCount }`. The roadmap comment describes EXACTLY what R4 Phase 3 needs to implement:
1. Pull 90-day sales velocity per product
2. Apply festival multipliers
3. Apply weather multipliers
4. Compute reorder qty = forecast_demand × lead_time − current_stock
5. Return sortable reorder-urgency list

**R4 Phase 3 should implement this — possibly replace the stub with a real implementation, OR create a new `src/lib/r4-inventory/demand-forecaster.ts` that supersedes this stub.**

### 5.8 `src/lib/ai-employee/vertical-dispatchers.ts` (330 LOC) — BUGS

Exports 5 dispatchers:
- `getUpcomingBookings(tenantId, businessType)` — handles salon/restaurant/real_estate/medical_store/auto_service
- `getStockLevels(tenantId, businessType): Promise<StockLevel[]>` — handles retail/restaurant/coaching/travel/agency (InventoryItem), salon (SalonProduct), medical_store (MedDrug), electronics (ElecProduct), msme (MsmeProduct)
- `getCustomerFeedback(tenantId, businessType, days)` — handles salon/restaurant/electronics
- `getCustomerLTV(tenantId, businessType, limit)` — all verticals (uses Customer model)
- `getOrderHistory(tenantId, businessType, days)` — all verticals (uses OrderEvent)

**Known bugs in `getStockLevels`:**

1. **Restaurant route falls through to InventoryItem** (line 149) — but restaurant actually uses `RestInventory`. The query for restaurant should query `RestInventory.currentStock` not `InventoryItem.quantityInStock`. Since most restaurants don't have InventoryItem rows, this returns []. R4 must add a `case "restaurant"` that queries `RestInventory` directly.

2. **Medical_store uses `quantityInStock` + `isActive`** (line 177-178) — but `MedDrug` has `stockQuantity` (Int) + `isAvailable` (NOT `isActive`). The query silently fails due to `.catch(() => [])`. R4 must use `stockQuantity` + `isAvailable`.

3. **Electronics uses `stockQty` + `isActive`** (line 188) — but `ElecProduct` has `stockQuantity` (Int) + `isAvailable` + `isActive` (it does have `isActive`). `stockQty` doesn't exist; should be `stockQuantity`. Query silently fails. R4 must use `stockQuantity`.

4. **MSME uses `stockQty` + `isActive`** (line 199) — `MsmeProduct` has `isActive` but NO `stockQty` field. Should JOIN through `MsmeProduct.inventoryItem.quantityInStock` (where `inventoryItemId` is non-null). Query returns [] for `stockQty` — but MsmeProduct rows exist, so the map function returns items with `quantity: 0` + `isLow: true` (always flagged low). R4 must JOIN through `inventoryItem`.

5. **Coaching/travel/agency use InventoryItem** (line 148-151) — but these are service businesses that may not have InventoryItem rows. The dispatcher returns [] which is correct behavior, but R4 should consider whether these verticals even need inventory tracking.

**R4 Phase 1A should fix these bugs in the dispatcher** (or add a new `getStockLevelsMulti` that R4 uses + leave the existing one alone for backward compat).

### 5.9 Other inventory-touching services (not directly reusable for R4 but useful as reference)

- `src/lib/asset-promotion-service.ts` — ASSET marketplace promotions (R5 territory)
- `src/lib/cart-service.ts` — cart checkout (consumer-side)
- `src/lib/checkout-service.ts` — checkout flow
- `src/lib/industry-proactive.ts` — generic proactive AI (older)
- `src/lib/proactive-ai.ts` — generic proactive AI (older)
- `src/lib/ai-employee-predictive.ts` — `forecastCashFlow` + `detectAnomalies` (cross-vertical — used by R7)
- `src/lib/r7-assistant/competitor-monitor.ts` — competitor price scanning (R7 territory)

---

## 6. Copilot Tools for Inventory

### 6.1 NO dedicated inventory tools exist in the tool catalogue

Searched `src/lib/copilot/tool-catalogue.ts` + `src/lib/copilot/tool-handlers.ts` for `inventory`, `reorder`, `stock`, `supplier`, `purchase`, `grn` — **no matches** in the tool catalogue. The closest tool-handlers are:
- `service:asset-promotion/create` (R5 ASSET promotions)
- `service:msme/list_products` (MSME products — exists for R4 config but only lists MsmeProduct)
- `service:msme/create_work_order` (MSME work orders — not inventory)
- `service:customer/list` (customer list)
- `service:report/generate` (generic report generator)

### 6.2 R4 config in `src/lib/ai-employee/configs.ts` (line 161-184)

```typescript
R4: {
  roleId: "R4",
  roleName: "Inventory Manager",
  monthlyFee: 999,
  industries: ["medical_store", "electronics", "retail", "restaurant", "auto_service", "salon", "coaching", "msme", "travel", "real_estate", "agency", "services"],
  persona: "You are the Inventory Manager at {businessName}. You monitor stock levels, detect low-stock items, track expiry dates, and propose reorders. You also forecast demand and identify fast-moving vs slow-moving products.",
  tools: ["msme.list_products", "msme.create_work_order", "report.generate", "customer.list"],
  autonomy: {
    "msme.list_products": "auto",
    "msme.create_work_order": "approve",
    "report.generate": "auto",
    "customer.list": "auto",
  },
  defaultAutonomy: "notify",
  triggers: [
    { type: "schedule", cron: "0 10 * * *" },
    { type: "threshold", metric: "stock.level", operator: "<", value: 5 },
  ],
  commandTemplate: "Check all stock levels for items below their reorder threshold. For each low-stock item, propose a reorder with the estimated quantity needed. Also check for any items near their expiry date and flag them.",
  config: { lowStockThreshold: 5, expiryWarningDays: 30 },
}
```

This is a **placeholder config**. R4 PRD will replace it with a richer config that uses the proposal-driven pattern (like R5). The tools array should include new inventory tools R4 registers in the copilot tool-handlers (or R4 can bypass the copilot loop entirely and call lib functions directly — R5 chose the latter approach, which is simpler).

### 6.3 R5's choice — bypass the copilot loop entirely

R5 Marketer does NOT run through the copilot `runEmployeeTick` loop. It has its own dedicated daily-tick cron that calls lib functions directly (`buildMarketingContext` → `detectAllOpportunities` → `generateAllProposals`). The R5 PRD §4.1 architecture diagram shows this explicitly. R4 should follow the same pattern: bypass the copilot loop + use a dedicated `r4-daily-tick` cron.

### 6.4 R4 inventory tool registration (recommended for Phase 1A)

R4 should register the following new copilot tools (optional but recommended for cross-role use by R7):

| Slug | Handler | RBAC | Purpose |
|---|---|---|---|
| `inventory.list_low_stock` | `service:r4-inventory/list_low_stock` | R4, R7 | List low-stock items (per-vertical dispatch) |
| `inventory.list_expiring` | `service:r4-inventory/list_expiring` | R4, R7 | List items expiring within N days |
| `inventory.list_slow_moving` | `service:r4-inventory/list_slow_moving` | R4 | List slow-moving items (no sale in N days) |
| `reorder.create_proposal` | `service:r4-inventory/create_reorder_proposal` | R4 | Create an AiActionProposal for a reorder |
| `purchase_order.create` | `service:r4-inventory/create_purchase_order` | R4 | Create a PO (per-vertical dispatch: general/Rest/Med) |
| `purchase_order.send` | `service:r4-inventory/send_purchase_order` | R4 | Send a PO to the supplier |
| `grn.create` | `service:r4-inventory/create_grn` | R4 | Create a GRN against a PO (adjusts stock) |
| `supplier.list` | `service:r4-inventory/list_suppliers` | R4, R7 | List suppliers (per-vertical dispatch) |
| `supplier.create` | `service:r4-inventory/create_supplier` | R4 | Create a new supplier |
| `stock.adjust` | `service:r4-inventory/adjust_stock` | R4, owner | Manual stock adjustment + StockMovement log |
| `forecast.demand` | `service:r4-inventory/forecast_demand` | R4 | Get 7/14/30-day demand forecast per product |

These tools would let R7 (the owner's personal assistant) call into R4's services directly when the owner asks "what do I need to reorder?" — without R7 having to wait for R4's next cron tick.

---

## 7. Existing Dashboard Tabs for Inventory

### 7.1 No unified "Inventory" dashboard tab — each vertical has its own

| Tab file | Business type | Purpose |
|---|---|---|
| `kirana-tab.tsx` (6,770 LOC) | retail | Kirana POS + inventory + billing + khaata + reports |
| `restaurant-tab.tsx` (923 LOC) | restaurant | Restaurant ops: orders, KDS, menu, inventory |
| `medical-tab.tsx` (1,463 LOC) | medical_store | Pharmacy: drugs, prescriptions, refills, expiry |
| `electronics-tab.tsx` | electronics | Electronics: products, warranty, AMC, service |
| `salon-tab.tsx` | salon | Salon: appointments, stylists, services, products |
| `msme-tab.tsx` | msme | MSME ERP: products, work orders, payroll, compliance |
| `auto-tab.tsx` | auto_service | Auto: vehicles, job cards, spare parts |
| `pos-sync-tab.tsx` | retail/restaurant/medical/electronics/auto | POS connector sync (Tally/Vyapar/Petpooja/Marg) |
| `asset-tab.tsx` | all | ASSET storefront + listing management |
| `marketing-tab.tsx` (77 LOC) | all | Consolidated marketing tab — hosts R5's "AI Marketing" sub-tab |
| `r7-assistant-tab.tsx` | all | R7 Personal Assistant tab |
| `r1-receptionist-tab.tsx` | all | R1 Receptionist tab |
| `ai-center-tab.tsx` | all | Consolidated AI Employee center |

### 7.2 R4's recommended dashboard pattern

Mirror R5's pattern: **add a new "AI Inventory" sub-tab to each vertical's main tab** (kirana-tab, restaurant-tab, medical-tab, etc.). This avoids creating a separate top-level "Inventory" tab.

Alternatively, **add a single `r4-inventory-sub-tab.tsx` that's dynamically embedded** into whichever vertical tab is active (using `me.tenant.businessType` to dispatch). The marketing-tab pattern (lines 33-67 of marketing-tab.tsx) shows how to add an "AI Marketing" sub-tab alongside the existing "Broadcasts" + "Campaigns" sub-tabs.

### 7.3 Dashboard tab registration (`src/lib/store.ts` + `dashboard-view.tsx`)

The `DashboardTab` union (line 25-103 of `src/lib/store.ts`) lists 40+ tab IDs. The `INDUSTRY_TABS` map (lines 141-154 of `dashboard-view.tsx`) maps businessType → tab ID. The POS_TAB is gated to `POS_BUSINESS_TYPES = new Set(["restaurant", "medical_store", "retail", "electronics", "auto_service"])`.

R4 doesn't need to add a new top-level tab. It just needs to modify each vertical's main tab to include an "AI Inventory" sub-tab. The vertical-specific inventory data (low-stock alerts, reorder proposals, expiring items) is rendered by the new `r4-inventory-sub-tab.tsx` component, which calls `/api/v1/r4/*` routes.

### 7.4 Pending Proposals integration (already exists)

The existing `approvals-tab.tsx` already shows ALL `AiActionProposal` rows with `status: "pending"`. R4's proposals will appear here automatically (just like R5's do). No new code needed — R4 just needs to make sure its proposals have `roleId: "R4"` + `priority: "high"|"medium"` so they sort correctly.

---

## 8. Existing API Routes for Inventory

### 8.1 Kirana API routes (91 routes total) — relevant subset for R4

```
src/app/api/v1/kirana/products/[id]/adjust-stock/route.ts       — manual stock adjustment
src/app/api/v1/kirana/stock-movements/route.ts                  — list stock movements
src/app/api/v1/kirana/stock-movements/reconcile/route.ts        — reconcile ledger vs InventoryItem
src/app/api/v1/kirana/purchase-orders/route.ts                  — list/create POs
src/app/api/v1/kirana/purchase-orders/[id]/route.ts             — get PO
src/app/api/v1/kirana/purchase-orders/[id]/send/route.ts        — send PO to supplier
src/app/api/v1/kirana/purchases/route.ts                        — direct stock-in (no PO)
src/app/api/v1/kirana/purchases/[id]/route.ts
src/app/api/v1/kirana/suppliers/route.ts                         — list/create suppliers
src/app/api/v1/kirana/suppliers/[id]/route.ts
src/app/api/v1/kirana/purchase-returns/route.ts
src/app/api/v1/kirana/purchase-returns/[id]/[approve|reject]/route.ts
src/app/api/v1/kirana/quality-inspections/route.ts
src/app/api/v1/kirana/reports/inventory/route.ts                — inventory valuation report
```

### 8.2 Restaurant API routes — relevant subset

```
src/app/api/v1/restaurant/inventory/route.ts                    — list RestInventory
src/app/api/v1/restaurant/inventory/[id]/route.ts
src/app/api/v1/restaurant/inventory/[id]/adjust/route.ts
src/app/api/v1/restaurant/inventory-deduction/[orderId]/route.ts — deduct stock on order completion
src/app/api/v1/restaurant/po/[id]/grn/route.ts                  — GRN against a RestPurchaseOrder
src/app/api/v1/restaurant/compliance/expiring/route.ts          — expiring ingredients alert
```

### 8.3 Pharmacy API routes — relevant subset (richest inventory model)

```
src/app/api/v1/pharmacy/reorder-check/route.ts                  — check if a drug needs reorder
src/app/api/v1/pharmacy/purchase-orders/route.ts               — list/create MedPurchaseOrders
src/app/api/v1/pharmacy/suppliers/route.ts                      — list MedSuppliers
src/app/api/v1/pharmacy/purchase-returns/route.ts
src/app/api/v1/pharmacy/expiry-alerts/route.ts                  — expiring drugs
src/app/api/v1/pharmacy/expiry-claims/route.ts                 — claims for expired stock
src/app/api/v1/pharmacy/forecast/reorder/route.ts              — demand-forecast-driven reorder suggestions
src/app/api/v1/pharmacy/reports/inventory-valuation/route.ts
src/app/api/v1/pharmacy/reports/expiry-writeoff/route.ts
```

### 8.4 R4's API routes (planned — mirror R5's 13-route pattern)

R4 should add its own dedicated `/api/v1/r4/*` routes (separate from the vertical-specific routes above — those remain for manual operations). R4 routes:

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r4/proposals` | GET | List R4's pending proposals |
| `/api/v1/r4/proposals/[id]/approve` | POST | Approve (creates PO + emits `po.drafted`) |
| `/api/v1/r4/proposals/[id]/reject` | POST | Reject (tracks outcome for learning) |
| `/api/v1/r4/pos` | GET | List POs created by R4 (across verticals) |
| `/api/v1/r4/pos/[id]` | GET | Get PO detail |
| `/api/v1/r4/pos/[id]/send` | POST | Send PO to supplier (manual trigger) |
| `/api/v1/r4/grns` | GET | List GRNs |
| `/api/v1/r4/grns/[id]` | GET | Get GRN detail |
| `/api/v1/r4/suppliers` | GET | List suppliers (per-vertical dispatch) |
| `/api/v1/r4/forecast` | GET | Demand forecast per product |
| `/api/v1/r4/roi` | GET | Inventory ROI (cost saved by avoiding stockouts + expiry) |
| `/api/v1/r4/dashboard/overview` | GET | 6 summary cards (low-stock count, expiring count, pending POs, overstock value, slow-moving count, savings this month) |
| `/api/v1/r4/dashboard/proposals` | GET | Paginated pending R4 proposals |
| `/api/v1/r4/dashboard/stock` | GET | Live stock snapshot (per-vertical dispatch) |
| `/api/v1/r4/dashboard/forecast` | GET | Reorder urgency list (top N items) |
| `/api/v1/r4/preferences` | GET | R4InventoryPreferences |
| `/api/v1/r4/preferences` | PATCH | Update preferences |

Total: ~16 routes. All use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

### 8.5 Existing cron endpoints (R4 will add 3 new ones)

```
src/app/api/v1/cron/r5-daily-tick/route.ts          (daily 9 AM IST)
src/app/api/v1/cron/r5-campaign-check/route.ts     (every 15 min)
src/app/api/v1/cron/r5-performance-sync/route.ts   (hourly)
src/app/api/v1/cron/r7-proactive-check/route.ts    (every 15 min)
src/app/api/v1/cron/r7-daily-briefing/route.ts     (daily 9 AM IST)
src/app/api/v1/cron/r7-competitor-scan/route.ts    (weekly)
src/app/api/v1/cron/khata-daily-reminders/route.ts
src/app/api/v1/cron/khata-monthly-billing/route.ts
```

R4 will add 3 crons:
- `src/app/api/v1/cron/r4-daily-tick/route.ts` — daily at 10 AM IST (intelligence + detection + proposal generation)
- `src/app/api/v1/cron/r4-stock-check/route.ts` — every 15 min (urgent stock + expiry alerts; check active POs + GRN status)
- `src/app/api/v1/cron/r4-forecast-sync/route.ts` — hourly (recompute demand forecast + reorder point optimization)

All 3 crons must re-register `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()` at the top (serverless cold-start fix).

---

## 9. AI Employee Infrastructure to Reuse

### 9.1 EventTopic union (full list, see §2.6)

R4 will subscribe to: `stock.critical`, `stock.low`, `demand.spike_predicted`, `festival.upcoming` (for festival prebuy proposals), `review.draft_ready` (published by R4 for R7 to include in the briefing).

R4 will publish: `po.drafted` (after PO creation — R6 can use for compliance check), `review.draft_ready` (after any R4 proposal creation — R7 includes in the next briefing), `stock.received` (after GRN — optional new topic, or just use `review.draft_ready` with proposalType:"grn").

### 9.2 AiActionProposal model fields (lines 6207-6251)

R4 will reuse `AiActionProposal` with `roleId: "R4"` + `proposalType` from the set:
`{ "reorder", "po", "grn", "slow_stock_discount", "expiry_clearance", "festival_prebuy", "demand_spike_reorder", "overstock_clearance" }`.

Key fields R4 uses:
- `proposalType` — the type of inventory action
- `title` — human-readable summary (e.g. "Reorder: Basmati Rice — 50 kg from Sharma Wholesalers")
- `description` — detailed business rationale
- `actionData` — JSON: `{ source: "r4_inventory", opportunityType: "low_stock", productId, productName, productType, currentStock, suggestedQty, supplierId, supplierName, estimatedCost, estimatedValue, festivalName?, daysToFestival? }`
- `autonomyTier: 2` — approval_gated (R4 never auto-executes — reorders cost money)
- `priority: "high"|"medium"|"low"` — urgency
- `estimatedCostPaise` — PO cost (suggestedQty × unitCost)
- `estimatedValuePaise` — value of avoiding the stockout (predicted demand × unitPrice × stockout-probability)
- `estimatedReach` — number of products in the PO (for batch POs)
- `executionResultJson` — PO/GRN IDs after execution
- `proactiveActionType` — reuse for R4-specific types like `"low_stock_reorder"`, `"expiry_clearance_discount"`, `"festival_prebuy"`
- `reasoningTrace` — JSON: `{ dataUsed, decision, rationale }` — for audit

### 9.3 AiActionLog model fields (lines 6693-6717)

R4 will write `AiActionLog` rows for:
- Every proposal created (`actionType: "proposal_created"`, `roleId: "R4"`)
- Every proposal approved/rejected (existing `approveProposal`/`rejectProposal` already do this)
- Every PO created (`actionType: "po_created"`)
- Every GRN created (`actionType: "grn_created"`)
- Every event published/consumed (`actionType: "event:stock.critical"`)
- Every forecast computation (`actionType: "forecast_computed"`)

Fields: `tenantId`, `roleId`, `proposalId`, `actionType`, `behaviorMode` (automated|predictive|responsive), `authorityTier` (autonomous|notify_only|approval_gated), `reasoningTrace` (JSON), `result`, `duration`, `createdAt`.

### 9.4 AiEmployeeRoleConfig model fields (lines 6343-6370)

Existing fields: `tenantId`, `roleId` (R4), `roleName` ("Inventory Manager"), `isActive`, `autonomyTier` (default 1 = notify_only — but R4 will use 2 = approval_gated for all proposals), `monthlyFee` (999), `config` (JSON), `commandTemplateOverride`, `personaOverride`, `preferredLanguage`, `createdAt`, `updatedAt`.

R4 will reuse this — no schema changes needed. The PRD should specify R4's config: `isActive: true`, `autonomyTier: 2`, `monthlyFee: 999`, `config: { lowStockThreshold: 5, expiryWarningDays: 30, festivalPrebuyDays: 14, maxProposalsPerDay: 10 }`.

### 9.5 approval-workflow.ts functions (lines 1-590)

Reuse:
- `createProposal(tenantId, input)` — R4 calls this with `type: "reorder"|"po"|"grn"`, `autonomyTier: 2`, `priority: "high"|"medium"`.
- `approveProposal(proposalId, userId)` — the owner approves via the dashboard. The function already calls `routeExecution(proposal)` which dispatches by `proposalType`.
- `rejectProposal(proposalId, reason, userId)` — the owner rejects. R4 should hook in `trackProposalOutcome` (like R5 does at lines 199-205 of approval-workflow.ts) for the learning service.
- `executeProposal(proposalId, userId)` — manual execution path.
- `getPendingProposals(tenantId, proposalType?)` — R4 queries its own pending proposals.

R4 needs to modify `routeExecution` (line 384 of approval-workflow.ts) to add R4 dispatch:

```typescript
async function routeExecution(proposal: ProposalRecord): Promise<string> {
  const actionData = JSON.parse(proposal.actionData || "{}")

  if (actionData.source === "r5_marketer") { /* existing R5 dispatch */ }

  // NEW: R4 dispatch
  if (actionData.source === "r4_inventory") {
    switch (proposal.proposalType) {
      case "reorder":
        return executeR4ReorderProposal(proposal, actionData)  // creates PO
      case "po":
        return executeR4POProposal(proposal, actionData)         // sends PO to supplier
      case "grn":
        return executeR4GRNProposal(proposal, actionData)        // creates GRN + adjusts stock
      case "slow_stock_discount":
        return executeR4SlowStockDiscountProposal(proposal, actionData) // creates discount broadcast proposal (delegates to R5)
      case "expiry_clearance":
        return executeR4ExpiryClearanceProposal(proposal, actionData)   // creates clearance broadcast (delegates to R5)
      case "festival_prebuy":
        return executeR4FestivalPrebuyProposal(proposal, actionData)    // creates bulk PO ahead of festival
      default:
        break
    }
  }

  // existing legacy dispatch (broadcast, reminder, reorder [legacy], recommendation, insight, followup)
  switch (proposal.proposalType) { ... }
}
```

Also, hook `trackProposalOutcome` (R4 learning service) into `approveProposal` + `rejectProposal` — same pattern as R5 (lines 149-155 + 199-205 of approval-workflow.ts).

### 9.6 sharedContext functions for stock + demand

`sharedContext.getStockLevels(tenantId)` — currently only queries `InventoryItem` (kirana). R4 must NOT use this — it's incomplete. R4 should use its own `getStockLevelsMulti(tenantId, businessType)` from `vertical-dispatchers.ts` (after fixing the bugs).

`sharedContext.getDemandForecast(tenantId, date)` — only queries `SalonAppointment` (salon-specific, not inventory). R4 must NOT use this. R4 should build its own `forecastDemand(tenantId, productId, horizonDays)` in `src/lib/r4-inventory/demand-forecaster.ts`.

`sharedContext.recordFact(tenantId, factType, data, roleId)` — R4 can use this to publish inventory facts to the shared context (e.g. `fact:stock_out_predicted`, `fact:reorder_suggested`) that other AI Employees can read.

### 9.7 Cross-role event subscriptions (`initializeCrossRoleSubscriptions`)

Already initializes 7 subscribers (see §2.5). R4 should add 2-3 more in a new `initializeR4EventSubscriptions` function (called from each R4 cron):
- `eventBus.subscribe("stock.critical", handleStockCritical)` — R4 generates a reorder proposal
- `eventBus.subscribe("stock.low", handleStockLow)` — R4 generates an expiry clearance proposal
- `eventBus.subscribe("demand.spike_predicted", handleDemandSpike)` — R4 generates a festival prebuy or fast-mover reorder proposal
- `eventBus.subscribe("festival.upcoming", handleFestivalPrebuy)` — R4 generates a bulk prebuy PO for festival-demand products

---

## 10. Industry Verticals + Their Inventory Quirks

### 10.1 Vertical-to-inventory-model mapping

| businessType | Inventory model | Reorder pattern | Expiry pattern | Quirks |
|---|---|---|---|---|
| `retail` (kirana) | `InventoryItem` | Weekly reorder cycle; festival-driven bulk orders 2-3 weeks ahead | Soft expiry tracking (only some SKUs have expiryDate) | Khaata (credit) customers; UPI payment; barcodes via bill-scan; supplier credit period 7-30 days |
| `restaurant` | `RestInventory` | Daily perishable (2-3 day lead); weekly dry goods; par-level alerts | Strict expiry + batch tracking; FEFO picking; daily wastage logging | Branch-level inventory (each branch has own stock); aggregator-driven demand spikes (Zomato/Swiggy); vendor Po credit terms |
| `salon` | `SalonProduct` | Monthly consumables (shampoo, color); retail products restock on display | Soft expiry (some products); `lastSoldAt` for slow-moving detection | No supplier FK — free-text supplier name (gap); professional vs retail split (service-deduct vs POS sale); commission-based product sales |
| `medical_store` | `MedDrug` | Strict reorder point + max stock level; prescription-driven demand | STRICT expiry tracking + batch + FEFO + cold chain (scheduleC); near-expiry discount + claims to manufacturer | Schedule H/H1/X drug regulations; DPCO price control; pharmacist license required; ABDM (Ayushman Bharat) integration; multi-batch per drug (MedBatch); supplier with drug license (MedSupplier) |
| `electronics` | `ElecProduct` | Low-volume high-value reorder; serial tracking (IMEI); warranty registration | No product expiry; `recallAlert` flag; `bisCertExpiry` for BIS certification | Extended warranty + AMC contracts; EMI schemes (Bajaj/HDFC); E-invoice + E-way bill; high-value low-velocity inventory |
| `msme` | `MsmeProduct` + linked `InventoryItem` | BOM-driven reorder (manufacturing); work-order-driven raw material demand | `isPerishable` + `shelfLifeDays` for raw materials | Work-order-driven demand (not consumer-driven); BOM (bill of materials); variant-level inventory (each MsmeProductVariant links to its own InventoryItem); TDS + GST compliance; Samadhaan (delayed payment portal); Udyam registration |
| `auto_service` | `AutoSparePart` (separate model — not audited in detail) | Reorder based on service-package demand + vehicle history | N/A (spare parts don't expire) | Service-package-driven demand (e.g. "oil change" needs oil filter + oil + gasket); vehicle service due reminders; bay scheduling |
| `coaching` | (none — service business) | N/A | N/A | No physical inventory. R4 should skip coaching (or only track non-inventory items like stationery if the owner adds them as InventoryItem) |
| `travel` | (none — service business) | N/A | N/A | No physical inventory. R4 should skip travel. |
| `agency` | (none — service business) | N/A | N/A | No physical inventory. R4 should skip agency. |
| `real_estate` | (none — service business) | N/A | N/A | No physical inventory. R4 should skip real_estate. |
| `services` | (none — service business; though technicians may carry spare parts) | Optional — only if the owner maintains a spare-parts InventoryItem list | N/A | Service-job-driven spare parts demand. R4 should activate for services ONLY if the owner has InventoryItem rows for spare parts. |

### 10.2 R4 activation matrix

R4 should be active only for: `retail`, `restaurant`, `salon`, `medical_store`, `electronics`, `msme`, `auto_service`, `services` (8 verticals). For `coaching`, `travel`, `agency`, `real_estate` — R4 is a no-op (no inventory to manage).

This matches the R4 config's `industries` list at line 165 of configs.ts (with `coaching` and `travel` and `real_estate` and `agency` removed — currently the config lists ALL 12, but R4 will gracefully no-op for service businesses with no InventoryItem rows).

### 10.3 Per-vertical reorder rules

| Vertical | Reorder trigger | Reorder qty formula | Supplier selection | Lead time |
|---|---|---|---|---|
| retail | `quantityInStock <= lowStockThreshold` OR predicted stockout < supplier lead time | `reorderQty = max(reorderLevel × 2, predicted_demand_during_lead_time + safety_stock)` | `InventoryItem.supplierId` (FK); fallback to lowest-cost supplier from `Supplier` table | `Supplier.creditPeriod` (days) |
| restaurant | `currentStock <= reorderPoint` OR par-level red | `reorderQty = reorderQty` (per-item default) | `RestInventory.vendorId` (FK to RestVendor) | 1-3 days for perishables; 7-14 days for dry goods |
| salon | `quantity <= lowStockThreshold` | `reorderQty` (per-item default) | free-text `supplier` (NO FK — gap) | 7-14 days |
| medical_store | `stockQuantity <= reorderPoint` (hard trigger, distinct from `reorderLevel` soft) | `reorderQty = max(reorderLevel × 2, predicted_demand_during_lead_time)` respecting `maxStockLevel` cap | `MedBatch.supplierId` (via the most recent batch's supplier) | 1-7 days (pharma distributors are fast) |
| electronics | `stockQuantity <= reorderLevel` | `reorderQty = reorderLevel × 2` (low-volume high-value — conservative) | `ElecProduct.supplierId` (FK to Supplier) | 7-30 days (brand distributors) |
| msme | `inventoryItem.quantityInStock <= MsmeProduct.reorderLevel` (JOIN through inventoryItem) | `reorderQty = MsmeProduct.reorderQty` (per-item default) | `inventoryItem.supplierId` (FK to Supplier) | 7-30 days (varies widely) |
| auto_service | (per AutoSparePart model — TBD) | TBD | TBD | TBD |

### 10.4 Vertical-specific detectors R4 should build

| Detector | Triggers for | Action |
|---|---|---|
| `detectLowStock` | All 8 verticals | Reorder proposal |
| `detectExpiryAlert` | retail, restaurant, salon, medical_store, msme (perishable only) | Expiry clearance discount proposal (delegate to R5 for the broadcast) |
| `detectOverstock` | All 8 verticals (stock > 3× reorderLevel + no sale in 30 days) | Clearance discount or return-to-supplier proposal |
| `detectSlowMoving` | All 8 verticals (InventoryItem with lastSoldAt > 60 days OR no sale in 60 days) | Clearance discount (delegate to R5) |
| `detectFastMoverSpike` | retail, restaurant, medical_store, msme (sudden demand increase) | Increase reorder qty + reorder sooner |
| `detectFestivalPrebuy` | retail (kirana) primarily; restaurant (festival menu); medical_store (festival-driven demand like cold remedies) | Festival prebuy bulk PO 14 days before festival |
| `detectRecallAlert` | electronics (ElecProduct.recallAlert = true) | Quarantine + return-to-supplier proposal |
| `detectStockOutImminent` | All 8 verticals (daysToOut < supplier lead time) | Urgent reorder proposal (priority: high) |
| `detectBisExpiry` | electronics (ElecProduct.bisCertExpiry < 30 days) | Compliance alert (delegate to R7) |
| `detectReorderPointBreach` | All 8 verticals (stock crossed below `reorderPoint` — distinct from `lowStockThreshold`) | Standard reorder proposal |

That's 10 detectors (mirrors R5's 8 opportunity detectors — R4 has 10 because inventory has more edge cases).

---

## 11. Gap Analysis — What R4 Should Build

### 11.1 The closed loop R4 closes

```
R7 stock.critical/stock.low event
        ↓
R4 (subscribes) → generateReorderProposal
        ↓
AiActionProposal (status: pending, roleId: R4)
        ↓
Owner approves (dashboard / R7 WhatsApp / API)
        ↓
R4 executes → creates PurchaseOrder (per-vertical dispatch)
        ↓
R4 emits po.drafted event → R6 can do compliance check
R4 emits review.draft_ready → R7 includes in next briefing
        ↓
Supplier delivers → Owner records GRN
        ↓
R4 creates GoodsReceivedNote (per-vertical dispatch)
R4 adjusts stock on the inventory model (per-vertical)
R4 logs StockMovement (per-vertical)
R4 emits review.draft_ready → R7 briefing "Stock received"
        ↓
R4 tracks actual demand vs forecast → updates R4InventoryPerformance
        ↓
R4 learning service → computeR4Preferences → adjusts future reorder qty + supplier selection
        ↓
(loop closed — R4 uses the learned preferences for next detection cycle)
```

### 11.2 Cross-agent integrations needed

| Integration | Direction | Event | What happens |
|---|---|---|---|
| R7 → R4 | R7 publishes `stock.critical` | R7's `detectStockOut` (every 15 min) | R4 generates a `reorder` proposal |
| R7 → R4 | R7 publishes `stock.low` | R7's `detectExpiryAlert` (daily) | R4 generates an `expiry_clearance` proposal |
| R7 → R4 | R7 publishes `festival.upcoming` | R7's `detectFestivalOpportunity` (daily) | R4 generates a `festival_prebuy` proposal for festival-demand products |
| R5 → R4 | R5 publishes `broadcast.sent` | R5's broadcast executor (post-approval) | R4 receives the broadcast data → predicts demand spike from response rate → proposes a reorder for the broadcasted products |
| R4 → R6 | R4 publishes `po.drafted` | R4's PO executor (post-approval) | R6 (Back-Office) checks PO compliance (GST, TDS on supplier payment) |
| R4 → R7 | R4 publishes `review.draft_ready` | R4's proposal generator (after creating any proposal) | R7 includes "New inventory proposal ready for review: <title>" in the next daily briefing |
| R4 → R5 | R4 publishes `slow_stock_discount.requested` (optional — or use `review.draft_ready` with `proposalType: "slow_stock_discount"`) | R4's `detectSlowMoving` detector | R5 generates a slow-moving clearance broadcast proposal (R4 delegates the marketing to R5) |
| R4 → R7 | R4 publishes `stock.received` (optional new topic) | R4's GRN executor | R7 includes "Stock received: <productName> <qty>" in the next briefing |

### 11.3 Dashboard tab structure (6 sub-tabs per PRD §9.1 pattern)

R4's dashboard sub-tab (added to each vertical's main tab) will have 6 sub-tabs:

1. **Overview** — 6 summary cards:
   - Low-Stock Items (count + total est. cost to reorder)
   - Expiring Soon (count + total value at risk)
   - Pending POs (count + total PO value)
   - Overstock Items (count + total overstock value)
   - Slow-Moving Items (count + total stuck value)
   - Savings This Month (₹ saved by avoiding stockouts + ₹ saved by clearing near-expiry)

2. **Proposals** — Pending R4 proposals (reorder, expiry_clearance, festival_prebuy, slow_stock_discount) — approve/reject buttons

3. **Purchase Orders** — List of POs (draft/sent/partially_received/received) per-vertical; click → detail view (line items, expected delivery, received qty, discrepancy)

4. **Stock Snapshot** — Live stock table (per-vertical dispatch); sortable by stock level, days-to-out, expiry date, last sold; filter by category, supplier, low-stock-only, expiring-only

5. **Demand Forecast** — Reorder urgency list (top N products by recommended reorder qty); 7/14/30-day forecast per product; festival/weather multipliers visible

6. **ROI** — Monthly inventory ROI (₹ saved by avoiding stockouts + ₹ saved by clearing near-expiry vs AI cost + manual effort saved); 6-month trend

### 11.4 API routes (PRD §7 pattern — 16 routes, see §8.4)

### 11.5 Cron endpoints (PRD §8 pattern — 3 crons)

| Route | Schedule | Purpose |
|---|---|---|
| `/api/v1/cron/r4-daily-tick` | Daily at 10 AM IST | R4's daily intelligence run — build context, run 10 detectors, generate proposals, compute preferences, sync GRN status |
| `/api/v1/cron/r4-stock-check` | Every 15 min | Urgent stock check — for stock_out_imminent + active PO delivery status; emits WhatsApp alert via R7 (delegate) |
| `/api/v1/cron/r4-forecast-sync` | Hourly | Recompute demand forecast per product; detect fast-mover spikes; update R4StockForecast rows |

All require `?secret=R4_CRON_SECRET`. All re-register `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()` at the top (idempotent).

### 11.6 Bug fixes required (Phase 1A)

1. **Fix `vertical-dispatchers.ts:getStockLevels`** for restaurant (use RestInventory), medical_store (use stockQuantity + isAvailable), electronics (use stockQuantity), msme (JOIN through inventoryItem).
2. **Fix `proactive-detector.ts:detectStockOut` for msme** — uses `currentStock` which doesn't exist; should JOIN through `inventoryItem.quantityInStock`.
3. **Add `SalonSupplier` model** OR document salon's free-text supplier as a known limitation in R4 PRD §12 (edge cases).
4. **Add `AutoSparePart` audit** — current research didn't deep-dive auto_service inventory; R4 PRD should note this as a Phase 4 enhancement (auto_service inventory is lower-priority than the big 5: retail/restaurant/pharmacy/electronics/msme).

---

## 12. Recommended 6-Phase Breakdown for R4

Following R5's pattern (1A → 1B → 2 → 3 → 4 → 5 → 6 = 6 phases over ~14 weeks):

### Phase 1A — Stock Intelligence Engine (~1,400 LOC, ~55 tests)

**Focus:** Context builder, 6 stock detectors, proposal generator, daily tick cron, schema changes.

**New Prisma models:**
- `R4InventoryPreferences` (1 row per tenant — learning)
- `R4StockForecast` (per-product forecast — written by Phase 3, but model is added here)

**New modules:**
- `src/lib/r4-inventory/inventory-context-builder.ts` — `buildInventoryContext(tenantId): Promise<R4InventoryContext>` — loads stock levels (multi-vertical), sales velocity, festival data, recent POs, supplier list
- `src/lib/r4-inventory/opportunity-detector.ts` — 6 detectors (Phase 1A: low_stock, expiry_alert, stock_out_imminent, overstock, slow_moving, recall_alert); 4 more added in Phase 4 (fast_mover_spike, festival_prebuy, bis_expiry, reorder_point_breach)
- `src/lib/r4-inventory/proposal-generator.ts` — `generateProposal(tenantId, opportunity): Promise<AiActionProposal>` + `generateAllProposals(tenantId, opportunities)`
- `src/lib/r4-inventory/initialization.ts` — `initializeR4OnActivation(tenantId)` (idempotent — seeds preferences, subscribes to event bus)
- `src/app/api/v1/cron/r4-daily-tick/route.ts` — daily 10 AM IST cron

**Bug fixes:**
- Fix `vertical-dispatchers.ts:getStockLevels` bugs (restaurant, medical_store, electronics, msme).
- Fix `proactive-detector.ts:detectStockOut` msme bug.

**Tests:** ~55 assertions covering context builder, 6 detectors, proposal generator, daily tick, bug fixes, schema migration.

### Phase 1B — Reorder Proposal Generation + Supplier Selection + PO Creation (~1,100 LOC, ~45 tests)

**Focus:** AI-assisted reorder quantity calculation, supplier selection (per-vertical), PO creation (per-vertical), GRN creation (per-vertical).

**New modules:**
- `src/lib/r4-inventory/reorder-proposal-generator.ts` — `generateReorderProposal(tenantId, opportunity): Promise<AiActionProposal>` with full actionData (productId, suggestedQty, supplierId, supplierName, estimatedCost, estimatedValue)
- `src/lib/r4-inventory/supplier-selector.ts` — `selectBestSupplier(tenantId, productId, productType, suggestedQty)` — per-vertical dispatch: retail/electronics/msme (Supplier model), restaurant (RestVendor), medical (MedSupplier), salon (free-text → "manual" fallback)
- `src/lib/r4-inventory/po-creator.ts` — `createPurchaseOrderMulti(tenantId, businessType, items, supplierId)` — dispatches to `kirana-purchase-orders.ts:createPurchaseOrder` for retail/electronics/msme; creates `RestPurchaseOrder` for restaurant; creates `MedPurchaseOrder` for medical_store
- `src/lib/r4-inventory/grn-creator.ts` — `createGoodsReceivedNoteMulti(tenantId, businessType, poId, receivedItems)` — dispatches to `kirana-purchase-orders.ts:createGoodsReceivedNote` (which also adjusts stock on InventoryItem); creates `RestGoodsReceiptNote` + adjusts RestInventory; creates `MedGoodsReceivedNote` + creates MedBatch rows + adjusts MedDrug.stockQuantity
- `src/lib/r4-inventory/po-executor.ts` — `executeApprovedReorderProposal(tenantId, proposalId)` — calls po-creator, emits `po.drafted` event, publishes `review.draft_ready` for R7
- `src/lib/r4-inventory/grn-executor.ts` — `executeApprovedGrnProposal(tenantId, proposalId)` — calls grn-creator, adjusts stock, logs StockMovement, emits `review.draft_ready`

**Approval workflow hook:** Modify `approval-workflow.ts:routeExecution` to dispatch R4 proposals (`actionData.source === "r4_inventory"`).

**Tests:** ~45 assertions covering reorder proposal generation, supplier selection per vertical, PO creation per vertical, GRN creation per vertical, approval flow integration.

### Phase 2 — Demand Forecasting + Reorder Point Optimization + Event Bus Subscriptions (~1,200 LOC, ~50 tests)

**Focus:** Replace the `kirana-demand-forecast.ts` stub with a real implementation; subscribe to cross-agent events; optimize reorder points based on actual demand.

**New modules:**
- `src/lib/r4-inventory/demand-forecaster.ts` — `forecastDemand(tenantId, productId, productType, horizonDays): Promise<R4StockForecast>` — uses historical sales velocity + festival multipliers + weather multipliers (from `kirana-festivals.ts`)
- `src/lib/r4-inventory/reorder-point-optimizer.ts` — `optimizeReorderPoint(tenantId, productId, productType)` — adjusts `InventoryItem.reorderLevel` / `RestInventory.reorderPoint` / `MedDrug.reorderPoint` based on actual demand + supplier lead time
- `src/lib/r4-inventory/event-subscriptions.ts` — `initializeR4EventSubscriptions()` — subscribes to `stock.critical`, `stock.low`, `demand.spike_predicted`, `festival.upcoming`
- `src/lib/r4-inventory/event-publishing.ts` — `publishR4Event(tenantId, topic, data)` — wrapper around `eventBus.emit` that also writes `AiActionLog`
- `src/app/api/v1/cron/r4-forecast-sync/route.ts` — hourly cron that recomputes forecasts for active R4 tenants

**Cross-cron subscription re-registration:** Add `initializeR4EventSubscriptions()` calls to the existing R7 + R5 crons (so R4's subscribers are re-registered on serverless cold-starts when R7/R5 crons run between R4's own cron ticks).

**Tests:** ~50 assertions covering demand forecaster (with + without festival multiplier), reorder point optimizer, event subscriptions (4 topics), event publishing, hourly forecast sync cron.

### Phase 3 — Multi-Vertical-Specific Logic + Cross-Agent Coordination (~1,000 LOC, ~40 tests)

**Focus:** Pharmacy expiry batch tracking (FEFO), restaurant perishable daily reorder, salon professional vs retail split, MSME BOM-driven reorder, electronics serial tracking. Plus 4 more detectors (fast_mover_spike, festival_prebuy, bis_expiry, reorder_point_breach).

**New modules:**
- `src/lib/r4-inventory/pharmacy-extensions.ts` — FEFO batch picking for MedDrug; multi-batch expiry tracking; near-expiry discount proposal (delegates to R5 for the broadcast); DPCO price-control-aware reorder (skip reorder if DPCO ceiling price makes the order unprofitable)
- `src/lib/r4-inventory/restaurant-extensions.ts` — Daily perishable reorder (fresh produce, dairy); branch-level inventory; par-level red alert triggers same-day emergency reorder; aggregator-demand-driven reorder (Zomato/Swiggy order spikes → reorder ingredients)
- `src/lib/r4-inventory/salon-extensions.ts` — Professional vs retail split (professional stock is auto-deducted on service completion; retail stock is POS-deducted); slow-moving retail product detection via `lastSoldAt`
- `src/lib/r4-inventory/msme-extensions.ts` — BOM-driven reorder (work-order-created → check BOM → reorder raw materials); variant-level inventory tracking (each MsmeProductVariant has its own InventoryItem)
- `src/lib/r4-inventory/electronics-extensions.ts` — Serial tracking (ElecSerial); recall alert handling (auto-quarantine + return-to-supplier proposal); BIS certification expiry → compliance alert (delegate to R7)
- 4 more detectors added to `opportunity-detector.ts`: `detectFastMoverSpike`, `detectFestivalPrebuy`, `detectBisExpiry`, `detectReorderPointBreach`

**Tests:** ~40 assertions covering each vertical extension + the 4 new detectors + cross-agent coordination (R5 → R4 broadcast.sent handler, R4 → R5 slow_stock_discount request).

### Phase 4 — Slow-Stock Discount + Expiry Clearance + R5 Coordination + Festival Prebuy (~900 LOC, ~35 tests)

**Focus:** When R4 detects slow-moving or expiring stock, it delegates to R5 to create a clearance broadcast. When R4 detects a festival prebuy opportunity, it creates a bulk PO.

**New modules:**
- `src/lib/r4-inventory/slow-stock-handler.ts` — `handleSlowStockOpportunity(tenantId, opportunity)` — creates a `slow_stock_discount` AiActionProposal with actionData that includes the discount % + target audience (customers who previously bought this product). On approval, R4 calls R5's `generateBroadcastContent` to create the clearance broadcast content + creates an `AiActionProposal` with `roleId: "R5"` + `proposalType: "broadcast"` (R4 effectively delegates to R5 by creating a proposal on R5's behalf).
- `src/lib/r4-inventory/expiry-clearance-handler.ts` — same pattern but with a steeper discount + urgency
- `src/lib/r4-inventory/festival-prebuy-handler.ts` — `handleFestivalPrebuy(tenantId, festival)` — pulls festival demand signals from `kirana-festivals.ts`, finds products matching those signals in the tenant's inventory, creates a single bulk PO proposal with all festival-prebuy items grouped by supplier
- `src/app/api/v1/cron/r4-stock-check/route.ts` — every-15-min cron for urgent stock alerts (stock_out_imminent only) + active PO delivery status check (auto-create GRN if PO marked delivered by supplier via webhook — out of scope for Phase 4 but mentioned in PRD)

**Tests:** ~35 assertions covering slow-stock handler, expiry clearance handler, festival prebuy handler, every-15-min cron.

### Phase 5 — Analytics + ROI + Learning Service + Stock Optimization Loop (~1,000 LOC, ~40 tests)

**Focus:** Track ROI of R4's actions (₹ saved by avoiding stockouts + ₹ saved by clearing near-expiry), learn from approval patterns, optimize reorder points + supplier selection.

**New Prisma model:**
- `R4InventoryPerformance` (see §4.7) — per-proposal + per-PO performance tracking

**New modules:**
- `src/lib/r4-inventory/roi-service.ts` — `getR4MonthlyROI(tenantId, month?): Promise<R4InventoryROI>` — computes: stockouts avoided (count + ₹ value), expiry cleared (count + ₹ saved), overstock cleared (count + ₹ saved), AI cost (LLM token cost + cron compute time), net ROI
- `src/lib/r4-inventory/learning-service.ts` — `trackProposalOutcome(tenantId, proposalId, outcome)` + `computeR4Preferences(tenantId)` + `shouldSuppressDetector(tenantId, detectorType)` — same pattern as R5's learning service
- `src/lib/r4-inventory/forecast-accuracy-tracker.ts` — `trackForecastAccuracy(tenantId, productId)` — compares `R4StockForecast.predictedDemand` vs actual demand (from OrderEvent + StockMovement) over the forecast horizon → updates `R4InventoryPerformance.forecastErrorPct`
- `src/lib/r4-inventory/stock-optimizer.ts` — `optimizeStockLevels(tenantId, productId)` — uses `R4InventoryPerformance.forecastErrorPct` to adjust safety stock (higher error → higher safety stock → higher reorderLevel)

**Approval workflow hook:** Add R4 outcome tracking to `approveProposal` + `rejectProposal` (same pattern as R5 at lines 149-155 + 199-205 of approval-workflow.ts).

**Tests:** ~40 assertions covering ROI service, learning service, forecast accuracy tracker, stock optimizer, approval flow hooks.

### Phase 6 — Dashboard + Multilingual + Edge Cases + Copilot Tools (~1,200 LOC, ~50 tests)

**Focus:** R4's dashboard sub-tab (added to each vertical's main tab), 12-language support for proposal titles/descriptions, edge cases, copilot tool registration.

**New modules:**
- `src/components/dashboard/tabs/r4-inventory-sub-tab.tsx` (~480 LOC, mirroring r5-marketing-sub-tab.tsx) — 6 sub-tabs: Overview, Proposals, Purchase Orders, Stock Snapshot, Demand Forecast, ROI
- Modify each vertical's main tab (kirana-tab, restaurant-tab, medical-tab, electronics-tab, salon-tab, msme-tab, auto-tab) to include the "AI Inventory" sub-tab
- 16 API routes (see §8.4) — `/api/v1/r4/proposals`, `/api/v1/r4/proposals/[id]/approve`, `/api/v1/r4/proposals/[id]/reject`, `/api/v1/r4/pos`, `/api/v1/r4/pos/[id]`, `/api/v1/r4/pos/[id]/send`, `/api/v1/r4/grns`, `/api/v1/r4/grns/[id]`, `/api/v1/r4/suppliers`, `/api/v1/r4/forecast`, `/api/v1/r4/roi`, `/api/v1/r4/dashboard/overview`, `/api/v1/r4/dashboard/proposals`, `/api/v1/r4/dashboard/stock`, `/api/v1/r4/dashboard/forecast`, `/api/v1/r4/preferences` (GET + PATCH = 17 routes total)
- Multilingual: uses `multilingual.ts` from R7 Phase 6 for proposal title/description language (12 languages + Hinglish)
- 10+ copilot tools registered (see §6.4)
- Edge cases (10 scenarios):
  1. No stock data (empty InventoryItem) → skip detection + log "No inventory items found"
  2. No supplier linked (SalonProduct free-text supplier) → propose a "manual reorder" with the supplier name in the description; owner resolves
  3. Supplier credit period exceeded → warn in proposal description
  4. Festival falls within supplier lead time → escalate to "expedited reorder" (priority: urgent) + suggest alternative supplier with shorter lead time
  5. MedDrug DPCO ceiling price → skip reorder if cost > ceiling price (negative margin)
  6. MedDrug cold-chain (scheduleC) → flag in PO for special shipping instructions
  7. RestInventory branch-level mismatch → only reorder for the branch with low stock (not all branches)
  8. MsmeProduct with no inventoryItemId (service product) → skip inventory detection
  9. Owner rejects 5+ proposals of the same type → suppress that detector for 30 days (learning service)
  10. Active PO already exists for the same product + supplier within the lead time → skip new proposal (dedup)

**Tests:** ~50 assertions covering dashboard sub-tab component, all 16+ API routes, dashboard tab registration in each vertical's main tab, multilingual proposal titles, edge cases.

### Phase total

| Phase | LOC | Tests | Focus |
|---|---|---|---|
| 1A | ~1,400 | ~55 | Stock intelligence + 6 detectors + proposal generator + daily tick + bug fixes |
| 1B | ~1,100 | ~45 | Reorder generation + supplier selection + PO/GRN per-vertical dispatch |
| 2 | ~1,200 | ~50 | Demand forecast + reorder point optimization + event bus subscriptions |
| 3 | ~1,000 | ~40 | Multi-vertical extensions + 4 more detectors + cross-agent coordination |
| 4 | ~900 | ~35 | Slow-stock + expiry clearance + R5 delegation + festival prebuy + 15-min cron |
| 5 | ~1,000 | ~40 | ROI + learning + forecast accuracy + stock optimization |
| 6 | ~1,200 | ~50 | Dashboard + multilingual + edge cases + copilot tools |
| **Total** | **~7,800** | **~315** | |

This matches R5's actual implementation size (~7,800 LOC after the deep-validation fixes).

---

## 13. Key Design Decisions To Make

### 13.1 Should R4 reuse AiActionProposal for reorders, or have its own ReorderProposal model?

**Recommendation: Reuse `AiActionProposal`.** It already has all the fields R4 needs (`estimatedCostPaise`, `estimatedValuePaise`, `estimatedReach`, `executionResultJson`, `proactiveActionType`, `reasoningTrace`). R4 sets `roleId: "R4"` + `proposalType: "reorder"|"po"|"grn"|"slow_stock_discount"|"expiry_clearance"|"festival_prebuy"|"demand_spike_reorder"|"overstock_clearance"`. The `actionData` JSON carries R4-specific payload. This matches R5's pattern exactly — R5 doesn't have a `R5BroadcastProposal` model, it just uses `AiActionProposal`.

R4 will need 2 NEW models:
- `R4InventoryPreferences` (learning — 1 row per tenant)
- `R4StockForecast` (per-product forecast persistence)
- `R4InventoryPerformance` (per-proposal + per-PO performance — for closed-loop learning)

### 13.2 Should R4 reuse approval-workflow.ts, or have its own?

**Recommendation: Reuse `approval-workflow.ts`.** Modify `routeExecution` (line 384) to dispatch R4 proposals (same pattern R5 uses at lines 388-402). Hook R4's `trackProposalOutcome` into `approveProposal` (line 149-155) + `rejectProposal` (line 199-205). Don't fork the approval workflow — R7's "show me proposals" WhatsApp command + the existing dashboard `approvals-tab.tsx` already use this workflow.

### 13.3 Should R4 emit events (e.g., `po.created` → R6, `stock.received` → R7)?

**Recommendation: Yes — emit the existing topics (don't add new topics).**
- After R4 creates a PO → emit `po.drafted` (R6 already subscribes — placeholder for now, will be wired in R6's future PRD)
- After R4 creates any proposal → emit `review.draft_ready` (R7 already subscribes at line 267-302 of `ai-employee-event-bus.ts` — writes a `pending_in_briefing` AiActionLog row that R7's briefing-generator reads)
- After R4 creates a GRN → emit `review.draft_ready` with `proposalType: "grn"` (R7 includes "Stock received: <productName>" in the briefing)
- After R4 detects slow-moving stock → optionally emit `slow_stock.discount_requested` — but this isn't in the EventTopic union. R4 can either (a) add it to the union (small change), OR (b) just create a proposal on R5's behalf (with `roleId: "R5"` + `proposalType: "broadcast"`). Option (b) is cleaner — keeps the EventTopic union stable.

### 13.4 Should R4 do demand forecasting via simple moving average, or use the LLM?

**Recommendation: Simple moving average + festival/weather multipliers — NO LLM.** Demand forecasting is a math problem, not a language problem. The LLM is expensive + slow. R4 should use:
1. Historical sales velocity (avg units/day from last 90 days of OrderEvent items)
2. Day-of-week + week-of-year seasonality (compute per-weekday average)
3. Festival multipliers (from `kirana-festivals.ts` — 3x for Diwali dry fruits, 2x for Holi gulal, etc.)
4. Weather multipliers (from `kirana-festivals.ts:WEATHER_DEMAND_MATRIX` — 1.5x for cold drinks during heatwave, etc.)
5. Supplier lead time (from `Supplier.creditPeriod` or manual override in `R4InventoryPreferences.preferredLeadTimeDays`)
6. Safety stock = `Z × σ × √lead_time` where Z=1.65 (95% service level) + σ = std-dev of daily demand

Output: `reorderQty = max(baseline_velocity × lead_time + safety_stock - current_stock, 0)`.

The LLM is used only for generating human-readable proposal titles + descriptions (just like R5 does for broadcast content).

### 13.5 How should R4 handle multi-vertical inventory (one unified interface, or per-vertical dispatchers)?

**Recommendation: Per-vertical dispatchers + a unified internal interface.** The pattern:
- R4's internal interface (used by all detectors + the context builder): `getStockLevels(tenantId, businessType): Promise<StockFact[]>` returns a normalized `StockFact` (with `productId`, `productName`, `quantity`, `reorderLevel`, `expiryDate`, `productType`, `lastSoldAt`).
- R4's per-vertical dispatchers (in a new `src/lib/r4-inventory/vertical-dispatchers.ts`) handle the actual table queries:
  - retail → `db.inventoryItem.findMany(...)`
  - restaurant → `db.restInventory.findMany(...)`
  - salon → `db.salonProduct.findMany(...)`
  - medical_store → `db.medDrug.findMany(...)` (+ JOIN with `MedBatch` for batch-level expiry)
  - electronics → `db.elecProduct.findMany(...)`
  - msme → `db.msmeProduct.findMany(...)` + JOIN with `inventoryItem`
  - auto_service → `db.autoSparePart.findMany(...)`
  - services → `db.inventoryItem.findMany(...)` (if any)
- R4's executors (po-creator, grn-creator) dispatch per-vertical:
  - retail/electronics/msme → reuse `kirana-purchase-orders.ts` (general Supplier + PurchaseOrder + GoodsReceivedNote)
  - restaurant → create `RestPurchaseOrder` + `RestGoodsReceiptNote`
  - medical_store → create `MedPurchaseOrder` + `MedGoodsReceivedNote` + `MedBatch` rows
  - salon → no PO model exists; create a "manual reorder proposal" (just creates an AiActionProposal with the supplier name in the description — the owner handles the actual PO externally)

This avoids creating a single "unified inventory table" (which would be a massive schema migration) while letting R4's intelligence + proposal generation code be vertical-agnostic.

### 13.6 Should R4 bypass the Copilot loop entirely (like R5)?

**Recommendation: Yes — bypass the Copilot loop.** R4 should have its own dedicated cron (`r4-daily-tick`, `r4-stock-check`, `r4-forecast-sync`) that calls lib functions directly. The Copilot loop is for the interactive conversation case (R1 Receptionist uses it). R4 is proposal-driven (not conversation-driven) — same as R5. R4 should still REGISTER its tools in the copilot tool-handlers (for R7 to call when the owner asks "what do I need to reorder?" via WhatsApp), but R4's main execution path bypasses the loop.

### 13.7 Should R4 register dashboard sub-tabs in each vertical tab, or add a single top-level "AI Inventory" tab?

**Recommendation: Add sub-tabs to each vertical's main tab** (kirana-tab, restaurant-tab, medical-tab, electronics-tab, salon-tab, msme-tab, auto-tab). This matches R5's pattern (R5 added the "AI Marketing" sub-tab to the existing marketing-tab). Adding a separate top-level "AI Inventory" tab would clutter the nav + force the owner to switch tabs to see R4's work. The sub-tab pattern keeps R4's inventory work inline with the vertical's existing inventory UI.

### 13.8 Should R4 use the existing `vertical-dispatchers.ts` (after fixing the bugs) or create its own `r4-inventory/vertical-dispatchers.ts`?

**Recommendation: Create a new `r4-inventory/vertical-dispatchers.ts`.** Reasons:
1. The existing `vertical-dispatchers.ts:getStockLevels` returns a simplified `StockLevel` (id, name, quantity, reorderLevel, isLow, productType) — R4 needs more fields (expiryDate, lastSoldAt, batchNumber for MedDrug, parLevel for RestInventory, etc.).
2. R4 needs additional dispatchers that don't exist: `getExpiringItems`, `getSlowMovingItems`, `getOverstockItems`, `getSuppliers`, `createPurchaseOrder`, `createGoodsReceivedNote`. These are inventory-specific and don't belong in the general `vertical-dispatchers.ts`.
3. R4 can also fix the existing bugs in its own dispatchers (without touching the existing file — which would risk breaking R5/R7's existing usage).

The existing `vertical-dispatchers.ts:getStockLevels` bugs should STILL be fixed (in the existing file) for R5/R7's benefit, but R4 uses its own dispatchers.

### 13.9 Should R4 integrate with the khata system for credit-aware reorders?

**Recommendation: Out of scope for the initial 6 phases.** The khata system (Customer.khaataBalance) tracks customer credit, not supplier credit. R4 doesn't need to know about customer khaata for reordering. Supplier credit is tracked on `Supplier.outstandingBalance` + `Supplier.creditPeriod` — R4 should READ these to inform reorder timing (don't reorder if supplier outstanding balance > X% of credit limit), but R4 should NOT WRITE to supplier accounting (that's R6's job). Mention as a future enhancement in PRD §12 (edge cases): "R4 should consult Supplier.outstandingBalance before proposing a reorder; if the supplier is overdue, suggest an alternative supplier".

### 13.10 Should R4 generate the WhatsApp broadcast content for slow-stock discounts, or delegate to R5?

**Recommendation: Delegate to R5.** R4 creates the inventory-side proposal (`slow_stock_discount` AiActionProposal with `roleId: "R4"`, `proposalType: "slow_stock_discount"`, actionData includes discount %, target audience criteria, product info). On approval, R4 calls R5's `generateBroadcastContent` (from `r5-marketer/broadcast-generator.ts`) to create the actual broadcast content + creates a `broadcast` AiActionProposal with `roleId: "R5"` on R5's behalf. R5's normal approval flow then takes over. This avoids duplicating R5's broadcast-generation logic in R4. R5 should expose a helper `generateBroadcastForR4(tenantId, r4Proposal)` that takes R4's clearance data + returns broadcast content.

Alternatively, R4 could just emit a `slow_stock_discount.requested` event (if we add it to the EventTopic union) + R5 subscribes + creates the broadcast proposal. But the "R4 creates an R5 proposal directly" approach is simpler + doesn't require adding a new event topic.

---

**END OF R4 PRD RESEARCH REPORT — Use this as the sole source of truth for the R4 PRD + 6 phase prompts.**
