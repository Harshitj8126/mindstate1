# R4 Inventory Manager — Phase 6 Implementation Prompt
## Dashboard + Multilingual + Edge Cases + Copilot Tools

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R4-INVENTORY-MANAGER-PRD.md` — read sections 3.8 (Inventory ROI Dashboard), 7 (API Routes — 17 routes), 9 (Dashboard Integration — 6 sub-tabs per vertical), 12 (Edge Cases — 14 scenarios), 13 (Do Not Rules), 14 (Multilingual Support).
> **Previous phases:** Phases 1A-5 built the full inventory intelligence + execution + cross-agent coordination + vertical extensions + analytics + learning. This phase adds the user-facing dashboard, the remaining API routes, multilingual support, copilot tool registration, + edge case handling.
> **Estimated effort:** 2 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** After this phase, the owner can see R4's work in the dashboard (6 sub-tabs per vertical's main tab), approve/reject proposals via the UI, view POs + GRNs, see live stock + demand forecast + ROI, all in 12 Indian languages. R7 can call R4's copilot tools when the owner asks "what do I need to reorder?" via WhatsApp. All 14 edge cases from the PRD are handled gracefully.

---

## MISSION

Phases 1A-5 built the full R4 backend. But the owner can't see R4's work — there's no dashboard UI, no API routes for the dashboard to call (only 3 of 17 exist), no multilingual support, no copilot tools for R7 to call, and many edge cases would crash R4 (empty inventory, no supplier, supplier overdue, DPCO ceiling price, etc.). Phase 6 is the **user-facing + production-readiness** layer — the dashboard, the API routes, the multilingual support, the copilot tools, and the edge case handling that make R4 a complete, enterprise-grade AI Employee.

This is the final phase — after Phase 6, R4 is fully functional + ready for production.

---

## STEP 1 — R4 Inventory Sub-Tab Component (`src/components/dashboard/tabs/r4-inventory-sub-tab.tsx`)

Mirrors R5's `r5-marketing-sub-tab.tsx` (~480 LOC). Provides the 6 PRD §9.1 sub-tabs:

### 1.1 Sub-tab structure

```typescript
type R4SubTab = "overview" | "proposals" | "pos" | "stock" | "forecast" | "roi"

