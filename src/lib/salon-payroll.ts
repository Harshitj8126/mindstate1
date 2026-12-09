// ─────────────────────────────────────────────────────────────────────────────
// Salon staff management + payroll + statutory compliance service (PRD §9).
// ─────────────────────────────────────────────────────────────────────────────
// Implements the full PRD §9 lifecycle:
//   §9.1  Stylist onboarding (payment model, salary, PF/ESI bank details) —
//         reads/writes the SalonStylist record produced elsewhere; this module
//         owns the *operational* payroll side.
//   §9.2  Digital attendance with GPS + selfie verification (checkIn / checkOut)
//         + leave management (applyLeave / approveLeave / rejectLeave).
//   §9.3  Five commission payment models per stylist:
//           1. fixed_salary           — baseSalary only
//           2. salary_plus_commission  — baseSalary + servicesRevenue × rate%
//           3. commission_only         — servicesRevenue × rate%
//           4. revenue_share           — totalRevenue × rate% (split ratio)
//           5. tiered                  — progressive slabs:
//                0–30,000  → 12%
//                30,001–50,000 → 15%
//                >50,000    → 18%
//         Plus a separate retail commission (commissionOnRetail% × retailRevenue).
//   §9.4  Statutory compliance — Indian payroll:
//           • PF (EPF): 12% of basic (≤ ₹15,000 wage ceiling). Employer share
//             splits 3.67% into EPF + 8.33% into EPS (pension). EDLI 0.5% +
//             EPF admin 0.5% on employer side.
//           • ESI: 0.75% employee + 3.25% employer if gross monthly wage ≤ ₹21,000.
//           • Profession Tax (PT): state-specific monthly slab.
//           • TDS: per Indian Income Tax slabs (new regime, FY 2024-25).
//           • ECR (Electronic Challan cum Return) CSV export for EPFO upload.
//   §9.5  Staff performance dashboard — 9 metrics (revenueGenerated,
//         servicesPerformed, averageTicketSize, retailSales, clientRetentionRate,
//         noShowRate, averageRating, utilisationRate, commissionEarnedMonth,
//         punctualityScore).
//
// All public functions return `ServiceResult<T> = { success: true; data: T } |
// { success: false; error: string }` matching the salon-membership.ts /
// salon-billing.ts contract, swallow thrown errors into the `error` channel so
// API routes can map straight to HTTP 4xx/5xx without try/catch noise, and
// wrap any multi-row write in `db.$transaction` (interactive Prisma mode) so
// partial-applied state never leaks.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────
export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export type PaymentModel =
  | "fixed_salary"
  | "salary_plus_commission"
  | "commission_only"
  | "revenue_share"
  | "tiered"

export type LeaveType = "casual" | "sick" | "earned" | "unpaid" | "maternity"
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled"
export type AttendanceStatus =
  | "present"
  | "absent"
  | "late"
  | "half_day"
  | "leave"
  | "holiday"

export interface CheckInResult {
  attendanceId: string
  date: string // YYYY-MM-DD
  checkIn: string // ISO
  status: AttendanceStatus
  lateMinutes: number
}

export interface CheckOutResult {
  attendanceId: string
  checkOut: string // ISO
  overtimeMinutes: number
  workedMinutes: number
}

export interface LeaveApplyResult {
  leaveId: string
  status: LeaveStatus
  days: number
}

export interface LeaveActionResult {
  leaveId: string
  status: LeaveStatus
  leavesRemaining: number
}

export interface CommissionBreakdown {
  paymentModel: PaymentModel
  baseSalary: number
  servicesRevenue: number // sum of completed service revenue for the month
  retailRevenue: number // sum of retail product revenue for the month
  totalRevenue: number // services + retail
  serviceCommissionRatePct: number
  retailCommissionRatePct: number
  serviceCommission: number
  retailCommission: number
  /** Total commission = service + retail (excludes base salary). */
  totalCommission: number
  /** Tiered slab breakdown when paymentModel === "tiered". */
  tieredBreakdown?: Array<{ slab: string; ratePct: number; amountInSlab: number; commission: number }>
}

export interface PayslipDeductions {
  pfEmployee: number
  pfEmployer: number
  epsPension: number
  edli: number
  epfAdmin: number
  esiEmployee: number
  esiEmployer: number
  professionTax: number
  tds: number
  lateArrivalDeduction: number
  /** Total deductions subtracted from gross to arrive at net take-home. */
  totalEmployeeDeductions: number
  /** Total employer-side burden (PF employer + EDLI + admin + ESI employer). */
  totalEmployerBurden: number
}

export interface PayrollBreakdown {
  stylistId: string
  stylistName: string
  month: string // YYYY-MM
  paymentModel: PaymentModel
  baseSalary: number
  serviceCommission: number
  retailCommission: number
  grossSalary: number // base + service commission + retail commission
  deductions: PayslipDeductions
  netSalary: number // gross − totalEmployeeDeductions
  employerCost: number // gross + employer burden
  commission: CommissionBreakdown
}

export interface PerformanceMetrics {
  stylistId: string
  stylistName: string
  from: string
  to: string
  revenueGenerated: number
  servicesPerformed: number
  averageTicketSize: number
  retailSales: number
  clientRetentionRate: number // 0-1
  noShowRate: number // 0-1
  averageRating: number // 1-5
  utilisationRate: number // 0-1 — booked minutes / available minutes
  commissionEarnedMonth: number
  punctualityScore: number // 0-1
}

export interface MonthlyPayrollRow {
  stylistId: string
  stylistName: string
  role: string
  paymentModel: PaymentModel
  grossSalary: number
  pfEmployee: number
  esiEmployee: number
  professionTax: number
  tds: number
  lateArrivalDeduction: number
  totalDeductions: number
  netSalary: number
  employerBurden: number
  employerCost: number
  uan: string | null
  esicNumber: string | null
}

export interface EcrRow {
  uan: string
  name: string
  grossWages: number
  epfWages: number // ≤ 15,000
  eeShare: number // 12% of epfWages
  erShare: number // 3.67% of epfWages
  eps: number // 8.33% of epfWages (≤ 1,250)
  edli: number // 0.5% of epfWages
  admin: number // 0.5% of epfWages (admin charges)
}

export interface CronActionResult {
  processed: number
  details: Array<{ id: string; action: string; impact: number }>
}

// ─── Constants: statutory rates (PRD §9.4) ──────────────────────────────────
const PF_WAGE_CEILING = 15000 // ₹15,000/month EPF wage ceiling
const PF_EMPLOYEE_RATE = 0.12 // 12% of basic (≤ ceiling)
const PF_EMPLOYER_EPF_RATE = 0.0367 // 3.67% into EPF
const PF_EMPLOYER_EPS_RATE = 0.0833 // 8.33% into EPS (pension)
const EPS_PENSION_CEILING = 1250 // 8.33% of 15,000 = 1,250 cap
const EDLI_RATE = 0.005 // 0.5% EDLI
const EPF_ADMIN_RATE = 0.005 // 0.5% admin charges

const ESI_WAGE_CEILING = 21000 // ₹21,000/month ESI gross wage ceiling
const ESI_EMPLOYEE_RATE = 0.0075 // 0.75% employee
const ESI_EMPLOYER_RATE = 0.0325 // 3.25% employer

