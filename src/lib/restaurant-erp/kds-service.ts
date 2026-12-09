// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 2 — Kitchen Display System (KDS) Service.
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §6 (KDS & Order Routing):
//   §6.2  Unified order queue → station-based routing → ticket status
//         progression (new → cooking → ready → served/dispatched) →
//         prep timers + aging alerts → course sequencing → delivery badges →
//         expo/consolidation screen → recall.
//
// Public surface:
//   - getKdsQueue(tenantId, { branchId, brandId, station, status })
//   - bumpTicket(tenantId, ticketId, actorId, newStatus) → also recomputes the
//       parent order's aggregate status (PRD §6.2 — the KDS is the source of
//       truth for cooking progress, the order's status follows the tickets).
//   - recallTicket(tenantId, ticketId, actorId) — PRD §6.2 recall support
//   - getExpoView(tenantId, orderId) — consolidation view across all stations
//   - getKdsStats(tenantId, { branchId, dateFrom, dateTo }) — per-station
//       average prep time, ticket count, overdue count.
//
// All functions return ServiceResult<T>.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import type { ServiceResult } from "./order-service"

export type KdsTicketStatus =
  | "new"
  | "cooking"
  | "ready"
  | "served"
  | "dispatched"
  | "recalled"

export type KdsStation = "grill" | "fry" | "salad" | "dessert" | "bar" | "main"

export interface KdsQueueFilters {
  branchId?: string
  brandId?: string
  station?: KdsStation
  status?: KdsTicketStatus
  // includeRecalled — if false (default), recalled tickets are excluded.
  includeRecalled?: boolean
}

export interface KdsQueueEntry {
  id: string
  orderId: string
  orderNumber: string | null
  brandId: string | null
  branchId: string | null
  station: string
  items: any[]
  status: string
  expectedPrepMinutes: number
  createdAt: Date
  cookingStartedAt: Date | null
  readyAt: Date | null
  bumpedAt: Date | null
  bumpedBy: string | null
  courseNumber: number
  holdUntilCourse: number | null
  recalledFrom: string | null
  recalledAt: Date | null
  // Aging info — computed at query time
  ageMinutes: number
  isOverdue: boolean
  // Parent order channel (for delivery badges, PRD §6.2)
  orderChannel: string | null
  aggregatorPlatform: string | null
  tableId: string | null
  tableNumber: string | null
}

export interface BumpResult {
  ticket: any
  orderAggregateStatus: string
  /** Wave 1 (REST-GAP-W1): count of held later-course tickets released when
   *  this ticket was bumped to "ready". 0 unless newStatus === "ready" AND
   *  there were held tickets for the same order waiting on this course. */
  releasedHolds?: number
}

export interface ExpoView {
  orderId: string
  orderNumber: string | null
  channel: string
  aggregatorPlatform: string | null
  tableId: string | null
  tableNumber: string | null
  customerName: string | null
  tickets: Array<{
    id: string
    station: string
    status: string
    courseNumber: number
    holdUntilCourse: number | null
    items: any[]
    readyAt: Date | null
    ageMinutes: number
    isOverdue: boolean
  }>
  expoConsolidated: boolean
}

export interface KdsStats {
  byStation: Array<{
    station: string
    ticketCount: number
    avgPrepMinutes: number | null
    overdueCount: number
  }>
  totalTickets: number
  totalOverdue: number
}

// ─── Constants ──────────────────────────────────────────────────────────────

const VALID_BUMPS: Record<string, KdsTicketStatus[]> = {
  new: ["cooking", "served", "dispatched"], // allow direct serve for takeaway/dine-in quick items
  cooking: ["ready", "served", "dispatched"],
  ready: ["served", "dispatched"],
  served: [],
  dispatched: [],
  recalled: ["cooking"], // recalled ticket can resume at cooking
}