const R4_SUB_TABS: { id: R4SubTab; label: string; icon: any }[] = [
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "proposals", label: "Proposals", icon: Sparkles },
  { id: "pos", label: "Purchase Orders", icon: ShoppingCart },
  { id: "stock", label: "Stock Snapshot", icon: Package },
  { id: "forecast", label: "Demand Forecast", icon: TrendingUp },
  { id: "roi", label: "ROI", icon: IndianRupee },
]
```

### 1.2 Overview sub-tab

6 summary cards (via `/api/v1/r4/dashboard/overview`):
1. **Low-Stock Items** (count + total est. cost to reorder).
2. **Expiring Soon** (count + total value at risk).
3. **Pending POs** (count + total PO value).
4. **Overstock Items** (count + total overstock value).
5. **Slow-Moving Items** (count + total stuck value).
6. **Savings This Month** (₹ saved by avoiding stockouts + ₹ saved by clearing near-expiry).

### 1.3 Proposals sub-tab

Pending R4 proposals (via `/api/v1/r4/dashboard/proposals?status=pending`):
- Each proposal card shows: title, description, opportunity type badge, priority badge, estimated cost, estimated value, supplier name, suggested qty.
- Approve / Reject buttons (wired to `/api/v1/r4/proposals/[id]/approve` + `/reject`).
- Toast notifications on action success/failure (sonner).

### 1.4 Purchase Orders sub-tab

List of POs (via `/api/v1/r4/pos`):
- Each PO card shows: poNumber, supplier name, order date, expected date, status badge (draft/sent/partially_received/received), total amount, item count.
- Click → detail view (line items, received qty, discrepancy).
- "Send PO" button for draft POs (wired to `/api/v1/r4/pos/[id]/send`).
- "Record Delivery" button for sent POs (opens a GRN form modal → on submit, calls `/api/v1/r4/grns` POST).

### 1.5 Stock Snapshot sub-tab

Live stock table (via `/api/v1/r4/dashboard/stock`):
- Columns: Product Name, Category, Quantity, Reorder Level, Days to Out, Expiry Date, Last Sold, Supplier.
- Sortable by: quantity (ascending — lowest first), daysToOut (ascending), expiryDate (ascending), lastSoldAt (descending).
- Filterable by: category (dropdown), supplier (dropdown), low-stock-only (checkbox), expiring-only (checkbox).
- "Optimize reorder point" button per row (calls `/api/v1/r4/dashboard/forecast` with `optimize=true` for that product).
- Mobile-first: table becomes a card list on small screens.

### 1.6 Demand Forecast sub-tab

Reorder urgency list (via `/api/v1/r4/dashboard/forecast`):
- Top N products by recommended reorder qty (sorted descending).
- Each product shows: name, current stock, baseline velocity, recommended reorder qty, recommended reorder date, festival multiplier (if any), weather multiplier (if any), confidence score.
- Toggle between 7-day / 14-day / 30-day horizons.
- "Generate reorder proposal" button per product (calls `/api/v1/r4/proposals` POST with the product context).

### 1.7 ROI sub-tab

Monthly inventory ROI (via `/api/v1/r4/roi`):
- Current month: 6 stat cards (Stock-outs Avoided Value, Expiry Prevented Value, Overstock Cleared Value, Total AI Cost, Net ROI, ROI %).
- 6-month trend: bar chart (Net ROI per month).
- Manual effort saved card (13 hours/month × ₹100/hour = ₹1,300/month).
- "Not yet available" sentinel when `dataAvailable` is false (mirrors R5's `formatR5ROISummary`).

### 1.8 Component features

- Mobile-first: sub-tab nav is full-width + horizontally scrollable on small screens.
- Loading skeletons for each sub-tab.
- Error states with retry buttons.
- 44px minimum touch targets (accessibility).
- Sticky sub-tab nav on mobile.
- Tailwind CSS variables (`bg-background`, `text-muted-foreground`) — supports dark mode.
- No indigo/blue colors (uses amber accent for AI Inventory branding — consistent with R5's AI Marketing).
- Sonner toast notifications for approve/reject/send-PO/record-delivery actions.

---

## STEP 2 — Add "AI Inventory" Sub-Tab to Each Vertical's Main Tab

Modify each vertical's main tab to include the new "AI Inventory" sub-tab (mirrors R5's pattern of adding "AI Marketing" to marketing-tab):

| Vertical | File | Modification |
|---|---|---|
| retail (kirana) | `src/components/dashboard/tabs/kirana-tab.tsx` | Add "AI Inventory" sub-tab (R4) alongside the existing sub-tabs (POS, Khaata, Billing, etc.) |
| restaurant | `src/components/dashboard/tabs/restaurant-tab.tsx` | Add "AI Inventory" sub-tab |
| salon | `src/components/dashboard/tabs/salon-tab.tsx` | Add "AI Inventory" sub-tab |
| medical_store | `src/components/dashboard/tabs/medical-tab.tsx` | Add "AI Inventory" sub-tab |
| electronics | `src/components/dashboard/tabs/electronics-tab.tsx` | Add "AI Inventory" sub-tab |
| msme | `src/components/dashboard/tabs/msme-tab.tsx` | Add "AI Inventory" sub-tab |
| auto_service | `src/components/dashboard/tabs/auto-tab.tsx` | Add "AI Inventory" sub-tab (Phase 6 — basic; auto_service deep-extension in a future phase) |

For each vertical: add the `R4InventorySubTab` import + add `"ai-inventory"` to the `SubTab` type + add it to the `SUB_TABS` array with the Sparkles icon. Don't change the default sub-tab (let the existing default remain).

---

## STEP 3 — Remaining 14 API Routes (17 total per PRD §7)

Phase 1A added 3 routes (proposals + approve + reject). Phase 6 adds the remaining 14:

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r4/pos` | GET | List R4 POs (per-vertical dispatch) |
| `/api/v1/r4/pos/[id]` | GET | Get PO detail (per-vertical dispatch) |
| `/api/v1/r4/pos/[id]/send` | POST | Send PO to supplier (manual trigger) |
| `/api/v1/r4/grns` | GET | List GRNs (per-vertical dispatch) |
| `/api/v1/r4/grns` | POST | Create a GRN (record delivery — calls `createGoodsReceivedNoteMulti`) |
| `/api/v1/r4/grns/[id]` | GET | Get GRN detail |
| `/api/v1/r4/suppliers` | GET | List suppliers (per-vertical dispatch) |
| `/api/v1/r4/forecast` | GET | Demand forecast per product (7/14/30-day) |
| `/api/v1/r4/roi` | GET | Inventory ROI (current month or 6-month trend) |
| `/api/v1/r4/dashboard/overview` | GET | 6 summary cards |
| `/api/v1/r4/dashboard/proposals` | GET | Paginated pending R4 proposals |
| `/api/v1/r4/dashboard/stock` | GET | Live stock snapshot (per-vertical dispatch) |
| `/api/v1/r4/dashboard/forecast` | GET | Reorder urgency list (top N) |
| `/api/v1/r4/preferences` | GET | R4InventoryPreferences |
| `/api/v1/r4/preferences` | PATCH | Update preferences |

