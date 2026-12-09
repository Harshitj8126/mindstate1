// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Payroll Service (India compliance).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §11.4 — India payroll compliance for restaurant staff.
//
//   computePayroll(tenantId, { staffId?|staffName, dateFrom, dateTo })
//     → aggregates all RestStaffShift rows for the staff in the date range and
//       computes a full payslip breakdown:
//       - grossSalary (hourly staff: Σ hoursWorked × hourlyRate; salaried:
//         Σ fixedSalary)
//       - tipsEarned (Σ tipsEarnedIndividual + tipsFromPool)
//       - PF (12% employee + 12% employer on min(monthlyGross, ₹15,000) —
//         statutory ceiling per EPFO)
//       - ESIC (0.75% employee + 3.25% employer on gross if monthlyGross ≤
//         ₹21,000/month)
//       - ProfessionalTax (₹200/month flat slab — common across
//         Maharashtra/Karnataka/TN/Gujarat; prorated by days in range)
//       - TDS (new regime FY 2025-26 slabs: 0% ≤₹3L, 5% ₹3-7L, 10% ₹7-10L,
//         15% ₹10-12L, 20% ₹12-15L, 30% >₹15L; annualised = monthlyGross×12)
//       - netPayable = grossSalary + tipsEarned - employeePF - employeeESIC -
//         ProfessionalTax - TDS
//
//   generateForm16(tenantId, staffName, financialYear) — annual Form 16.
//     Aggregates all RestStaffShift rows for the staff in the FY (April 1 –
//     March 31). Computes total gross, total PF, total TDS, total net. Returns
//     a JSON structure (the actual PDF generation is out of scope for this
//     phase).
//
//   listPayrollRecords(tenantId, { staffName?, dateFrom?, dateTo? }) — list
//     of computed payroll records (computed on the fly from shifts — no
//     separate payroll table).
//
// Schema is read-only here — no payroll table exists; payroll is computed on
// demand from RestStaffShift rows. tenantId-based isolation throughout.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface PayrollInput {
  /** Optional userId — if provided, used to filter shifts. Falls back to
   *  staffName if not provided. */
  staffId?: string
  /** Staff name — used as the primary identifier (since userId may be null
   *  per the PRD §11 spec). Required if staffId is not provided. */
  staffName?: string
  dateFrom: Date | string
  dateTo: Date | string
}

export interface PayslipDeductions {
  /** Statutory EPF base — min(monthlyGross, ₹15,000). */
  pfBase: number
  /** 12% of pfBase — withheld from the employee's pay. */
  employeePF: number
  /** 12% of pfBase — paid by the employer on top of gross. */
  employerPF: number
  /** True if ESIC applies (monthlyGross ≤ ₹21,000). */
  esicApplicable: boolean
  /** 0.75% of gross — withheld from the employee's pay. */
  employeeESIC: number
  /** 3.25% of gross — paid by the employer on top of gross. */
  employerESIC: number
  /** Flat ₹200/month slab (Maharashtra/Karnataka/TN/Gujarat common slab). */
  professionalTax: number
  /** Annualised gross × 12 → new regime FY 2025-26 slab. */
  annualGrossEstimated: number
  /** TDS withheld from the employee's pay. */
  tds: number
}

export interface PayslipResult {
  tenantId: string
  staffId: string | null
  staffName: string
  dateFrom: Date
  dateTo: Date
  daysInRange: number
  shiftCount: number
  totalHours: number
  grossSalary: number
  hourlyWages: number
  fixedSalary: number
  tipsEarnedIndividual: number
  tipsFromPool: number
  tipsEarned: number
  monthlyGrossEstimated: number
  deductions: PayslipDeductions
  /** Employer-side cost on top of gross (employerPF + employerESIC). */
  employerCost: number
  netPayable: number
  shifts: Array<{
    id: string
    shiftDate: Date
    role: string
    hoursWorked: number | null
    hourlyRate: number | null
    fixedSalary: number | null
    grossForShift: number
    tipsEarnedIndividual: number
    tipsFromPool: number
    status: string
  }>
}