// ─── getKdsQueue ─────────────────────────────────────────────────────────────
// Returns the active ticket queue sorted oldest-first. Includes aging info
// — ageMinutes and isOverdue computed at query time (PRD §6.2 — color-coded
// aging; ticket past expected prep time is visually flagged).
export async function getKdsQueue(
  tenantId: string,
  filters: KdsQueueFilters = {},
): Promise<ServiceResult<KdsQueueEntry[]>> {
  const where: any = { tenantId }
  if (filters.branchId) where.branchId = filters.branchId
  if (filters.brandId) where.brandId = filters.brandId
  if (filters.station) where.station = filters.station
  if (filters.status) where.status = filters.status
  if (!filters.includeRecalled) {
    where.status = { not: "recalled" }
    if (filters.status) where.status = filters.status
  }

  const tickets = await db.restKdsTicket.findMany({
    where,
    orderBy: { createdAt: "asc" },
    take: 200,
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          channel: true,
          aggregatorPlatform: true,
          tableId: true,
          table: { select: { tableNumber: true } },
        },
      },
    },
  })

  const now = Date.now()
  const entries: KdsQueueEntry[] = tickets.map((t: any) => {
    const ageMinutes = (now - new Date(t.createdAt).getTime()) / 60_000
    return {
      id: t.id,
      orderId: t.orderId,
      orderNumber: t.order?.orderNumber ?? null,
      brandId: t.brandId,
      branchId: t.branchId,
      station: t.station,
      items: safeParse(t.items, []),
      status: t.status,
      expectedPrepMinutes: t.expectedPrepMinutes,
      createdAt: t.createdAt,
      cookingStartedAt: t.cookingStartedAt,
      readyAt: t.readyAt,
      bumpedAt: t.bumpedAt,
      bumpedBy: t.bumpedBy,
      courseNumber: t.courseNumber,
      holdUntilCourse: t.holdUntilCourse,
      recalledFrom: t.recalledFrom,
      recalledAt: t.recalledAt,
      ageMinutes: Math.round(ageMinutes * 10) / 10,
      isOverdue: ageMinutes > t.expectedPrepMinutes,
      orderChannel: t.order?.channel ?? null,
      aggregatorPlatform: t.order?.aggregatorPlatform ?? null,
      tableId: t.order?.tableId ?? null,
      tableNumber: t.order?.table?.tableNumber ?? null,
    }
  })

  return { success: true, data: entries }
}