(Plus the 3 from Phase 1A: `/api/v1/r4/proposals` GET, `/api/v1/r4/proposals/[id]/approve` POST, `/api/v1/r4/proposals/[id]/reject` POST — total 17, but the GET + PATCH on `/preferences` count as 2 routes on the same path.)

All routes use `getAuthContext` (401 if not authenticated) + are tenant-scoped (`ctx.tenantId`).

### 3.1 Per-vertical dispatch in the routes

`/api/v1/r4/pos` GET: dispatch to `db.purchaseOrder.findMany` (retail/electronics/msme/services), `db.restPurchaseOrder.findMany` (restaurant), `db.medPurchaseOrder.findMany` (medical_store). For salon: return `[]` (no PO model — the proposals have `executionResultJson: { manual: true }`).

`/api/v1/r4/grns` GET + POST: same per-vertical dispatch to the 3 GRN tables.

`/api/v1/r4/dashboard/stock` GET: call `getStockLevels(tenantId, businessType)` from R4's per-vertical dispatchers (Phase 1A).

---

## STEP 4 — Multilingual Support (12 Indian Languages + Hinglish)

### 4.1 Modify `generateProposal` (Phase 1A)

R4's `generateProposal` currently uses the LLM to generate the title + description in English. Phase 6 adds multilingual support:

1. Load the owner's preferred language:
   - First: `R7OwnerPreferences.preferredLanguage` (if set).
   - Fallback: auto-detect from the owner's last 50 messages (via `detectLanguage` from R7's `multilingual.ts`).
   - Default: English.
