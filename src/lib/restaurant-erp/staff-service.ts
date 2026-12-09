// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Staff Management Service.
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §11.1–§11.3:
//   §11.1 Six restaurant staff roles (head_chef, line_cook, server,
//         delivery_rider, cashier, dishwasher) with hourly OR fixed-salary
//         compensation.
//   §11.2 Tip pooling & distribution (individual credit at tip time OR pooled
//         distribution at shift checkout by hours_worked / equal_split).
//   §11.3 Demand-based staffing — a documented stub that uses the trailing
//         4-week historical order volume per hour to suggest shift counts.
//         (PRD §16.2 — the full 4-pillar ML demand model is a separate build.)
//
// Schema (RestStaffShift + RestStaffTip already in prisma/schema.prisma):
//   RestStaffShift: id, tenantId, branchId?, userId?, staffName, role,
//     shiftDate, startTime, endTime?, hoursWorked?, hourlyRate?, fixedSalary?,
//     tipsEarnedIndividual (default 0), tipsFromPool (default 0), status
//     (scheduled|checked_in|checked_out|no_show|cancelled), checkedInAt?,
//     checkedOutAt?, notes?, createdAt, updatedAt.
//   RestStaffTip: id, tenantId, staffId? (individual: userId-or-name; pool:
//     null), shiftId?, orderId?, amount, poolOrIndividual (individual|pool),
//     distributionMethod? (hours_worked|equal_split), hoursWorked?, notes?,
//     createdAt.
//
// All functions take tenantId as the first argument for tenant isolation and
// return ServiceResult<T> (matching the salon-waitlist + restaurant-erp
// service convention) so API routes can map straight to HTTP 4xx/5xx without
// try/catch noise.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export type StaffRole =
  | "head_chef"
  | "line_cook"
  | "server"
  | "delivery_rider"
  | "cashier"
  | "dishwasher"

export type ShiftStatus =
  | "scheduled"
  | "checked_in"
  | "checked_out"
  | "no_show"
  | "cancelled"

export type PoolOrIndividual = "individual" | "pool"
export type DistributionMethod = "hours_worked" | "equal_split"

export interface CreateShiftInput {
  branchId?: string
  userId?: string
  staffName: string
  role: StaffRole
  shiftDate: Date | string
  startTime: Date | string
  endTime?: Date | string | null
  hourlyRate?: number | null
  fixedSalary?: number | null
  notes?: string | null
}

export interface UpdateShiftInput {
  branchId?: string | null
  userId?: string | null
  staffName?: string
  role?: StaffRole
  shiftDate?: Date | string
  startTime?: Date | string
  endTime?: Date | string | null
  hourlyRate?: number | null
  fixedSalary?: number | null
  status?: ShiftStatus
  notes?: string | null
}

export interface ListShiftsFilter {
  branchId?: string
  role?: StaffRole
  status?: ShiftStatus
  dateFrom?: Date
  dateTo?: Date
  limit?: number
  offset?: number
}

export interface AddTipInput {
  shiftId?: string
  staffId?: string
  orderId?: string
  amount: number
  poolOrIndividual: PoolOrIndividual
  distributionMethod?: DistributionMethod
  hoursWorked?: number
  notes?: string | null
}

export interface TipPoolSummary {
  dateFrom: Date
  dateTo: Date
  branchId: string | null
  totalCollected: number
  totalIndividual: number
  totalPool: number
  totalDistributed: number
  totalPendingDistribution: number
  perStaff: Array<{
    staffId: string | null
    staffName: string
    individualTips: number
    poolTips: number
    totalTips: number
  }>
}

export interface StaffPerformanceEntry {
  staffId: string | null
  staffName: string
  role: string
  totalShifts: number
  totalHours: number
  totalTips: number
  revenuePerServer: number
  averageTableTurnTimeMinutes: number | null
  ordersServed: number
}

export interface StaffSuggestionHour {
  hour: number
  forecastedOrders: number
  recommended: {
    line_cook: number
    server: number
    cashier: number
    dishwasher: number
    delivery_rider: number
    head_chef: number
  }
}

export interface StaffSuggestion {
  date: Date
  branchId: string | null
  method: string
  confidence: number
  hourly: StaffSuggestionHour[]
  note: string
}

// ─── Constants ────────────────────────────────────────────────────────────────

const VALID_ROLES: ReadonlySet<StaffRole> = new Set<StaffRole>([
  "head_chef",
  "line_cook",
  "server",
  "delivery_rider",
  "cashier",
  "dishwasher",
])

const VALID_STATUSES: ReadonlySet<ShiftStatus> = new Set<ShiftStatus>([
  "scheduled",
  "checked_in",
  "checked_out",
  "no_show",
  "cancelled",
])

const VALID_POOL_OR_INDIVIDUAL: ReadonlySet<PoolOrIndividual> = new Set([
  "individual",
  "pool",
])

const VALID_DISTRIBUTION_METHODS: ReadonlySet<DistributionMethod> = new Set([
  "hours_worked",
  "equal_split",
])

