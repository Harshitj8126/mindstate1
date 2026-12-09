// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 2 — Order Service (canonical unified order object).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §3 (Unified Booking & Ordering Flow) + §6 (KDS) + §9 (Online
// Ordering) — the order pipeline that every channel flows through:
//
//   createOrder  →  confirmOrder  →  updateOrderStatus transitions  →  cancel
//                         │
//                         ▔──── splitOrderIntoKdsTickets (one ticket / station)
//
// Build prompt non-negotiable #1: ONE canonical order object regardless of
// channel (dine_in|takeaway|delivery|aggregator|chatbot|website|instagram).
// The channel field tags the origin; everything else flows through one KDS
// queue + one (Phase 3) inventory-deduction path.
//
// Build prompt non-negotiable #5: AI chatbot must NEVER confirm an order the
// kitchen cannot fulfil. confirmOrder checks (a) kitchen capacity (count of
// active RestKdsTicket rows for this tenant+branch, capped at 50) and
// (b) for dine-in orders, that the table soft-lock is still valid.
//
// GST is DEFERRED to Phase 3 (channel-aware GST is part of POS checkout). For
// Phase 2, gstRate=0, gstAmount=0. Aggregator orders carry aggregatorGstIncl=true
// so Phase 3 knows to skip restaurant-side GST output.
//
// All functions return ServiceResult<T> (matching salon-waitlist.ts pattern)
// so API routes can map straight to HTTP 4xx/5xx without try/catch noise.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { ensureDefaultBrand } from "./menu-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export type OrderChannel =
  | "dine_in"
  | "takeaway"
  | "delivery"
  | "aggregator"
  | "chatbot"
  | "website"
  | "instagram"

export type OrderStatus =
  | "new"
  | "confirmed"
  | "preparing"
  | "ready"
  | "served"
  | "dispatched"
  | "completed"
  | "cancelled"
  | "no-show"

export type KdsStation = "grill" | "fry" | "salad" | "dessert" | "bar" | "main"

export type AggregatorPlatform = "zomato" | "swiggy" | "magicpin" | "own"

/** Item shape in the order's `items` JSON column. */
export interface OrderItem {
  menuItemId: string
  name: string
  quantity: number
  unitPrice: number // resolved at sale time (channel-aware via applyChannelPricing)
  modifiers: Array<{ name: string; priceDelta: number }>
  station: KdsStation
  courseNumber?: number // default 1 — multi-course dine-in sequencing
  recipeCostAtSaleTime: number // snapshot for margin reporting
  status: "pending" | "cooking" | "ready" | "served" | "dispatched"
}

export interface CreateOrderInput {
  brandId?: string
  branchId?: string
  tableId?: string
  channel: OrderChannel
  aggregatorPlatform?: AggregatorPlatform
  aggregatorOrderId?: string
  customerName?: string
  customerPhone?: string
  customerEmail?: string
  items: Array<{
    menuItemId: string
    quantity: number
    modifiers?: Array<{ name: string; priceDelta: number }>
    courseNumber?: number
  }>
  discountAmount?: number
  discountReason?: string
  serviceChargePct?: number
  reservationId?: string
  conversationId?: string
  createdBy?: string
  notes?: string
  // Optional override of aggregator commission pct (Phase 3 will compute from
  // the platform config; for Phase 2 the caller may pass it explicitly).
  sourceChannelCommissionPct?: number
}

export interface CreatedOrder {
  order: any
  kdsTickets: any[]
  /** Wave 5 (REST-GAP-W5) — allergen guard (PRD §17.1). Surfaced as a
   *  field `allergenWarnings: [{itemName, allergens}]` in the order response
   *  so the frontend/chatbot can display the warning. The order is NOT
   *  blocked — the customer should be informed, not prevented. */
  allergenWarnings?: Array<{ itemName: string; allergens: string[] }>
}

export interface ListOrdersFilters {
  channel?: OrderChannel
  status?: OrderStatus
  brandId?: string
  branchId?: string
  dateFrom?: Date
  dateTo?: Date
  limit?: number
  offset?: number
}

