// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 3 — Purchase Order (PO) Service.
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §8.3 (Vendor & PO Management) + the AI Employee Authority
// Matrix — POs generated from forecasted demand (Section 16), not just static
// reorder points. Auto-POs are **Approval-Gated** before committing spend.
//
// Flow:
//   generateDemandForecast      — STUB: simple exponential smoothing on the
//                                  last 30 days of order items containing this
//                                  ingredient. Phase 4 swaps in a real model.
//   generateAutoPOs             — for each inventory item below reorderPoint
//                                  OR with forecastedDemand > currentStock,
//                                  draft a RestPurchaseOrder with
//                                  status="approval_pending", generatedBy=
//                                  "demand_forecast" (or "reorder_point").
//                                  Does NOT auto-send (Approval-Gated).
//   approvePO                    — approval_pending → approved. Sets approvedBy
//                                  + approvedAt.
//   sendPO                       — approved → sent. (Stubbed — log.)
//   recordGoodsReceipt           — creates a RestGoodsReceiptNote, marks
//                                  discrepancies, updates RestInventory
//                                  .currentStock + unitCost (which triggers
//                                  menu recipe recompute via the existing
//                                  inventory-service hook), transitions PO →
//                                  received or partially_received.
//   listPOs / getPO              — list + detail views.
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import {
  adjustStock,
  updateInventoryItem,
} from "./inventory-service"
import type { OrderItem } from "./order-service"
import type { RecipeIngredient } from "./inventory-deduction-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface DemandForecastResult {
  /** Forecasted total demand for the ingredient (in unitOfMeasure) over
   *  `daysAhead` days. */
  forecastedDemand: number
  /** Confidence — 0 to 1. Computed from the number of historical data points
   *  we had to fit the forecast on. Below 0.4 → caller should treat the
   *  forecast as unreliable and fall back to the reorder point. */
  confidence: number
  /** Number of historical data points the forecast was fit on. */
  dataPoints: number
  /** Method label — for the audit trail + Phase 4 swap. */
  method: "exponential_smoothing_stub"
}

export interface PoItemInput {
  inventoryId: string
  name: string
  quantity: number
  unitCost: number
}

export interface DraftedPO {
  id: string
  poNumber: string
  vendorId: string | null
  totalAmount: number
  status: string
  generatedBy: string
  forecastConfidence: number | null
  items: Array<{
    inventoryId: string
    name: string
    quantity: number
    unitCost: number
    amount: number
    receivedQty: number
  }>
}

export interface ReceivedItemInput {
  inventoryId: string
  orderedQty: number
  receivedQty: number
  /** New unit cost (if the vendor charged differently than the PO line). */
  unitCost?: number
  notes?: string
}

export interface GrnResult {
  grn: any
  po: any
  /** Per-inventory updates applied — useful for the test assertions + audit log. */
  inventoryUpdates: Array<{
    inventoryId: string
    name: string
    stockBefore: number
    stockAfter: number
    unitCostBefore: number
    unitCostAfter: number
    recipeCostRecomputed: boolean
  }>
  hasDiscrepancy: boolean
  /** New PO status — "received" (all items fully received) or
   *  "partially_received" (some items short). */
  newStatus: string
}