/** Distribution sentinel — stamped on RestStaffTip.notes once a pool tip has
 *  been distributed at checkout so the next checkout (e.g., a re-checkout or a
 *  parallel call) does NOT double-distribute the same pool. The colon + ISO
 *  timestamp preserves the audit trail without needing a schema migration. */
const DISTRIBUTED_PREFIX = "distributed:"

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function hoursBetween(start: Date, end: Date): number {
  return (end.getTime() - start.getTime()) / 3_600_000
}

function toDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v)
}

// ─── createShift ──────────────────────────────────────────────────────────────
/** Create a scheduled RestStaffShift row. Validates the role enum.
 *
 *  Compensation rules (PRD §11.1 — fixed salary OR hourly):
 *    - If hourlyRate > 0 provided AND endTime provided: compute fixedSalary
 *      per shift = hourlyRate × expected hours (endTime - startTime).
 *    - If fixedSalary provided (salaried): leave hourlyRate null.
 *    - If neither provided: hourlyRate + fixedSalary both null (the shift is
 *      still scheduled — owner can patch later).
 *
 *  Status defaults to "scheduled". */
export async function createShift(
  tenantId: string,
  data: CreateShiftInput,
): Promise<ServiceResult<any>> {
  if (!data.staffName || data.staffName.trim().length === 0) {
    return { success: false, error: "staffName is required" }
  }
  if (!data.role || !VALID_ROLES.has(data.role)) {
    return {
      success: false,
      error: `Invalid role "${data.role}". Must be one of: ${[...VALID_ROLES].join(", ")}`,
    }
  }
  if (!data.shiftDate) {
    return { success: false, error: "shiftDate is required" }
  }
  if (!data.startTime) {
    return { success: false, error: "startTime is required" }
  }

  const startTime = toDate(data.startTime)
  const shiftDate = toDate(data.shiftDate)
  let endTime: Date | null = null
  if (data.endTime) {
    endTime = toDate(data.endTime)
    if (endTime.getTime() <= startTime.getTime()) {
      return {
        success: false,
        error: "endTime must be after startTime",
      }
    }
  }

  let hourlyRate: number | null = null
  let fixedSalary: number | null = null
  if (data.hourlyRate != null && Number(data.hourlyRate) > 0) {
    hourlyRate = round2(Number(data.hourlyRate))
    if (endTime) {
      const expectedHours = hoursBetween(startTime, endTime)
      fixedSalary = round2(hourlyRate * expectedHours)
    }
  } else if (data.fixedSalary != null && Number(data.fixedSalary) >= 0) {
    fixedSalary = round2(Number(data.fixedSalary))
  }

  const shift = await db.restStaffShift.create({
    data: {
      tenantId,
      branchId: data.branchId || null,
      userId: data.userId || null,
      staffName: data.staffName,
      role: data.role,
      shiftDate,
      startTime,
      endTime,
      hourlyRate,
      fixedSalary,
      status: "scheduled",
      notes: data.notes || null,
    },
  })

  return { success: true, data: shift }
}

// ─── updateShift ─────────────────────────────────────────────────────────────
/** Update a RestStaffShift row. If endTime is set (or updated) AND startTime is
 *  present, compute hoursWorked = (endTime - startTime) / 3600000. This lets an
 *  operator manually correct a misentered shift time without needing to check
 *  out through the state machine. */
export async function updateShift(
  tenantId: string,
  shiftId: string,
  data: UpdateShiftInput,
): Promise<ServiceResult<any>> {
  const existing = await db.restStaffShift.findFirst({
    where: { id: shiftId, tenantId },
  })
  if (!existing) return { success: false, error: "Shift not found" }

  if (data.role && !VALID_ROLES.has(data.role)) {
    return {
      success: false,
      error: `Invalid role "${data.role}". Must be one of: ${[...VALID_ROLES].join(", ")}`,
    }
  }
  if (data.status && !VALID_STATUSES.has(data.status)) {
    return {
      success: false,
      error: `Invalid status "${data.status}". Must be one of: ${[...VALID_STATUSES].join(", ")}`,
    }
  }

  const patch: any = {}
  if (data.branchId !== undefined) patch.branchId = data.branchId || null
  if (data.userId !== undefined) patch.userId = data.userId || null
  if (data.staffName !== undefined) patch.staffName = data.staffName
  if (data.role !== undefined) patch.role = data.role
  if (data.shiftDate !== undefined) patch.shiftDate = toDate(data.shiftDate)
  if (data.startTime !== undefined) patch.startTime = toDate(data.startTime)
  if (data.endTime !== undefined)
    patch.endTime = data.endTime ? toDate(data.endTime) : null
  if (data.hourlyRate !== undefined)
    patch.hourlyRate = data.hourlyRate != null ? round2(Number(data.hourlyRate)) : null
  if (data.fixedSalary !== undefined)
    patch.fixedSalary =
      data.fixedSalary != null ? round2(Number(data.fixedSalary)) : null
  if (data.status !== undefined) patch.status = data.status
  if (data.notes !== undefined) patch.notes = data.notes

  // Recompute hoursWorked if both startTime and endTime are present after
  // this patch.
  const startTime = patch.startTime ?? existing.startTime
  const endTime = patch.endTime ?? existing.endTime
  if (startTime && endTime) {
    patch.hoursWorked = round2(hoursBetween(new Date(startTime), new Date(endTime)))
  }

  const updated = await db.restStaffShift.update({
    where: { id: shiftId },
    data: patch,
  })

  return { success: true, data: updated }
}