// ─── Constants (build prompt non-negotiable #5) ──────────────────────────────

/** Max simultaneous active tickets (status in new|cooking) per kitchen before
 *  confirmOrder rejects with 409. 50 is a sane capacity for a single kitchen. */
export const KITCHEN_CAPACITY_THRESHOLD = 50

/** Soft-lock hold duration in minutes (matches MindStack booking engine). */
export const TABLE_HOLD_MINUTES = 5

const VALID_CHANNELS: ReadonlySet<OrderChannel> = new Set([
  "dine_in",
  "takeaway",
  "delivery",
  "aggregator",
  "chatbot",
  "website",
  "instagram",
])

const VALID_STATIONS: ReadonlySet<KdsStation> = new Set([
  "grill",
  "fry",
  "salad",
  "dessert",
  "bar",
  "main",
])

// ─── Helpers ─────────────────────────────────────────────────────────────────

function parseJSON<T = any>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

/** PRD §5.1 + §9.2 — channel-aware pricing.
 *  Uses channelPricing JSON if the channel is listed (e.g., aggregator: 260
 *  when base price is 220); else falls back to the default `price`. */
export function applyChannelPricing(
  menuItem: { price: number; channelPricing?: string | null },
  channel: OrderChannel,
): number {
  if (menuItem.channelPricing) {
    const overrides = parseJSON<Record<string, number> | null>(
      menuItem.channelPricing,
      null,
    )
    if (overrides && typeof overrides[channel] === "number") {
      return overrides[channel] as number
    }
  }
  return menuItem.price
}

/** ORD-YYYY-NNNN — sequential per-tenant per-year. */
async function generateOrderNumber(tenantId: string): Promise<string> {
  const year = new Date().getFullYear()
  // Count existing orders for this tenant in this calendar year.
  const yearStart = new Date(`${year}-01-01T00:00:00.000Z`)
  const yearEnd = new Date(`${year + 1}-01-01T00:00:00.000Z`)
  const count = await db.restOrder.count({
    where: {
      tenantId,
      placedAt: { gte: yearStart, lt: yearEnd },
    },
  })
  const seq = String(count + 1).padStart(4, "0")
  return `ORD-${year}-${seq}`
}

function validateStation(s: string | null | undefined): KdsStation {
  if (s && VALID_STATIONS.has(s as KdsStation)) return s as KdsStation
  return "main"
}