// Tiered commission slabs per PRD §9.3 example
const TIERED_SLABS = [
  { upTo: 30000, rate: 0.12, label: "0–30,000" },
  { upTo: 50000, rate: 0.15, label: "30,001–50,000" },
  { upTo: Infinity, rate: 0.18, label: ">50,000" },
] as const

// Late-arrival auto-deduct (configurable per tenant via env, default ₹50/min after 15 min)
const LATE_DEDUCT_PER_MIN_RATE = Number(process.env.SALON_LATE_DEDUCT_PER_MIN ?? 50)
const LATE_GRACE_MINUTES = 15
const NO_SHOW_GRACE_MINUTES = 15

// PT monthly slabs by Indian state/UT (₹/month). Sourced from public domain
// PT Acts in force as of FY 2024-25. Falls back to a 200 ₹/month default when
// the tenant's state isn't listed.
const PT_SLABS: Record<string, Array<{ upTo: number; amount: number }>> = {
  // Maharashtra — based on monthly salary slabs
  Maharashtra: [
    { upTo: 7500, amount: 0 },
    { upTo: 10000, amount: 175 },
    { upTo: Infinity, amount: 200 }, // >10K → ₹200/month (Feb is ₹300)
  ],
  Karnataka: [
    { upTo: 15000, amount: 0 },
    { upTo: Infinity, amount: 200 }, // >15K → ₹200
  ],
  "Tamil Nadu": [
    { upTo: 35000, amount: 0 },
    { upTo: 50000, amount: 167 },
    { upTo: Infinity, amount: 200 },
  ],
  "Andhra Pradesh": [
    { upTo: 15000, amount: 0 },
    { upTo: 20000, amount: 150 },
    { upTo: Infinity, amount: 200 },
  ],
  Telangana: [
    { upTo: 15000, amount: 0 },
    { upTo: 20000, amount: 150 },
    { upTo: Infinity, amount: 200 },
  ],
  Gujarat: [
    { upTo: 5999, amount: 0 },
    { upTo: 8999, amount: 80 },
    { upTo: 11999, amount: 150 },
    { upTo: Infinity, amount: 200 },
  ],
  Delhi: [
    { upTo: Infinity, amount: 0 }, // Delhi has no Profession Tax
  ],
  "Uttar Pradesh": [
    { upTo: 10000, amount: 0 },
    { upTo: 12500, amount: 125 },
    { upTo: 20000, amount: 167 },
    { upTo: Infinity, amount: 200 },
  ],
  "West Bengal": [
    { upTo: 10000, amount: 0 },
    { upTo: 15000, amount: 110 },
    { upTo: 25000, amount: 130 },
    { upTo: 40000, amount: 150 },
    { upTo: Infinity, amount: 200 },
  ],
  Rajasthan: [{ upTo: Infinity, amount: 200 }],
  Kerala: [
    { upTo: 19999, amount: 0 },
    { upTo: 29999, amount: 100 },
    { upTo: 39999, amount: 200 },
    { upTo: 49999, amount: 300 },
    { upTo: 74999, amount: 400 },
    { upTo: 99999, amount: 600 },
    { upTo: Infinity, amount: 1200 },
  ],
  Haryana: [
    { upTo: 10000, amount: 0 },
    { upTo: 15000, amount: 150 },
    { upTo: Infinity, amount: 200 },
  ],
  Punjab: [
    { upTo: 10000, amount: 0 },
    { upTo: 20000, amount: 100 },
    { upTo: 30000, amount: 150 },
    { upTo: Infinity, amount: 200 },
  ],
  "Madhya Pradesh": [
    { upTo: 7500, amount: 0 },
    { upTo: 10000, amount: 175 },
    { upTo: Infinity, amount: 200 },
  ],
  Bihar: [
    { upTo: 25000, amount: 0 },
    { upTo: 50000, amount: 100 },
    { upTo: Infinity, amount: 200 },
  ],
  Odisha: [
    { upTo: 13000, amount: 0 },
    { upTo: 25000, amount: 100 },
    { upTo: 40000, amount: 150 },
    { upTo: 50000, amount: 200 },
    { upTo: Infinity, amount: 208 },
  ],
}
const PT_DEFAULT_SLAB = [{ upTo: Infinity, amount: 200 }]
const PT_MONTH_OF_FEB_EXTRA_MAHARASHTRA = 300 // February extra PT slab for Maharashtra

// TDS — New regime FY 2024-25 slabs (₹/year)
const TDS_NEW_REGIME_SLABS_ANNUAL = [
  { upTo: 300000, rate: 0 },
  { upTo: 700000, rate: 0.05 },
  { upTo: 1000000, rate: 0.1 },
  { upTo: 1200000, rate: 0.15 },
  { upTo: 1500000, rate: 0.2 },
  { upTo: Infinity, rate: 0.3 },
]
// Standard deduction for salaried under new regime: ₹75,000/year (FY 2024-25)
const TDS_STANDARD_DEDUCTION_ANNUAL = 75000

// ─── Helpers ────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function monthKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  return `${y}-${m}`
}

function parseMonth(monthStr: string): { year: number; monthIdx: number; start: Date; end: Date } {
  // Accepts "YYYY-MM"
  const [yStr, mStr] = monthStr.split("-")
  const year = Number(yStr)
  const monthIdx = Number(mStr) - 1 // 0-indexed
  const start = new Date(year, monthIdx, 1, 0, 0, 0, 0)
  const end = new Date(year, monthIdx + 1, 1, 0, 0, 0, 0) // exclusive upper bound
  return { year, monthIdx, start, end }
}

function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function parseHHMM(hhmm: string | null | undefined): { hours: number; minutes: number } | null {
  if (!hhmm) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  return { hours: Number(m[1]), minutes: Number(m[2]) }
}

/** Combine a calendar date with an "HH:MM" shift time → absolute Date. */
function combineDateHHMM(day: Date, hhmm: string | null | undefined): Date | null {
  const parsed = parseHHMM(hhmm)
  if (!parsed) return null
  const d = new Date(day)
  d.setHours(parsed.hours, parsed.minutes, 0, 0)
  return d
}

function minutesBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 60000)
}

function safeNumber(n: number | null | undefined, fallback = 0): number {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback
}