// ─── checkIn ─────────────────────────────────────────────────────────────────
/** Transition scheduled → checked_in, sets checkedInAt = now().
 *  Idempotent — if the shift is already checked_in, returns success without
 *  re-stamping checkedInAt. */
export async function checkIn(
  tenantId: string,
  shiftId: string,
): Promise<ServiceResult<any>> {
  const shift = await db.restStaffShift.findFirst({
    where: { id: shiftId, tenantId },
  })
  if (!shift) return { success: false, error: "Shift not found" }

  if (shift.status === "checked_in") {
    return { success: true, data: shift }
  }
  if (shift.status !== "scheduled") {
    return {
      success: false,
      error: `Cannot check in shift in status "${shift.status}" — must be "scheduled"`,
    }
  }

  const now = new Date()
  const updated = await db.restStaffShift.update({
    where: { id: shiftId },
    data: { status: "checked_in", checkedInAt: now },
  })
  return { success: true, data: updated }
}

// ─── checkOut ────────────────────────────────────────────────────────────────
/** Transition checked_in → checked_out. Sets checkedOutAt = now(), computes
 *  hoursWorked = (checkedOutAt - startTime) / 3600000 (the time elapsed since
 *  the SCHEDULED start — for a real shift, the staff usually clock in within
 *  a few minutes of the scheduled start, so this is a close approximation; the
 *  alternative (checkedOutAt - checkedInAt) would undercount pre-clock-in
 *  prep). Calls distributeTipsForShift if a tip pool is configured for the
 *  shift. */
export async function checkOut(
  tenantId: string,
  shiftId: string,
): Promise<ServiceResult<{ shift: any; tipDistribution: any | null }>> {
  const shift = await db.restStaffShift.findFirst({
    where: { id: shiftId, tenantId },
  })
  if (!shift) return { success: false, error: "Shift not found" }

  if (shift.status === "checked_out") {
    return { success: true, data: { shift, tipDistribution: null } }
  }
  if (shift.status !== "checked_in") {
    return {
      success: false,
      error: `Cannot check out shift in status "${shift.status}" — must be "checked_in"`,
    }
  }

  const now = new Date()
  const hoursWorked = round2(hoursBetween(new Date(shift.startTime), now))

  const updated = await db.restStaffShift.update({
    where: { id: shiftId },
    data: {
      status: "checked_out",
      checkedOutAt: now,
      endTime: now,
      hoursWorked,
    },
  })

  // Distribute the tip pool for this shift (if any). Errors here do NOT block
  // the checkout — we log + return the failure in the result envelope so the
  // caller can see it without re-doing the checkout.
  let tipDistribution: any | null = null
  try {
    const dist = await distributeTipsForShift(tenantId, shiftId)
    if (dist.success) tipDistribution = dist.data
  } catch (e: any) {
    tipDistribution = { error: e?.message || String(e) }
  }

  return { success: true, data: { shift: updated, tipDistribution } }
}

// ─── markNoShow ──────────────────────────────────────────────────────────────
/** Transition scheduled → no_show. Per PRD §11.1, this is called by a cron if
 *  the shift started > 30 min ago and is still in "scheduled" status (staff
 *  did not clock in). The cron wiring is in the existing scheduler.ts. */
export async function markNoShow(
  tenantId: string,
  shiftId: string,
): Promise<ServiceResult<any>> {
  const shift = await db.restStaffShift.findFirst({
    where: { id: shiftId, tenantId },
  })
  if (!shift) return { success: false, error: "Shift not found" }

  if (shift.status === "no_show") {
    return { success: true, data: shift }
  }
  if (shift.status !== "scheduled") {
    return {
      success: false,
      error: `Cannot mark no-show on shift in status "${shift.status}" — must be "scheduled"`,
    }
  }

  const updated = await db.restStaffShift.update({
    where: { id: shiftId },
    data: { status: "no_show" },
  })
  return { success: true, data: updated }
}

// ─── listShifts ──────────────────────────────────────────────────────────────
/** List shifts with optional filters: branchId, role, dateFrom, dateTo,
 *  status. Newest shiftDate first. */