// ─── createOrder ─────────────────────────────────────────────────────────────
// Build prompt non-negotiable #1: ONE canonical order object regardless of
// channel. Validates channel enum, generates orderNumber, resolves unitPrice
// (channel-aware), snapshots recipeCostAtSaleTime, computes subtotal +
// serviceChargeAmount. GST is DEFERRED to Phase 3 (gstRate=0).
//
// NOTE: This function CREATES the order but does NOT auto-confirm it. A
// separate confirmOrder call is required (so the AI/owner can show a preview
// before committing, and so we can run the kitchen-capacity + table-hold
// checks at the actual moment of confirmation). The KDS tickets are generated
// at confirm time (not create time) so the kitchen queue reflects only
// committed orders.
export async function createOrder(
  tenantId: string,
  input: CreateOrderInput,
): Promise<ServiceResult<CreatedOrder>> {
  // ── Validate channel ─────────────────────────────────────────────────────
  if (!input.channel || !VALID_CHANNELS.has(input.channel)) {
    return {
      success: false,
      error: `Invalid channel "${input.channel}". Must be one of: ${[...VALID_CHANNELS].join(", ")}`,
    }
  }

  // ── Validate items ───────────────────────────────────────────────────────
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { success: false, error: "Order must contain at least one item" }
  }
  for (const it of input.items) {
    if (!it.menuItemId || typeof it.quantity !== "number" || it.quantity < 1) {
      return {
        success: false,
        error: `Invalid item: menuItemId=${it.menuItemId} quantity=${it.quantity}`,
      }
    }
  }

  // ── Aggregator-channel enforcement ───────────────────────────────────────
  if (input.channel === "aggregator") {
    if (!input.aggregatorPlatform) {
      return {
        success: false,
        error: "aggregatorPlatform is required when channel=aggregator",
      }
    }
    if (!input.aggregatorOrderId) {
      return {
        success: false,
        error: "aggregatorOrderId is required when channel=aggregator",
      }
    }
  }

  // ── Resolve menu items (single round-trip) ───────────────────────────────
  const menuItemIds = [...new Set(input.items.map((i) => i.menuItemId))]
  const menuItems = await db.restMenuItem.findMany({
    where: { id: { in: menuItemIds }, tenantId },
    select: {
      id: true,
      name: true,
      price: true,
      channelPricing: true,
      station: true,
      prepTime: true,
      recipeCost: true,
      availableChannels: true,
      isAvailable: true,
      // Wave 5 (REST-GAP-W5) — allergen guard (PRD §17.1).
      allergens: true,
    },
  })
  const menuById = new Map(menuItems.map((m) => [m.id, m]))
  for (const it of input.items) {
    const m = menuById.get(it.menuItemId)
    if (!m) {
      return { success: false, error: `Menu item ${it.menuItemId} not found` }
    }
    if (!m.isAvailable) {
      return { success: false, error: `Menu item "${m.name}" is unavailable` }
    }
    // Channel availability check
    const channels = parseJSON<string[] | null>(m.availableChannels, null)
    if (channels && channels.length > 0 && !channels.includes(input.channel)) {
      return {
        success: false,
        error: `Menu item "${m.name}" is not available on channel ${input.channel}`,
      }
    }
  }

  // ── Build order items (resolve unitPrice channel-aware + snapshot cost) ───
  const orderItems: OrderItem[] = input.items.map((it) => {
    const m = menuById.get(it.menuItemId)!
    const unitPrice = applyChannelPricing(m, input.channel)
    const modifiers = (it.modifiers || []).map((mod) => ({
      name: mod.name,
      priceDelta: Number(mod.priceDelta) || 0,
    }))
    return {
      menuItemId: m.id,
      name: m.name,
      quantity: it.quantity,
      unitPrice,
      modifiers,
      station: validateStation(m.station),
      courseNumber: it.courseNumber && it.courseNumber > 0 ? it.courseNumber : 1,
      recipeCostAtSaleTime: Number(m.recipeCost) || 0,
      status: "pending" as const,
    }
  })

  // ── Financials: subtotal + discount + service charge ─────────────────────
  const itemsSubtotal = orderItems.reduce((sum, it) => {
    const modifierDelta = it.modifiers.reduce((s, m) => s + m.priceDelta, 0)
    return sum + (it.unitPrice + modifierDelta) * it.quantity
  }, 0)
  const discountAmount = Math.min(Number(input.discountAmount) || 0, itemsSubtotal)
  const serviceChargePct = Math.max(0, Number(input.serviceChargePct) || 0)
  const serviceChargeAmount = ((itemsSubtotal - discountAmount) * serviceChargePct) / 100

  // GST is DEFERRED to Phase 3 — leave gstRate=0, gstAmount=0.
  const gstRate = 0
  const gstAmount = 0

  const totalAmount = itemsSubtotal - discountAmount + serviceChargeAmount + gstAmount

  // Aggregator commission snapshot
  let sourceChannelCommissionPct: number | null = null
  let sourceChannelCommissionAmount: number | null = null
  let netPayableAfterCommission: number | null = null
  if (input.channel === "aggregator" && input.sourceChannelCommissionPct != null) {
    sourceChannelCommissionPct = Math.max(0, Number(input.sourceChannelCommissionPct))
    sourceChannelCommissionAmount = (totalAmount * sourceChannelCommissionPct) / 100
    netPayableAfterCommission = totalAmount - sourceChannelCommissionAmount
  }

  // ── Generate order number ────────────────────────────────────────────────
  const orderNumber = await generateOrderNumber(tenantId)

  // ── Resolve brandId (Wave 1 — non-negotiable #2) ───────────────────────────
  // Build prompt non-negotiable #2: "every RestOrder has brandId populated on
  // creation". The pre-Wave-1 code accepted `brandId: input.brandId || null`,
  // which left RestOrder rows with brandId=null when the caller didn't pass
  // one (e.g. aggregator webhook orders + chatbot orders). Wave 1 auto-
  // resolves brandId via menu-service.ensureDefaultBrand — fetching the
  // tenant's first active brand (creating "Main Brand" if none) so the order
  // is never created with null brandId. Same pattern as menu-service.createMenuItem.
  let brandId = input.brandId
  if (!brandId) {
    try {
      const def = await ensureDefaultBrand(tenantId)
      brandId = def.id
    } catch (e) {
      console.error("[order-service] ensureDefaultBrand failed:", e)
      // Fall back to null only if ensureDefaultBrand itself threw — this
      // preserves createOrder's pre-Wave-1 behavior in the very rare case
      // where the brand lookup fails. In practice ensureDefaultBrand is
      // idempotent + always succeeds for an active tenant.
    }
  }

  // ── Persist ──────────────────────────────────────────────────────────────
  const order = await db.restOrder.create({
    data: {
      tenantId,
      orderNumber,
      brandId: brandId || null,
      branchId: input.branchId || null,
      tableId: input.tableId || null,
      channel: input.channel,
      aggregatorPlatform: input.aggregatorPlatform || null,
      aggregatorOrderId: input.aggregatorOrderId || null,
      customerName: input.customerName || null,
      customerPhone: input.customerPhone || null,
      customerEmail: input.customerEmail || null,
      items: JSON.stringify(orderItems),
      subtotal: itemsSubtotal,
      discountAmount,
      discountReason: input.discountReason || null,
      serviceChargePct,
      serviceChargeAmount,
      gstRate,
      gstAmount,
      aggregatorGstIncl: input.channel === "aggregator",
      totalAmount,
      sourceChannelCommissionPct,
      sourceChannelCommissionAmount,
      netPayableAfterCommission,
      paymentStatus: "pending",
      status: "new",
      reservationId: input.reservationId || null,
      conversationId: input.conversationId || null,
      createdBy: input.createdBy || null,
      notes: input.notes || null,
    },
  })

  // KDS tickets are NOT generated at create time — only at confirm time.
  // The caller gets an empty kdsTickets array here so it can show the preview
  // before committing the kitchen capacity check.

  // ── Wave 5 (REST-GAP-W5) — allergen guard (PRD §17.1) ───────────────────
  // For each item with allergens set, check if the order's customer has a
  // RestGuestProfile with allergenAvoid matching any of the item's allergens.
  // If so, log a warning (don't block the order — the customer should be
  // informed, not prevented). Surface as `allergenWarnings` in the response.
  const allergenWarnings: Array<{ itemName: string; allergens: string[] }> = []
  if (input.customerPhone) {
    // Items with non-empty allergens.
    const itemsWithAllergens = menuItems
      .map((m) => {
        const a = parseJSON<string[] | null>(m.allergens, null)
        return a && a.length > 0 ? { id: m.id, name: m.name, allergens: a } : null
      })
      .filter((x): x is { id: string; name: string; allergens: string[] } => x !== null)

    if (itemsWithAllergens.length > 0) {
      // Look up the guest profile by phone — allergenAvoid field.
      const guest = await db.restGuestProfile.findFirst({
        where: { tenantId, phone: input.customerPhone.trim() },
        select: { allergenAvoid: true },
      })
      if (guest?.allergenAvoid) {
        const avoid = parseJSON<string[]>(guest.allergenAvoid, [])
        if (avoid.length > 0) {
          const avoidLower = new Set(avoid.map((a) => a.toLowerCase()))
          for (const it of itemsWithAllergens) {
            const matched = it.allergens.filter((a) =>
              avoidLower.has(a.toLowerCase()),
            )
            if (matched.length > 0) {
              allergenWarnings.push({
                itemName: it.name,
                allergens: matched,
              })
            }
          }
        }
      }
    }
  }

  return {
    success: true,
    data: { order, kdsTickets: [], allergenWarnings },
  }
}