2. Use `getR7LanguageSuffix(language)` (from R7's `multilingual.ts`) to get the language-specific system prompt suffix.
3. Pass the suffix to the LLM system prompt (same pattern as R5's `broadcast-generator.ts:generateBroadcastContent`).
4. The `title` + `description` are generated in the owner's preferred language. The `actionData` JSON (productId, suggestedQty, etc.) remains in English (machine-readable).

### 4.2 Test the language detection

Add a test scenario: set `R7OwnerPreferences.preferredLanguage` to "hi" (Hindi) → verify the proposal title + description are in Hindi (the LLM generates Hindi text).

---

## STEP 5 — Copilot Tool Registration (10+ tools for R7 to call)

### 5.1 Register the tools in `src/lib/copilot/tool-catalogue.ts`

| Slug | Handler path | RBAC | Purpose |
|---|---|---|---|
| `inventory.list_low_stock` | `service:r4-inventory/list_low_stock` | R4, R7 | List low-stock items (per-vertical dispatch) |
| `inventory.list_expiring` | `service:r4-inventory/list_expiring` | R4, R7 | List items expiring within N days |
| `inventory.list_slow_moving` | `service:r4-inventory/list_slow_moving` | R4 | List slow-moving items |
| `reorder.create_proposal` | `service:r4-inventory/create_reorder_proposal` | R4 | Create an AiActionProposal for a reorder |
| `purchase_order.create` | `service:r4-inventory/create_purchase_order` | R4 | Create a PO (per-vertical dispatch) |
| `purchase_order.send` | `service:r4-inventory/send_purchase_order` | R4 | Send a PO to the supplier |
| `grn.create` | `service:r4-inventory/create_grn` | R4 | Create a GRN against a PO (adjusts stock) |
| `supplier.list` | `service:r4-inventory/list_suppliers` | R4, R7 | List suppliers (per-vertical dispatch) |
| `supplier.create` | `service:r4-inventory/create_supplier` | R4 | Create a new supplier |
| `stock.adjust` | `service:r4-inventory/adjust_stock` | R4, owner | Manual stock adjustment + StockMovement log |
| `forecast.demand` | `service:r4-inventory/forecast_demand` | R4, R7 | Get 7/14/30-day demand forecast per product |

### 5.2 Implement the handlers in `src/lib/copilot/tool-handlers.ts`

Each handler calls the corresponding R4 lib function + returns the result. The handlers are thin wrappers — the actual logic lives in the R4 lib modules (don't duplicate the logic).

### 5.3 Why register for R7?

When the owner asks R7 (via WhatsApp) "what do I need to reorder?" or "what's expiring soon?" or "create a reorder for Basmati Rice", R7's conversation manager can call these R4 tools directly (via the copilot tool executor) — without waiting for R4's next cron tick. This makes R4 responsive to ad-hoc owner queries in real-time.

---

## STEP 6 — Edge Cases (14 scenarios from PRD §12)

Implement each edge case in the appropriate R4 module:

### 6.1 No inventory items (empty inventory)

In `buildInventoryContext` (Phase 1A): if `stockLevels.length === 0` → log `AiActionLog` (actionType: `no_inventory_data`, result: "No inventory items found — skipping detection") + return early (don't run detectors).

### 6.2 No supplier linked (SalonProduct free-text supplier)

Already handled in Phase 1B's `selectBestSupplier` (returns `{ supplierId: null, supplierName: <free-text> }`) + `createPurchaseOrderMulti` (returns `{ poId: null, poType: "manual" }` for salon). Phase 6 adds a clear message in the proposal description: "Manual reorder — supplier: <free-text>. Please contact the supplier directly to place this order."

### 6.3 Supplier credit period exceeded (outstanding > credit limit)

Already handled in Phase 1B's `selectBestSupplier` (skips overdue suppliers + tries alternative). Phase 6 adds a warning in the proposal description when no alternative supplier exists: "⚠️ All suppliers are overdue. Reorder at your own risk."

### 6.4 Festival falls within supplier lead time

In `handleFestivalPrebuyOpportunity` (Phase 4): if `festival.daysUntil < supplier.leadTimeDays` → escalate severity to "high" + suggest expedited reorder (the PO's `expectedDate` is set to `now + 1 day` instead of `now + leadTimeDays`). Add to the proposal description: "⚠️ Festival is within the supplier's lead time — expedited reorder required. PO will be marked 'urgent'."

### 6.5 MedDrug DPCO ceiling price (cost > ceiling price)

Already handled in Phase 3's `isDPCOReorderProfitable`. Phase 6 adds the `AiActionLog` row (actionType: `reorder_skipped_dpco`) when the reorder is skipped.

### 6.6 MedDrug cold-chain (scheduleC)

Already handled in Phase 3's `getColdChainShippingNote` (added to the PO's `notes` field). Phase 6 ensures the GRN form (in the dashboard) shows a cold-chain warning when the received items include scheduleC drugs.

### 6.7 RestInventory branch-level mismatch

Already handled in Phase 3's `getStockLevelsForBranch`. Phase 6 ensures the dashboard's Stock Snapshot sub-tab filters by branch (when the tenant has multiple branches — show a branch selector dropdown).

### 6.8 MsmeProduct with no `inventoryItemId` (service product)

Already handled in Phase 1A's `getStockLevels` (skips MsmeProducts with null `inventoryItemId`). Phase 6 adds a log `AiActionLog` (actionType: `service_product_skipped`, result: "MsmeProduct <name> has no InventoryItem — service product, no inventory to track").

### 6.9 Owner rejects 5+ proposals of the same type → suppress for 30 days

Already handled in Phase 5's `computeR4Preferences` + `shouldSuppressDetector`. Phase 6 adds a dashboard indicator (in the Overview sub-tab) showing which detectors are currently suppressed + when they'll be re-enabled.

### 6.10 Active PO already exists for the same product + supplier within the lead time

In `generateReorderProposal` (Phase 1B): check existing `PurchaseOrder` rows with `status` in `["draft", "sent", "partially_received"]` + `productId` match + `supplierId` match + `createdAt > now - leadTimeDays`. If found → skip the new proposal + log `AiActionLog` (actionType: `reorder_skipped_pending_po`).

### 6.11 ElecProduct with `recallAlert = true` → auto-quarantine + return-to-supplier

Already handled in Phase 3's `quarantineRecallAlert`. Phase 6 ensures the dashboard's Stock Snapshot sub-tab shows quarantined items with a red "Quarantined" badge + the recall reason.

### 6.12 ElecProduct `bisCertExpiry < 30 days` → compliance alert (delegate to R7)

Already handled in Phase 3's `generateBisExpiryAlert`. Phase 6 ensures the compliance alert appears in R7's briefing + R7's compliance tracker (the `review.draft_ready` event with `proposalType: "compliance_alert"` triggers R7's cross-role subscription which creates a `pending_in_briefing` row that R7's briefing generator reads).

### 6.13 Demand forecast has < 30 days of historical data

Already handled in Phase 2's `forecastDemand` (returns `confidenceScore < 0.3` + falls back to `reorderLevel × 2` for `suggestedQty`). Phase 6 adds a "Low confidence" badge in the Demand Forecast sub-tab for products with `confidenceScore < 0.5`.

### 6.14 StockMovement shows manual adjustment after PO

In `executeApprovedGrnProposal` (Phase 1B): after the GRN adjusts stock, check if a `StockMovement` row with `type: "ADJUSTMENT"` was created between the PO's `orderedAt` + the GRN's `receivedAt`. If found → log an `AiActionLog` (actionType: `manual_adjustment_during_po`, reasoningTrace: `{ adjustmentQty, adjustmentReason, stockBeforeAdjustment, stockAfterAdjustment, stockBeforeGrn, stockAfterGrn }`) for the audit trail. The `R4InventoryPerformance.stockAfter` should reflect the post-GRN stock (after both the manual adjustment + the GRN receipt).

---

## STEP 7 — Tests

Create `tests/r4-phase-6.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | `r4-inventory-sub-tab.tsx` exists + has all 6 sub-tab IDs | 6 (overview, proposals, pos, stock, forecast, roi) |
| 2 | R4 sub-tab component calls all 7 dashboard/R4 API routes | 7 (/dashboard/overview, /dashboard/proposals, /pos, /grns, /suppliers, /dashboard/forecast, /roi) |
| 3 | `kirana-tab.tsx` includes "ai-inventory" sub-tab | 2 (sub-tab ID added, R4InventorySubTab imported) |
| 4 | `restaurant-tab.tsx` includes "ai-inventory" sub-tab | 2 |
| 5 | `salon-tab.tsx` includes "ai-inventory" sub-tab | 2 |
| 6 | `medical-tab.tsx` includes "ai-inventory" sub-tab | 2 |
| 7 | `electronics-tab.tsx` includes "ai-inventory" sub-tab | 2 |
| 8 | `msme-tab.tsx` includes "ai-inventory" sub-tab | 2 |
| 9 | All 17 API routes exist + use `getAuthContext` + are tenant-scoped | 17 (file existence for each route + spot-check getAuthContext on 3 routes) |
| 10 | `/api/v1/r4/pos` GET dispatches per-vertical (retail → PurchaseOrder, restaurant → RestPurchaseOrder, medical → MedPurchaseOrder, salon → []) | 4 |
| 11 | `/api/v1/r4/grns` POST creates a GRN + adjusts stock (calls `createGoodsReceivedNoteMulti`) | 3 (GRN created, stock adjusted, AiActionLog row) |
| 12 | `/api/v1/r4/dashboard/overview` returns 6 summary cards | 6 (lowStock, expiring, pendingPOs, overstock, slowMoving, savings) |
| 13 | `/api/v1/r4/roi` returns current month ROI + 6-month trend (when `?trend=true`) | 3 (currentMonth, trend array of 6, formatR4ROISummary) |
| 14 | `/api/v1/r4/preferences` GET + PATCH works (update + read back) | 2 |
| 15 | Multilingual: `generateProposal` uses `R7OwnerPreferences.preferredLanguage` for the title + description | 3 (language loaded, language suffix applied, title in the preferred language) |
| 16 | Copilot tools registered (10+ tools in `tool-catalogue.ts`) | 10 (each slug exists in the catalogue) |
| 17 | Copilot tool handlers exist (in `tool-handlers.ts`) + call the R4 lib functions | 3 (spot-check 3 handlers: list_low_stock, create_reorder_proposal, forecast_demand) |
| 18 | Edge case: empty inventory → no detectors run + AiActionLog row | 3 (no proposals created, AiActionLog with `no_inventory_data`, no crash) |
| 19 | Edge case: active PO exists → reorder skipped + AiActionLog row | 3 (no new proposal, AiActionLog with `reorder_skipped_pending_po`, correct dedup) |
| 20 | Edge case: festival within supplier lead time → expedited reorder (priority=high, expectedDate=now+1d) | 3 (severity high, expectedDate correct, warning in description) |
| 21 | Edge case: DPCO ceiling price → reorder skipped + AiActionLog row | 2 (no proposal, AiActionLog with `reorder_skipped_dpco`) |
| 22 | Edge case: scheduleC drug → cold-chain note in PO + GRN form warning | 2 (PO notes includes cold-chain warning, GRN form shows warning) |
| 23 | Edge case: branch-level mismatch → only the low-stock branch's PO is created | 2 (correct branchId, other branches not affected) |
| 24 | Edge case: MsmeProduct service product → skipped + AiActionLog row | 2 (no proposal, AiActionLog with `service_product_skipped`) |
| 25 | Edge case: owner rejects 5+ of same type → detector suppressed + dashboard indicator | 3 (suppressed, AiActionLog with `detector_suppressed`, dashboard shows the suppression) |
| 26 | Edge case: ElecProduct recall → auto-quarantine + return-to-supplier + dashboard badge | 3 (isAvailable=false, return_to_supplier proposal, dashboard shows "Quarantined" badge) |
| 27 | Edge case: ElecProduct BIS cert expiry → compliance alert → R7 briefing | 2 (proposal created, R7 pending_in_briefing row created) |
| 28 | Edge case: low forecast confidence → "Low confidence" badge in dashboard | 2 (confidenceScore < 0.5, badge shown) |
| 29 | Edge case: manual stock adjustment during PO → audit trail in R4InventoryPerformance | 3 (AiActionLog with `manual_adjustment_during_po`, reasoningTrace has the adjustment details, stockAfter correct) |
| 30 | End-to-end closed loop: detection → proposal → owner approves → PO → supplier delivers → GRN → stock adjusted → R4InventoryPerformance populated → ROI computed → learning service updates preferences → next detection uses the learned preferences | 8 (full loop verified, no broken links) |
| 31 | All source files exist + exports | 10 (r4-inventory-sub-tab, 14 API routes, multilingual in generateProposal, 10 copilot tools) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT add a new top-level "AI Inventory" dashboard tab.** Add the sub-tab to each vertical's existing main tab (kirana-tab, restaurant-tab, etc.) — mirrors R5's pattern of adding "AI Marketing" to marketing-tab. Adding a top-level tab would clutter the nav + force the owner to switch tabs to see R4's work.
2. **Do NOT break the existing vertical tab sub-tab structures.** The "AI Inventory" sub-tab is ADDITIVE — add it alongside the existing sub-tabs (POS, Khaata, Billing, etc.). Don't replace the existing sub-tabs.
3. **Do NOT use the LLM for the dashboard's stock snapshot or demand forecast display.** The dashboard reads from the API routes which call R4's lib functions (pure math — no LLM). The LLM is used only for proposal title/description generation (Step 4).
4. **Do NOT register copilot tools that don't exist.** Each tool slug in `tool-catalogue.ts` must have a corresponding handler in `tool-handlers.ts` that calls an existing R4 lib function. Don't register a tool that returns "not implemented".
5. **Do NOT forget the 14 edge cases.** Each edge case has a specific handling pattern (Step 6). Skipping any of them would cause R4 to crash or produce wrong proposals in real-world usage.
6. **Do NOT break the existing copilot tool catalogue.** R4's tools are ADDITIVE to the existing tool catalogue (which has R1 + R5 + R7 tools). Don't remove or modify existing tools — only add R4's 10+ new tools.
7. **Do NOT skip the multilingual test.** Multilingual support is a PRD §14 requirement. The test (scenario 15) verifies that setting `R7OwnerPreferences.preferredLanguage = "hi"` actually produces a Hindi proposal title + description. Without this test, the multilingual support could silently break (the LLM might generate English even when the language suffix is set).
8. **Do NOT forget the closed-loop end-to-end test** (scenario 30). This is the final test that verifies the entire R4 closed loop works: detection → proposal → approval → PO → GRN → stock adjust → performance tracking → ROI → learning → next detection uses learned preferences. If this test passes, R4 is enterprise-grade + production-ready.

---

## FINAL HANDOFF

After Phase 6, R4 is fully functional + ready for production:
- **6 phases complete** (~7,800 LOC, ~315 test assertions).
- **All 8 PRD §3 capabilities fully functional** (Stock Opportunity Detection, Reorder Generation + Supplier Selection, PO + GRN Execution, Demand Forecasting + Reorder Point Optimization, Multi-Vertical-Specific Logic, Cross-Agent Coordination, ROI Tracking + Learning Service, Inventory ROI Dashboard).
- **All 17 PRD §7 API routes** + **3 PRD §8 cron endpoints** + **6 PRD §9.1 dashboard sub-tabs**.
- **All 14 PRD §12 edge cases** handled.
- **All 7 PRD §13 Do Not rules** implemented.
- **12 Indian languages + Hinglish** supported.
- **10+ copilot tools** registered for R7 to call.
- **4 closed loops fully functional**:
  1. Detection → Proposal → Approval → Execution → Performance → ROI → Learning → Suppression → Detection
  2. R7 stock.critical/stock.low event → R4 reorder proposal → Owner approval → PO → GRN → Stock adjust
  3. R5 broadcast.sent → R4 demand spike prediction → R4 reorder proposal → Owner approval → PO
  4. R4 slow_stock/expiry_clearance → R5 broadcast proposal (R4 → R5 delegation) → Owner approves R5 broadcast → Broadcast sent → R4 receives broadcast.sent → (loop 3)

R4 is the 4th fully state-of-the-art AI Employee in the MindStack platform — alongside R1 Receptionist, R7 Personal Assistant, and R5 Marketer.

---

**END OF PHASE 6 PROMPT — END OF R4 INVENTORY MANAGER IMPLEMENTATION**