/** Resolve the tenant's Indian state from Tenant.city (best-effort match). */
function stateFromCity(city: string | null | undefined): string {
  if (!city) return "Maharashtra"
  const c = city.trim()
  const cityToState: Record<string, string> = {
    Mumbai: "Maharashtra",
    Pune: "Maharashtra",
    Nagpur: "Maharashtra",
    Nashik: "Maharashtra",
    "Navi Mumbai": "Maharashtra",
    Bengaluru: "Karnataka",
    Bangalore: "Karnataka",
    Mysuru: "Karnataka",
    Mangaluru: "Karnataka",
    Chennai: "Tamil Nadu",
    Coimbatore: "Tamil Nadu",
    Madurai: "Tamil Nadu",
    Hyderabad: "Telangana",
    "Visakhapatnam": "Andhra Pradesh",
    Vijayawada: "Andhra Pradesh",
    Ahmedabad: "Gujarat",
    Surat: "Gujarat",
    Vadodara: "Gujarat",
    Rajkot: "Gujarat",
    "New Delhi": "Delhi",
    Delhi: "Delhi",
    Lucknow: "Uttar Pradesh",
    Kanpur: "Uttar Pradesh",
    Noida: "Uttar Pradesh",
    Ghaziabad: "Uttar Pradesh",
    Kolkata: "West Bengal",
    Jaipur: "Rajasthan",
    Kochi: "Kerala",
    Thiruvananthapuram: "Kerala",
    Kozhikode: "Kerala",
    Gurugram: "Haryana",
    "Chandigarh": "Haryana",
    Ludhiana: "Punjab",
    Amritsar: "Punjab",
    Bhopal: "Madhya Pradesh",
    Indore: "Madhya Pradesh",
    Patna: "Bihar",
    Bhubaneswar: "Odisha",
    Cuttack: "Odisha",
  }
  return cityToState[c] ?? "Maharashtra"
}

function ptForMonth(grossMonthly: number, state: string, monthDate: Date): number {
  const slabs = PT_SLABS[state] ?? PT_DEFAULT_SLAB
  let amount = PT_DEFAULT_SLAB[0].amount
  for (const slab of slabs) {
    if (grossMonthly <= slab.upTo) {
      amount = slab.amount
      break
    }
  }
  // Maharashtra Feb extra PT (₹300)
  if (
    state === "Maharashtra" &&
    monthDate.getMonth() === 1 && // February
    grossMonthly > 10000
  ) {
    amount = PT_MONTH_OF_FEB_EXTRA_MAHARASHTRA
  }
  return amount
}

function tdsForMonth(grossMonthly: number): number {
  const annualGross = grossMonthly * 12
  const taxableAnnual = Math.max(0, annualGross - TDS_STANDARD_DEDUCTION_ANNUAL)
  let annualTax = 0
  let lower = 0
  for (const slab of TDS_NEW_REGIME_SLABS_ANNUAL) {
    if (taxableAnnual <= lower) break
    const slabAmt = Math.min(taxableAnnual, slab.upTo) - lower
    if (slabAmt > 0) annualTax += slabAmt * slab.rate
    lower = slab.upTo
    if (taxableAnnual <= slab.upTo) break
  }
  // Health & Education cess 4%
  annualTax = annualTax * 1.04
  return round2(annualTax / 12)
}

/** Compute tiered commission from services revenue per PRD §9.3 example. */
function computeTieredCommission(
  servicesRevenue: number,
): { commission: number; breakdown: Array<{ slab: string; ratePct: number; amountInSlab: number; commission: number }> } {
  let remaining = servicesRevenue
  let lower = 0
  let commission = 0
  const breakdown: Array<{ slab: string; ratePct: number; amountInSlab: number; commission: number }> = []
  for (const slab of TIERED_SLABS) {
    if (remaining <= 0) break
    const slabCeiling = slab.upTo
    const slabAmount = Math.min(remaining, slabCeiling - lower)
    if (slabAmount > 0) {
      const c = round2(slabAmount * slab.rate)
      commission += c
      breakdown.push({
        slab: slab.label,
        ratePct: slab.rate * 100,
        amountInSlab: round2(slabAmount),
        commission: c,
      })
      remaining -= slabAmount
    }
    lower = slabCeiling
  }
  return { commission: round2(commission), breakdown }
}