export interface Form16Result {
  tenantId: string
  staffName: string
  staffId: string | null
  financialYear: string
  fyStart: Date
  fyEnd: Date
  totalShifts: number
  totalHours: number
  totalGrossSalary: number
  totalTipsEarned: number
  totalEmployeePF: number
  totalEmployerPF: number
  totalEmployeeESIC: number
  totalEmployerESIC: number
  totalProfessionalTax: number
  totalTDS: number
  totalNetPayable: number
  monthlyBreakdown: Array<{
    month: string // YYYY-MM
    shiftCount: number
    grossSalary: number
    tipsEarned: number
    employeePF: number
    employeeESIC: number
    professionalTax: number
    tds: number
    netPayable: number
  }>
}

export interface ListPayrollResult {
  dateFrom: Date
  dateTo: Date
  records: Array<{
    staffId: string | null
    staffName: string
    shiftCount: number
    totalHours: number
    grossSalary: number
    tipsEarned: number
    netPayable: number
  }>
}

// ─── Constants (PRD §11.4 + Finance Act 2025-26) ───────────────────────────────

/** Statutory EPF wage ceiling per month (₹15,000 basic). Mandatory for staff
 *  earning ≤ ₹15,000/month basic; optional above. We compute on min(gross,
 *  ₹15,000) for Phase. */
const EPF_WAGE_CEILING = 15_000

/** ESIC eligibility threshold — monthly gross ≤ ₹21,000. Above this, ESIC does
 *  not apply. */
const ESIC_ELIGIBILITY_THRESHOLD = 21_000

/** ESIC employee contribution rate — 0.75% of gross wages. */
const ESIC_EMPLOYEE_RATE = 0.0075

/** ESIC employer contribution rate — 3.25% of gross wages. */
const ESIC_EMPLOYER_RATE = 0.0325

/** EPF contribution rate — 12% each from employee + employer. */
const EPF_RATE = 0.12

/** Professional Tax — flat ₹200/month slab. Common across Maharashtra,
 *  Karnataka, TN, Gujarat (semi-annual ₹200/month with Feb ₹300 extra in
 *  Maharashtra — for Phase we use a flat ₹200/month for simplicity). */
const PROFESSIONAL_TAX_PER_MONTH = 200

/** New regime FY 2025-26 income tax slabs:
 *    0%   up to ₹3,00,000
 *    5%   ₹3,00,001 – ₹7,00,000
 *    10%  ₹7,00,001 – ₹10,00,000
 *    15%  ₹10,00,001 – ₹12,00,000
 *    20%  ₹12,00,001 – ₹15,00,000
 *    30%  above ₹15,00,000
 *
 *  We compute TDS on the annualised gross (monthlyGross × 12) — no standard
 *  deduction applied in this Phase (the spec asks for slab application only). */
const TDS_SLABS: ReadonlyArray<{ upTo: number; rate: number }> = [
  { upTo: 300_000, rate: 0 },
  { upTo: 700_000, rate: 0.05 },
  { upTo: 1_000_000, rate: 0.1 },
  { upTo: 1_200_000, rate: 0.15 },
  { upTo: 1_500_000, rate: 0.2 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.3 },
]

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function toDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v)
}

function daysBetween(from: Date, to: Date): number {
  const ms = to.getTime() - from.getTime()
  return Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)))
}

/** Compute TDS on the annualised gross using the new regime FY 2025-26
 *  slabs. Returns the total tax liability for the year. */
function computeTDS(annualGross: number): number {
  if (annualGross <= 0) return 0
  let tax = 0
  let lower = 0
  for (const slab of TDS_SLABS) {
    if (annualGross <= lower) break
    const upper = Math.min(annualGross, slab.upTo)
    tax += (upper - lower) * slab.rate
    lower = slab.upTo
    if (annualGross <= slab.upTo) break
  }
  return round2(tax)
}

/** Parse a financial-year string like "2025-26" → { start, end }.
 *  FY runs April 1 of the first year through March 31 of the next. */
function parseFinancialYear(fy: string): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(\d{2,4})$/.exec(fy.trim())
  if (!m) return null
  const startYear = Number(m[1])
  if (!Number.isFinite(startYear)) return null
  let endYear: number
  if (m[2].length === 2) {
    endYear = startYear + 1 + (Number(m[2]) === (startYear + 1) % 100 ? 0 : 0)
    // Standard interpretation: "2025-26" means start=2025, end=2026.
    endYear = startYear + 1
  } else {
    endYear = Number(m[2])
  }
  const start = new Date(`${startYear}-04-01T00:00:00.000Z`)
  const end = new Date(`${endYear}-03-31T23:59:59.999Z`)
  return { start, end }
}