export interface ListPOsFilter {
  status?: string
  vendorId?: string
  branchId?: string
  limit?: number
  offset?: number
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

// ─── generateDemandForecast ──────────────────────────────────────────────────
/** STUB — simple exponential smoothing on the last 30 days of RestOrder items
 *  containing this ingredient. Returns `{ forecastedDemand, confidence }`.
 *
 *  Phase 4 will swap in a real demand-forecast model (PRD §16 — 4-pillar AI
 *  model: historical sales + day-of-week + seasonality + events + walk-in
 *  sentiment). For now, the stub:
 *    1. Pulls all RestOrders from the last 30 days for this tenant.
 *    2. For each order, walks the items[] JSON, then walks each menu item's
 *       recipeIngredients JSON to find ones referencing this inventoryId.
 *    3. Sums the consumed quantity per day.
 *    4. Computes a simple exponential-smoothing forecast (α=0.3) on the
 *       daily series.
 *    5. Confidence = min(1, dataPoints / 14) — needs at least 14 days of
 *       history to be "confident".
 *
 *  Document this as a Phase 4 stub. */
export async function generateDemandForecast(
  tenantId: string,
  inventoryId: string,
  daysAhead = 7,
): Promise<DemandForecastResult> {
  const now = new Date()
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

  // Pull recent orders.
  const orders = await db.restOrder.findMany({
    where: { tenantId, placedAt: { gte: since } },
    select: { id: true, items: true, placedAt: true },
  })

  // Pull all menu items that use this ingredient (single round-trip).
  const allMenuItems = await db.restMenuItem.findMany({
    where: { tenantId },
    select: { id: true, recipeIngredients: true },
  })
  const menuItemUsesThis = new Map<string, number>() // menuItemId → qty-per-unit
  for (const mi of allMenuItems) {
    const recipe = safeParseJson<RecipeIngredient[]>(mi.recipeIngredients, [])
    for (const ing of recipe) {
      if (ing.inventoryId === inventoryId) {
        menuItemUsesThis.set(mi.id, Number(ing.quantity) || 0)
      }
    }
  }

  if (menuItemUsesThis.size === 0) {
    return {
      forecastedDemand: 0,
      confidence: 0,
      dataPoints: 0,
      method: "exponential_smoothing_stub",
    }
  }

  // Build a daily-consumption series.
  const dailyMap = new Map<string, number>() // YYYY-MM-DD → qty
  for (const order of orders) {
    const items = safeParseJson<OrderItem[]>(order.items, [])
    for (const it of items) {
      const qtyPerUnit = menuItemUsesThis.get(it.menuItemId)
      if (!qtyPerUnit) continue
      const dayKey = order.placedAt.toISOString().slice(0, 10)
      const consumed = round2(qtyPerUnit * Number(it.quantity))
      dailyMap.set(dayKey, round2((dailyMap.get(dayKey) || 0) + consumed))
    }
  }

  // Build a 30-day series (fill missing days with 0).
  const series: number[] = []
  for (let i = 29; i >= 0; i--) {
    const day = new Date(now.getTime() - i * 24 * 60 * 60 * 1000)
    const key = day.toISOString().slice(0, 10)
    series.push(dailyMap.get(key) || 0)
  }

  // Simple exponential smoothing (α=0.3) — forecast for the next period.
  const alpha = 0.3
  let smoothed = series[0]
  for (let i = 1; i < series.length; i++) {
    smoothed = alpha * series[i] + (1 - alpha) * smoothed
  }
  // Per-day forecast = smoothed; multiply by daysAhead for the period total.
  const forecastedDemand = round2(smoothed * daysAhead)
  // Confidence = data points / 14 (need ~14 days for a reliable stub).
  const nonzeroDays = series.filter((v) => v > 0).length
  const confidence = Math.min(1, nonzeroDays / 14)

  return {
    forecastedDemand,
    confidence,
    dataPoints: nonzeroDays,
    method: "exponential_smoothing_stub",
  }
}

// ─── generateAutoPOs ─────────────────────────────────────────────────────────
/** For each inventory item below reorderPoint OR with forecastedDemand >
 *  currentStock, draft a RestPurchaseOrder with status="approval_pending",
 *  generatedBy="demand_forecast" (or "reorder_point" if forecast is
 *  unreliable). **Approval-Gated** — does NOT auto-send.
 *
 *  Wave 5 (REST-GAP-W5) — branches the reorder logic by `category`:
 *
 *    perishables: use getExpiringSoon(tenantId, 3) — if an item expires within
 *      3 days AND stock is below reorderPoint × 1.5, flag for urgent reorder
 *      with smaller qty (reorderQty × 0.5) to avoid over-ordering perishables.
 *
 *    dry goods: standard reorderPoint check with longer review cycle —
 *      reorder qty = reorderQty × 2 to amortize delivery cost.
 *
 *    packaging: consumption tracks with delivery order volume — reorder if
 *      currentStock < 7 × avg_daily_delivery_orders. The avg is computed
 *      from the last 7 days of delivery+aggregator orders, assuming 1 box
 *      per order.
 *
 *    beverages: par-level alerts — if currentStock < parLevelRed, urgent
 *      reorder (qty = reorderQty × 1.5); if < parLevelYellow, normal reorder
 *      (qty = reorderQty); if >= parLevelGreen (or no par levels set), skip.
 *
 *  Returns the list of drafted POs. */
export async function generateAutoPOs(
  tenantId: string,
  opts: { branchId?: string; daysAhead?: number } = {},
): Promise<ServiceResult<DraftedPO[]>> {
  const daysAhead = opts.daysAhead ?? 7

  // Pull all inventory items for the tenant (optionally filtered by branch).
  const where: any = { tenantId }
  if (opts.branchId) where.branchId = opts.branchId
  const inventoryItems = await db.restInventory.findMany({
    where,
    select: {
      id: true,
      name: true,
      category: true,
      currentStock: true,
      reorderPoint: true,
      reorderQty: true,
      unitCost: true,
      unitOfMeasure: true,
      vendorId: true,
      branchId: true,
      expiryDate: true,
      parLevelGreen: true,
      parLevelYellow: true,
      parLevelRed: true,
    },
  })

  // Active vendors (for default-vendor resolution — pick the highest-rated
  // active vendor that has a lead time; if none, the PO is created without a
  // vendor and the operator assigns one before approving).
  const vendors = await db.restVendor.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, rating: true, leadTimeDays: true },
    orderBy: { rating: "desc" },
  })

  // Generate sequential PO number: PO-{YYYY}-{NNNN}
  const year = new Date().getFullYear()
  const yearStart = new Date(`${year}-01-01T00:00:00.000Z`)
  const yearEnd = new Date(`${year + 1}-01-01T00:00:00.000Z`)
  const baseCount = await db.restPurchaseOrder.count({
    where: { tenantId, createdAt: { gte: yearStart, lt: yearEnd } },
  })

  // ── Wave 5 — perishables expiry awareness ────────────────────────────────
  // Pull items expiring in the next 3 days so we can branch the reorder
  // logic for perishables. (Inventory items without expiryDate aren't in
  // this list — they go through the standard reorder-point path.)
  const { getExpiringSoon } = await import("./inventory-service")
  const expiringSoon = await getExpiringSoon(tenantId, 3)
  const expiringSoonIds = new Set(expiringSoon.map((e) => e.id))

  // ── Wave 5 — packaging demand from delivery order volume ────────────────
  // Compute the last 7 days of delivery + aggregator orders so we can
  // estimate packaging-per-order. Assume 1 unit of packaging per delivery
  // order (1 box per order — caller can refine the multiplier later).
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const recentDeliveryOrders = await db.restOrder.count({
    where: {
      tenantId,
      placedAt: { gte: sevenDaysAgo },
      channel: { in: ["delivery", "aggregator"] },
    },
  })
  const avgDailyDeliveryOrders = recentDeliveryOrders / 7

  const drafted: DraftedPO[] = []
  let seq = baseCount + 1
  for (const inv of inventoryItems) {
    // Get the demand forecast (per ingredient).
    const forecast = await generateDemandForecast(tenantId, inv.id, daysAhead)
    const currentStock = Number(inv.currentStock) || 0
    const reorderPoint = Number(inv.reorderPoint) || 0
    const reorderQty = Number(inv.reorderQty) || 0
    const category = String(inv.category || "dry").toLowerCase()

    // ── Wave 5 — branch the reorder logic by category ───────────────────
    let orderQty = 0
    let generatedBy =
      forecast.confidence >= 0.4
        ? "demand_forecast"
        : "reorder_point"
    let forecastConfidence: number | null =
      generatedBy === "demand_forecast" ? forecast.confidence : null
    let urgent = false
    let categoryReason: string | null = null

    if (category === "perishable") {
      // Perishables — expiry-aware reorder. If expiring within 3 days AND
      // stock is below reorderPoint × 1.5, urgent reorder with smaller qty
      // (reorderQty × 0.5). Avoid over-ordering perishables.
      const isExpiringSoon = expiringSoonIds.has(inv.id)
      const threshold = reorderPoint * 1.5
      if (isExpiringSoon && currentStock < threshold) {
        orderQty = Math.max(1, Math.round(reorderQty * 0.5))
        urgent = true
        generatedBy = "reorder_point"
        forecastConfidence = null
        categoryReason = `perishable_expiring_soon (≤3d) — smaller urgent reorder qty=${orderQty}`
      } else if (currentStock <= reorderPoint) {
        orderQty = reorderQty
        categoryReason = `perishable_below_reorder (stock=${currentStock} ≤ reorderPoint=${reorderPoint})`
      } else {
        // Forecast says short?
        const forecastSaysShort =
          forecast.confidence >= 0.4 && forecast.forecastedDemand > currentStock
        if (forecastSaysShort) {
          orderQty = Math.max(
            reorderQty,
            round2(forecast.forecastedDemand - currentStock),
          )
        }
      }
    } else if (category === "dry") {
      // Dry goods — standard reorderPoint check with longer review cycle.
      // Reorder qty = reorderQty × 2 to amortize delivery cost.
      const belowReorder = currentStock <= reorderPoint
      const forecastSaysShort =
        forecast.confidence >= 0.4 && forecast.forecastedDemand > currentStock
      if (!belowReorder && !forecastSaysShort) continue
      orderQty = reorderQty * 2 // amortize delivery cost — larger qty
      if (forecastSaysShort) {
        const forecastShort = round2(forecast.forecastedDemand - currentStock)
        orderQty = Math.max(orderQty, forecastShort)
      }
      categoryReason = `dry_goods_amortized (qty=${orderQty}, 2× reorderQty)`
    } else if (category === "packaging") {
      // Packaging — consumption tracks with delivery order volume. Reorder
      // if currentStock < 7 × avg_daily_delivery_orders (i.e. we'll run out
      // within the next week at the current delivery rate).
      const requiredStock = 7 * avgDailyDeliveryOrders
      if (currentStock >= requiredStock) {
        // Plenty of stock — skip.
        continue
      }
      // Reorder enough for 14 days at the current rate.
      orderQty = Math.max(
        reorderQty,
        Math.round(14 * avgDailyDeliveryOrders - currentStock),
      )
      generatedBy = "reorder_point"
      forecastConfidence = null
      categoryReason = `packaging_demand_driven (last 7d orders=${recentDeliveryOrders}, requiredStock=${requiredStock.toFixed(1)})`
    } else if (category === "beverage") {
      // Beverages — par-level alerts.
      const parGreen = Number(inv.parLevelGreen ?? 0) || 0
      const parYellow = Number(inv.parLevelYellow ?? 0) || 0
      const parRed = Number(inv.parLevelRed ?? 0) || 0
      if (parRed > 0 && currentStock < parRed) {
        // Urgent — bigger qty.
        orderQty = Math.max(reorderQty, Math.round(reorderQty * 1.5))
        urgent = true
        categoryReason = `beverage_below_par_red (stock=${currentStock} < parRed=${parRed}) — urgent qty=${orderQty}`
      } else if (parYellow > 0 && currentStock < parYellow) {
        // Normal reorder.
        orderQty = reorderQty
        categoryReason = `beverage_below_par_yellow (stock=${currentStock} < parYellow=${parYellow}) — qty=${orderQty}`
      } else if (parGreen > 0 && currentStock >= parGreen) {
        // Plenty — skip.
        continue
      } else {
        // No par levels set — fall back to standard reorder-point logic.
        const belowReorder = currentStock <= reorderPoint
        const forecastSaysShort =
          forecast.confidence >= 0.4 && forecast.forecastedDemand > currentStock
        if (!belowReorder && !forecastSaysShort) continue
        orderQty = reorderQty
        if (forecastSaysShort) {
          orderQty = Math.max(
            orderQty,
            round2(forecast.forecastedDemand - currentStock),
          )
        }
        categoryReason = `beverage_no_par_levels (fell back to reorderPoint=${reorderPoint})`
      }
    } else {
      // Default — standard reorder-point logic (legacy path).
      const belowReorder = currentStock <= reorderPoint
      const forecastSaysShort =
        forecast.confidence >= 0.4 && forecast.forecastedDemand > currentStock
      if (!belowReorder && !forecastSaysShort) continue
      orderQty = reorderQty
      if (forecastSaysShort) {
        const forecastShort = round2(forecast.forecastedDemand - currentStock)
        orderQty = Math.max(orderQty, forecastShort)
      }
      categoryReason = `default_reorder_point`
    }

    if (orderQty <= 0) continue

    // Resolve vendor — prefer the inventory's assigned vendor, else the
    // highest-rated active vendor.
    let vendorId: string | null = inv.vendorId || null
    if (!vendorId && vendors.length > 0) {
      vendorId = vendors[0].id
    }

    // Expected delivery = now + vendor's lead time (or 2 days default).
    const vendor = vendors.find((v) => v.id === vendorId)
    const leadDays = vendor?.leadTimeDays || 2
    const expectedDeliveryAt = new Date(
      Date.now() + leadDays * 24 * 60 * 60 * 1000,
    )

    const unitCost = Number(inv.unitCost) || 0
    const amount = round2(orderQty * unitCost)
    const poItems = [
      {
        inventoryId: inv.id,
        name: inv.name,
        quantity: round2(orderQty),
        unitCost,
        amount,
        receivedQty: 0,
      },
    ]

    const poNumber = `PO-${year}-${String(seq).padStart(4, "0")}`
    seq++

    // Stash the category-specific reasoning in the PO's notes field so the
    // operator can see WHY this PO was drafted when reviewing approvals.
    const notes = JSON.stringify({
      category,
      urgent,
      categoryReason,
      avgDailyDeliveryOrders: round2(avgDailyDeliveryOrders),
      expiringSoon: expiringSoonIds.has(inv.id),
    })

    const po = await db.restPurchaseOrder.create({
      data: {
        tenantId,
        branchId: inv.branchId,
        vendorId,
        poNumber,
        items: JSON.stringify(poItems),
        totalAmount: amount,
        expectedDeliveryAt,
        status: "approval_pending",
        generatedBy,
        forecastConfidence,
        notes,
      },
    })

    drafted.push({
      id: po.id,
      poNumber,
      vendorId,
      totalAmount: amount,
      status: po.status,
      generatedBy,
      forecastConfidence,
      items: poItems,
    })
  }

  return { success: true, data: drafted }
}