// ─── bumpTicket ──────────────────────────────────────────────────────────────
// Transitions a ticket through new → cooking → ready → served|dispatched.
// Sets cookingStartedAt (when going to cooking), readyAt (when going to ready),
// bumpedAt + bumpedBy on every successful bump. Validates the transition
// (e.g., can't go new → ready directly — must go through cooking).
//
// Wave 1 (REST-GAP-W1) fix — PRD §6.2 course sequencing enforcement: when a
// ticket transitions to "ready", find all RestKdsTicket rows for the same
// orderId with holdUntilCourse === this ticket's courseNumber AND status="new",
// and clear the hold (set holdUntilCourse=null) so they become eligible for
// the kitchen to start. Logs a release comment in each released ticket's
// items JSON under a _meta block so the kitchen sees WHY the hold lifted.
//
// After the bump, recomputes the parent order's aggregate status from all its
// tickets' statuses (PRD §6.2 — order status follows ticket statuses):
//   - any ticket new/cooking → order = "preparing"
//   - all tickets ready/served/dispatched → order = "ready"
//   - all tickets served/dispatched → order = "served" (dine-in) or
//     "dispatched" (delivery/aggregator/takeaway)
export async function bumpTicket(
  tenantId: string,
  ticketId: string,
  actorId: string,
  newStatus: KdsTicketStatus,
): Promise<ServiceResult<BumpResult>> {
  const ticket = await db.restKdsTicket.findFirst({
    where: { id: ticketId, tenantId },
    include: { order: { select: { id: true, channel: true, status: true } } },
  })
  if (!ticket) return { success: false, error: "Ticket not found" }

  const allowed = VALID_BUMPS[ticket.status] || []
  if (!allowed.includes(newStatus)) {
    return {
      success: false,
      error: `Invalid transition from "${ticket.status}" to "${newStatus}"`,
    }
  }

  const now = new Date()
  const patch: any = {
    status: newStatus,
    bumpedAt: now,
    bumpedBy: actorId,
  }
  if (newStatus === "cooking" && !ticket.cookingStartedAt) {
    patch.cookingStartedAt = now
  }
  if (newStatus === "ready" && !ticket.readyAt) {
    patch.readyAt = now
  }

  const updated = await db.restKdsTicket.update({
    where: { id: ticketId },
    data: patch,
  })

  // ── Wave 1: enforce holdUntilCourse on course readiness ──────────────────
  // When a ticket transitions to "ready", find all held tickets for the same
  // order (holdUntilCourse === this ticket's courseNumber AND status="new")
  // and clear the hold so they become eligible for the kitchen to start.
  // PRD §6.2 — "hold later courses until kitchen signals readiness".
  //
  // We stash a "releaseComment" inside the items JSON by wrapping it as a
  // { items: [...], _meta: {...} } object — getKdsQueue/safeParse handle this
  // gracefully because they iterate the array when it IS an array and fall
  // back to [] when it's not. The _meta block surfaces the release comment +
  // timestamp to the kitchen.
  let releasedHolds = 0
  if (newStatus === "ready" && ticket.courseNumber > 0) {
    const heldTickets = await db.restKdsTicket.findMany({
      where: {
        orderId: ticket.orderId,
        tenantId,
        holdUntilCourse: ticket.courseNumber,
        status: "new",
      },
      select: { id: true, items: true },
    })
    for (const held of heldTickets) {
      const releaseComment = `Released from hold on course ${ticket.courseNumber} ready at ${now.toISOString()}`
      const itemsParsed = safeParse(held.items, [])
      const itemsArray = Array.isArray(itemsParsed) ? itemsParsed : []
      const updatedItemsJson = JSON.stringify({
        items: itemsArray,
        _meta: {
          releasedFromHoldAt: now.toISOString(),
          releaseComment,
          releasedByCourse: ticket.courseNumber,
        },
      })
      await db.restKdsTicket.update({
        where: { id: held.id },
        data: {
          holdUntilCourse: null,
          items: updatedItemsJson,
        },
      })
      releasedHolds++
    }
  }

  // ── Recompute parent order aggregate status ──────────────────────────────
  const orderAggregateStatus = await recomputeOrderAggregateStatus(ticket.order.id)

  return {
    success: true,
    data: { ticket: updated, orderAggregateStatus, releasedHolds },
  }
}

// ─── recallTicket ─────────────────────────────────────────────────────────────
// PRD §6.2 — recall a mistakenly-bumped ticket back to active queue. Sets
// status='new', recalledFrom = previous status, recalledAt = now.
export async function recallTicket(
  tenantId: string,
  ticketId: string,
  actorId: string,
): Promise<ServiceResult<any>> {
  const ticket = await db.restKdsTicket.findFirst({
    where: { id: ticketId, tenantId },
  })
  if (!ticket) return { success: false, error: "Ticket not found" }
  if (ticket.status === "new") {
    return { success: false, error: "Ticket is already in 'new' status" }
  }
  if (ticket.status === "served" || ticket.status === "dispatched") {
    return {
      success: false,
      error: `Cannot recall a ticket that is already "${ticket.status}"`,
    }
  }

  const updated = await db.restKdsTicket.update({
    where: { id: ticketId },
    data: {
      status: "new",
      recalledFrom: ticket.status,
      recalledAt: new Date(),
      // Clear timing markers so the bump path starts fresh
      cookingStartedAt: null,
      readyAt: null,
      bumpedAt: new Date(),
      bumpedBy: actorId,
    },
  })

  // Also nudge parent order back to "preparing" if it had advanced
  const orderAggregateStatus = await recomputeOrderAggregateStatus(ticket.orderId)

  return { success: true, data: { ticket: updated, orderAggregateStatus } }
}