// ─── computePayroll ───────────────────────────────────────────────────────────
/** Compute a single payslip for the given staff in the given date range.
 *  Aggregates all RestStaffShift rows in the range. For hourly staff, gross
 *  = Σ hoursWorked × hourlyRate. For salaried staff, gross = Σ fixedSalary.
 *  Tips are added to gross for netPayable but NOT for PF/ESIC base (PF/ESIC
 *  use gross salary only, per Indian payroll convention — tips are
 *  variable incentive income, not basic wages).
 *
 *  The date range is used to:
 *    - Filter shifts (shiftDate in [dateFrom, dateTo]).
 *    - Prorate PT (₹200/month × daysInRange / 30, capped at monthly slab).
 *    - Estimate monthlyGross (grossSalary × 30 / daysInRange) for the PF
 *      ceiling + ESIC threshold + TDS annualisation. */
export async function computePayroll(
  tenantId: string,
  input: PayrollInput,
): Promise<ServiceResult<PayslipResult>> {
  if (!input.staffName && !input.staffId) {
    return {
      success: false,
      error: "Either staffName or staffId must be provided",
    }
  }
  if (!input.dateFrom || !input.dateTo) {
    return { success: false, error: "dateFrom and dateTo are required" }
  }

  const dateFrom = toDate(input.dateFrom)
  const dateTo = toDate(input.dateTo)
  if (dateTo.getTime() < dateFrom.getTime()) {
    return { success: false, error: "dateTo must be >= dateFrom" }
  }

  // Fetch all RestStaffShifts in the date range matching the staff identifier.
  const shiftWhere: any = {
    tenantId,
    shiftDate: { gte: dateFrom, lte: dateTo },
  }
  if (input.staffId) {
    shiftWhere.userId = input.staffId
  } else if (input.staffName) {
    shiftWhere.staffName = input.staffName
  }
  const shifts = await db.restStaffShift.findMany({
    where: shiftWhere,
    orderBy: { shiftDate: "asc" },
  })

  if (shifts.length === 0) {
    return {
      success: false,
      error: `No shifts found for staff "${input.staffName || input.staffId}" in the date range`,
    }
  }

  // Aggregate gross + tips + hours. Per-shift gross:
  //   - Hourly staff: hoursWorked × hourlyRate (if both set)
  //   - Salaried staff: fixedSalary (if set)
  //   - Fallback: 0 (the shift wasn't completed or rate missing)
  let grossSalary = 0
  let hourlyWages = 0
  let fixedSalary = 0
  let tipsEarnedIndividual = 0
  let tipsFromPool = 0
  let totalHours = 0

  const shiftRows: PayslipResult["shifts"] = shifts.map((s) => {
    const hours = Number(s.hoursWorked) || 0
    const rate = Number(s.hourlyRate) || 0
    const fixed = Number(s.fixedSalary) || 0
    let grossForShift = 0
    if (rate > 0 && hours > 0) {
      grossForShift = round2(hours * rate)
      hourlyWages += grossForShift
    } else if (fixed > 0) {
      grossForShift = round2(fixed)
      fixedSalary += grossForShift
    }
    grossSalary += grossForShift
    totalHours += hours
    const ind = Number(s.tipsEarnedIndividual) || 0
    const pool = Number(s.tipsFromPool) || 0
    tipsEarnedIndividual += ind
    tipsFromPool += pool
    return {
      id: s.id,
      shiftDate: s.shiftDate,
      role: s.role,
      hoursWorked: s.hoursWorked != null ? round2(hours) : null,
      hourlyRate: s.hourlyRate != null ? round2(rate) : null,
      fixedSalary: s.fixedSalary != null ? round2(fixed) : null,
      grossForShift,
      tipsEarnedIndividual: round2(ind),
      tipsFromPool: round2(pool),
      status: s.status,
    }
  })

  grossSalary = round2(grossSalary)
  hourlyWages = round2(hourlyWages)
  fixedSalary = round2(fixedSalary)
  tipsEarnedIndividual = round2(tipsEarnedIndividual)
  tipsFromPool = round2(tipsFromPool)
  const tipsEarned = round2(tipsEarnedIndividual + tipsFromPool)
  totalHours = round2(totalHours)

  // Estimate the monthly gross — if the date range is a month (or close to
  // it), monthlyGross ≈ grossSalary. If shorter, prorate up; if longer,
  // prorate down.
  const daysInRange = daysBetween(dateFrom, dateTo)
  const monthlyGrossEstimated = round2((grossSalary / daysInRange) * 30)

  // ── PF: 12% employee + 12% employer on min(monthlyGross, ₹15,000) ───────
  const pfBase = Math.min(monthlyGrossEstimated, EPF_WAGE_CEILING)
  const employeePF = round2(pfBase * EPF_RATE)
  const employerPF = round2(pfBase * EPF_RATE)

  // ── ESIC: 0.75% employee + 3.25% employer on gross if monthlyGross ≤ ₹21K ──
  const esicApplicable = monthlyGrossEstimated <= ESIC_ELIGIBILITY_THRESHOLD
  const employeeESIC = esicApplicable ? round2(grossSalary * ESIC_EMPLOYEE_RATE) : 0
  const employerESIC = esicApplicable ? round2(grossSalary * ESIC_EMPLOYER_RATE) : 0

  // ── PT: ₹200/month prorated by daysInRange (capped at ₹200/month). ────────
  const professionalTax = Math.min(
    PROFESSIONAL_TAX_PER_MONTH,
    round2((PROFESSIONAL_TAX_PER_MONTH * daysInRange) / 30),
  )

  // ── TDS: annualise the monthly gross, apply new regime slabs. ───────────
  const annualGrossEstimated = round2(monthlyGrossEstimated * 12)
  const tds = computeTDS(annualGrossEstimated)

  const deductions: PayslipDeductions = {
    pfBase: round2(pfBase),
    employeePF,
    employerPF,
    esicApplicable,
    employeeESIC,
    employerESIC,
    professionalTax: round2(professionalTax),
    annualGrossEstimated,
    tds,
  }

  const employerCost = round2(employerPF + employerESIC)
  const netPayable = round2(
    grossSalary + tipsEarned - employeePF - employeeESIC - professionalTax - tds,
  )

  const result: PayslipResult = {
    tenantId,
    staffId: input.staffId || shifts[0]?.userId || null,
    staffName: input.staffName || shifts[0]?.staffName || "",
    dateFrom,
    dateTo,
    daysInRange,
    shiftCount: shifts.length,
    totalHours,
    grossSalary,
    hourlyWages,
    fixedSalary,
    tipsEarnedIndividual,
    tipsFromPool,
    tipsEarned,
    monthlyGrossEstimated,
    deductions,
    employerCost,
    netPayable,
    shifts: shiftRows,
  }

  return { success: true, data: result }
}