// ─── confirmOrder ───────────────────────────────────────────────────────────
// Build prompt non-negotiable #5 — capacity check before commit.
//   1. Count active KDS tickets for this tenant+branch (status new|cooking).
//      If >= KITCHEN_CAPACITY_THRESHOLD → 409 "Kitchen at capacity".
//   2. For dine-in orders with a tableId, verify the table is still held for
//      this reservation (status='reserved' AND heldUntil > now AND
//      heldByReservation matches the order's reservationId). If the soft-lock
//      expired → 409 "Table hold expired".
//   3. On success: set status='confirmed', confirmedAt=now(), generate KDS
//      tickets via splitOrderIntoKdsTickets.
export async function confirmOrder(
  tenantId: string,
  orderId: string,
): Promise<ServiceResult<{ order: any; kdsTickets: any[] }>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
  })
  if (!order) return { success: false, error: "Order not found" }
  if (order.status !== "new") {
    return { success: false, error: `Order is in status "${order.status}" — cannot confirm` }
  }

  // ── Kitchen capacity check ───────────────────────────────────────────────
  const activeTicketCount = await db.restKdsTicket.count({
    where: {
      tenantId,
      branchId: order.branchId || null,
      status: { in: ["new", "cooking"] },
    },
  })
  if (activeTicketCount >= KITCHEN_CAPACITY_THRESHOLD) {
    return {
      success: false,
      error: "Kitchen at capacity — please retry in a few minutes.",
    }
  }

  // ── Dine-in table hold check ─────────────────────────────────────────────
  if (order.channel === "dine_in" && order.tableId) {
    const table = await db.restTable.findFirst({
      where: { id: order.tableId, tenantId },
      select: { id: true, status: true, heldUntil: true, heldByReservation: true },
    })
    if (!table) {
      return { success: false, error: "Table not found" }
    }
    const now = new Date()
    const holdValid =
      table.status === "reserved" &&
      table.heldUntil &&
      table.heldUntil > now &&
      order.reservationId &&
      table.heldByReservation === order.reservationId
    if (!holdValid) {
      return {
        success: false,
        error: "Table hold expired — please rebook.",
      }
    }
  }

  // ── Generate KDS tickets (one per station) ───────────────────────────────
  const splitResult = await splitOrderIntoKdsTickets(tenantId, order)
  if (!splitResult.success) {
    return { success: false, error: splitResult.error }
  }

  // ── Mark confirmed ──────────────────────────────────────────────────────
  const updated = await db.restOrder.update({
    where: { id: orderId },
    data: {
      status: "confirmed",
      confirmedAt: new Date(),
    },
  })

  return { success: true, data: { order: updated, kdsTickets: splitResult.data } }
}