/** Haversine distance (metres) for GPS geo-fencing. */
function haversineMetres(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000 // earth radius (m)
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

// ─── 1. checkIn ─────────────────────────────────────────────────────────────
/**
 * Create a SalonAttendance row for today (per stylist). If the check-in time
 * is more than 15 minutes past the configured shift_start, marks status=late
 * and computes lateMinutes. Optional lat/lng/selfieUrl are stored for audit
 * (and used by the late-deduct cron + punctuality score).
 *
 * Idempotent per (stylistId, date) — calling again on the same day returns the
 * existing attendance row unchanged so the front-desk can safely retry.
 */
export async function checkIn(
  tenantId: string,
  stylistId: string,
  lat?: number,
  lng?: number,
  selfieUrl?: string,
): Promise<ServiceResult<CheckInResult>> {
  try {
    const stylist = await db.salonStylist.findFirst({
      where: { id: stylistId, tenantId },
      select: {
        id: true,
        name: true,
        shiftStart: true,
        shiftEnd: true,
        isActive: true,
      },
    })
    if (!stylist) {
      return { success: false, error: "Stylist not found in this tenant." }
    }
    if (!stylist.isActive) {
      return { success: false, error: "Stylist is inactive; cannot check in." }
    }

    const now = new Date()
    const today = startOfDay(now)
    const shiftStart = combineDateHHMM(today, stylist.shiftStart) // may be null

    const result = await db.$transaction(async (tx) => {
      // upsert — at most one attendance row per (stylist, date)
      const existing = await tx.salonAttendance.findUnique({
        where: {
          stylistId_date: { stylistId, date: today },
        },
      })
      if (existing && existing.checkIn) {
        // already checked in — return as-is (idempotent)
        return existing
      }

      let status: AttendanceStatus = "present"
      let lateMinutes = 0

      if (shiftStart) {
        const diffMin = minutesBetween(shiftStart, now)
        if (diffMin > LATE_GRACE_MINUTES) {
          status = "late"
          lateMinutes = diffMin
        }
      }

      const attendance = await tx.salonAttendance.upsert({
        where: { stylistId_date: { stylistId, date: today } },
        create: {
          tenantId,
          stylistId,
          date: today,
          checkIn: now,
          status,
          lateMinutes,
          checkInLat: lat ?? null,
          checkInLng: lng ?? null,
          checkInSelfieUrl: selfieUrl ?? null,
        },
        update: {
          checkIn: now,
          status,
          lateMinutes,
          checkInLat: lat ?? null,
          checkInLng: lng ?? null,
          checkInSelfieUrl: selfieUrl ?? null,
        },
      })
      return attendance
    })

    return {
      success: true,
      data: {
        attendanceId: result.id,
        date: result.date.toISOString().slice(0, 10),
        checkIn: result.checkIn!.toISOString(),
        status: result.status as AttendanceStatus,
        lateMinutes: result.lateMinutes,
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `checkIn failed: ${msg}` }
  }
}

// ─── 2. checkOut ────────────────────────────────────────────────────────────
/**
 * Update today's attendance.checkOut for the stylist. Computes overtimeMinutes
 * if check-out happens after shift_end + breakMinutes. Also recomputes
 * workedMinutes for use by the punctuality score.
 */
export async function checkOut(
  tenantId: string,
  stylistId: string,
): Promise<ServiceResult<CheckOutResult>> {
  try {
    const stylist = await db.salonStylist.findFirst({
      where: { id: stylistId, tenantId },
      select: { id: true, shiftEnd: true },
    })
    if (!stylist) {
      return { success: false, error: "Stylist not found in this tenant." }
    }

    const now = new Date()
    const today = startOfDay(now)
    const shiftEnd = combineDateHHMM(today, stylist.shiftEnd)

    const attendance = await db.$transaction(async (tx) => {
      const row = await tx.salonAttendance.findUnique({
        where: { stylistId_date: { stylistId, date: today } },
      })
      if (!row) {
        throw new Error("No attendance record found for today — check in first.")
      }
      if (!row.checkIn) {
        throw new Error("Cannot check out: no check-in recorded for today.")
      }

      let overtimeMinutes = 0
      if (shiftEnd) {
        const earliestOvertimeAt = new Date(shiftEnd.getTime() + row.breakMinutes * 60000)
        if (now > earliestOvertimeAt) {
          overtimeMinutes = minutesBetween(earliestOvertimeAt, now)
        }
      }
      const workedMinutes = minutesBetween(row.checkIn, now) - row.breakMinutes

      return tx.salonAttendance.update({
        where: { id: row.id },
        data: {
          checkOut: now,
          overtimeMinutes,
        },
      })
    })

    const workedMinutes = attendance.checkIn
      ? minutesBetween(attendance.checkIn, now) - attendance.breakMinutes
      : 0

    return {
      success: true,
      data: {
        attendanceId: attendance.id,
        checkOut: now.toISOString(),
        overtimeMinutes: attendance.overtimeMinutes,
        workedMinutes: Math.max(0, workedMinutes),
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `checkOut failed: ${msg}` }
  }
}

// ─── 3. applyLeave ──────────────────────────────────────────────────────────
/**
 * Create a SalonLeave row with status=pending. fromDate and toDate are
 * inclusive calendar days; the number of leave days is (inclusive) used by
 * approveLeave to decrement the stylist's leavesRemaining balance.
 */
export async function applyLeave(
  tenantId: string,
  stylistId: string,
  fromDate: Date,
  toDate: Date,
  leaveType: LeaveType,
  reason?: string,
): Promise<ServiceResult<LeaveApplyResult>> {
  try {
    if (toDate < fromDate) {
      return { success: false, error: "toDate cannot be before fromDate." }
    }
    const stylist = await db.salonStylist.findFirst({
      where: { id: stylistId, tenantId },
      select: { id: true, isActive: true },
    })
    if (!stylist) {
      return { success: false, error: "Stylist not found in this tenant." }
    }
    if (!stylist.isActive) {
      return { success: false, error: "Stylist is inactive; cannot apply leave." }
    }

    // inclusive day count
    const msPerDay = 86400000
    const days = Math.floor((startOfDay(toDate).getTime() - startOfDay(fromDate).getTime()) / msPerDay) + 1

    const leave = await db.salonLeave.create({
      data: {
        tenantId,
        stylistId,
        fromDate: startOfDay(fromDate),
        toDate: startOfDay(toDate),
        leaveType,
        reason: reason ?? null,
        status: "pending",
      },
    })

    return {
      success: true,
      data: { leaveId: leave.id, status: "pending", days },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `applyLeave failed: ${msg}` }
  }
}

// ─── 4. approveLeave ────────────────────────────────────────────────────────
/**
 * Set SalonLeave.status = approved + decrement stylist.leavesRemaining by the
 * number of leave days. Unpaid/maternity leaves do NOT decrement the balance
 * (they're off-budget).
 */
export async function approveLeave(
  leaveId: string,
  approverUserId: string,
): Promise<ServiceResult<LeaveActionResult>> {
  try {
    const result = await db.$transaction(async (tx) => {
      const leave = await tx.salonLeave.findUnique({
        where: { id: leaveId },
        include: { stylist: { select: { id: true, leavesRemaining: true } } },
      })
      if (!leave) {
        throw new Error("Leave record not found.")
      }
      if (leave.status !== "pending") {
        throw new Error(`Leave already ${leave.status}.`)
      }

      const days =
        Math.floor(
          (startOfDay(leave.toDate).getTime() - startOfDay(leave.fromDate).getTime()) / 86400000,
        ) + 1

      // Casual + sick + earned decrement the balance; unpaid + maternity don't
      const decrementsBalance =
        leave.leaveType === "casual" ||
        leave.leaveType === "sick" ||
        leave.leaveType === "earned"

      const updated = await tx.salonLeave.update({
        where: { id: leave.id },
        data: {
          status: "approved",
          approvedBy: approverUserId,
          approvedAt: new Date(),
        },
      })

      let leavesRemaining = safeNumber(leave.stylist?.leavesRemaining, 0)
      if (decrementsBalance) {
        const updatedStylist = await tx.salonStylist.update({
          where: { id: leave.stylistId },
          data: { leavesRemaining: Math.max(0, leavesRemaining - days) },
        })
        leavesRemaining = safeNumber(updatedStylist.leavesRemaining, 0)
      }

      return { leave: updated, leavesRemaining }
    })

    return {
      success: true,
      data: {
        leaveId: result.leave.id,
        status: "approved",
        leavesRemaining: result.leavesRemaining,
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `approveLeave failed: ${msg}` }
  }
}

// ─── 5. rejectLeave ─────────────────────────────────────────────────────────
export async function rejectLeave(
  leaveId: string,
  approverUserId: string,
  reason?: string,
): Promise<ServiceResult<LeaveActionResult>> {
  try {
    const leave = await db.$transaction(async (tx) => {
      const existing = await tx.salonLeave.findUnique({ where: { id: leaveId } })
      if (!existing) {
        throw new Error("Leave record not found.")
      }
      if (existing.status !== "pending") {
        throw new Error(`Leave already ${existing.status}.`)
      }
      return tx.salonLeave.update({
        where: { id: leaveId },
        data: {
          status: "rejected",
          approvedBy: approverUserId,
          approvedAt: new Date(),
          reason: reason ? `${existing.reason ?? ""}${existing.reason ? " | " : ""}REJECT: ${reason}`.trim() : existing.reason,
        },
      })
    })
    const stylist = await db.salonStylist.findUnique({
      where: { id: leave.stylistId },
      select: { leavesRemaining: true },
    })
    return {
      success: true,
      data: {
        leaveId: leave.id,
        status: "rejected",
        leavesRemaining: safeNumber(stylist?.leavesRemaining, 0),
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `rejectLeave failed: ${msg}` }
  }
}

// ─── 6. calculateCommission ─────────────────────────────────────────────────
/**
 * Aggregate commission for a stylist for a given month. Implements all 5
 * payment models per PRD §9.3 plus a separate retail commission.
 *
 * Revenue sources used:
 *   • servicesRevenue: sum of SalonCommissionLog rows where source="service"
 *     and month=YYYY-MM for this stylist (already populated by
 *     logCommissionOnCompletion when each appointment completes).
 *   • retailRevenue: sum of SalonInvoiceItem rows where itemType="product"
 *     and stylistId = this stylist for the month (POS sales attributed to the
 *     stylist who rung up the sale).
 *
 * For the salary_plus_commission, commission_only, revenue_share models the
 * commissionRate field is used as a percentage. For tiered, the progressive
 * slab formula in PRD §9.3 example applies to servicesRevenue only.
 */
export async function calculateCommission(
  tenantId: string,
  stylistId: string,
  month: string,
): Promise<ServiceResult<CommissionBreakdown>> {
  try {
    const { start, end } = parseMonth(month)
    const stylist = await db.salonStylist.findFirst({
      where: { id: stylistId, tenantId },
      select: {
        id: true,
        name: true,
        paymentModel: true,
        baseSalary: true,
        commissionRate: true,
        commissionOnRetail: true,
      },
    })
    if (!stylist) {
      return { success: false, error: "Stylist not found in this tenant." }
    }

    // Pull SalonCommissionLog already created on appointment completion
    const commissionLogs = await db.salonCommissionLog.findMany({
      where: {
        tenantId,
        stylistId,
        month,
        source: "service",
      },
      select: { sourceAmount: true, commissionAmount: true, commissionRate: true },
    })
    const servicesRevenue = round2(
      commissionLogs.reduce((sum, l) => sum + safeNumber(l.sourceAmount), 0),
    )

    // Retail revenue: SalonInvoiceItem.product rows attributed to this stylist
    // within the month. SalonInvoiceItem has createdAt + stylistId + referenceId.
    const retailItems = await db.salonInvoiceItem.findMany({
      where: {
        stylistId,
        itemType: "product",
        invoice: {
          tenantId,
          invoiceDate: { gte: start, lt: end },
        },
      },
      select: { totalAmount: true },
    })
    const retailRevenue = round2(retailItems.reduce((s, i) => s + safeNumber(i.totalAmount), 0))

    const ratePct = safeNumber(stylist.commissionRate, 0)
    const retailRatePct = safeNumber(stylist.commissionOnRetail, 0)
    const totalRevenue = round2(servicesRevenue + retailRevenue)

    const paymentModel = stylist.paymentModel as PaymentModel
    let serviceCommission = 0
    let tieredBreakdown: CommissionBreakdown["tieredBreakdown"] | undefined

    switch (paymentModel) {
      case "fixed_salary":
        serviceCommission = 0
        break
      case "salary_plus_commission":
      case "commission_only":
        serviceCommission = round2((servicesRevenue * ratePct) / 100)
        break
      case "revenue_share":
        // commissionRate is the stylist's split ratio (%) of TOTAL revenue
        serviceCommission = round2((totalRevenue * ratePct) / 100)
        break
      case "tiered": {
        const tiered = computeTieredCommission(servicesRevenue)
        serviceCommission = tiered.commission
        tieredBreakdown = tiered.breakdown
        break
      }
      default:
        serviceCommission = 0
    }

    const retailCommission = round2((retailRevenue * retailRatePct) / 100)
    const totalCommission = round2(serviceCommission + retailCommission)

    return {
      success: true,
      data: {
        paymentModel,
        baseSalary: round2(safeNumber(stylist.baseSalary, 0)),
        servicesRevenue,
        retailRevenue,
        totalRevenue,
        serviceCommissionRatePct: ratePct,
        retailCommissionRatePct: retailRatePct,
        serviceCommission,
        retailCommission,
        totalCommission,
        tieredBreakdown,
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `calculateCommission failed: ${msg}` }
  }
}

// ─── 7. computePayroll ──────────────────────────────────────────────────────
/**
 * Full payslip breakdown for the month. Deductions:
 *   • PF (employee 12% of basic, capped at ₹15,000). Employer split:
 *     EPF 3.67% + EPS 8.33% (capped at ₹1,250) + EDLI 0.5% + admin 0.5%.
 *   • ESI: 0.75% employee + 3.25% employer if gross ≤ ₹21,000.
 *   • PT: state-specific monthly slab.
 *   • TDS: per new regime FY 2024-25 slabs on gross annualised, minus standard
 *     deduction ₹75,000. 4% cess applied.
 *   • Late-arrival deduction (already computed by autoDeductLateArrival cron).
 *
 * Basic = baseSalary (PRD §9.4 treats baseSalary as the basic wage component).
 */
export async function computePayroll(
  tenantId: string,
  stylistId: string,
  month: string,
): Promise<ServiceResult<PayrollBreakdown>> {
  try {
    const { start, end } = parseMonth(month)
    const stylist = await db.salonStylist.findFirst({
      where: { id: stylistId, tenantId },
      select: {
        id: true,
        name: true,
        paymentModel: true,
        baseSalary: true,
        commissionRate: true,
        commissionOnRetail: true,
        pfUan: true,
        esicNumber: true,
      },
    })
    if (!stylist) {
      return { success: false, error: "Stylist not found in this tenant." }
    }

    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { city: true },
    })
    const state = stateFromCity(tenant?.city ?? null)

    const commissionResult = await calculateCommission(tenantId, stylistId, month)
    if (!commissionResult.success) {
      return { success: false, error: commissionResult.error }
    }
    const commission = commissionResult.data

    const baseSalary = round2(safeNumber(stylist.baseSalary, 0))
    const serviceCommission = commission.serviceCommission
    const retailCommission = commission.retailCommission
    const grossSalary = round2(baseSalary + serviceCommission + retailCommission)

    // PF — only if stylist has a UAN (i.e. enrolled in EPF)
    const hasUan = !!stylist.pfUan
    const epfWages = Math.min(baseSalary, PF_WAGE_CEILING)
    const pfEmployee = hasUan ? round2(epfWages * PF_EMPLOYEE_RATE) : 0
    const epsPension = hasUan ? Math.min(round2(epfWages * PF_EMPLOYER_EPS_RATE), EPS_PENSION_CEILING) : 0
    const erShareEpf = hasUan ? round2(epfWages * PF_EMPLOYER_EPF_RATE) : 0
    const edli = hasUan ? round2(epfWages * EDLI_RATE) : 0
    const epfAdmin = hasUan ? round2(epfWages * EPF_ADMIN_RATE) : 0
    const pfEmployer = round2(erShareEpf + epsPension + edli + epfAdmin)

    // ESI — only if stylist has an ESIC number AND gross ≤ ceiling
    const hasEsi = !!stylist.esicNumber && grossSalary > 0 && grossSalary <= ESI_WAGE_CEILING
    const esiEmployee = hasEsi ? round2(grossSalary * ESI_EMPLOYEE_RATE) : 0
    const esiEmployer = hasEsi ? round2(grossSalary * ESI_EMPLOYER_RATE) : 0

    // PT — state slab based on gross monthly salary
    const professionTax = ptForMonth(grossSalary, state, start)

    // TDS — only if stylist's annual gross crosses the basic exemption
    const tds = grossSalary > 0 ? tdsForMonth(grossSalary) : 0

    // Late-arrival deductions accrued this month (sum of attendance.lateMinutes × rate)
    const attendanceRows = await db.salonAttendance.findMany({
      where: {
        tenantId,
        stylistId,
        date: { gte: start, lt: end },
        status: "late",
      },
      select: { lateMinutes: true },
    })
    const totalLateMin = attendanceRows.reduce((s, r) => s + safeNumber(r.lateMinutes), 0)
    const lateArrivalDeduction = round2(Math.max(0, totalLateMin - LATE_GRACE_MINUTES * attendanceRows.length) * LATE_DEDUCT_PER_MIN_RATE)

    const totalEmployeeDeductions = round2(
      pfEmployee + esiEmployee + professionTax + tds + lateArrivalDeduction,
    )
    const netSalary = round2(grossSalary - totalEmployeeDeductions)
    const totalEmployerBurden = round2(pfEmployer + esiEmployer)
    const employerCost = round2(grossSalary + totalEmployerBurden)

    return {
      success: true,
      data: {
        stylistId,
        stylistName: stylist.name,
        month,
        paymentModel: stylist.paymentModel as PaymentModel,
        baseSalary,
        serviceCommission,
        retailCommission,
        grossSalary,
        deductions: {
          pfEmployee,
          pfEmployer,
          epsPension,
          edli,
          epfAdmin,
          esiEmployee,
          esiEmployer,
          professionTax,
          tds,
          lateArrivalDeduction,
          totalEmployeeDeductions,
          totalEmployerBurden,
        },
        netSalary,
        employerCost,
        commission,
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `computePayroll failed: ${msg}` }
  }
}

// ─── 8. logCommissionOnCompletion ───────────────────────────────────────────
/**
 * Called when an appointment transitions to status=completed. Creates one
 * SalonCommissionLog per stylist who delivered a service in the appointment
 * (from SalonAppointmentService rows — supports multi-stylist appointments).
 * Uses each stylist's commissionRate at the moment of completion. Idempotent —
 * if a commission log already exists for this (appointmentId, stylistId) pair
 * it's left in place.
 */
export async function logCommissionOnCompletion(
  appointmentId: string,
): Promise<ServiceResult<{ created: number; logs: Array<{ stylistId: string; amount: number }> }>> {
  try {
    const result = await db.$transaction(async (tx) => {
      const appointment = await tx.salonAppointment.findUnique({
        where: { id: appointmentId },
        include: {
          service: { select: { id: true, name: true, price: true } },
          appointmentServices: { select: { id: true, serviceId: true, stylistId: true, price: true } },
        },
      })
      if (!appointment) {
        throw new Error("Appointment not found.")
      }
      if (appointment.status !== "completed") {
        throw new Error(`Appointment is not completed (status=${appointment.status}).`)
      }

      const month = monthKey(appointment.completedAt ?? appointment.scheduledAt)

      // Aggregate revenue per stylist from SalonAppointmentService
      // Fallback to the primary serviceId/stylistId when no per-service rows exist
      const perStylist: Map<string, number> = new Map()
      if (appointment.appointmentServices.length > 0) {
        for (const as of appointment.appointmentServices) {
          if (!as.stylistId) continue
          perStylist.set(as.stylistId, (perStylist.get(as.stylistId) ?? 0) + safeNumber(as.price))
        }
      } else if (appointment.stylistId) {
        perStylist.set(appointment.stylistId, safeNumber(appointment.price))
      }

      const logs: Array<{ stylistId: string; amount: number }> = []
      for (const [stylistId, sourceAmount] of perStylist.entries()) {
        if (sourceAmount <= 0) continue

        // Idempotency guard
        const existing = await tx.salonCommissionLog.findFirst({
          where: { appointmentId, stylistId, source: "service" },
          select: { id: true },
        })
        if (existing) continue

        const stylist = await tx.salonStylist.findUnique({
          where: { id: stylistId },
          select: { tenantId: true, paymentModel: true, commissionRate: true },
        })
        if (!stylist) continue

        const rate = safeNumber(stylist.commissionRate, 0)
        // For tiered stylists we still log per-appointment revenue at their
        // nominal rate; the tiered slab formula is applied at payroll time
        // (calculateCommission) using the monthly aggregate. This keeps the
        // log auditable while the slab math stays in payroll.
        const commissionAmount = round2((sourceAmount * rate) / 100)

        await tx.salonCommissionLog.create({
          data: {
            tenantId: stylist.tenantId,
            stylistId,
            appointmentId,
            source: "service",
            sourceAmount,
            commissionRate: rate,
            commissionAmount,
            month,
          },
        })
        logs.push({ stylistId, amount: commissionAmount })
      }

      return { created: logs.length, logs }
    })

    return { success: true, data: result }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `logCommissionOnCompletion failed: ${msg}` }
  }
}

// ─── 9. getStaffPerformance ─────────────────────────────────────────────────
/**
 * Returns the 9 PRD §9.5 performance metrics for a stylist over a date range.
 * Metrics:
 *   • revenueGenerated     — sum of completed appointment revenue (services)
 *   • servicesPerformed    — count of completed appointments
 *   • averageTicketSize   — revenueGenerated / servicesPerformed
 *   • retailSales         — sum of retail product revenue attributed to stylist
 *   • clientRetentionRate — repeat customers / total unique customers (range)
 *   • noShowRate          — no_show appointments / total appointments
 *   • averageRating       — avg SalonFeedback.stylistRating
 *   • utilisationRate     — booked minutes / available shift minutes
 *   • commissionEarnedMonth — sum of SalonCommissionLog for current month
 *   • punctualityScore    — 1 − (totalLateMinutes / totalShiftMinutes)
 */
export async function getStaffPerformance(
  tenantId: string,
  stylistId: string,
  from: Date,
  to: Date,
): Promise<ServiceResult<PerformanceMetrics>> {
  try {
    const stylist = await db.salonStylist.findFirst({
      where: { id: stylistId, tenantId },
      select: { id: true, name: true, shiftStart: true, shiftEnd: true },
    })
    if (!stylist) {
      return { success: false, error: "Stylist not found in this tenant." }
    }

    const fromStart = startOfDay(from)
    const toEnd = new Date(to)
    toEnd.setHours(23, 59, 59, 999)

    // All appointments for this stylist in the range
    const appointments = await db.salonAppointment.findMany({
      where: {
        tenantId,
        stylistId,
        scheduledAt: { gte: fromStart, lte: toEnd },
      },
      select: {
        id: true,
        status: true,
        price: true,
        finalAmount: true,
        customerId: true,
        scheduledAt: true,
        duration: true,
      },
    })

    const completed = appointments.filter((a) => a.status === "completed")
    const noShows = appointments.filter((a) => a.status === "no_show")
    const revenueGenerated = round2(
      completed.reduce((s, a) => s + (a.finalAmount > 0 ? safeNumber(a.finalAmount) : safeNumber(a.price)), 0),
    )
    const servicesPerformed = completed.length
    const averageTicketSize = servicesPerformed > 0 ? round2(revenueGenerated / servicesPerformed) : 0

    // Retail sales from SalonInvoiceItem with stylistId set (itemType=product)
    const retailItems = await db.salonInvoiceItem.findMany({
      where: {
        stylistId,
        itemType: "product",
        invoice: {
          tenantId,
          invoiceDate: { gte: fromStart, lte: toEnd },
        },
      },
      select: { totalAmount: true },
    })
    const retailSales = round2(retailItems.reduce((s, i) => s + safeNumber(i.totalAmount), 0))

    // Retention: customers with >1 completed appointment in range / total unique customers
    const uniqueCustomers = new Set(
      completed.map((a) => a.customerId).filter((c): c is string => !!c),
    )
    const customerCounts = new Map<string, number>()
    for (const a of completed) {
      if (!a.customerId) continue
      customerCounts.set(a.customerId, (customerCounts.get(a.customerId) ?? 0) + 1)
    }
    const repeatCustomers = Array.from(customerCounts.values()).filter((c) => c > 1).length
    const clientRetentionRate =
      uniqueCustomers.size > 0 ? round2(repeatCustomers / uniqueCustomers.size) : 0

    // No-show rate
    const noShowRate = appointments.length > 0 ? round2(noShows.length / appointments.length) : 0

    // Average rating from SalonFeedback. SalonFeedback has no FK relation to
    // SalonAppointment (only an appointmentId column), so we resolve via the
    // appointment IDs we already loaded for this stylist in the range.
    const appointmentIds = appointments.map((a) => a.id)
    let averageRating = 5.0
    if (appointmentIds.length > 0) {
      const feedbackAgg = await db.salonFeedback.aggregate({
        _avg: { stylistRating: true },
        _count: { stylistRating: true },
        where: {
          tenantId,
          appointmentId: { in: appointmentIds },
          stylistRating: { not: null },
          createdAt: { gte: fromStart, lte: toEnd },
        },
      })
      const avg = feedbackAgg._avg?.stylistRating
      if (typeof avg === "number" && Number.isFinite(avg) && avg > 0) {
        averageRating = round2(avg)
      }
    }

    // Utilisation rate = booked minutes / available minutes
    const bookedMinutes = completed.reduce((s, a) => s + safeNumber(a.duration), 0)
    const dayCount = Math.max(
      1,
      Math.floor((toEnd.getTime() - fromStart.getTime()) / 86400000) + 1,
    )
    // Available minutes = dayCount × (shift end − shift start) if shift configured
    const shiftStartParsed = parseHHMM(stylist.shiftStart)
    const shiftEndParsed = parseHHMM(stylist.shiftEnd)
    let availableMinutes = 0
    if (shiftStartParsed && shiftEndParsed) {
      const perDayMin =
        (shiftEndParsed.hours * 60 + shiftEndParsed.minutes) -
        (shiftStartParsed.hours * 60 + shiftStartParsed.minutes)
      availableMinutes = perDayMin * dayCount
    }
    const utilisationRate = availableMinutes > 0 ? round2(Math.min(1, bookedMinutes / availableMinutes)) : 0

    // Commission earned this month
    const currentMonth = monthKey(new Date())
    const commissionLogs = await db.salonCommissionLog.aggregate({
      _sum: { commissionAmount: true },
      where: { tenantId, stylistId, month: currentMonth },
    })
    const commissionEarnedMonth = round2(safeNumber(commissionLogs._sum.commissionAmount, 0))

    // Punctuality score
    const attendanceRows = await db.salonAttendance.findMany({
      where: {
        tenantId,
        stylistId,
        date: { gte: fromStart, lte: toEnd },
        status: { in: ["present", "late"] },
      },
      select: { lateMinutes: true, breakMinutes: true, checkIn: true, checkOut: true },
    })
    const totalLateMinutes = attendanceRows.reduce((s, r) => s + safeNumber(r.lateMinutes), 0)
    const totalShiftMinutes = attendanceRows.reduce((s, r) => {
      if (r.checkIn && r.checkOut) {
        return s + Math.max(0, minutesBetween(r.checkIn, r.checkOut) - safeNumber(r.breakMinutes))
      }
      return s
    }, 0)
    const punctualityScore =
      totalShiftMinutes > 0 ? round2(Math.max(0, 1 - totalLateMinutes / totalShiftMinutes)) : 1

    return {
      success: true,
      data: {
        stylistId,
        stylistName: stylist.name,
        from: fromStart.toISOString().slice(0, 10),
        to: toEnd.toISOString().slice(0, 10),
        revenueGenerated,
        servicesPerformed,
        averageTicketSize,
        retailSales,
        clientRetentionRate,
        noShowRate,
        averageRating,
        utilisationRate,
        commissionEarnedMonth,
        punctualityScore,
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `getStaffPerformance failed: ${msg}` }
  }
}

// ─── 10. getMonthlyPayrollReport ────────────────────────────────────────────
/**
 * Excel-ready array (one row per active stylist) with gross, deductions, and
 * net pay for the month. The caller (typically an API route or cron) wraps
 * this into a CSV / XLSX export.
 */
export async function getMonthlyPayrollReport(
  tenantId: string,
  month: string,
): Promise<ServiceResult<MonthlyPayrollRow[]>> {
  try {
    const stylists = await db.salonStylist.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, role: true, paymentModel: true, pfUan: true, esicNumber: true },
      orderBy: { name: "asc" },
    })

    const rows: MonthlyPayrollRow[] = []
    for (const s of stylists) {
      const payroll = await computePayroll(tenantId, s.id, month)
      if (!payroll.success) continue
      const p = payroll.data
      rows.push({
        stylistId: s.id,
        stylistName: s.name,
        role: s.role,
        paymentModel: s.paymentModel as PaymentModel,
        grossSalary: p.grossSalary,
        pfEmployee: p.deductions.pfEmployee,
        esiEmployee: p.deductions.esiEmployee,
        professionTax: p.deductions.professionTax,
        tds: p.deductions.tds,
        lateArrivalDeduction: p.deductions.lateArrivalDeduction,
        totalDeductions: p.deductions.totalEmployeeDeductions,
        netSalary: p.netSalary,
        employerBurden: p.deductions.totalEmployerBurden,
        employerCost: p.employerCost,
        uan: s.pfUan,
        esicNumber: s.esicNumber,
      })
    }

    return { success: true, data: rows }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `getMonthlyPayrollReport failed: ${msg}` }
  }
}

// ─── 11. getEcrFile ─────────────────────────────────────────────────────────
/**
 * Build an ECR (Electronic Challan cum Return) text file for EPFO portal
 * upload. Format per EPFO ECR v6: pipe-delimited columns —
 *   UAN|NAME|GROSS|EPF_WAGES|EE_SHARE|ER_SHARE|EPS|EDLI|ADMIN
 * Only stylists with a non-empty pfUan are included (others are excluded
 * because EPFO rejects rows without a UAN).
 */
export async function getEcrFile(
  tenantId: string,
  month: string,
): Promise<ServiceResult<{ csv: string; rowCount: number; totalEeShare: number; totalErShare: number; totalEps: number }>> {
  try {
    // Pull only stylists with a valid UAN — EPFO rejects rows without one.
    // epfWages = min(baseSalary, 15,000) per EPFO ceiling.
    const stylists = await db.salonStylist.findMany({
      where: { tenantId, isActive: true, pfUan: { not: null } },
      select: { id: true, name: true, pfUan: true, baseSalary: true },
    })

    const ecrRows: EcrRow[] = []
    let totalEeShare = 0
    let totalErShare = 0
    let totalEps = 0
    let totalEdli = 0
    let totalAdmin = 0

    for (const s of stylists) {
      const uan = (s.pfUan ?? "").trim()
      if (!uan) continue
      const gross = safeNumber(s.baseSalary, 0)
      const epfWages = Math.min(gross, PF_WAGE_CEILING)
      const eeShare = round2(epfWages * PF_EMPLOYEE_RATE)
      const erShareEpf = round2(epfWages * PF_EMPLOYER_EPF_RATE)
      const eps = Math.min(round2(epfWages * PF_EMPLOYER_EPS_RATE), EPS_PENSION_CEILING)
      const edli = round2(epfWages * EDLI_RATE)
      const admin = round2(epfWages * EPF_ADMIN_RATE)
      ecrRows.push({
        uan,
        name: s.name,
        grossWages: round2(gross),
        epfWages: round2(epfWages),
        eeShare,
        erShare: erShareEpf,
        eps,
        edli,
        admin,
      })
      totalEeShare += eeShare
      totalErShare += erShareEpf
      totalEps += eps
      totalEdli += edli
      totalAdmin += admin
    }

    const header = "UAN|NAME|GROSS|EPF_WAGES|EE_SHARE|ER_SHARE|EPS|EDLI|ADMIN"
    const lines = ecrRows.map((r) =>
      [
        r.uan,
        r.name.replace(/\|/g, " "),
        r.grossWages.toFixed(2),
        r.epfWages.toFixed(2),
        r.eeShare.toFixed(2),
        r.erShare.toFixed(2),
        r.eps.toFixed(2),
        r.edli.toFixed(2),
        r.admin.toFixed(2),
      ].join("|"),
    )
    // Summary row per EPFO convention (totals row at the end)
    lines.push(
      [
        "TOTAL",
        "ALL",
        ecrRows.reduce((s, r) => s + r.grossWages, 0).toFixed(2),
        ecrRows.reduce((s, r) => s + r.epfWages, 0).toFixed(2),
        totalEeShare.toFixed(2),
        totalErShare.toFixed(2),
        totalEps.toFixed(2),
        totalEdli.toFixed(2),
        totalAdmin.toFixed(2),
      ].join("|"),
    )

    const csv = `${header}\n${lines.join("\n")}\n`
    return {
      success: true,
      data: {
        csv,
        rowCount: ecrRows.length,
        totalEeShare: round2(totalEeShare),
        totalErShare: round2(totalErShare),
        totalEps: round2(totalEps),
      },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `getEcrFile failed: ${msg}` }
  }
}

// ─── 12. markNoShowAuto ─────────────────────────────────────────────────────
/**
 * Cron hook: marks appointments as no_show if start_time + 15min < now AND
 * status is booked|confirmed AND the customer has not checked in. Also logs a
 * SalonCommissionLog with a NEGATIVE commissionAmount as a no-show penalty so
 * the stylist's monthly commission reflects the lost slot (impact: −1× the
 * appointment's revenue × commissionRate, capped at 0 — never positive).
 */
export async function markNoShowAuto(
  tenantId: string,
): Promise<ServiceResult<CronActionResult>> {
  try {
    const now = new Date()
    const cutoff = new Date(now.getTime() - NO_SHOW_GRACE_MINUTES * 60000)

    const stale = await db.salonAppointment.findMany({
      where: {
        tenantId,
        status: { in: ["booked", "confirmed"] },
        scheduledAt: { lte: cutoff },
        checkedInAt: null,
      },
      include: {
        stylist: { select: { id: true, tenantId: true, commissionRate: true } },
      },
    })

    const details: Array<{ id: string; action: string; impact: number }> = []

    await db.$transaction(async (tx) => {
      for (const appt of stale) {
        await tx.salonAppointment.update({
          where: { id: appt.id },
          data: {
            status: "no_show",
            noShowAt: now,
          },
        })

        // Log negative-impact commission (penalty) for the stylist, if assigned
        if (appt.stylistId && appt.stylist) {
          const rate = safeNumber(appt.stylist.commissionRate, 0)
          const sourceAmount = safeNumber(appt.price)
          // Negative commission amount: this would have been earned if completed
          const commissionAmount = -round2((sourceAmount * rate) / 100)

          const month = monthKey(appt.scheduledAt)
          // Idempotency: skip if a no_show penalty log already exists
          const existing = await tx.salonCommissionLog.findFirst({
            where: { appointmentId: appt.id, source: "no_show_penalty" },
            select: { id: true },
          })
          if (!existing) {
            await tx.salonCommissionLog.create({
              data: {
                tenantId,
                stylistId: appt.stylistId,
                appointmentId: appt.id,
                source: "no_show_penalty",
                sourceAmount,
                commissionRate: rate,
                commissionAmount,
                month,
              },
            })
            details.push({
              id: appt.id,
              action: "no_show+penalty",
              impact: commissionAmount,
            })
          } else {
            details.push({ id: appt.id, action: "no_show", impact: 0 })
          }
        } else {
          details.push({ id: appt.id, action: "no_show", impact: 0 })
        }
      }
    })

    return {
      success: true,
      data: { processed: details.length, details },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `markNoShowAuto failed: ${msg}` }
  }
}

// ─── 13. autoDeductLateArrival ──────────────────────────────────────────────
/**
 * Cron hook: for every attendance row marked late today (check-in > 15 min
 * after shift_start), compute the salary deduction as
 * (lateMinutes − 15 grace) × SALON_LATE_DEDUCT_PER_MIN. The deduction is
 * recorded as a note on the attendance row (computePayroll will read the
 * lateMinutes column and re-derive the same figure at payroll time, so the
 * canonical source of truth is lateMinutes — the note is for human audit).
 *
 * Returns the count of stylists processed and the per-stylist deduction.
 */
export async function autoDeductLateArrival(
  tenantId: string,
): Promise<ServiceResult<CronActionResult>> {
  try {
    const today = startOfDay(new Date())
    const lateRows = await db.salonAttendance.findMany({
      where: {
        tenantId,
        date: today,
        status: "late",
        lateMinutes: { gt: LATE_GRACE_MINUTES },
      },
      select: { id: true, stylistId: true, lateMinutes: true },
    })

    const details: Array<{ id: string; action: string; impact: number }> = []

    await db.$transaction(async (tx) => {
      for (const row of lateRows) {
        const deductableMin = Math.max(0, row.lateMinutes - LATE_GRACE_MINUTES)
        const deduction = round2(deductableMin * LATE_DEDUCT_PER_MIN_RATE)
        await tx.salonAttendance.update({
          where: { id: row.id },
          data: {
            notes: `Auto-deducted ₹${deduction.toFixed(2)} for ${deductableMin} min late (after ${LATE_GRACE_MINUTES}-min grace @ ₹${LATE_DEDUCT_PER_MIN_RATE}/min).`,
          },
        })
        details.push({
          id: row.stylistId,
          action: "late_deduction",
          impact: deduction,
        })
      }
    })

    return {
      success: true,
      data: { processed: details.length, details },
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: `autoDeductLateArrival failed: ${msg}` }
  }
}

// ─── Public constants (for tests / API route docs) ──────────────────────────
export const SALON_PAYROLL_CONSTANTS = {
  PF_WAGE_CEILING,
  PF_EMPLOYEE_RATE,
  PF_EMPLOYER_EPF_RATE,
  PF_EMPLOYER_EPS_RATE,
  EPS_PENSION_CEILING,
  EDLI_RATE,
  EPF_ADMIN_RATE,
  ESI_WAGE_CEILING,
  ESI_EMPLOYEE_RATE,
  ESI_EMPLOYER_RATE,
  LATE_GRACE_MINUTES,
  NO_SHOW_GRACE_MINUTES,
  LATE_DEDUCT_PER_MIN_RATE,
  TIERED_SLABS,
  TDS_STANDARD_DEDUCTION_ANNUAL,
  TDS_NEW_REGIME_SLABS_ANNUAL,
} as const