// ─── approvePO ───────────────────────────────────────────────────────────────
/** Transition approval_pending → approved. Sets approvedBy + approvedAt. */
export async function approvePO(
  tenantId: string,
  poId: string,
  approverUserId: string,
): Promise<ServiceResult<any>> {
  const po = await db.restPurchaseOrder.findFirst({
    where: { id: poId, tenantId },
  })
  if (!po) return { success: false, error: "PO not found" }
  if (po.status !== "approval_pending") {
    return {
      success: false,
      error: `PO is in status "${po.status}" — cannot approve (must be "approval_pending")`,
    }
  }

  const updated = await db.restPurchaseOrder.update({
    where: { id: poId },
    data: {
      status: "approved",
      approvedBy: approverUserId,
      approvedAt: new Date(),
    },
  })
  return { success: true, data: updated }
}

// ─── sendPO ──────────────────────────────────────────────────────────────────
/** Transition approved → sent. STUB the actual vendor send (email/WhatsApp to
 *  the vendor) — log it. */
export async function sendPO(
  tenantId: string,
  poId: string,
): Promise<ServiceResult<{ po: any; sentVia: string; stub: boolean }>> {
  const po = await db.restPurchaseOrder.findFirst({
    where: { id: poId, tenantId },
  })
  if (!po) return { success: false, error: "PO not found" }
  if (po.status !== "approved") {
    return {
      success: false,
      error: `PO is in status "${po.status}" — must be "approved" before sending`,
    }
  }

  const updated = await db.restPurchaseOrder.update({
    where: { id: poId },
    data: { status: "sent", sentAt: new Date() },
  })

  // STUB: log the email/WhatsApp that would be sent to the vendor.
  // Look up the vendor by vendorId — there's no Prisma relation defined on
  // RestPurchaseOrder, so we fetch the vendor row separately.
  let vendor: { name: string; email?: string | null; phone?: string | null } | null = null
  if (po.vendorId) {
    vendor = await db.restVendor.findUnique({
      where: { id: po.vendorId },
      select: { name: true, email: true, phone: true },
    })
  }
  const vendorLabel = vendor
    ? `${vendor.name} (${vendor.email || vendor.phone || "no-contact"})`
    : "no vendor assigned"
  console.log(
    `[po-service][stub] Sent PO ${po.poNumber} to vendor ${vendorLabel}. Total: ₹${po.totalAmount}`,
  )

  return {
    success: true,
    data: {
      po: updated,
      sentVia: vendor?.email ? "email" : vendor?.phone ? "whatsapp" : "log-only",
      stub: true,
    },
  }
}

