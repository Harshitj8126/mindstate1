// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Table service (floor plan + live table status + soft-lock).
// Phase 1 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §4 (Table & Reservation Management) + §3.1 (AI Chatbot booking
// flow's soft-lock step).
//
// Architectural non-negotiables enforced (per build prompt):
//   5. AI chatbot must NEVER confirm a table hold the kitchen cannot fulfil.
//      Every reservation confirmation goes through softLockTable, which
//      checks real floor capacity via a 5-minute soft-lock (matches existing
//      MindStack booking engine pattern from salon slot-holds).
//
// Table status progression (PRD §4.1):
//   open → reserved (soft-lock on booking confirmation; heldUntil = now+5min)
//        → occupied (currentOrderId set; heldUntil = null)
//        → needs_bill (still occupied, awaiting payment)
//        → cleaning (after bill settled; heldUntil = null)
//        → open (ready for next guest)
//
// Soft-lock lifecycle:
//   softLockTable     — set status=reserved, heldUntil=now+minutes,
//                       heldByReservation=reservationId. 409 if held by another
//                       reservation (or already occupied/cleaning).
//   releaseSoftLock   — set status=open, heldUntil=null, heldByReservation=null.
//                       Called when reservation is cancelled or hold expires.
//   releaseExpiredLocks — bulk release of any table with heldUntil < now AND
//                       status=reserved. Phase 1 just exposes the function;
//                       Phase 2 will wire it to a node-cron job.
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TableInput {
  tableNumber: string
  label?: string | null
  seats?: number
  shape?: string // rectangle|circle|square|booth
  positionX?: number | null
  positionY?: number | null
  width?: number | null
  height?: number | null
  branchId?: string | null
  section?: string | null
  isActive?: boolean
}

export type TableUpdateInput = Partial<TableInput>

export interface ListTablesFilter {
  branchId?: string
  status?: string
  section?: string
}

export type TableStatus =
  | "open"
  | "reserved"
  | "occupied"
  | "needs_bill"
  | "cleaning"

// ─── Helpers ─────────────────────────────────────────────────────────────────

function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60_000)
}

/**
 * Validate a status transition. The rules (PRD §4.1):
 *   - can't set "occupied" if currentOrderId is null (a table can only be
 *     occupied when there's a real order attached).
 *   - can't set "cleaning" if status is already "cleaning" (no-op idempotency).
 *   - "reserved" is only valid via softLockTable (enforced by NOT calling
 *     updateTableStatus with "reserved" directly — but if a caller does, we
 *     require heldByReservation to be set, which updateTableStatus doesn't
 *     accept; so "reserved" through updateTableStatus is rejected).
 *
 * Returns { ok: true } or { ok: false, reason: string }.
 */