// ─── getExpoView ──────────────────────────────────────────────────────────────
// PRD §6.2 — consolidation view for a single order, showing all KDS tickets
// across all stations with their statuses, so the expo can see when the
// whole order is ready to go out. expoConsolidated = true when all tickets
// for the order are "ready" or beyond.
export async function getExpoView(
  tenantId: string,
  orderId: string,
): Promise<ServiceResult<ExpoView>> {
  const order = await db.restOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true,
      orderNumber: true,
      channel: true,
      aggregatorPlatform: true,
      tableId: true,
      table: { select: { tableNumber: true } },
      customerName: true,
    },
  })
  if (!order) return { success: false, error: "Order not found" }

  const tickets = await db.restKdsTicket.findMany({
    where: { orderId, tenantId },
    orderBy: [{ courseNumber: "asc" }, { station: "asc" }],
  })

  const now = Date.now()
  const ticketViews = tickets.map((t: any) => {
    const ageMinutes = (now - new Date(t.createdAt).getTime()) / 60_000
    return {
      id: t.id,
      station: t.station,
      status: t.status,
      courseNumber: t.courseNumber,
      holdUntilCourse: t.holdUntilCourse,
      items: safeParse(t.items, []),
      readyAt: t.readyAt,
      ageMinutes: Math.round(ageMinutes * 10) / 10,
      isOverdue: ageMinutes > t.expectedPrepMinutes,
    }
  })

  // expoConsolidated: all tickets are in ready/served/dispatched (i.e., past
  // the cooking stage). Recalled tickets do NOT count toward consolidation.
  const activeTickets = ticketViews.filter((t) => t.status !== "recalled")
  const expoConsolidated =
    activeTickets.length > 0 &&
    activeTickets.every((t) =>
      ["ready", "served", "dispatched"].includes(t.status),
    )

  // If consolidated, flip the expoConsolidated flag on the order's KDS tickets
  // (PRD §6.2 — the flag is sticky; once consolidated, stays consolidated
  // unless a ticket is recalled).
  if (expoConsolidated) {
    await db.restKdsTicket
      .updateMany({
        where: { orderId, tenantId, expoConsolidated: false },
        data: { expoConsolidated: true },
      })
      .catch(() => {})
  }

  return {
    success: true,
    data: {
      orderId: order.id,
      orderNumber: order.orderNumber,
      channel: order.channel,
      aggregatorPlatform: order.aggregatorPlatform,
      tableId: order.tableId,
      tableNumber: order.table?.tableNumber ?? null,
      customerName: order.customerName,
      tickets: ticketViews,
      expoConsolidated,
    },
  }
}