// ─── splitOrderIntoKdsTickets ────────────────────────────────────────────────
// PRD §6.2 — groups items by station; one RestKdsTicket per station with at
// least one item. expectedPrepMinutes = max(item prepTimes in that station),
// capped at 30. For multi-course dine-in orders, later courses' tickets get
// holdUntilCourse set so they're held in the KDS queue (PRD §6.2 course
// sequencing).
//
// Wave 1 (REST-GAP-W1) — non-negotiable #2: copy the resolved brandId to each
// KDS ticket. If the parent order's brandId is null (legacy row created before
// Wave 1's brandId-enforcement fix), re-resolve via ensureDefaultBrand so the
// ticket is never created with null brandId.
export async function splitOrderIntoKdsTickets(
  tenantId: string,
  order: any,
): Promise<ServiceResult<any[]>> {
  const items: OrderItem[] = parseJSON<OrderItem[]>(order.items, [])
  if (items.length === 0) {
    return { success: false, error: "Order has no items" }
  }

  // Lookup menu items for prepTime (not stored on the order item JSON to keep
  // it lean — but we have menuItemId so we can resolve fresh).
  const menuItemIds = [...new Set(items.map((i) => i.menuItemId))]
  const menuItems = await db.restMenuItem.findMany({
    where: { id: { in: menuItemIds } },
    select: { id: true, prepTime: true },
  })
  const prepTimeById = new Map(menuItems.map((m) => [m.id, m.prepTime || 15]))

  // ── Wave 1: resolve brandId for the KDS tickets ──────────────────────────
  // Prefer the order's brandId; if null (legacy row), re-resolve via
  // ensureDefaultBrand — non-negotiable #2: every RestKdsTicket carries brandId.
  let ticketBrandId = order.brandId
  if (!ticketBrandId) {
    try {
      const def = await ensureDefaultBrand(tenantId)
      ticketBrandId = def.id
    } catch {
      // leave as null if ensureDefaultBrand failed (very rare)
    }
  }

  // ── Group items by station ───────────────────────────────────────────────
  const byStation = new Map<KdsStation, OrderItem[]>()
  for (const it of items) {
    const station = it.station || "main"
    if (!byStation.has(station)) byStation.set(station, [])
    byStation.get(station)!.push(it)
  }

  // Determine the max course number across the order (for hold-until logic).
  const maxCourse = items.reduce((mx, it) => Math.max(mx, it.courseNumber || 1), 1)

  const tickets: any[] = []
  for (const [station, stationItems] of byStation.entries()) {
    const maxPrep = stationItems.reduce((mx, it) => {
      const p = prepTimeById.get(it.menuItemId) ?? 15
      return Math.max(mx, p)
    }, 0)
    const expectedPrepMinutes = Math.min(30, Math.max(1, maxPrep))

    // Course sequencing — for multi-course dine-in orders, later courses are
    // held until the previous course's ticket is bumped to "ready".
    const courseNumber = Math.min(...stationItems.map((i) => i.courseNumber || 1))
    const holdUntilCourse =
      order.channel === "dine_in" && courseNumber > 1 && maxCourse > 1
        ? courseNumber - 1
        : null

    const ticket = await db.restKdsTicket.create({
      data: {
        tenantId,
        orderId: order.id,
        brandId: ticketBrandId || null,
        branchId: order.branchId || null,
        station,
        items: JSON.stringify(
          stationItems.map((it) => ({
            menuItemId: it.menuItemId,
            name: it.name,
            quantity: it.quantity,
            modifiers: it.modifiers,
            status: "pending",
          })),
        ),
        status: "new",
        expectedPrepMinutes,
        courseNumber,
        holdUntilCourse,
      },
    })
    tickets.push(ticket)
  }

  return { success: true, data: tickets }
}