// ─── generateForm16 ──────────────────────────────────────────────────────────
/** Annual Form 16 — aggregates all RestStaffShift rows for the staff in the
 *  financial year (April 1 – March 31). Computes total gross, total PF, total
 *  TDS, total net. Returns a JSON structure (the actual PDF generation is
 *  out of scope for this phase).
 *
 *  financialYear format: "2025-26" (FY 2025-26 → April 1 2025 to March 31
 *  2026). The function uses computePayroll on each month to get monthly
 *  breakdowns, then sums. */
export async function generateForm16(
  tenantId: string,
  staffName: string,
  financialYear: string,
): Promise<ServiceResult<Form16Result>> {
  if (!staffName) {
    return { success: false, error: "staffName is required" }
  }
  const fy = parseFinancialYear(financialYear)
  if (!fy) {
    return {
      success: false,
      error: `Invalid financialYear "${financialYear}". Expected format "YYYY-YY" (e.g., "2025-26").`,
    }
  }

  // Aggregate all RestStaffShift rows for this staff in the FY.
  const shifts = await db.restStaffShift.findMany({
    where: {
      tenantId,
      staffName,
      shiftDate: { gte: fy.start, lte: fy.end },
    },
    orderBy: { shiftDate: "asc" },
    select: {
      id: true,
      shiftDate: true,
      hoursWorked: true,
      hourlyRate: true,
      fixedSalary: true,
      tipsEarnedIndividual: true,
      tipsFromPool: true,
      role: true,
    },
  })

  let totalGrossSalary = 0
  let totalHours = 0
  let totalTipsEarnedIndividual = 0
  let totalTipsFromPool = 0
  let totalEmployeePF = 0
  let totalEmployerPF = 0
  let totalEmployeeESIC = 0
  let totalEmployerESIC = 0
  let totalProfessionalTax = 0
  let totalTDS = 0

  // Group shifts by month (YYYY-MM) for the monthly breakdown.
  const byMonth = new Map<
    string,
    {
      shiftCount: number
      gross: number
      tipsInd: number
      tipsPool: number
      days: Set<string>
    }
  >()

  for (const s of shifts) {
    const monthKey = s.shiftDate.toISOString().slice(0, 7) // YYYY-MM
    const m = byMonth.get(monthKey) || {
      shiftCount: 0,
      gross: 0,
      tipsInd: 0,
      tipsPool: 0,
      days: new Set<string>(),
    }
    m.shiftCount += 1
    const hours = Number(s.hoursWorked) || 0
    const rate = Number(s.hourlyRate) || 0
    const fixed = Number(s.fixedSalary) || 0
    let grossForShift = 0
    if (rate > 0 && hours > 0) grossForShift = round2(hours * rate)
    else if (fixed > 0) grossForShift = round2(fixed)
    m.gross += grossForShift
    m.tipsInd += Number(s.tipsEarnedIndividual) || 0
    m.tipsPool += Number(s.tipsFromPool) || 0
    m.days.add(s.shiftDate.toISOString().slice(0, 10))
    byMonth.set(monthKey, m)

    totalGrossSalary += grossForShift
    totalHours += hours
    totalTipsEarnedIndividual += Number(s.tipsEarnedIndividual) || 0
    totalTipsFromPool += Number(s.tipsFromPool) || 0
  }

  // For each month, compute PF/ESIC/PT/TDS using the same logic as
  // computePayroll. daysInMonth ≈ 30 for slab purposes.
  const monthlyBreakdown: Form16Result["monthlyBreakdown"] = []
  for (const [month, agg] of [...byMonth.entries()].sort()) {
    const daysInMonth = Math.max(1, agg.days.size)
    const monthlyGross = agg.gross // monthly payroll, gross IS monthly
    const pfBase = Math.min(monthlyGross, EPF_WAGE_CEILING)
    const employeePF = round2(pfBase * EPF_RATE)
    const employerPF = round2(pfBase * EPF_RATE)
    const esicApplicable = monthlyGross <= ESIC_ELIGIBILITY_THRESHOLD
    const employeeESIC = esicApplicable ? round2(agg.gross * ESIC_EMPLOYEE_RATE) : 0
    const employerESIC = esicApplicable ? round2(agg.gross * ESIC_EMPLOYER_RATE) : 0
    const professionalTax = Math.min(
      PROFESSIONAL_TAX_PER_MONTH,
      round2((PROFESSIONAL_TAX_PER_MONTH * daysInMonth) / 30),
    )
    // TDS: annualise by ×12 (since this is a month's gross).
    const annualGross = round2(monthlyGross * 12)
    const tds = computeTDS(annualGross)
    const tipsEarned = round2(agg.tipsInd + agg.tipsPool)
    const netPayable = round2(
      agg.gross + tipsEarned - employeePF - employeeESIC - professionalTax - tds,
    )

    monthlyBreakdown.push({
      month,
      shiftCount: agg.shiftCount,
      grossSalary: round2(agg.gross),
      tipsEarned,
      employeePF,
      employeeESIC,
      professionalTax,
      tds,
      netPayable,
    })

    totalEmployeePF += employeePF
    totalEmployerPF += employerPF
    totalEmployeeESIC += employeeESIC
    totalEmployerESIC += employerESIC
    totalProfessionalTax += professionalTax
    totalTDS += tds
  }

  totalGrossSalary = round2(totalGrossSalary)
  totalHours = round2(totalHours)
  const totalTipsEarned = round2(totalTipsEarnedIndividual + totalTipsFromPool)
  totalEmployeePF = round2(totalEmployeePF)
  totalEmployerPF = round2(totalEmployerPF)
  totalEmployeeESIC = round2(totalEmployeeESIC)
  totalEmployerESIC = round2(totalEmployerESIC)
  totalProfessionalTax = round2(totalProfessionalTax)
  totalTDS = round2(totalTDS)
  const totalNetPayable = round2(
    totalGrossSalary + totalTipsEarned - totalEmployeePF - totalEmployeeESIC - totalProfessionalTax - totalTDS,
  )

  return {
    success: true,
    data: {
      tenantId,
      staffName,
      staffId: shifts[0]?.userId || null,
      financialYear,
      fyStart: fy.start,
      fyEnd: fy.end,
      totalShifts: shifts.length,
      totalHours,
      totalGrossSalary,
      totalTipsEarned,
      totalEmployeePF,
      totalEmployerPF,
      totalEmployeeESIC,
      totalEmployerESIC,
      totalProfessionalTax,
      totalTDS,
      totalNetPayable,
      monthlyBreakdown,
    },
  }
}

