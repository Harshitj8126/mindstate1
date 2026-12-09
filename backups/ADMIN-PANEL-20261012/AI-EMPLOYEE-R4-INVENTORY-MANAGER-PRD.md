# AI Employee R4 — Inventory Manager / Stock & Reorder Manager
## Product Requirements Document (PRD)

**Version:** 1.0
**Date:** 2026-10-28
**Author:** MindStack AI / TRIPLE A
**Status:** Draft — Ready for Implementation
**Monthly Subscription:** ₹999/month

---

## 1. Executive Summary

R4 Inventory Manager is the **AI Inventory & Reorder Manager** — the 4th fully state-of-the-art AI Employee in the MindStack AI platform (after R1 Receptionist, R7 Personal Assistant, and R5 Marketer). R4 is a **proactive, proposal-driven** AI Employee that monitors stock levels across all inventory verticals (kirana, restaurant, salon, pharmacy, electronics, MSME, auto, services), detects stock-outs / low stock / expiry / overstock / slow-moving / fast-mover-spike / festival-prebuy opportunities, generates reorder proposals with optimal reorder quantity + supplier selection, creates purchase orders, tracks goods receipt notes, forecasts demand, and learns from approval patterns to optimize reorder points over time — all without the owner lifting a finger.

Unlike R1 (customer-facing conversation) and R7 (owner-facing conversation), R4 is **proposal-driven** (like R5): it runs on a daily schedule + every-15-min stock check + hourly forecast sync, analyzes inventory data per vertical, generates `AiActionProposal` rows (proposalType: `reorder` / `po` / `grn` / `slow_stock_discount` / `expiry_clearance` / `festival_prebuy` / `demand_spike_reorder` / `overstock_clearance`), and surfaces them in the owner's Pending Proposals panel for review + approval. On approval, R4 executes — creating a PurchaseOrder (per-vertical dispatch), sending it to the supplier, recording the GoodsReceivedNote (GRN), and adjusting stock on the per-vertical inventory model.

R4 is the **operational backbone** of the AI Employee team for inventory. It turns inventory data (stock levels, sales velocity, expiry dates, supplier lead times, festival calendars) into reorder actions that prevent stock-outs (lost sales + customer churn) + reduce overstock (stuck capital + expiry write-offs).

---

## 2. Product Vision

**For** Indian small business owners (kirana, restaurant, salon, electronics, pharmacy, MSME, auto service, services) **who** struggle to balance "never out of stock" against "don't over-order + tie up capital", **R4 Inventory Manager** is an AI Inventory Manager that proactively detects stock-outs / low stock / expiry / slow-moving / festival prebuy opportunities, generates reorder proposals with optimal quantity + supplier selection + demand forecast, and tracks PO + GRN performance — all for ₹999/month.

**Unlike** traditional inventory software that requires the owner to manually set reorder points + manually create POs, **R4** generates proposals automatically based on live stock + sales velocity + festival calendar + supplier lead time — the owner just reviews and approves.

**Unlike** generic AI inventory assistants, **R4** is deeply integrated with the MindStack platform — it has access to the per-vertical inventory models (InventoryItem, RestInventory, SalonProduct, MedDrug, ElecProduct, MsmeProduct), the supplier + PO + GRN infrastructure, the festival calendar (kirana-festivals.ts), the cross-agent event bus (receives `stock.critical` + `stock.low` from R7, sends `po.drafted` to R6, sends `review.draft_ready` to R7, delegates slow-stock discounts to R5), and the shared business context (StockFact, demand forecast).

---

## 3. Core Capabilities (8 Capabilities)

### 3.1 Proactive Stock Opportunity Detection (P0)

R4 proactively detects 10 types of inventory opportunities:

| Opportunity | Detection trigger | Action |
|---|---|---|
| **Low stock** | `quantity <= lowStockThreshold` (per-vertical field name) | Standard reorder proposal |
| **Stock-out imminent** | Predicted days-to-out < supplier lead time | Urgent reorder proposal (priority: high) |
| **Expiry alert** | `expiryDate ≤ 30 days` (retail, restaurant, salon, pharmacy, MSME-perishable) | Expiry clearance discount proposal (delegate broadcast to R5) |
| **Overstock** | `quantity > reorderLevel × 3` AND no sale in 30 days | Clearance discount OR return-to-supplier proposal |
| **Slow-moving** | `lastSoldAt > 60 days` OR no sale in 60 days | Clearance discount (delegate broadcast to R5) |
| **Fast-mover spike** | Last 7 days sales velocity > 2× last 90 days average | Increase reorder qty + reorder sooner |
| **Festival prebuy** | Festival within 14 days (from `kirana-festivals.ts`) + product matches festival demand signals | Bulk prebuy PO grouped by supplier |
| **Recall alert** | `ElecProduct.recallAlert = true` | Quarantine + return-to-supplier proposal |
| **BIS cert expiry** | `ElecProduct.bisCertExpiry < 30 days` | Compliance alert (delegate to R7) |
| **Reorder point breach** | `quantity <= reorderPoint` (distinct from `lowStockThreshold` for MedDrug) | Standard reorder proposal |

### 3.2 Reorder Proposal Generation + Supplier Selection (P0)

R4 generates `AiActionProposal` rows with full reorder context:

- **Suggested reorder quantity**: `max(baseline_velocity × lead_time + safety_stock - current_stock, 0)` where:
  - `baseline_velocity` = avg units/day from last 90 days of OrderEvent items
  - `lead_time` = `Supplier.creditPeriod` (or `R4InventoryPreferences.preferredLeadTimeDays`)
  - `safety_stock` = `1.65 × σ × √lead_time` (95% service level, σ = std-dev of daily demand)