// ─── cancelOrder ─────────────────────────────────────────────────────────────
// Sets status='cancelled', cancelledAt=now, cancelReason=reason. Releases
// the table soft-lock if the order had one.
export async function cancelOrder(
  tenantId: string,
  orderId: string,
  reason: string,
  actorId?: string,
): Promise<ServiceResult<any>> {
  const order = await db.restOrder.findFirst({ where: { id: orderId, tenantId } })
  if (!order) return { success: false, error: "Order not found" }
  if (order.status === "cancelled") {
    return { success: false, error: "Order is already cancelled" }
  }
  if (order.status === "completed" || order.status === "dispatched") {
    return {
      success: false,
      error: `Cannot cancel order in status "${order.status}"`,
    }
  }

  // Release the table soft-lock if any
  if (order.tableId && order.reservationId) {
    await db.restTable
      .update({
        where: { id: order.tableId },
        data: {
          status: "open",
          heldUntil: null,
          heldByReservation: null,
          currentOrderId: null,
        },
      })
      .catch(() => {})
  }

  const updated = await db.restOrder.update({
    where: { id: orderId },
    data: {
      status: "cancelled",
      cancelledAt: new Date(),
      cancelReason: reason,
    },
  })

  // Cancel any active KDS tickets for this order
  await db.restKdsTicket
    .updateMany({
      where: {
        orderId,
        status: { in: ["new", "cooking"] },
      },
      data: { status: "recalled", recalledAt: new Date() },
    })
    .catch(() => {})

  void actorId // actorId is reserved for future audit log
  return { success: true, data: updated }
}