// ─── recordGoodsReceipt ──────────────────────────────────────────────────────
/** Create a RestGoodsReceiptNote, mark discrepancies, update RestInventory
 *  .currentStock (positive delta, reason="receipt") AND unitCost (which
 *  triggers recomputeRecipeCostsForIngredient via the existing hook).
 *
 *  Transitions PO status:
 *    - "received" if all items fully received (receivedQty >= orderedQty).
 *    - "partially_received" if any item is short.
 *  If any receivedQty > orderedQty (over-delivery), we accept the full
 *  received quantity but flag hasDiscrepancy=true. */
export async function recordGoodsReceipt(
  tenantId: string,
  poId: string,
  receivedItems: ReceivedItemInput[],
  opts: { receivedBy?: string; notes?: string } = {},
): Promise<ServiceResult<GrnResult>> {
  const po = await db.restPurchaseOrder.findFirst({
    where: { id: poId, tenantId },
  })
  if (!po) return { success: false, error: "PO not found" }
  if (po.status !== "sent" && po.status !== "partially_received") {
    return {
      success: false,
      error: `PO is in status "${po.status}" — must be "sent" or "partially_received" before GRN`,
    }
  }

  const poItems = safeParseJson<
    Array<{ inventoryId: string; name: string; quantity: number; unitCost: number; amount: number; receivedQty: number }>
  >(po.items, [])

  // Validate the received items reference real PO lines.
  const poItemByInv = new Map(poItems.map((it) => [it.inventoryId, it]))
  for (const ri of receivedItems) {
    if (!poItemByInv.has(ri.inventoryId)) {
      return {
        success: false,
        error: `Inventory ${ri.inventoryId} is not on PO ${po.poNumber}`,
      }
    }
  }

  // Update PO items[] to record receivedQty.
  let hasDiscrepancy = false
  let allFullyReceived = true
  const updatedPoItems = poItems.map((it) => {
    const ri = receivedItems.find((r) => r.inventoryId === it.inventoryId)
    if (!ri) return it
    const newReceivedQty = round2(Number(it.receivedQty) + Number(ri.receivedQty))
    if (ri.receivedQty !== it.quantity) {
      // Discrepancy if received != ordered (short OR over-delivery).
      hasDiscrepancy = true
    }
    if (newReceivedQty < it.quantity) allFullyReceived = false
    return {
      ...it,
      receivedQty: newReceivedQty,
      ...(ri.unitCost !== undefined && ri.unitCost !== it.unitCost
        ? { unitCost: Number(ri.unitCost) }
        : {}),
    }
  })

  // Apply inventory updates — adjust stock + update unit cost.
  const inventoryUpdates: GrnResult["inventoryUpdates"] = []
  for (const ri of receivedItems) {
    const poLine = poItemByInv.get(ri.inventoryId)!
    const inv = await db.restInventory.findFirst({
      where: { id: ri.inventoryId, tenantId },
      select: { id: true, name: true, currentStock: true, unitCost: true },
    })
    if (!inv) continue

    const stockBefore = Number(inv.currentStock) || 0
    const unitCostBefore = Number(inv.unitCost) || 0
    const stockAfter = round2(stockBefore + Number(ri.receivedQty))
    const unitCostAfter =
      ri.unitCost !== undefined ? Number(ri.unitCost) : poLine.unitCost

    // 1. Adjust stock (positive delta, reason="receipt" — does NOT log to
    //    wastage per inventory-service.adjustStock contract).
    await adjustStock(tenantId, ri.inventoryId, Number(ri.receivedQty), "receipt", {
      branchId: po.branchId,
      notes: `GRN against PO ${po.poNumber}`,
      loggedBy: opts.receivedBy || null,
    })

    // 2. Update unit cost (triggers recomputeRecipeCostsForIngredient when
    //    the cost changed). updateInventoryItem is idempotent — if cost is
    //    unchanged, no recompute is triggered.
    let recipeCostRecomputed = false
    if (ri.unitCost !== undefined && Number(ri.unitCost) !== unitCostBefore) {
      await updateInventoryItem(tenantId, ri.inventoryId, { unitCost: Number(ri.unitCost) })
      recipeCostRecomputed = true
    }

    inventoryUpdates.push({
      inventoryId: ri.inventoryId,
      name: inv.name,
      stockBefore,
      stockAfter,
      unitCostBefore,
      unitCostAfter,
      recipeCostRecomputed,
    })
  }

  // Compute GRN's totalReceivedAmount (sum of receivedQty × unitCost).
  const totalReceivedAmount = round2(
    receivedItems.reduce((s, ri) => {
      const poLine = poItemByInv.get(ri.inventoryId)!
      const unitCost = ri.unitCost !== undefined ? Number(ri.unitCost) : poLine.unitCost
      return s + Number(ri.receivedQty) * unitCost
    }, 0),
  )

  // Create the GRN record.
  const grn = await db.restGoodsReceiptNote.create({
    data: {
      tenantId,
      purchaseOrderId: poId,
      branchId: po.branchId,
      receivedItems: JSON.stringify(
        receivedItems.map((ri) => ({
          inventoryId: ri.inventoryId,
          orderedQty: ri.orderedQty,
          receivedQty: Number(ri.receivedQty),
          discrepancy: Number(ri.receivedQty) !== ri.orderedQty,
          notes: ri.notes || null,
        })),
      ),
      totalReceivedAmount,
      receivedBy: opts.receivedBy || null,
      notes: opts.notes || null,
      hasDiscrepancy,
    },
  })

  // Transition PO status.
  const newStatus = allFullyReceived ? "received" : "partially_received"
  const updated = await db.restPurchaseOrder.update({
    where: { id: poId },
    data: {
      status: newStatus,
      items: JSON.stringify(updatedPoItems),
    },
  })

  return {
    success: true,
    data: {
      grn,
      po: updated,
      inventoryUpdates,
      hasDiscrepancy,
      newStatus,
    },
  }
}