- **Supplier selection**: per-vertical dispatch — retail/electronics/MSME use `InventoryItem.supplierId` (FK to `Supplier`); restaurant uses `RestInventory.vendorId` (FK to `RestVendor`); pharmacy uses `MedBatch.supplierId` (most recent batch's supplier → `MedSupplier`); salon has only free-text supplier → fallback to "manual reorder" with supplier name in the description.
- **Estimated cost**: `suggestedQty × Supplier.unitCost` (or `InventoryItem.costPrice` if available).
- **Estimated value**: `predicted_demand_during_lead_time × unitPrice × stockout_probability` — the value of avoiding the stock-out.

### 3.3 Purchase Order + GRN Execution (P0)

On approval, R4 dispatches to the per-vertical PO/GRN service:

| Vertical | PO model | GRN model | Stock adjust on GRN |
|---|---|---|---|
| retail (kirana) | `PurchaseOrder` | `GoodsReceivedNote` | `InventoryItem.quantityInStock += receivedQty` + `StockMovement` log |
| restaurant | `RestPurchaseOrder` | `RestGoodsReceiptNote` | `RestInventory.currentStock += receivedQty` (per branch) |
| salon | (none — manual reorder) | (none) | (owner adjusts stock manually via `SalonStockMovement`) |
| medical_store | `MedPurchaseOrder` + `MedPurchaseOrderItem[]` | `MedGoodsReceivedNote` + `MedGoodsReceivedNoteItem[]` | `MedDrug.stockQuantity += acceptedQty` + create `MedBatch` rows (batch + expiry) |
| electronics | `PurchaseOrder` (reuses general) | `GoodsReceivedNote` (reuses general) | `ElecProduct.stockQuantity += receivedQty` |
| msme | `PurchaseOrder` (reuses general, linked via `MsmeProduct.inventoryItemId`) | `GoodsReceivedNote` (reuses general) | `InventoryItem.quantityInStock += receivedQty` (linked through MsmeProduct) |
| auto_service | (TBD — Phase 4 enhancement) | (TBD) | (TBD) |

R4 reuses `kirana-purchase-orders.ts:createPurchaseOrder` + `createGoodsReceivedNote` for the general (retail/electronics/msme) flow. For restaurant + pharmacy, R4 creates the per-vertical PO/GRN directly.

### 3.4 Demand Forecasting + Reorder Point Optimization (P0)

R4 replaces the `kirana-demand-forecast.ts` stub with a real demand forecaster:

- **Historical sales velocity**: avg units/day from last 90 days of `OrderEvent.items` (parsed JSON).
- **Day-of-week seasonality**: per-weekday average (Mon/Tue/Wed/Thu/Fri/Sat/Sun).
- **Festival multipliers**: from `kirana-festivals.ts` — 3× for Diwali dry fruits, 2× for Holi gulal, etc. Applied to products whose `category` matches the festival's `demandSignals`.
- **Weather multipliers**: from `kirana-festivals.ts:WEATHER_DEMAND_MATRIX` — 1.5× for cold drinks during heatwave, 0.8× for ice cream during monsoon, etc.
- **Supplier lead time**: from `Supplier.creditPeriod` or `R4InventoryPreferences.preferredLeadTimeDays`.
- **Forecast horizon**: 7 / 14 / 30 days (persisted in `R4StockForecast` rows for the dashboard).
- **Reorder point optimization**: after each PO is received, R4 compares the actual demand (during the PO lead time + 7 days) against the forecast → computes `forecastErrorPct` → adjusts the safety stock formula (higher error → higher safety stock → higher `reorderLevel`).

### 3.5 Multi-Vertical-Specific Logic (P0)

Each vertical has unique inventory quirks R4 must handle:

| Vertical | Quirk | R4 behavior |
|---|---|---|
| retail (kirana) | Festival-driven bulk orders 2-3 weeks ahead; khaata credit customers | R4 generates festival prebuy POs; reads supplier credit period |
| restaurant | Daily perishable (1-3 day shelf life); branch-level inventory; aggregator-driven demand spikes (Zomato/Swiggy) | R4 generates same-day emergency reorders for par-level red; checks branch-level stock; (future) integrates with aggregator order spikes |
| salon | Professional vs retail split (professional stock auto-deducted on service; retail POS-deducted); free-text supplier (no FK) | R4 tracks both stock types; falls back to "manual reorder" with supplier name in description |
| medical_store | Schedule H/H1/X drug regulations; DPCO price control; cold-chain (scheduleC); multi-batch per drug (MedBatch); FEFO (First Expiry First Out) picking | R4 generates DPCO-aware reorders (skip if cost > ceiling price); flags cold-chain items for special shipping; generates per-batch expiry clearance proposals |
| electronics | Low-volume high-value; serial tracking (IMEI); warranty registration; BIS certification; product recalls | R4 generates conservative reorders (reorderLevel × 2); auto-quarantines `recallAlert` items; flags `bisCertExpiry` for compliance |
| msme | BOM (bill of materials)-driven reorder; work-order-driven raw material demand; variant-level inventory | R4 reads the BOM (future Phase 4 — not in initial 6 phases) + generates raw material reorders when a work order is created |
| auto_service | Service-package-driven demand (e.g. "oil change" needs oil filter + oil + gasket); vehicle service due reminders | R4 generates spare-part reorders based on upcoming service packages (Phase 4 enhancement) |

### 3.6 Cross-Agent Coordination (P0)

R4 coordinates with other AI Employees via the event bus:

| Event | Direction | What happens |
|---|---|---|
| `stock.critical` | R7 → R4 | R7's `detectStockOut` (every 15 min) → R4 generates an urgent reorder proposal |
| `stock.low` | R7 → R4 | R7's `detectExpiryAlert` (daily) → R4 generates an expiry clearance proposal |
| `festival.upcoming` | R7 → R4 | R7's `detectFestivalOpportunity` (daily) → R4 generates a festival prebuy PO for festival-demand products |
| `demand.spike_predicted` | (any) → R4 | R4 generates a fast-mover reorder proposal |
| `broadcast.sent` | R5 → R4 | R5's broadcast executor (post-approval) → R4 predicts demand spike from response rate → proposes a reorder for the broadcasted products |
| `po.drafted` | R4 → R6 | R4's PO executor (post-approval) → R6 (Back-Office) checks PO compliance (GST, TDS on supplier payment) |
| `review.draft_ready` | R4 → R7 | R4 creates any proposal → R7 includes "New inventory proposal ready: <title>" in the next daily briefing |
| `review.draft_ready` (proposalType: "grn") | R4 → R7 | R4 creates a GRN → R7 includes "Stock received: <productName> <qty>" in the next briefing |

R4 registers its own subscribers via `initializeR4EventSubscriptions()` (idempotent — called from every R4 cron + every R7/R5 cron so serverless cold-starts don't lose the subscriptions).

### 3.7 ROI Tracking + Learning Service (P1)

R4 tracks the ROI of its actions:

- **Stock-outs avoided**: count of stock-out-imminent proposals approved + POs received before stock-out → ₹ value = `predicted_demand_during_lead_time × unitPrice × stockout_probability`.
- **Expiry write-offs prevented**: count of expiry clearance proposals approved + stock cleared before expiry → ₹ value = `clearedQty × unitCost`.
- **Overstock cleared**: count of overstock clearance proposals approved + stock cleared → ₹ value = `clearedQty × unitCost` (capital freed).
- **AI cost**: LLM token cost (for proposal title/description generation — minimal, Gemini Flash) + cron compute time.
- **Net ROI**: (stock-outs avoided + expiry prevented + overstock cleared) − AI cost.

R4's learning service tracks per-detector-type approval rate. Detectors with <10% approval rate over 5+ occurrences (30-day window) are auto-suppressed for 30 days (mirrors R5's learning-service pattern). The owner can manually override the suppression via the dashboard's preferences UI.

### 3.8 Inventory ROI Dashboard (P1)

R4 has a dashboard sub-tab (added to each vertical's main tab — kirana-tab, restaurant-tab, medical-tab, electronics-tab, salon-tab, msme-tab, auto-tab) with 6 sub-tabs:

1. **Overview**: 6 summary cards (Low-Stock Items, Expiring Soon, Pending POs, Overstock Items, Slow-Moving Items, Savings This Month).
2. **Proposals**: pending R4 proposals (reorder, expiry_clearance, festival_prebuy, slow_stock_discount, overstock_clearance) — approve/reject with one click.
3. **Purchase Orders**: list of POs (draft/sent/partially_received/received) per-vertical; click → detail view (line items, expected delivery, received qty, discrepancy).
4. **Stock Snapshot**: live stock table (per-vertical dispatch); sortable by stock level, days-to-out, expiry date, last sold; filter by category, supplier, low-stock-only, expiring-only.
5. **Demand Forecast**: reorder urgency list (top N products by recommended reorder qty); 7/14/30-day forecast per product; festival/weather multipliers visible.
6. **ROI**: monthly inventory ROI (₹ saved by avoiding stockouts + ₹ saved by clearing near-expiry vs AI cost + manual effort saved); 6-month trend.

---

## 4. Architecture

### 4.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                       R4 Inventory Manager Architecture               │
│                                                                       │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐                    │
│  │  Daily Tick  │  │ Stock Check │  │  Forecast   │                    │
│  │  (10 AM IST) │  │ (every 15m) │  │  Sync (1h)  │                    │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘                    │
│         v                 v                 v                           │
│  ┌─────────────────────────────────────────────────────┐              │
│  │              R4 Inventory Intelligence Engine            │              │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │              │
│  │  │  Context      │  │ Opportunity  │  │  Proposal    │  │              │
│  │  │  Builder      │──>│  Detector    │──>│  Generator   │  │              │
│  │  │  (per-vertical│  │  (10 types)  │  │  (AiAction   │  │              │
│  │  │  dispatch)    │  │              │  │  Proposal)   │  │              │
│  │  └──────────────┘  └──────────────┘  └──────┬───────┘  │              │
│  └─────────────────────────────────────────────┼─────────┘              │
│                                                 │                        │
│                                                 v                        │
│  ┌─────────────────────────────────────────────────────┐              │
│  │              Pending Proposals Panel                    │              │
│  │  (owner reviews + approves via dashboard or R7)        │              │
│  └──────────────────────┬──────────────────────────────┘              │
│                         │ approve                                       │
│                         v                                                │
│  ┌─────────────────────────────────────────────────────┐              │
│  │              R4 Execution Engine (per-vertical)        │              │
│  │  ┌────────────┐  ┌────────────┐  ┌────────────┐         │              │
│  │  │  PO Creator │  │  GRN       │  │  Slow-Stock │         │              │
│  │  │  (per-vert) │  │  Creator   │  │  Delegator  │         │              │
│  │  │             │  │  (per-vert)│  │  (→ R5)     │         │              │
│  │  └────────────┘  └────────────┘  └────────────┘         │              │
│  └─────────────────────────────────────────────────────┘              │
│                                                                       │
│  ┌─────────────────────────────────────────────────────┐              │
│  │              R4 Performance + Learning                    │              │
│  │  (forecast accuracy, ROI, learning preferences)        │              │
│  └─────────────────────────────────────────────────────┘              │
└─────────────────────────────────────────────────────────────────────┘
```

### 4.2 How R4 accesses the business workspace

R4 accesses the business workspace through 4 channels (mirrors R5's pattern):

1. **Per-Vertical Inventory Dispatchers** (`src/lib/r4-inventory/vertical-dispatchers.ts`):
   - `getStockLevels(tenantId, businessType): Promise<StockFact[]>` — normalized stock fact per vertical.
   - `getExpiringItems(tenantId, businessType, days): Promise<ExpiryFact[]>` — items expiring within N days.
   - `getSlowMovingItems(tenantId, businessType, days): Promise<SlowMovingFact[]>` — no-sale-in-N-days items.
   - `getOverstockItems(tenantId, businessType): Promise<OverstockFact[]>` — stock > 3× reorderLevel.
   - `getSuppliers(tenantId, businessType): Promise<SupplierFact[]>` — per-vertical supplier list.
   - `createPurchaseOrderMulti(tenantId, businessType, items, supplierId)` — per-vertical PO creation.
   - `createGoodsReceivedNoteMulti(tenantId, businessType, poId, receivedItems)` — per-vertical GRN creation.

2. **Shared Context** (`ai-employee-shared-context.ts`):
   - `sharedContext.getStockLevels(tenantId)` — currently incomplete (only queries InventoryItem); R4 uses its own dispatchers instead.
   - `sharedContext.recordFact(tenantId, "r4:reorder_suggested", data, "R4")` — publish inventory facts to other AI Employees.

3. **Festival Calendar** (`kirana-festivals.ts`):
   - `FESTIVALS` array — 14 Indian festivals with `demandSignals`, `multiplier`, `date`.
   - `WEATHER_DEMAND_MATRIX` — seasonal multipliers.

4. **Direct DB Access** (via Prisma):
   - `db.inventoryItem`, `db.restInventory`, `db.salonProduct`, `db.medDrug`, `db.elecProduct`, `db.msmeProduct` — per-vertical inventory.
   - `db.supplier`, `db.restVendor`, `db.medSupplier` — per-vertical suppliers.
   - `db.purchaseOrder`, `db.restPurchaseOrder`, `db.medPurchaseOrder` — per-vertical POs.
   - `db.goodsReceivedNote`, `db.restGoodsReceiptNote`, `db.medGoodsReceivedNote` — per-vertical GRNs.
   - `db.stockMovement`, `db.salonStockMovement` — stock ledgers.
   - `db.aiActionProposal`, `db.aiActionLog`, `db.aiEmployeeRoleConfig` — proposal + log + config.
   - `db.orderEvent` — sales data (for demand forecasting).
   - `db.r4InventoryPreferences`, `db.r4StockForecast`, `db.r4InventoryPerformance` — R4-specific models.

### 4.3 How R4 generates output

R4's output model is **proposal-driven** (same as R5):

1. **Detection**: R4's intelligence engine detects an inventory opportunity (low stock, expiry, festival prebuy, etc.).
2. **Proposal generation**: R4 creates an `AiActionProposal` row with:
   - `proposalType`: "reorder" | "po" | "grn" | "slow_stock_discount" | "expiry_clearance" | "festival_prebuy" | "demand_spike_reorder" | "overstock_clearance"
   - `title`: human-readable summary (e.g. "Reorder: Basmati Rice — 50 kg from Sharma Wholesalers")
   - `description`: detailed description with the business rationale (forecast, lead time, stockout probability)
   - `actionData`: JSON with `{ source: "r4_inventory", opportunityType, productId, productName, productType, currentStock, suggestedQty, supplierId, supplierName, estimatedCost, estimatedValue, festivalName?, daysToFestival? }`
   - `autonomyTier: 2` (approval_gated — all inventory actions cost money + require owner approval)
   - `priority: "high" | "medium" | "low"` (stock_out_imminent = high, festival_prebuy = medium, slow_moving = low)
   - `roleId: "R4"`
3. **Owner review**: The owner sees the proposal in:
   - The dashboard's Pending Proposals panel (the existing `approvals-tab.tsx`).
   - R7's "show me proposals" WhatsApp command (R7's `handleProposalReview` handler).
   - R7's daily briefing (which includes pending proposals).
4. **Owner approval**: The owner approves via:
   - The dashboard (click "Approve").
   - R7's WhatsApp command ("approve the Basmati reorder").
   - The API route `POST /api/v1/r4/proposals/[id]/approve` (which calls `approveProposal` from `approval-workflow.ts`).
5. **Execution**: On approval, R4's execution engine (dispatched from `approval-workflow.ts:routeExecution` when `actionData.source === "r4_inventory"`):
   - For `reorder`/`po`: calls `createPurchaseOrderMulti` (per-vertical dispatch) → creates the PO → emits `po.drafted` (R6 compliance) + `review.draft_ready` (R7 briefing).
   - For `grn`: calls `createGoodsReceivedNoteMulti` (per-vertical dispatch) → creates the GRN + adjusts stock + logs StockMovement → emits `review.draft_ready` (R7 briefing "Stock received").
   - For `slow_stock_discount`/`expiry_clearance`: calls R5's `generateBroadcastContent` (delegation) → creates a `broadcast` AiActionProposal on R5's behalf → R5's normal approval flow takes over.
   - For `festival_prebuy`: calls `createPurchaseOrderMulti` with the bulk prebuy items grouped by supplier.
6. **Performance tracking**: After execution, R4 tracks PO delivery status, GRN received qty vs ordered qty, stock level before/after, actual lead time vs expected lead time, and forecast accuracy (predicted vs actual demand).
7. **Learning**: R4's learning service tracks which proposal types the owner approves vs rejects + adjusts future proposal generation (suppression of low-approval detectors, supplier preference learning, reorder qty calibration).

### 4.4 Technical Stack

| Layer | Technology | Usage |
|---|---|---|
| **Language** | TypeScript 5 | Strict typing throughout |
| **Framework** | Next.js 16 (App Router) | API routes + dashboard components |
| **Database** | Prisma ORM (SQLite) | All data persistence |
| **AI/LLM** | z-ai-web-dev-sdk (Gemini Flash) | Proposal title + description generation (NOT for forecasting — that's pure math) |
| **WhatsApp** | WhatsApp Cloud API | (Reuses R7's `sendMessage` for owner notifications — R4 doesn't send WhatsApp directly) |
| **Event Bus** | Node EventEmitter (`ai-employee-event-bus.ts`) | Cross-agent coordination (R7 → R4, R4 → R6, R4 → R7, R5 → R4) |
| **Cron** | Next.js API routes + external scheduler | Daily tick + every-15-min check + hourly forecast sync |
| **Dashboard** | React + shadcn/ui + Tailwind CSS 4 | Inventory dashboard sub-tab (added to each vertical's main tab) |
| **Demand Forecast** | Simple moving average + festival/weather multipliers (NO LLM) | 7/14/30-day demand forecast per product |
| **Supplier + PO + GRN** | Existing per-vertical services (kirana-purchase-orders.ts, etc.) | R4 reuses these directly (per-vertical dispatch) |
| **Festival Calendar** | `kirana-festivals.ts` (180 LOC) | 14 Indian festivals with demand signals + multipliers |
| **Stock Ledger** | `StockMovement` + `SalonStockMovement` | Audit trail for all stock changes |
| **Approval Workflow** | `approval-workflow.ts` (existing, reused) | R4 hooks into `routeExecution` + `trackProposalOutcome` (same as R5) |

---

## 5. Integration Points

### 5.1 Integration with R7 (Personal Assistant)

| Interaction | Direction | Mechanism |
|---|---|---|
| Stock-out detected | R7 → R4 | R7's `detectStockOut` (every 15 min) emits `stock.critical` → R4's `handleStockCritical` generates a `reorder` proposal |
| Expiry alert | R7 → R4 | R7's `detectExpiryAlert` (daily) emits `stock.low` → R4's `handleStockLow` generates an `expiry_clearance` proposal |
| Festival opportunity | R7 → R4 | R7's `detectFestivalOpportunity` (daily) emits `festival.upcoming` (via `campaign.proposed` topic) → R4's `handleFestivalPrebuy` generates a `festival_prebuy` PO |
| Owner approves proposal via R7 | R7 → R4 | R7's `handleApproveProposalCommand` calls `approveProposal` (from `approval-workflow.ts`) → R4 executes |
| Owner reviews proposals | R7 → R4 | R7's `handleProposalReview` lists R4's pending proposals (along with R5's) |
| R4 notifies R7 of new proposal | R4 → R7 | R4 creates proposal → R4 publishes `review.draft_ready` → R7 includes in the next daily briefing |
| R4 notifies R7 of stock received | R4 → R7 | R4 creates GRN → R4 publishes `review.draft_ready` with `proposalType: "grn"` → R7 includes "Stock received" in the briefing |

### 5.2 Integration with R5 (Marketer)

| Interaction | Direction | Mechanism |
|---|---|---|
| Slow-moving stock | R4 → R5 | R4's `detectSlowMoving` detector → R4 creates a `slow_stock_discount` AiActionProposal → on approval, R4 calls R5's `generateBroadcastContent` + creates a `broadcast` AiActionProposal with `roleId: "R5"` (R4 delegates the marketing to R5) |
| Expiry clearance | R4 → R5 | Same pattern as slow-moving but with steeper discount + urgency |
| Broadcast drives demand | R5 → R4 | R5's broadcast executor (post-approval) emits `broadcast.sent` → R4's `handleBroadcastSent` predicts demand spike from response rate → R4 proposes a reorder for the broadcasted products |

### 5.3 Integration with R6 (Back-Office — future)

| Interaction | Direction | Mechanism |
|---|---|---|
| PO compliance check | R4 → R6 | R4 creates a PO → R4 emits `po.drafted` → R6 (when built) will check PO compliance (GST, TDS on supplier payment, e-invoice generation) |
| Stock valuation report | R4 → R6 | R4 shares inventory valuation data → R6 includes in the monthly financial report |

### 5.4 Integration with R1 (Receptionist)

| Interaction | Direction | Mechanism |
|---|---|---|
| Customer asks about product availability | R1 → R4 | R1 detects a product-availability query → R1 calls R4's `inventory.list_low_stock` copilot tool (Phase 6) → R1 responds with live stock info |
| Customer places an order for a low-stock item | R1 → R4 | R1's order handler → R4 detects the stock decrement → R4 generates an urgent reorder proposal (if not already proposed) |

### 5.5 Integration with the Copilot

R4 registers 10+ copilot tools (Phase 6) for cross-role use:
- `inventory.list_low_stock` — used by R7 when the owner asks "what do I need to reorder?"
- `inventory.list_expiring` — used by R7 when the owner asks "what's expiring soon?"
- `reorder.create_proposal` — used by R7 when the owner says "propose a reorder for Basmati Rice"
- `purchase_order.create` / `send` — used by R7 for ad-hoc PO creation
- `grn.create` — used by R7 when the owner says "I just received the Basmati Rice PO"
- `supplier.list` / `create` — used by R7 when the owner asks "who are my suppliers?"
- `forecast.demand` — used by R7 when the owner asks "what's the forecast for cold drinks next week?"
- `stock.adjust` — used by R7 when the owner says "I just counted 5 kg of Basmati, update the stock"

R4 does NOT run through the Copilot loop itself (it has its own dedicated cron — same as R5).

### 5.6 Integration with the Dashboard

R4's proposals surface in:
- The existing **Pending Proposals** panel (`approvals-tab.tsx`) — shows R4's pending `AiActionProposal` rows (alongside R5's + R7's).
- The new **AI Inventory** sub-tab (added to each vertical's main tab — kirana-tab, restaurant-tab, medical-tab, electronics-tab, salon-tab, msme-tab, auto-tab) — shows R4's POs, GRNs, stock snapshot, demand forecast, and ROI.
- The **R7 Assistant** dashboard tab — R7's "show me proposals" handler lists R4's proposals.

---

## 6. Data Models

### 6.1 Existing Models (reused)

| Model | Purpose |
|---|---|
| `InventoryItem` | Kirana/retail/coaching/travel/agency inventory (links to MsmeProduct) |
| `RestInventory` | Restaurant inventory (per-branch) |
| `SalonProduct` | Salon inventory (professional + retail) |
| `MedDrug` + `MedBatch` | Pharmacy inventory + multi-batch per drug |
| `ElecProduct` + `ElecSerial` | Electronics inventory + serial tracking |
| `MsmeProduct` + `MsmeProductVariant` | MSME inventory (links to InventoryItem) |
| `Supplier` / `RestVendor` / `MedSupplier` | Per-vertical suppliers |
| `PurchaseOrder` / `RestPurchaseOrder` / `MedPurchaseOrder` | Per-vertical POs |
| `GoodsReceivedNote` / `RestGoodsReceiptNote` / `MedGoodsReceivedNote` | Per-vertical GRNs |
| `StockMovement` / `SalonStockMovement` | Stock ledgers |
| `OrderEvent` | Sales data (for demand forecasting) |
| `AiActionProposal` | R4's reorder/PO/GRN/discount proposals (roleId: "R4") |
| `AiActionLog` | R4's action history (for learning + ROI) |
| `AiEmployeeRoleConfig` | R4's role config (roleId: "R4", monthlyFee: 999) |

### 6.2 New Models

```prisma
// ─── R4 Phase 1A — Inventory Preferences (learning from owner behavior) ────
model R4InventoryPreferences {
  id                    String   @id @default(cuid())
  tenantId              String   @unique
  // Learning-derived preferences
  approvedReorderTypes  String? // JSON: { "low_stock": 0.8, "expiry_clearance": 0.3, "festival_prebuy": 0.6 }
  preferredSupplierIds  String? // JSON: { "<productId>": "<supplierId>" } — owner's preferred supplier per product
  preferredLeadTimeDays Int?    // typical supplier lead time (override Supplier.creditPeriod)
  preferredReorderBuffer Float? // % above reorderLevel to actually reorder (1.2 = reorder at 20% above reorderLevel)
  ignoredDetectors      String? // JSON: ["slow_moving", "overstock"] — detectors the owner ignores
  preferredReorderDay    String? // "monday" — preferred day to send POs
  lastReorderAt         DateTime?
  lastGrnAt             DateTime?
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt
  tenant                Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

// ─── R4 Phase 2 — Demand Forecast persistence (per product per horizon) ──
model R4StockForecast {
  id                  String   @id @default(cuid())
  tenantId            String
  productId           String                     // polymorphic — paired with productType
  productType         String                     // inventory_item|rest_inventory|salon_product|med_drug|elec_product|msme_product
  productName         String
  forecastDate        DateTime                   // when the forecast was computed
  horizonDays         Int                        // 7 | 14 | 30
  predictedDemand     Float                      // expected units sold in horizon
  predictedStockoutDate DateTime?                // when stock will hit 0 (null = no stockout predicted)
  recommendedReorderQty Float                     // suggested PO qty
  recommendedReorderByDate DateTime?              // latest date to place the PO
  baselineVelocity    Float                      // units/day from last 90 days
  festivalMultiplier  Float?                     // 1.0 = no festival, 3.0 = Diwali
  weatherMultiplier   Float?                     // 1.0 = moderate, 1.5 = heatwave
  confidenceScore     Float                      // 0-1
  createdAt           DateTime @default(now())
  tenant              Tenant   @relation(...)
  @@index([tenantId, productId, forecastDate])
  @@index([tenantId, horizonDays])
}

// ─── R4 Phase 5 — Inventory Performance (closed-loop learning) ────────────
model R4InventoryPerformance {
  id                  String   @id @default(cuid())
  tenantId            String
  proposalId          String?  // FK to AiActionProposal
  purchaseOrderId     String?  // FK to PurchaseOrder (or RestPurchaseOrder / MedPurchaseOrder — see poType)
  poType              String?  // "general"|"rest"|"med" — which PO table
  productId           String
  productType         String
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
  forecastedDemand    Float?
  actualDemand        Float?
  forecastErrorPct    Float?
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(...)
  @@index([tenantId, productId])
  @@index([tenantId, poType])
  @@index([proposalId])
}
```

Add to Tenant: `r4InventoryPreferences R4InventoryPreferences?` + back-relations for the 3 new models.

---

## 7. API Routes

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r4/proposals` | GET | List R4's pending proposals |
| `/api/v1/r4/proposals/[id]/approve` | POST | Approve (creates PO + emits `po.drafted` + `review.draft_ready`) |
| `/api/v1/r4/proposals/[id]/reject` | POST | Reject (tracks outcome for learning) |
| `/api/v1/r4/pos` | GET | List POs created by R4 (per-vertical dispatch) |
| `/api/v1/r4/pos/[id]` | GET | Get PO detail (per-vertical dispatch) |
| `/api/v1/r4/pos/[id]/send` | POST | Send PO to supplier (manual trigger) |
| `/api/v1/r4/grns` | GET | List GRNs |
| `/api/v1/r4/grns/[id]` | GET | Get GRN detail |
| `/api/v1/r4/suppliers` | GET | List suppliers (per-vertical dispatch) |
| `/api/v1/r4/forecast` | GET | Demand forecast per product (7/14/30-day) |
| `/api/v1/r4/roi` | GET | Inventory ROI (current month or 6-month trend) |
| `/api/v1/r4/dashboard/overview` | GET | 6 summary cards (low-stock, expiring, pending POs, overstock, slow-moving, savings) |
| `/api/v1/r4/dashboard/proposals` | GET | Paginated pending R4 proposals |
| `/api/v1/r4/dashboard/stock` | GET | Live stock snapshot (per-vertical dispatch) |
| `/api/v1/r4/dashboard/forecast` | GET | Reorder urgency list (top N items) |
| `/api/v1/r4/preferences` | GET | R4InventoryPreferences |
| `/api/v1/r4/preferences` | PATCH | Update preferences |

Total: 17 routes.

---

## 8. Cron Endpoints

All cron routes require `?secret=R4_CRON_SECRET` (env var, 401 if missing or wrong). All re-register `initializeCrossRoleSubscriptions()` + `initializeR4EventSubscriptions()` at the top (idempotent — serverless cold-start fix).

| Route | Schedule | Purpose |
|---|---|---|
| `/api/v1/cron/r4-daily-tick` | Daily at 10 AM IST | R4's daily intelligence run — build context, run 10 detectors, generate proposals, compute preferences, sync GRN status |
| `/api/v1/cron/r4-stock-check` | Every 15 min | Urgent stock check — for `stock_out_imminent` + active PO delivery status; emits WhatsApp alert via R7 (delegate) |
| `/api/v1/cron/r4-forecast-sync` | Hourly | Recompute demand forecast per product; detect fast-mover spikes; update `R4StockForecast` rows |

---

## 9. Dashboard Integration

### 9.1 R4 Inventory Sub-tab (per vertical)

R4 adds an "AI Inventory" sub-tab to each vertical's main dashboard tab (kirana-tab, restaurant-tab, medical-tab, electronics-tab, salon-tab, msme-tab, auto-tab). The sub-tab is rendered by `src/components/dashboard/tabs/r4-inventory-sub-tab.tsx` (mirrors R5's `r5-marketing-sub-tab.tsx`).

6 sub-tabs within the AI Inventory sub-tab:

1. **Overview**: 6 summary cards (Low-Stock Items count + est. cost to reorder, Expiring Soon count + total value at risk, Pending POs count + total PO value, Overstock Items count + total overstock value, Slow-Moving Items count + total stuck value, Savings This Month — stockouts avoided + expiry prevented).
2. **Proposals**: pending R4 proposals (reorder, expiry_clearance, festival_prebuy, slow_stock_discount, overstock_clearance) — approve/reject buttons (wired to `/api/v1/r4/proposals/[id]/approve` + `/reject`).
3. **Purchase Orders**: list of POs (draft/sent/partially_received/received) per-vertical; click → detail view (line items, expected delivery, received qty, discrepancy); Send button for draft POs.
4. **Stock Snapshot**: live stock table (per-vertical dispatch); sortable by stock level, days-to-out, expiry date, last sold; filter by category, supplier, low-stock-only, expiring-only.
5. **Demand Forecast**: reorder urgency list (top N products by recommended reorder qty); 7/14/30-day forecast per product; festival/weather multipliers visible.
6. **ROI**: monthly inventory ROI (₹ saved by avoiding stockouts + ₹ saved by clearing near-expiry vs AI cost + manual effort saved); 6-month trend.

### 9.2 Pending Proposals Integration

R4's proposals automatically appear in the existing Pending Proposals panel (`approvals-tab.tsx`) — no change needed. The panel already shows all `AiActionProposal` rows with `status: "pending"`.

---

## 10. ROI Tracking

### 10.1 Per-PO ROI

R4 tracks ROI per PO (in `R4InventoryPerformance`):
- **Stock-out avoided value**: `predicted_demand_during_lead_time × unitPrice × stockout_probability` (only counted if the PO was approved + received before the stock-out date).
- **Cost**: `suggestedQty × unitCost` (from the PO line items).
- **Net ROI**: stock-out avoided value − cost.

### 10.2 Monthly Inventory ROI

R4 computes monthly inventory ROI:
- **Total Stock-outs Avoided**: sum of `stockout_avoided_value` for all approved + received POs this month.
- **Total Expiry Prevented**: sum of `clearedQty × unitCost` for all expiry clearance proposals approved this month.
- **Total Overstock Cleared**: sum of `clearedQty × unitCost` for all overstock clearance proposals approved this month.
- **Total AI Cost**: LLM token cost (proposal title/description generation) + cron compute time.
- **Net ROI**: (Stock-outs Avoided + Expiry Prevented + Overstock Cleared) − Total AI Cost.
- **ROI %**: (Net ROI / Total AI Cost) × 100.
- **Manual Effort Saved**: estimated hours saved by auto-generating proposals vs manual PO creation (3 hours/week × 4 weeks = 12 hours/month × ₹100/hour = ₹1,200/month).

---

## 11. Success Metrics

| Metric | Target | Measurement |
|---|---|---|
| Proposal approval rate | >50% | approved / (approved + rejected) per month (higher than R5's 40% — inventory is more deterministic) |
| Stock-out rate | <2% of SKUs | count of SKUs that hit 0 stock / total SKUs per month |
| Forecast accuracy | ±20% MAPE | mean absolute percentage error of `predictedDemand` vs actual demand |
| PO lead time accuracy | ±2 days | actual lead time vs expected lead time |
| Expiry write-off rate | <1% of inventory value | total expiry write-off / total inventory value per month |
| Overstock rate | <10% of SKUs | count of SKUs with stock > 3× reorderLevel / total SKUs |
| Revenue saved | >₹20,000/month | stock-outs avoided + expiry prevented + overstock cleared |
| Time saved | >5 hours/week | estimated hours saved by auto-generating POs vs manual creation |

---

## 12. Edge Cases

| Edge case | Handling |
|---|---|
| No inventory items (empty inventory) | Skip detection + log "No inventory items found" — don't crash |
| No supplier linked (SalonProduct free-text supplier) | Propose a "manual reorder" with the supplier name in the description; owner resolves the PO externally |
| Supplier credit period exceeded (outstanding > credit limit) | Warn in proposal description; suggest alternative supplier with shorter lead time |
| Festival falls within supplier lead time | Escalate to "expedited reorder" (priority: urgent) + suggest alternative supplier with shorter lead time |
| MedDrug DPCO ceiling price (cost > ceiling price) | Skip the reorder — negative margin. Log "DPCO ceiling price reached — reorder unprofitable" |
| MedDrug cold-chain (scheduleC) | Flag in the PO for special shipping instructions (cold-chain transport) |
| RestInventory branch-level mismatch | Only reorder for the branch with low stock (not all branches) — use `branchId` in the proposal |
| MsmeProduct with no `inventoryItemId` (service product) | Skip inventory detection (service products have no stock) |
| Owner rejects 5+ proposals of the same type | Suppress that detector for 30 days (learning service — mirrors R5) |
| Active PO already exists for the same product + supplier within the lead time | Skip new proposal (dedup — check `PurchaseOrder` rows with status in [draft, sent, partially_received]) |
| ElecProduct with `recallAlert = true` | Auto-quarantine (set `isAvailable = false`) + generate return-to-supplier proposal (priority: urgent) |
| ElecProduct `bisCertExpiry < 30 days` | Generate compliance alert (delegate to R7 — R7 includes in the next briefing) |
| Demand forecast has <30 days of historical data | Use a more conservative reorder qty (reorderLevel × 2 default) + flag low confidence (confidenceScore < 0.5) |
| StockMovement shows manual adjustment after PO | Reconcile the ledger — if the manual adjustment was a stock-take correction, update the `InventoryItem.quantityInStock` + log the reconciliation reason |

---

## 13. Do Not Rules

1. **Do NOT execute reorders without owner approval.** All inventory actions are `autonomyTier: 2` (approval_gated). The owner must approve every PO, GRN, and clearance proposal before R4 executes.
2. **Do NOT use the LLM for demand forecasting.** Demand forecasting is a math problem (simple moving average + festival/weather multipliers). The LLM is used only for generating human-readable proposal titles + descriptions.
3. **Do NOT create duplicate proposals.** Before generating a new proposal, check if a similar proposal already exists (same `productId` + same `opportunityType` + within the supplier lead time window).
4. **Do NOT reorder if the supplier is overdue.** Check `Supplier.outstandingBalance` against `Supplier.creditPeriod` limit before proposing a reorder from that supplier. If overdue, suggest an alternative supplier.
5. **Do NOT reorder MedDrug if DPCO ceiling price is reached.** Check `MedDrug.dpcoScheduled` + `MedDrug.ceilingPrice`. If `unitCost > ceilingPrice`, skip the reorder — negative margin.
6. **Do NOT propose a reorder for an item already on a pending PO.** Check `PurchaseOrder` (or per-vertical PO) rows with `status` in [draft, sent, partially_received] + `productId` match — skip the new proposal if a pending PO exists.
7. **Do NOT pause detection without the owner's knowledge.** When the learning service suppresses a detector, log it in `AiActionLog` (actionType: `detector_suppressed`) + include in the next daily briefing (R7 reads `pending_in_briefing`).

---

## 14. Multilingual Support

R4 generates proposal titles + descriptions in 12 Indian languages + Hinglish (for the owner's WhatsApp + dashboard display):
- Uses the existing `multilingual.ts` module (from R7 Phase 6) for language detection + system prompt suffixes.
- The proposal language is determined by:
  1. The owner's `R7OwnerPreferences.preferredLanguage` (if set).
  2. Auto-detection from the owner's message history (via `detectLanguage`).
  3. Default: English.
- The `actionData` JSON (productId, suggestedQty, etc.) is always in English (machine-readable).
- The `title` + `description` fields are in the owner's preferred language (human-readable).

---

## 15. Phase Breakdown (Summary)

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Stock Intelligence Engine | ~1,400 | ~55 | Context builder, 6 detectors, proposal generator, daily tick cron, bug fixes (vertical-dispatchers + R7 msme bug) |
| 1B | Reorder Generation + PO + GRN | ~1,100 | ~45 | Reorder proposal generation, supplier selection (per-vertical), PO creation (per-vertical), GRN creation (per-vertical), approval workflow hook |
| 2 | Demand Forecast + Reorder Optimization + Event Bus | ~1,200 | ~50 | Demand forecaster (replaces stub), reorder point optimizer, event subscriptions (4 topics), event publishing, hourly forecast sync cron |
| 3 | Multi-Vertical Extensions + Cross-Agent Coordination | ~1,000 | ~40 | Pharmacy FEFO + DPCO, restaurant perishable + branch-level, salon professional vs retail, MSME BOM, electronics serial + recall + BIS, 4 more detectors, R5 → R4 broadcast.sent handler |
| 4 | Slow-Stock + Expiry Clearance + R5 Delegation + Festival Prebuy | ~900 | ~35 | Slow-stock handler (delegates to R5), expiry clearance handler, festival prebuy handler, every-15-min stock-check cron |
| 5 | Analytics + ROI + Learning + Stock Optimization | ~1,000 | ~40 | ROI service, learning service, forecast accuracy tracker, stock optimizer, approval flow hooks |
| 6 | Dashboard + Multilingual + Edge Cases + Copilot Tools | ~1,200 | ~50 | R4 dashboard sub-tab (6 sub-tabs), 17 API routes, multilingual proposal titles, 10+ copilot tools, 14 edge cases |

**Total: ~7,800 LOC, ~315 test assertions, 6 phases.**

---

**END OF PRD**