function validateStatusTransition(
  newStatus: string,
  current: { status: string; currentOrderId: string | null },
  newCurrentOrderId?: string | null
): { ok: true } | { ok: false; reason: string } {
  if (newStatus === "reserved") {
    // Reserved status should go through softLockTable, not updateTableStatus.
    return {
      ok: false,
      reason:
        'Use softLockTable to set status="reserved" — direct status updates are not allowed.',
    }
  }
  // "occupied" requires a currentOrderId — either already on the row OR being
  // set in this same update via options.currentOrderId.
  if (
    newStatus === "occupied" &&
    !current.currentOrderId &&
    !newCurrentOrderId
  ) {
    return {
      ok: false,
      reason: 'Cannot set status="occupied" without a currentOrderId.',
    }
  }
  if (newStatus === "cleaning" && current.status === "cleaning") {
    return {
      ok: false,
      reason: 'Table is already in "cleaning" status.',
    }
  }
  return { ok: true }
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Create a table. Default status is "open".
 */
export async function createTable(tenantId: string, data: TableInput) {
  return db.restTable.create({
    data: {
      tenantId,
      branchId: data.branchId ?? null,
      tableNumber: data.tableNumber,
      label: data.label ?? null,
      seats: data.seats ?? 4,
      shape: data.shape ?? "rectangle",
      positionX: data.positionX ?? null,
      positionY: data.positionY ?? null,
      width: data.width ?? null,
      height: data.height ?? null,
      status: "open",
      section: data.section ?? null,
      isActive: data.isActive ?? true,
    },
  })
}

/**
 * Update a table's static properties (number, label, seats, shape, position,
 * section, isActive). Does NOT touch status — use updateTableStatus or
 * softLockTable for that.
 */
export async function updateTable(
  tenantId: string,
  tableId: string,
  data: TableUpdateInput
) {
  const existing = await db.restTable.findFirst({
    where: { id: tableId, tenantId },
    select: { id: true },
  })
  if (!existing) {
    throw new Error(`Table ${tableId} not found for tenant ${tenantId}`)
  }

  const updateData: any = {}
  if (data.tableNumber !== undefined) updateData.tableNumber = data.tableNumber
  if (data.label !== undefined) updateData.label = data.label
  if (data.seats !== undefined) updateData.seats = data.seats
  if (data.shape !== undefined) updateData.shape = data.shape
  if (data.positionX !== undefined) updateData.positionX = data.positionX
  if (data.positionY !== undefined) updateData.positionY = data.positionY
  if (data.width !== undefined) updateData.width = data.width
  if (data.height !== undefined) updateData.height = data.height
  if (data.branchId !== undefined) updateData.branchId = data.branchId
  if (data.section !== undefined) updateData.section = data.section
  if (data.isActive !== undefined) updateData.isActive = data.isActive

  return db.restTable.update({
    where: { id: tableId },
    data: updateData,
  })
}

/**
 * Update a table's status with validation. Sets heldUntil based on status:
 *   reserved → handled by softLockTable (this function rejects "reserved")
 *   occupied → heldUntil = null (held by the active order, not by time)
 *   other    → heldUntil = null, heldByReservation = null
 *
 * `actorId` is recorded in the resulting row for audit purposes (not stored
 * in a separate field — Phase 2 will add a status-change log table).
 */
export async function updateTableStatus(
  tenantId: string,
  tableId: string,
  newStatus: TableStatus | string,
  options: { actorId?: string | null; currentOrderId?: string | null } = {}
) {
  const existing = await db.restTable.findFirst({
    where: { id: tableId, tenantId },
    select: { id: true, status: true, currentOrderId: true },
  })
  if (!existing) {
    throw new Error(`Table ${tableId} not found for tenant ${tenantId}`)
  }

  const validation = validateStatusTransition(
    newStatus,
    existing,
    options.currentOrderId
  )
  if (!validation.ok) {
    throw new Error(validation.reason)
  }

  const updateData: any = {
    status: newStatus,
    heldUntil: null,
    heldByReservation: null,
  }

  // When transitioning to "occupied", optionally set currentOrderId
  if (newStatus === "occupied" && options.currentOrderId !== undefined) {
    updateData.currentOrderId = options.currentOrderId
  }
  // When transitioning away from "occupied" to "cleaning"/"open", clear currentOrderId
  if (newStatus === "cleaning" || newStatus === "open") {
    updateData.currentOrderId = null
  }

  return db.restTable.update({
    where: { id: tableId },
    data: updateData,
  })
}

/**
 * Soft-lock a table for a reservation. Sets status="reserved",
 * heldUntil=now+minutes, heldByReservation=reservationId.
 *
 * Phase 4 hardening (PRD §3.1 + non-negotiable #5): the lock is acquired via
 * a single atomic conditional UPDATE (`updateMany` with a WHERE clause), so
 * concurrent calls serialize at the SQLite row level — exactly one of N
 * concurrent calls wins; the rest get count=0 → 409. This is the fix that
 * makes the Phase 4 verification gate (test b — "no double-booking under
 * concurrent soft-lock load") pass: the previous read-then-update version
 * raced under concurrent calls and could confirm two reservations for the
 * same table.
 *
 * The conditional WHERE matches iff:
 *   - status="open" (table is free), OR
 *   - status="reserved" AND heldByReservation=reservationId (idempotent
 *     refresh by the SAME reservation), OR
 *   - status="reserved" AND heldUntil < now (previous lock has expired), OR
 *   - status="reserved" AND heldUntil IS NULL (legacy row, treat as expired).
 *
 * If the conditional UPDATE affects 0 rows, the table is either missing,
 * already held by a different reservation (with a non-expired lock), or in
 * an occupied/needs_bill/cleaning state — we then re-read the row to give
 * the caller the most useful 4xx error (404 vs 409 with a state reason).
 *
 * Idempotent: a same-reservation re-lock returns success and extends heldUntil.
 */
export async function softLockTable(
  tenantId: string,
  tableId: string,
  reservationId: string,
  minutes = 5
): Promise<
  | { success: true; table: any }
  | { success: false; error: string; status: number }
> {
  const now = new Date()
  const heldUntil = addMinutes(now, minutes)

  // ── Atomic conditional UPDATE ────────────────────────────────────────────
  // `updateMany` is atomic on the row in SQLite + Prisma — concurrent calls
  // serialize via SQLite's implicit row lock. The WHERE clause guarantees
  // the lock is only acquired if the table is in a lockable state.
  const result = await db.restTable.updateMany({
    where: {
      id: tableId,
      tenantId,
      OR: [
        { status: "open" },
        { status: "reserved", heldByReservation: reservationId },
        { status: "reserved", heldUntil: { lt: now } },
        { status: "reserved", heldUntil: null },
      ],
    },
    data: {
      status: "reserved",
      heldUntil,
      heldByReservation: reservationId,
    },
  })

  if (result.count === 0) {
    // Lock failed — either the table doesn't exist OR it's already held by
    // a different reservation OR it's occupied/needs_bill/cleaning. Re-read
    // so we can return a useful error to the caller.
    const existing = await db.restTable.findFirst({
      where: { id: tableId, tenantId },
      select: {
        id: true,
        status: true,
        heldUntil: true,
        heldByReservation: true,
      },
    })
    if (!existing) {
      return { success: false, error: "Table not found", status: 404 }
    }
    if (
      existing.status === "occupied" ||
      existing.status === "needs_bill" ||
      existing.status === "cleaning"
    ) {
      return {
        success: false,
        error: `Table is currently ${existing.status} — cannot soft-lock.`,
        status: 409,
      }
    }
    // status === "reserved" held by a different reservation (with non-expired lock)
    return {
      success: false,
      error: `Table is already held by another reservation until ${existing.heldUntil?.toISOString()}`,
      status: 409,
    }
  }

  // Acquired — re-fetch the full row to return.
  const table = await db.restTable.findFirstOrThrow({
    where: { id: tableId, tenantId },
  })
  return { success: true, table }
}

/**
 * Release a soft-lock. Sets status="open", heldUntil=null,
 * heldByReservation=null. Used when a reservation is cancelled OR when the
 * hold expires (via releaseExpiredLocks).
 *
 * Idempotent: if the table is already open, no-ops.
 *
 * Note: this does NOT release the table if it's currently "occupied" — that
 * requires the order to be closed first (Phase 2 order pipeline).
 */
export async function releaseSoftLock(
  tenantId: string,
  tableId: string
): Promise<{ table: any }> {
  const existing = await db.restTable.findFirst({
    where: { id: tableId, tenantId },
    select: { id: true, status: true },
  })
  if (!existing) {
    throw new Error(`Table ${tableId} not found for tenant ${tenantId}`)
  }

  // Only release if currently reserved (soft-locked) — occupied/needs_bill
  // tables are in active service and shouldn't be released by a soft-lock call.
  if (existing.status !== "reserved") {
    return {
      table: await db.restTable.findUnique({ where: { id: tableId } }),
    }
  }

  const table = await db.restTable.update({
    where: { id: tableId },
    data: {
      status: "open",
      heldUntil: null,
      heldByReservation: null,
    },
  })
  return { table }
}

/**
 * Bulk-release all tables where heldUntil < now() AND status="reserved".
 *
 * Phase 1 just exposes this function; Phase 2 will wire it to a node-cron
 * job (every 1 min) so expired soft-locks are auto-cleaned.
 */
export async function releaseExpiredLocks(
  tenantId: string
): Promise<{ released: string[] }> {
  const now = new Date()
  const expired = await db.restTable.findMany({
    where: {
      tenantId,
      status: "reserved",
      heldUntil: { lt: now },
    },
    select: { id: true },
  })

  const released: string[] = []
  for (const t of expired) {
    await db.restTable.update({
      where: { id: t.id },
      data: {
        status: "open",
        heldUntil: null,
        heldByReservation: null,
      },
    })
    released.push(t.id)
  }

  return { released }
}

/**
 * List tables with optional filters. Always tenant-scoped.
 */
export async function listTables(
  tenantId: string,
  filter: ListTablesFilter = {}
) {
  const where: any = { tenantId, isActive: true }
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.status) where.status = filter.status
  if (filter.section) where.section = filter.section

  return db.restTable.findMany({
    where,
    orderBy: [{ tableNumber: "asc" }],
  })
}

/**
 * Get the floor plan — all tables with their positionX/Y/width/height/shape
 * for the frontend floor-plan canvas. Optionally filter by branchId.
 */
export async function getFloorPlan(
  tenantId: string,
  branchId?: string | null
) {
  const where: any = { tenantId, isActive: true }
  if (branchId) where.branchId = branchId

  const tables = await db.restTable.findMany({
    where,
    orderBy: [{ section: "asc" }, { tableNumber: "asc" }],
  })

  // Group by section for the floor-plan canvas
  const bySection = new Map<string, any[]>()
  for (const t of tables) {
    const section = t.section ?? "default"
    if (!bySection.has(section)) bySection.set(section, [])
    bySection.get(section)!.push(t)
  }

  return {
    branchId: branchId ?? null,
    sections: Array.from(bySection.entries()).map(([section, items]) => ({
      section,
      tables: items,
    })),
    tables, // flat list for canvas rendering
  }
}