// ─── updateOrderStatus ───────────────────────────────────────────────────────
// Transitions new → confirmed → preparing → ready → served|dispatched →
// completed with validation. For delivery/aggregator, sets dispatchedAt; for
// dine-in, sets completedAt when status='served' (PRD §3.1 — dine-in flows
// served → completed immediately once the bill is settled in Phase 3).
const VALID_TRANSITIONS: Record<string, OrderStatus[]> = {
  new: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["served", "dispatched", "cancelled"],
  served: ["completed", "cancelled"],
  dispatched: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  "no-show": [],
}

export async function updateOrderStatus(
  tenantId: string,
  orderId: string,
  newStatus: OrderStatus,
  actorId?: string,
): Promise<ServiceResult<any>> {
  const order = await db.restOrder.findFirst({ where: { id: orderId, tenantId } })
  if (!order) return { success: false, error: "Order not found" }

  const allowed = VALID_TRANSITIONS[order.status] || []
  if (!allowed.includes(newStatus)) {
    return {
      success: false,
      error: `Invalid transition from "${order.status}" to "${newStatus}"`,
    }
  }

  const now = new Date()
  const patch: any = { status: newStatus }
  if (newStatus === "preparing") patch.prepStartedAt = now
  if (newStatus === "ready") patch.readyAt = now
  if (newStatus === "dispatched") patch.dispatchedAt = now
  if (newStatus === "served") patch.completedAt = now
  if (newStatus === "completed") patch.completedAt = now
  if (newStatus === "cancelled") {
    patch.cancelledAt = now
  }

  const updated = await db.restOrder.update({ where: { id: orderId }, data: patch })
  void actorId
  return { success: true, data: updated }
}

// ─── getOrder ────────────────────────────────────────────────────────────────
// Returns the full order with KDS tickets + table + brand + branch.
export async function getOrder(
  tenantId: string,
  orderId: string,
): Promise<ServiceResult<any>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    include: {
      kdsTickets: true,
      table: true,
      brand: true,
      branch: true,
    },
  })
  if (!order) return { success: false, error: "Order not found" }
  return { success: true, data: order }
}

// ─── listOrders ──────────────────────────────────────────────────────────────
// Paginated list with optional filters: channel, status, brandId, branchId,
// dateFrom, dateTo.
export async function listOrders(
  tenantId: string,
  filters: ListOrdersFilters = {},
): Promise<ServiceResult<{ orders: any[]; total: number; limit: number; offset: number }>> {
  const where: any = { tenantId }
  if (filters.channel) where.channel = filters.channel
  if (filters.status) where.status = filters.status
  if (filters.brandId) where.brandId = filters.brandId
  if (filters.branchId) where.branchId = filters.branchId
  if (filters.dateFrom || filters.dateTo) {
    where.placedAt = {}
    if (filters.dateFrom) where.placedAt.gte = filters.dateFrom
    if (filters.dateTo) where.placedAt.lte = filters.dateTo
  }
  const limit = Math.max(1, Math.min(filters.limit ?? 50, 200))
  const offset = Math.max(0, filters.offset ?? 0)

  const [orders, total] = await Promise.all([
    db.restOrder.findMany({
      where,
      orderBy: { placedAt: "desc" },
      take: limit,
      skip: offset,
      include: { kdsTickets: { select: { id: true, station: true, status: true } } },
    }),
    db.restOrder.count({ where }),
  ])

  return { success: true, data: { orders, total, limit, offset } }
}