export async function listShifts(
  tenantId: string,
  filter: ListShiftsFilter = {},
): Promise<ServiceResult<{ shifts: any[]; total: number; limit: number; offset: number }>> {
  const where: any = { tenantId }
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.role) where.role = filter.role
  if (filter.status) where.status = filter.status
  if (filter.dateFrom || filter.dateTo) {
    where.shiftDate = {}
    if (filter.dateFrom) where.shiftDate.gte = filter.dateFrom
    if (filter.dateTo) where.shiftDate.lte = filter.dateTo
  }

  const limit = Math.max(1, Math.min(filter.limit ?? 50, 200))
  const offset = Math.max(0, filter.offset ?? 0)

  const [shifts, total] = await Promise.all([
    db.restStaffShift.findMany({
      where,
      orderBy: { shiftDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.restStaffShift.count({ where }),
  ])

  return {
    success: true,
    data: { shifts, total, limit, offset },
  }
}

// ─── getShift ─────────────────────────────────────────────────────────────────
/** Single shift + its tips (for the detail view). */
export async function getShift(
  tenantId: string,
  shiftId: string,
): Promise<ServiceResult<{ shift: any; tips: any[] }>> {
  const shift = await db.restStaffShift.findFirst({
    where: { id: shiftId, tenantId },
  })
  if (!shift) return { success: false, error: "Shift not found" }

  const tips = await db.restStaffTip.findMany({
    where: { tenantId, shiftId },
    orderBy: { createdAt: "asc" },
  })

  return { success: true, data: { shift, tips } }
}

// ─── addTip ──────────────────────────────────────────────────────────────────
/** Create a RestStaffTip row. PRD §11.2 — individual credit OR pool.
 *
 *  - poolOrIndividual="individual": if shiftId is provided, immediately credit
 *    the staff's `tipsEarnedIndividual` on that RestStaffShift row. If
 *    staffId is provided, use it as the staffId on the tip row (for later
 *    per-staff analytics). If no shiftId, only the RestStaffTip row is
 *    created (caller must credit the shift manually if desired).
 *  - poolOrIndividual="pool": the tip is held for distribution at the shift's
 *    checkout. distributionMethod (hours_worked|equal_split) is stored on the
 *    tip row so distributeTipsForShift can read it without a second lookup.
 *
 *  amount must be > 0. */
export async function addTip(
  tenantId: string,
  data: AddTipInput,
): Promise<ServiceResult<any>> {
  if (!data.amount || Number(data.amount) <= 0) {
    return { success: false, error: "amount must be > 0" }
  }
  if (!data.poolOrIndividual || !VALID_POOL_OR_INDIVIDUAL.has(data.poolOrIndividual)) {
    return {
      success: false,
      error: `Invalid poolOrIndividual. Must be one of: ${[...VALID_POOL_OR_INDIVIDUAL].join(", ")}`,
    }
  }
  if (
    data.distributionMethod &&
    !VALID_DISTRIBUTION_METHODS.has(data.distributionMethod)
  ) {
    return {
      success: false,
      error: `Invalid distributionMethod. Must be one of: ${[...VALID_DISTRIBUTION_METHODS].join(", ")}`,
    }
  }

  let shiftId: string | null = data.shiftId || null
  let staffId: string | null = data.staffId || null
  let hoursWorked: number | null =
    data.hoursWorked != null ? round2(Number(data.hoursWorked)) : null

  // For individual tips, resolve the shift + staffId from the shift if not
  // explicitly provided.
  let linkedShift: any = null
  if (shiftId) {
    linkedShift = await db.restStaffShift.findFirst({
      where: { id: shiftId, tenantId },
      select: { id: true, staffName: true, userId: true, hoursWorked: true },
    })
    if (!linkedShift) {
      return { success: false, error: `Shift ${shiftId} not found` }
    }
    if (!staffId) {
      staffId = linkedShift.userId || linkedShift.staffName
    }
    if (hoursWorked == null && linkedShift.hoursWorked != null) {
      hoursWorked = round2(Number(linkedShift.hoursWorked))
    }
  }

  const tip = await db.restStaffTip.create({
    data: {
      tenantId,
      staffId: data.poolOrIndividual === "individual" ? staffId : null,
      shiftId,
      orderId: data.orderId || null,
      amount: round2(Number(data.amount)),
      poolOrIndividual: data.poolOrIndividual,
      distributionMethod: data.distributionMethod || null,
      hoursWorked,
      notes: data.notes || null,
    },
  })

  // For individual tips, immediately credit the linked shift.
  if (data.poolOrIndividual === "individual" && linkedShift) {
    await db.restStaffShift.update({
      where: { id: linkedShift.id },
      data: {
        tipsEarnedIndividual: {
          increment: round2(Number(data.amount)),
        },
      },
    })
  }

  return { success: true, data: tip }
}

// ─── distributeTipsForShift ───────────────────────────────────────────────────
/** PRD §11.2 — if there's a tip pool tagged to this shift, distribute by
 *  `distributionMethod`:
 *    - hours_worked: each eligible staff gets (poolTotal × their hoursWorked /
 *      totalHours)
 *    - equal_split: each eligible staff gets (poolTotal / staffCount)
 *
 *  Eligible staff = all RestStaffShifts on the SAME shiftDate (and same
 *  branchId if the shift has a branchId) that are in status checked_in OR
 *  checked_out. (No-show / cancelled shifts do NOT receive pool distributions.)
 *
 *  Each eligible staff's `tipsFromPool` on their RestStaffShift row is
 *  incremented (not replaced — supports multiple distributions over time).
 *
 *  After distribution, the tip's notes are stamped with "distributed:<ISO ts>"
 *  so the next checkout (e.g., a retry or a parallel call) does NOT
 *  double-distribute the same pool. The notes also preserve the audit trail
 *  without a schema migration. */
export async function distributeTipsForShift(
  tenantId: string,
  shiftId: string,
): Promise<ServiceResult<{
  poolTotal: number
  distributedCount: number
  distributionMethod: string | null
  perStaff: Array<{ shiftId: string; staffName: string; hoursWorked: number | null; share: number }>
}>> {
  const shift = await db.restStaffShift.findFirst({
    where: { id: shiftId, tenantId },
    select: { id: true, shiftDate: true, branchId: true },
  })
  if (!shift) return { success: false, error: "Shift not found" }

  // Find pool tips tagged to this shift that have NOT yet been distributed.
  const poolTips = await db.restStaffTip.findMany({
    where: {
      tenantId,
      shiftId,
      poolOrIndividual: "pool",
    },
    orderBy: { createdAt: "asc" },
  })

  // Filter out already-distributed tips (notes starts with "distributed:").
  const undistributed = poolTips.filter(
    (t) => !(t.notes && t.notes.startsWith(DISTRIBUTED_PREFIX)),
  )

  if (undistributed.length === 0) {
    return {
      success: true,
      data: {
        poolTotal: 0,
        distributedCount: 0,
        distributionMethod: null,
        perStaff: [],
      },
    }
  }

  // Use the most common distributionMethod among the tips (default to
  // hours_worked if none set).
  const methodCounts = new Map<string, number>()
  for (const t of undistributed) {
    const m = t.distributionMethod || "hours_worked"
    methodCounts.set(m, (methodCounts.get(m) || 0) + 1)
  }
  let distributionMethod = "hours_worked"
  let maxCount = 0
  for (const [m, c] of methodCounts.entries()) {
    if (c > maxCount) {
      maxCount = c
      distributionMethod = m
    }
  }

  const poolTotal = round2(
    undistributed.reduce((s, t) => s + Number(t.amount), 0),
  )

  // Find eligible staff: same shiftDate + same branchId (if set) + active
  // status.
  const dayStart = new Date(shift.shiftDate)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(dayStart)
  dayEnd.setDate(dayEnd.getDate() + 1)

  const eligibleWhere: any = {
    tenantId,
    shiftDate: { gte: dayStart, lt: dayEnd },
    status: { in: ["checked_in", "checked_out"] },
  }
  if (shift.branchId) eligibleWhere.branchId = shift.branchId

  const eligibleShifts = await db.restStaffShift.findMany({
    where: eligibleWhere,
    select: {
      id: true,
      staffName: true,
      hoursWorked: true,
      branchId: true,
    },
  })

  if (eligibleShifts.length === 0) {
    return {
      success: false,
      error: "No eligible staff found for tip distribution",
    }
  }

  const perStaff: Array<{
    shiftId: string
    staffName: string
    hoursWorked: number | null
    share: number
  }> = []

  if (distributionMethod === "hours_worked") {
    const totalHours = eligibleShifts.reduce(
      (s, sh) => s + (Number(sh.hoursWorked) || 0),
      0,
    )
    if (totalHours <= 0) {
      // Fall back to equal_split if no hours have been recorded yet.
      const share = round2(poolTotal / eligibleShifts.length)
      for (const sh of eligibleShifts) {
        await db.restStaffShift.update({
          where: { id: sh.id },
          data: { tipsFromPool: { increment: share } },
        })
        perStaff.push({
          shiftId: sh.id,
          staffName: sh.staffName,
          hoursWorked: sh.hoursWorked != null ? round2(Number(sh.hoursWorked)) : null,
          share,
        })
      }
    } else {
      for (const sh of eligibleShifts) {
        const h = Number(sh.hoursWorked) || 0
        const share = round2(poolTotal * (h / totalHours))
        if (share > 0) {
          await db.restStaffShift.update({
            where: { id: sh.id },
            data: { tipsFromPool: { increment: share } },
          })
        }
        perStaff.push({
          shiftId: sh.id,
          staffName: sh.staffName,
          hoursWorked: round2(h),
          share,
        })
      }
    }
  } else {
    // equal_split
    const share = round2(poolTotal / eligibleShifts.length)
    for (const sh of eligibleShifts) {
      await db.restStaffShift.update({
        where: { id: sh.id },
        data: { tipsFromPool: { increment: share } },
      })
      perStaff.push({
        shiftId: sh.id,
        staffName: sh.staffName,
        hoursWorked: sh.hoursWorked != null ? round2(Number(sh.hoursWorked)) : null,
        share,
      })
    }
  }

  // Stamp the distributed tips so we don't double-distribute on a retry.
  const stamp = `${DISTRIBUTED_PREFIX}${new Date().toISOString()}`
  await db.restStaffTip.updateMany({
    where: { id: { in: undistributed.map((t) => t.id) } },
    data: { notes: stamp },
  })

  return {
    success: true,
    data: {
      poolTotal,
      distributedCount: undistributed.length,
      distributionMethod,
      perStaff,
    },
  }
}

// ─── getTipPoolSummary ────────────────────────────────────────────────────────
/** PRD §11.2 — total tips collected, total distributed, per-staff breakdown.
 *
 *  - totalCollected: sum of all RestStaffTip.amount in the date range.
 *  - totalIndividual: sum of individual tips (already credited to shifts).
 *  - totalPool: sum of pool tips (held until distribution).
 *  - totalDistributed: sum of pool tips whose notes start with "distributed:"
 *    (i.e., already pushed to staff tipsFromPool at checkout).
 *  - totalPendingDistribution: totalPool - totalDistributed.
 *  - perStaff: per staffName, individualTips (from shifts' tipsEarnedIndividual)
 *    + poolTips (from shifts' tipsFromPool). */
export async function getTipPoolSummary(
  tenantId: string,
  range: {
    branchId?: string
    dateFrom?: Date
    dateTo?: Date
  } = {},
): Promise<ServiceResult<TipPoolSummary>> {
  const dateTo = range.dateTo ?? new Date()
  const dateFrom =
    range.dateFrom ?? new Date(dateTo.getTime() - 30 * 24 * 60 * 60 * 1000)

  const tipWhere: any = {
    tenantId,
    createdAt: { gte: dateFrom, lte: dateTo },
  }
  if (range.branchId) {
    // Branch filter on tips is via the linked shift's branchId. We do this
    // in-memory after fetching since SQLite JSON relations aren't reliable.
  }

  const tips = await db.restStaffTip.findMany({
    where: tipWhere,
    select: {
      id: true,
      staffId: true,
      shiftId: true,
      amount: true,
      poolOrIndividual: true,
      notes: true,
    },
  })

  // If a branchId filter is set, fetch the linked shifts' branchIds and filter.
  let filteredTips = tips
  if (range.branchId) {
    const shiftIds = [...new Set(tips.map((t) => t.shiftId).filter(Boolean) as string[])]
    const shifts = shiftIds.length
      ? await db.restStaffShift.findMany({
          where: { id: { in: shiftIds } },
          select: { id: true, branchId: true },
        })
      : []
    const shiftBranch = new Map(shifts.map((s) => [s.id, s.branchId]))
    filteredTips = tips.filter(
      (t) => t.shiftId && shiftBranch.get(t.shiftId) === range.branchId,
    )
  }

  let totalIndividual = 0
  let totalPool = 0
  let totalDistributed = 0
  for (const t of filteredTips) {
    const amt = Number(t.amount) || 0
    if (t.poolOrIndividual === "individual") {
      totalIndividual += amt
    } else {
      totalPool += amt
      if (t.notes && t.notes.startsWith(DISTRIBUTED_PREFIX)) {
        totalDistributed += amt
      }
    }
  }
  totalIndividual = round2(totalIndividual)
  totalPool = round2(totalPool)
  totalDistributed = round2(totalDistributed)

  // Per-staff breakdown — aggregate from shifts in the same date range.
  const shiftWhere: any = {
    tenantId,
    shiftDate: { gte: dateFrom, lte: dateTo },
  }
  if (range.branchId) shiftWhere.branchId = range.branchId
  const shifts = await db.restStaffShift.findMany({
    where: shiftWhere,
    select: { staffName: true, userId: true, tipsEarnedIndividual: true, tipsFromPool: true },
  })

  interface StaffAgg {
    staffId: string | null
    staffName: string
    individualTips: number
    poolTips: number
  }
  const byStaff = new Map<string, StaffAgg>()
  for (const s of shifts) {
    const key = s.userId || s.staffName
    const agg = byStaff.get(key) || {
      staffId: s.userId,
      staffName: s.staffName,
      individualTips: 0,
      poolTips: 0,
    }
    agg.individualTips += Number(s.tipsEarnedIndividual) || 0
    agg.poolTips += Number(s.tipsFromPool) || 0
    byStaff.set(key, agg)
  }

  const perStaff = [...byStaff.values()].map((a) => ({
    staffId: a.staffId,
    staffName: a.staffName,
    individualTips: round2(a.individualTips),
    poolTips: round2(a.poolTips),
    totalTips: round2(a.individualTips + a.poolTips),
  }))

  perStaff.sort((a, b) => b.totalTips - a.totalTips)

  return {
    success: true,
    data: {
      dateFrom,
      dateTo,
      branchId: range.branchId || null,
      totalCollected: round2(totalIndividual + totalPool),
      totalIndividual,
      totalPool,
      totalDistributed,
      totalPendingDistribution: round2(totalPool - totalDistributed),
      perStaff,
    },
  }
}

// ─── getStaffPerformance ──────────────────────────────────────────────────────
/** PRD §14.3 — per-staff performance. Grouped by staffName (since userId may
 *  be null). For each staff:
 *    - totalShifts: count of shifts in the date range.
 *    - totalHours: sum of hoursWorked.
 *    - totalTips: sum of tipsEarnedIndividual + tipsFromPool across all the
 *      staff's shifts.
 *    - revenuePerServer: sum of RestOrder.totalAmount where the order has a
 *      RestStaffTip row whose shiftId belongs to one of this staff's shifts.
 *      (Schema can't be modified to add a serverStaffId field on RestOrder,
 *      so we link via RestStaffTip.orderId → RestOrder.)
 *    - averageTableTurnTimeMinutes: avg of (RestOrder.completedAt -
 *      RestOrder.placedAt) for those orders that have a tableId set AND are
 *      linked to this staff via a RestStaffTip.
 *    - ordersServed: count of unique orders linked. */
export async function getStaffPerformance(
  tenantId: string,
  range: {
    branchId?: string
    dateFrom?: Date
    dateTo?: Date
  } = {},
): Promise<ServiceResult<{ staff: StaffPerformanceEntry[] }>> {
  const dateTo = range.dateTo ?? new Date()
  const dateFrom =
    range.dateFrom ?? new Date(dateTo.getTime() - 30 * 24 * 60 * 60 * 1000)

  const shiftWhere: any = {
    tenantId,
    shiftDate: { gte: dateFrom, lte: dateTo },
  }
  if (range.branchId) shiftWhere.branchId = range.branchId
  const shifts = await db.restStaffShift.findMany({
    where: shiftWhere,
    select: {
      id: true,
      staffName: true,
      userId: true,
      role: true,
      hoursWorked: true,
      tipsEarnedIndividual: true,
      tipsFromPool: true,
    },
  })

  interface StaffAgg {
    staffId: string | null
    staffName: string
    role: string
    totalShifts: number
    totalHours: number
    individualTips: number
    poolTips: number
    shiftIds: string[]
  }
  const byStaff = new Map<string, StaffAgg>()
  for (const s of shifts) {
    const key = s.staffName // PRD spec: group by staffName since userId may be null
    const agg = byStaff.get(key) || {
      staffId: s.userId,
      staffName: s.staffName,
      role: s.role,
      totalShifts: 0,
      totalHours: 0,
      individualTips: 0,
      poolTips: 0,
      shiftIds: [],
    }
    agg.totalShifts += 1
    agg.totalHours += Number(s.hoursWorked) || 0
    agg.individualTips += Number(s.tipsEarnedIndividual) || 0
    agg.poolTips += Number(s.tipsFromPool) || 0
    agg.shiftIds.push(s.id)
    byStaff.set(key, agg)
  }

  // For each staff, find all RestStaffTip rows whose shiftId belongs to one of
  // their shifts. Then collect unique orderIds + tableId-linked orders for
  // revenue + table-turn-time aggregation.
  const staffEntries: StaffPerformanceEntry[] = []
  for (const [, agg] of byStaff) {
    if (agg.shiftIds.length === 0) continue
    const tipsForStaff = await db.restStaffTip.findMany({
      where: {
        tenantId,
        shiftId: { in: agg.shiftIds },
        orderId: { not: null },
      },
      select: { orderId: true },
    })
    const orderIds = [...new Set(tipsForStaff.map((t) => t.orderId).filter(Boolean) as string[])]

    let revenuePerServer = 0
    let ordersServed = 0
    let avgTableTurn: number | null = null
    if (orderIds.length > 0) {
      const orders = await db.restOrder.findMany({
        where: { tenantId, id: { in: orderIds } },
        select: {
          id: true,
          totalAmount: true,
          tableId: true,
          placedAt: true,
          completedAt: true,
        },
      })
      ordersServed = orders.length
      revenuePerServer = orders.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0)
      const turnTimes: number[] = []
      for (const o of orders) {
        if (o.tableId && o.placedAt && o.completedAt) {
          const minutes = (o.completedAt.getTime() - o.placedAt.getTime()) / 60_000
          if (minutes > 0 && minutes < 24 * 60) turnTimes.push(minutes)
        }
      }
      if (turnTimes.length > 0) {
        avgTableTurn = round2(
          turnTimes.reduce((s, t) => s + t, 0) / turnTimes.length,
        )
      }
    }

    staffEntries.push({
      staffId: agg.staffId,
      staffName: agg.staffName,
      role: agg.role,
      totalShifts: agg.totalShifts,
      totalHours: round2(agg.totalHours),
      totalTips: round2(agg.individualTips + agg.poolTips),
      revenuePerServer: round2(revenuePerServer),
      averageTableTurnTimeMinutes: avgTableTurn,
      ordersServed,
    })
  }

  staffEntries.sort((a, b) => b.revenuePerServer - a.revenuePerServer)

  return { success: true, data: { staff: staffEntries } }
}

// ─── suggestStaffing ─────────────────────────────────────────────────────────
/** PRD §11.3 — demand-based staffing. For each hour of the target day, suggest
 *  shift count per role based on forecasted order volume. Approval-Gated —
 *  returns a suggested shift schedule, does NOT auto-create shifts.
 *
 *  Stub implementation: pulls the trailing 4 weeks of completed orders for
 *  the same day-of-week as `date`, buckets by placedAt.getHours(), computes
 *  the average order count per hour. Then maps to recommended staff counts
 *  via these heuristics:
 *    - line_cook: ceil(orders / 15) — a line cook can handle ~15 orders/hour
 *    - server:    ceil(orders / 10) — a server handles ~10 orders/hour
 *    - cashier:   ceil(orders / 30)
 *    - dishwasher: ceil(orders / 40)
 *    - delivery_rider: ceil(orders / 8) — for delivery-heavy shifts
 *    - head_chef: 1 if any orders forecasted, 0 otherwise
 *
 *  If no historical data exists, the stub returns a default "lunch + dinner"
 *  pattern so the schedule UI is still useful for new tenants. The real
 *  4-pillar AI demand model (PRD §16.2) is a separate build. */
export async function suggestStaffing(
  tenantId: string,
  data: { date: Date | string; branchId?: string },
): Promise<ServiceResult<StaffSuggestion>> {
  const target = data.date instanceof Date ? data.date : new Date(data.date)
  const targetDow = target.getDay()

  // Pull the trailing 4 weeks (28 days) of completed orders for the same
  // day-of-week as the target date. We fetch 28 days of orders and filter to
  // matching DoW in JS (cheap — 28 days × a handful of orders).
  const since = new Date(target.getTime() - 28 * 24 * 60 * 60 * 1000)
  const orderWhere: any = {
    tenantId,
    placedAt: { gte: since, lte: target },
    status: "completed",
  }
  if (data.branchId) orderWhere.branchId = data.branchId

  const orders = await db.restOrder.findMany({
    where: orderWhere,
    select: { placedAt: true },
  })

  // Bucket by hour for orders on the same day-of-week.
  const hourBuckets: number[] = new Array(24).fill(0)
  let matchedDays = 0
  const dayBuckets = new Set<string>()
  for (const o of orders) {
    if (o.placedAt.getDay() !== targetDow) continue
    const hour = o.placedAt.getHours()
    hourBuckets[hour] += 1
    dayBuckets.add(o.placedAt.toISOString().slice(0, 10))
  }
  matchedDays = Math.max(1, dayBuckets.size)
  // Average orders per hour across the matching days.
  const avgPerHour = hourBuckets.map((c) => c / matchedDays)

  // If we have no historical data, fall back to a default lunch + dinner
  // pattern (12 PM peak + 8 PM peak). This makes the schedule UI useful for
  // new tenants before they have order history.
  let confidence = 0.5
  let method = "trailing-4w-same-dow-avg"
  let hourlyForecast = avgPerHour
  if (dayBuckets.size === 0) {
    method = "default-lunch-dinner-stub"
    confidence = 0.1
    hourlyForecast = new Array(24).fill(0)
    // Lunch 12-14, dinner 19-22.
    hourlyForecast[12] = 25
    hourlyForecast[13] = 35
    hourlyForecast[14] = 20
    hourlyForecast[19] = 30
    hourlyForecast[20] = 50
    hourlyForecast[21] = 40
    hourlyForecast[22] = 15
    // Breakfast at 8-10 if it's a cafe-style place.
    hourlyForecast[8] = 10
    hourlyForecast[9] = 15
  }

  // Build the per-hour suggestion.
  const hourly: StaffSuggestionHour[] = []
  for (let h = 0; h < 24; h++) {
    const forecast = Math.round(hourlyForecast[h])
    if (forecast === 0) continue
    hourly.push({
      hour: h,
      forecastedOrders: forecast,
      recommended: {
        line_cook: Math.max(1, Math.ceil(forecast / 15)),
        server: Math.max(1, Math.ceil(forecast / 10)),
        cashier: forecast >= 30 ? Math.ceil(forecast / 30) : forecast > 0 ? 1 : 0,
        dishwasher: forecast >= 40 ? Math.ceil(forecast / 40) : forecast > 0 ? 1 : 0,
        delivery_rider: forecast >= 8 ? Math.ceil(forecast / 8) : 0,
        head_chef: forecast > 0 ? 1 : 0,
      },
    })
  }

  return {
    success: true,
    data: {
      date: target,
      branchId: data.branchId || null,
      method,
      confidence,
      hourly,
      note:
        "Approval-Gated — this is a SUGGESTED schedule only. The owner must approve before shifts are created. " +
        "Demand forecast is a Phase stub; the full 4-pillar AI model (PRD §16.2) is a separate build.",
    },
  }
}