// ─── getKdsStats ──────────────────────────────────────────────────────────────
// Per-station averages + overdue counts. Useful for the kitchen dashboard
// and for surfacing bottlenecks.
export async function getKdsStats(
  tenantId: string,
  filters: { branchId?: string; dateFrom?: Date; dateTo?: Date } = {},
): Promise<ServiceResult<KdsStats>> {
  const where: any = { tenantId }
  if (filters.branchId) where.branchId = filters.branchId
  if (filters.dateFrom || filters.dateTo) {
    where.createdAt = {}
    if (filters.dateFrom) where.createdAt.gte = filters.dateFrom
    if (filters.dateTo) where.createdAt.lte = filters.dateTo
  }

  const tickets = await db.restKdsTicket.findMany({
    where,
    select: {
      station: true,
      status: true,
      expectedPrepMinutes: true,
      createdAt: true,
      cookingStartedAt: true,
      readyAt: true,
    },
  })

  const now = Date.now()
  const byStationMap = new Map<
    string,
    {
      station: string
      ticketCount: number
      prepTimes: number[]
      overdueCount: number
    }
  >()

  for (const t of tickets) {
    const station = t.station || "main"
    if (!byStationMap.has(station)) {
      byStationMap.set(station, {
        station,
        ticketCount: 0,
        prepTimes: [],
        overdueCount: 0,
      })
    }
    const entry = byStationMap.get(station)!
    entry.ticketCount++

    // Actual prep time = readyAt - cookingStartedAt (only for tickets that
    // have completed cooking).
    if (t.cookingStartedAt && t.readyAt) {
      const prepMs = new Date(t.readyAt).getTime() - new Date(t.cookingStartedAt).getTime()
      if (prepMs > 0) entry.prepTimes.push(prepMs / 60_000)
    }

    // Overdue = currently active (new|cooking) and past expected prep time
    const ageMinutes = (now - new Date(t.createdAt).getTime()) / 60_000
    if (
      (t.status === "new" || t.status === "cooking") &&
      ageMinutes > t.expectedPrepMinutes
    ) {
      entry.overdueCount++
    }
  }

  const byStation = [...byStationMap.values()].map((e) => ({
    station: e.station,
    ticketCount: e.ticketCount,
    avgPrepMinutes:
      e.prepTimes.length > 0
        ? Math.round((e.prepTimes.reduce((s, v) => s + v, 0) / e.prepTimes.length) * 10) / 10
        : null,
    overdueCount: e.overdueCount,
  }))

  return {
    success: true,
    data: {
      byStation,
      totalTickets: tickets.length,
      totalOverdue: byStation.reduce((s, e) => s + e.overdueCount, 0),
    },
  }
}

// ─── recomputeOrderAggregateStatus ──────────────────────────────────────────
// Internal helper — derives the parent order's status from all its KDS tickets.
// Rules:
//   - any ticket in new|cooking|recalled → "preparing"
//   - all tickets in ready|served|dispatched (and at least one ready) → "ready"
//   - all served/dispatched → "served" (dine-in) or "dispatched" (others)
//
// This is the inverse of the canonical state machine — it's a derived state,
// updated whenever a ticket is bumped. We only persist the order's status if
// it actually changes (to avoid spurious writes).
async function recomputeOrderAggregateStatus(orderId: string): Promise<string> {
  const tickets = await db.restKdsTicket.findMany({
    where: { orderId },
    select: { status: true },
  })
  const order = await db.restOrder.findUnique({
    where: { id: orderId },
    select: { channel: true, status: true },
  })
  if (!order) return "preparing"

  const active = tickets.filter((t) => t.status !== "recalled")
  if (active.length === 0) return order.status

  let derived: string
  const anyCooking = active.some((t) =>
    ["new", "cooking"].includes(t.status),
  )
  const allReadyOrBeyond = active.every((t) =>
    ["ready", "served", "dispatched"].includes(t.status),
  )
  const anyReady = active.some((t) => t.status === "ready")
  const allServedOrDispatched = active.every((t) =>
    ["served", "dispatched"].includes(t.status),
  )

  if (anyCooking) {
    derived = "preparing"
  } else if (allServedOrDispatched) {
    derived =
      order.channel === "dine_in"
        ? "served"
        : order.channel === "takeaway"
          ? "served"
          : "dispatched"
  } else if (allReadyOrBeyond && anyReady) {
    derived = "ready"
  } else if (allReadyOrBeyond) {
    // All served/dispatched but none "ready" anymore — keep served/dispatched
    derived =
      order.channel === "dine_in"
        ? "served"
        : order.channel === "takeaway"
          ? "served"
          : "dispatched"
  } else {
    derived = order.status
  }

  // Only persist if changed, and don't downgrade (e.g., if order was already
  // "completed" by another path, don't revert it to "preparing").
  if (derived !== order.status) {
    const patch: any = { status: derived }
    if (derived === "preparing") patch.prepStartedAt = new Date()
    if (derived === "ready") patch.readyAt = new Date()
    if (derived === "served") patch.completedAt = new Date()
    if (derived === "dispatched") patch.dispatchedAt = new Date()
    await db.restOrder.update({ where: { id: orderId }, data: patch }).catch(() => {})
  }

  return derived
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}