// ─── listPOs ─────────────────────────────────────────────────────────────────
/** List POs with optional status / vendorId / branchId filter. Newest first. */
export async function listPOs(
  tenantId: string,
  filter: ListPOsFilter = {},
): Promise<ServiceResult<{ pos: any[]; total: number; limit: number; offset: number }>> {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.vendorId) where.vendorId = filter.vendorId
  if (filter.branchId) where.branchId = filter.branchId
  const limit = Math.max(1, Math.min(filter.limit ?? 50, 200))
  const offset = Math.max(0, filter.offset ?? 0)

  const [pos, total] = await Promise.all([
    db.restPurchaseOrder.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.restPurchaseOrder.count({ where }),
  ])

  return {
    success: true,
    data: { pos, total, limit, offset },
  }
}

// ─── getPO ───────────────────────────────────────────────────────────────────
/** Full PO + its GRNs. */
export async function getPO(
  tenantId: string,
  poId: string,
): Promise<ServiceResult<{ po: any; grns: any[]; vendor: any }>> {
  const po = await db.restPurchaseOrder.findFirst({
    where: { id: poId, tenantId },
  })
  if (!po) return { success: false, error: "PO not found" }
  let vendor: any = null
  if (po.vendorId) {
    vendor = await db.restVendor.findUnique({ where: { id: po.vendorId } })
  }
  const grns = await db.restGoodsReceiptNote.findMany({
    where: { purchaseOrderId: poId },
    orderBy: { receivedAt: "desc" },
  })
  return { success: true, data: { po, vendor, grns } }
}