// ─── listPayrollRecords ───────────────────────────────────────────────────────
/** List computed payroll records in the given date range. Computed on the
 *  fly from RestStaffShift rows — there is no separate payroll table. Groups
 *  by staffName (since userId may be null per PRD §11). For each staff, runs
 *  a simplified payslip computation (no per-shift detail breakdown — just
 *  the totals). */
export async function listPayrollRecords(
  tenantId: string,
  range: {
    staffName?: string
    dateFrom?: Date | string
    dateTo?: Date | string
  } = {},
): Promise<ServiceResult<ListPayrollResult>> {
  const dateTo = toDate(range.dateTo || new Date())
  const dateFrom = toDate(
    range.dateFrom || new Date(dateTo.getTime() - 30 * 24 * 60 * 60 * 1000),
  )
  if (dateTo.getTime() < dateFrom.getTime()) {
    return { success: false, error: "dateTo must be >= dateFrom" }
  }

  const shiftWhere: any = {
    tenantId,
    shiftDate: { gte: dateFrom, lte: dateTo },
  }
  if (range.staffName) shiftWhere.staffName = range.staffName

  const shifts = await db.restStaffShift.findMany({
    where: shiftWhere,
    select: {
      id: true,
      staffName: true,
      userId: true,
      hoursWorked: true,
      hourlyRate: true,
      fixedSalary: true,
      tipsEarnedIndividual: true,
      tipsFromPool: true,
      shiftDate: true,
    },
    orderBy: { staffName: "asc" },
  })

  if (shifts.length === 0) {
    return {
      success: true,
      data: { dateFrom, dateTo, records: [] },
    }
  }

  // Group by staffName.
  interface StaffAgg {
    staffId: string | null
    staffName: string
    shiftCount: number
    totalHours: number
    gross: number
    tipsInd: number
    tipsPool: number
  }
  const byStaff = new Map<string, StaffAgg>()
  for (const s of shifts) {
    const key = s.staffName
    const agg = byStaff.get(key) || {
      staffId: s.userId,
      staffName: s.staffName,
      shiftCount: 0,
      totalHours: 0,
      gross: 0,
      tipsInd: 0,
      tipsPool: 0,
    }
    agg.shiftCount += 1
    const hours = Number(s.hoursWorked) || 0
    const rate = Number(s.hourlyRate) || 0
    const fixed = Number(s.fixedSalary) || 0
    if (rate > 0 && hours > 0) {
      agg.gross += hours * rate
    } else if (fixed > 0) {
      agg.gross += fixed
    }
    agg.totalHours += hours
    agg.tipsInd += Number(s.tipsEarnedIndividual) || 0
    agg.tipsPool += Number(s.tipsFromPool) || 0
    byStaff.set(key, agg)
  }

  const daysInRange = daysBetween(dateFrom, dateTo)

  const records: ListPayrollResult["records"] = []
  for (const [, agg] of byStaff) {
    const gross = round2(agg.gross)
    const tipsEarned = round2(agg.tipsInd + agg.tipsPool)
    const monthlyGross = round2((gross / daysInRange) * 30)
    const pfBase = Math.min(monthlyGross, EPF_WAGE_CEILING)
    const employeePF = round2(pfBase * EPF_RATE)
    const esicApplicable = monthlyGross <= ESIC_ELIGIBILITY_THRESHOLD
    const employeeESIC = esicApplicable ? round2(gross * ESIC_EMPLOYEE_RATE) : 0
    const professionalTax = Math.min(
      PROFESSIONAL_TAX_PER_MONTH,
      round2((PROFESSIONAL_TAX_PER_MONTH * daysInRange) / 30),
    )
    const annualGross = round2(monthlyGross * 12)
    const tds = computeTDS(annualGross)
    const netPayable = round2(
      gross + tipsEarned - employeePF - employeeESIC - professionalTax - tds,
    )

    records.push({
      staffId: agg.staffId,
      staffName: agg.staffName,
      shiftCount: agg.shiftCount,
      totalHours: round2(agg.totalHours),
      grossSalary: gross,
      tipsEarned,
      netPayable,
    })
  }

  records.sort((a, b) => b.grossSalary - a.grossSalary)

  return {
    success: true,
    data: { dateFrom, dateTo, records },
  }
}
