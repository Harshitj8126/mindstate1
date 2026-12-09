// night-service-service.ts — night-duty rotation tracker for the pharmacy.
//
// P3 Pharmacy ERP Phase 3.
//
// In India, registered pharmacies that operate 24×7 (or late-night) must
// have a registered pharmacist on duty at ALL times. This service logs
// the night shift (typically 10 PM – 8 AM) per pharmacist, computes total
// hours per week for labour-law compliance, and surfaces who's on duty
// tonight for the dashboard.
//
// The pharmacist's registration number (Pharmacy Council of India) is
// captured so the register can be cross-checked against the state
// pharmacy council's database if needed.

import { db } from "../db"

export interface LogNightShiftInput {
  pharmacistName: string
  pharmacistRegNumber: string
  shiftDate: Date // the calendar date the shift STARTS on
  shiftStart: Date
  shiftEnd: Date
  notes?: string
}

/**
 * Log a night shift.
 *
 * Validates:
 *  - shiftEnd must be after shiftStart.
 *  - pharmacistRegNumber must be non-empty (we don't verify against PCI DB
 *    in dev mode).
 *
 * Computes totalHours = (shiftEnd − shiftStart) in hours (rounded to 2 dp).
 */
export async function logNightShift(
  tenantId: string,
  input: LogNightShiftInput,
): Promise<{ id: string; totalHours: number }> {
  if (!input.pharmacistName) throw new Error("pharmacistName is required")
  if (!input.pharmacistRegNumber) throw new Error("pharmacistRegNumber is required")
  if (!(input.shiftEnd instanceof Date) || !(input.shiftStart instanceof Date)) {
    throw new Error("shiftStart + shiftEnd must be Date objects")
  }
  if (input.shiftEnd <= input.shiftStart) {
    throw new Error("shiftEnd must be after shiftStart")
  }

  const totalHours = Math.round(
    ((input.shiftEnd.getTime() - input.shiftStart.getTime()) / (60 * 60 * 1000)) * 100,
  ) / 100

  const log = await db.medNightServiceLog.create({
    data: {
      tenantId,
      pharmacistName: input.pharmacistName,
      pharmacistRegNumber: input.pharmacistRegNumber,
      shiftDate: input.shiftDate,
      shiftStart: input.shiftStart,
      shiftEnd: input.shiftEnd,
      totalHours,
      notes: input.notes || null,
    },
  })

  return { id: log.id, totalHours }
}

// ─── Compliance hours per pharmacist ──────────────────────────────────────────

export interface PharmacistHours {
  pharmacistName: string
  pharmacistRegNumber: string
  shiftCount: number
  totalHours: number
  avgHoursPerShift: number
}

/**
 * Aggregate night-service hours per pharmacist over a date range.
 *
 * Used for labour-law compliance: typically the total must not exceed 48
 * hours/week (Indian Factories Act) — but the pharmacy must also ensure
 * each night shift has a registered pharmacist on duty, so we surface
 * both per-pharmacist totals AND a flag if any shift exceeded 12 hours
 * (the legal max per shift).
 */
export async function getNightServiceHours(
  tenantId: string,
  range: { startDate: Date; endDate: Date },
): Promise<{
  range: { startDate: string; endDate: string }
  pharmacists: PharmacistHours[]
  totalShifts: number
  totalHours: number
  overtimeShifts: number
}> {
  const where: any = {
    tenantId,
    shiftDate: { gte: range.startDate, lte: range.endDate },
  }
  const logs = await db.medNightServiceLog.findMany({
    where,
    orderBy: { shiftDate: "asc" },
    select: {
      pharmacistName: true, pharmacistRegNumber: true,
      totalHours: true, shiftStart: true, shiftEnd: true,
    },
  })

  // Aggregate by pharmacist.
  const byPharmacist = new Map<string, PharmacistHours>()
  let totalHours = 0
  let overtimeShifts = 0
  for (const log of logs) {
    const key = log.pharmacistRegNumber
    let p = byPharmacist.get(key)
    if (!p) {
      p = {
        pharmacistName: log.pharmacistName,
        pharmacistRegNumber: log.pharmacistRegNumber,
        shiftCount: 0,
        totalHours: 0,
        avgHoursPerShift: 0,
      }
      byPharmacist.set(key, p)
    }
    p.shiftCount++
    p.totalHours += log.totalHours
    totalHours += log.totalHours
    if (log.totalHours > 12) overtimeShifts++
  }

  const pharmacists = Array.from(byPharmacist.values())
  for (const p of pharmacists) {
    p.totalHours = Math.round(p.totalHours * 100) / 100
    p.avgHoursPerShift = p.shiftCount > 0 ? Math.round((p.totalHours / p.shiftCount) * 100) / 100 : 0
  }

  // Sort by total hours descending.
  pharmacists.sort((a, b) => b.totalHours - a.totalHours)

  return {
    range: {
      startDate: range.startDate.toISOString().slice(0, 10),
      endDate: range.endDate.toISOString().slice(0, 10),
    },
    pharmacists,
    totalShifts: logs.length,
    totalHours: Math.round(totalHours * 100) / 100,
    overtimeShifts,
  }
}

// ─── Who's on duty tonight ─────────────────────────────────────────────────────

/**
 * Get the pharmacist on duty for the night shift covering the given date.
 * A night shift "covers" a date if the shiftStart is between 10 PM on
 * (date − 1) and 10 PM on date. (i.e. the night shift that ENDS on the
 * morning of `date`.)
 *
 * Defaults to "today".
 */
export async function getPharmacistOnDuty(
  tenantId: string,
  date = new Date(),
): Promise<{ pharmacistName: string; pharmacistRegNumber: string; shiftStart: Date; shiftEnd: Date; totalHours: number } | null> {
  // Look for the most recent shift that contains `date` (shiftStart <= date < shiftEnd).
  const log = await db.medNightServiceLog.findFirst({
    where: {
      tenantId,
      shiftStart: { lte: date },
      shiftEnd: { gt: date },
    },
    orderBy: { shiftStart: "desc" },
    select: {
      pharmacistName: true, pharmacistRegNumber: true,
      shiftStart: true, shiftEnd: true, totalHours: true,
    },
  })
  return log || null
}

/**
 * Get all night-service logs for a tenant (paginated).
 */
export async function getNightServiceLogs(tenantId: string, limit = 50) {
  return db.medNightServiceLog.findMany({
    where: { tenantId },
    orderBy: { shiftDate: "desc" },
    take: limit,
    select: {
      id: true, pharmacistName: true, pharmacistRegNumber: true,
      shiftDate: true, shiftStart: true, shiftEnd: true,
      totalHours: true, notes: true, createdAt: true,
    },
  })
}
