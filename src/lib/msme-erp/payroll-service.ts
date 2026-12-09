// payroll-service.ts — MSME payroll: PF/ESI/TDS/PT/Form 16 + statutory returns.
//
// MSME ERP Phase 2.
//
// Monthly payroll run: creates MsmePayrollRun + one MsmePayslip per employee.
// Computes: PF = 12% × (basic + DA), ESI = 0.75% employee (only if gross ≤ ₹21K),
// Professional Tax per state slab, TDS u/s 192 (standard deduction ₹50K + slab).

import { db } from "../db"

// ─── Constants ───────────────────────────────────────────────────────────────

export const PF_RATE_EMPLOYEE_PCT = 12   // 12% of (basic + DA)
export const PF_RATE_EMPLOYER_PCT = 12
export const ESI_RATE_EMPLOYEE_PCT = 0.75 // only if gross ≤ ₹21,000/mo
export const ESI_RATE_EMPLOYER_PCT = 3.25
export const ESI_GROSS_THRESHOLD = 21000
export const TDS_STANDARD_DEDUCTION = 50000

// Professional Tax slabs by state (monthly).
export const PROF_TAX_SLABS: Record<string, Array<{ upTo?: number; amount: number }>> = {
  maharashtra: [{ amount: 200 }],
  karnataka: [{ amount: 200 }],
  "tamil nadu": [{ amount: 210 }, { upTo: 3000, amount: 210 }, { upTo: 5000, amount: 300 }, { upTo: 10000, amount: 520 }, { upTo: 15000, amount: 780 }, { amount: 1090 }],
  "west bengal": [{ amount: 200 }, { upTo: 40000, amount: 300 }, { upTo: 100000, amount: 2600 }],
  delhi: [{ amount: 0 }],  // Delhi has no PT
  gujarat: [{ amount: 200 }, { upTo: 6000, amount: 80 }, { upTo: 9000, amount: 150 }, { upTo: 12000, amount: 200 }],
}

export interface EmployeePayrollInput {
  contactId: string
  employeeName: string
  employeePan?: string
  employeeBankAccountId?: string
  basic: number
  hra: number
  conveyance: number
  specialAllowance: number
  otherAllowances?: Record<string, number>
  pfApplicable: boolean
  esiApplicable: boolean
  profTaxState: string
  tdsApplicable: boolean
  otherDeductions?: Record<string, number>
}

// ─── Tax computation helpers ──────────────────────────────────────────────────

export function computePf(basic: number, da: number = 0, applicable: boolean): number {
  if (!applicable) return 0
  return ((basic + da) * PF_RATE_EMPLOYEE_PCT) / 100
}

export function computeEsi(gross: number, applicable: boolean): number {
  if (!applicable || gross > ESI_GROSS_THRESHOLD) return 0
  return (gross * ESI_RATE_EMPLOYEE_PCT) / 100
}

export function computeProfTax(state: string, gross: number): number {
  const slabs = PROF_TAX_SLABS[state.toLowerCase()] || PROF_TAX_SLABS["maharashtra"]
  for (const slab of slabs) {
    if (!slab.upTo || gross <= slab.upTo) return slab.amount
  }
  return slabs[slabs.length - 1].amount
}

export function computeSalaryTds(annualGross: number, applicable: boolean): number {
  if (!applicable) return 0
  const taxable = Math.max(0, annualGross - TDS_STANDARD_DEDUCTION)
  // Old regime slabs (simplified):
  // 0-2.5L: 0%, 2.5L-5L: 5%, 5L-10L: 20%, >10L: 30%
  let tax = 0
  if (taxable > 1000000) tax = (taxable - 1000000) * 0.3 + 125000
  else if (taxable > 500000) tax = (taxable - 500000) * 0.2 + 12500
  else if (taxable > 250000) tax = (taxable - 250000) * 0.05
  // 4% cess
  return Math.round((tax * 1.04) / 12)
}

// ─── Payroll run ────────────────────────────────────────────────────────────────

export async function runPayroll(
  tenantId: string,
  input: {
    month: number  // 1-12
    fy: string
    branchId?: string
    employees: EmployeePayrollInput[]
    notes?: string
  },
) {
  if (input.employees.length === 0) {
    throw new Error("At least one employee is required for a payroll run")
  }

  let totalGross = 0, totalPf = 0, totalEsi = 0, totalProfTax = 0, totalTds = 0, totalNet = 0

  // Create the payroll run.
  const run = await db.msmePayrollRun.create({
    data: {
      tenantId: tenantId,
      month: input.month,
      fy: input.fy,
      branchId: input.branchId || null,
      status: "processed",
      processedAt: new Date(),
      notes: input.notes || null,
    },
  })

  // Create a payslip for each employee.
  for (const emp of input.employees) {
    const otherAllowancesTotal = emp.otherAllowances
      ? Object.values(emp.otherAllowances).reduce((s, v) => s + v, 0)
      : 0
    const grossEarnings = emp.basic + emp.hra + emp.conveyance + emp.specialAllowance + otherAllowancesTotal

    const pfDeducted = computePf(emp.basic, 0, emp.pfApplicable)
    const esiDeducted = computeEsi(grossEarnings, emp.esiApplicable)
    const profTaxDeducted = computeProfTax(emp.profTaxState, grossEarnings)
    const tdsDeducted = computeSalaryTds(grossEarnings * 12, emp.tdsApplicable)
    const otherDeductionsTotal = emp.otherDeductions
      ? Object.values(emp.otherDeductions).reduce((s, v) => s + v, 0)
      : 0

    const netPayable = grossEarnings - pfDeducted - esiDeducted - profTaxDeducted - tdsDeducted - otherDeductionsTotal

    totalGross += grossEarnings
    totalPf += pfDeducted
    totalEsi += esiDeducted
    totalProfTax += profTaxDeducted
    totalTds += tdsDeducted
    totalNet += netPayable

    await db.msmePayslip.create({
      data: {
        tenantId,
        payrollRunId: run.id,
        employeeContactId: emp.contactId,
        employeeName: emp.employeeName,
        employeePan: emp.employeePan || null,
        employeeBankAccountId: emp.employeeBankAccountId || null,
        basic: emp.basic,
        hra: emp.hra,
        conveyance: emp.conveyance,
        specialAllowance: emp.specialAllowance,
        otherAllowancesJson: emp.otherAllowances ? JSON.stringify(emp.otherAllowances) : null,
        grossEarnings,
        pfDeducted,
        esiDeducted,
        profTaxDeducted,
        tdsDeducted,
        otherDeductionsJson: emp.otherDeductions ? JSON.stringify(emp.otherDeductions) : null,
        netPayable,
        status: "draft",
      },
    })
  }

  // Update the run with totals.
  return db.msmePayrollRun.update({
    where: { id: run.id },
    data: {
      totalGross,
      totalPf,
      totalEsi,
      totalProfTax,
      totalTds,
      totalNet,
      employeeCount: input.employees.length,
    },
  })
}

// ─── Get payroll runs ─────────────────────────────────────────────────────────

export async function getPayrollRuns(
  tenantId: string,
  filter?: { month?: number; fy?: string; branchId?: string; status?: string },
) {
  const where: any = { tenantId }
  if (filter?.month) where.month = filter.month
  if (filter?.fy) where.fy = filter.fy
  if (filter?.branchId) where.branchId = filter.branchId
  if (filter?.status) where.status = filter.status
  return db.msmePayrollRun.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, month: true, fy: true, status: true,
      totalGross: true, totalPf: true, totalEsi: true, totalProfTax: true,
      totalTds: true, totalNet: true, employeeCount: true,
      processedAt: true, paidAt: true, createdAt: true,
    },
  })
}

export async function getPayrollRunDetail(tenantId: string, runId: string) {
  const run = await db.msmePayrollRun.findFirst({
    where: { id: runId, tenantId },
    include: {
      payslips: {
        select: {
          id: true, employeeContactId: true, employeeName: true, employeePan: true,
          basic: true, hra: true, conveyance: true, specialAllowance: true,
          grossEarnings: true, pfDeducted: true, esiDeducted: true, profTaxDeducted: true,
          tdsDeducted: true, netPayable: true, status: true,
        },
      },
    },
  })
  return run
}

export async function getPayslip(tenantId: string, payslipId: string) {
  return db.msmePayslip.findFirst({ where: { id: payslipId, tenantId } })
}

// ─── Mark payroll as paid ─────────────────────────────────────────────────────

export async function markPayrollPaid(tenantId: string, runId: string) {
  const run = await db.msmePayrollRun.findFirst({
    where: { id: runId, tenantId },
    select: { id: true, status: true },
  })
  if (!run) throw new Error(`Payroll run ${runId} not found`)
  if (run.status === "paid") throw new Error("Already marked as paid")

  // Mark all payslips as paid.
  await db.msmePayslip.updateMany({
    where: { payrollRunId: runId, tenantId },
    data: { status: "paid", paidAt: new Date() },
  })

  return db.msmePayrollRun.update({
    where: { id: runId },
    data: { status: "paid", paidAt: new Date() },
  })
}

// ─── Form 16 generation ────────────────────────────────────────────────────────

export async function generateForm16(
  tenantId: string,
  employeeContactId: string,
  fy: string,
): Promise<{ pdfUrl: string; totalEarnings: number; totalTds: number }> {
  // Aggregate all payslips for this employee in the FY.
  const payslips = await db.msmePayslip.findMany({
    where: { tenantId, employeeContactId },
    include: { payrollRun: { select: { fy: true, month: true } } },
  })
  const fyPayslips = payslips.filter(p => p.payrollRun.fy === fy)

  const totalEarnings = fyPayslips.reduce((s, p) => s + p.grossEarnings, 0)
  const totalTds = fyPayslips.reduce((s, p) => s + p.tdsDeducted, 0)

  // Mock PDF URL.
  const pdfUrl = `data:text/pdf;base64,${Buffer.from("form-16-pdf").toString("base64")}`

  // Mark that Form 16 was generated.
  await db.msmePayslip.updateMany({
    where: { tenantId, employeeContactId, payrollRun: { fy } },
    data: { form16GeneratedAt: new Date() },
  })

  return { pdfUrl, totalEarnings, totalTds }
}

// ─── PF/ESI return preparation + filing ────────────────────────────────────────

export async function preparePfEsiReturn(
  tenantId: string,
  input: { formType: "ECR" | "PSE"; month: number; fy: string },
) {
  const payslips = await db.msmePayslip.findMany({
    where: { tenantId },
    include: { payrollRun: { select: { fy: true, month: true } } },
  })
  const fyMonthPayslips = payslips.filter(
    p => p.payrollRun.fy === input.fy && p.payrollRun.month === input.month
  )

  const totalWages = fyMonthPayslips.reduce((s, p) => s + p.grossEarnings, 0)
  const totalPf = fyMonthPayslips.reduce((s, p) => s + p.pfDeducted, 0)
  const totalEsi = fyMonthPayslips.reduce((s, p) => s + p.esiDeducted, 0)

  return db.msmePfEsiReturn.create({
    data: {
      tenantId,
      formType: input.formType,
      month: input.month,
      fy: input.fy,
      totalWages,
      totalPf: input.formType === "ECR" ? totalPf : 0,
      totalEsi: input.formType === "PSE" ? totalEsi : 0,
      status: "draft",
    },
  })
}

export async function filePfEsiReturn(tenantId: string, returnId: string) {
  const ret = await db.msmePfEsiReturn.findFirst({
    where: { id: returnId, tenantId },
    select: { id: true, status: true },
  })
  if (!ret) throw new Error(`PF/ESI return ${returnId} not found`)
  if (ret.status === "filed") throw new Error("Already filed")

  const ackNumber = `ACK-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  return db.msmePfEsiReturn.update({
    where: { id: returnId },
    data: { status: "filed", ackNumber, filedAt: new Date() },
  })
}

// ─── TDS 24Q (salary TDS quarterly return) ────────────────────────────────────

export async function getTds24Q(
  tenantId: string,
  quarter: number,
  fy: string,
) {
  const payslips = await db.msmePayslip.findMany({
    where: { tenantId },
    include: { payrollRun: { select: { fy: true, month: true } } },
  })
  // Q1: Apr-Jun (months 4-6), Q2: Jul-Sep (7-9), Q3: Oct-Dec (10-12), Q4: Jan-Mar (1-3)
  const quarterMonths = [
    [4, 5, 6], [7, 8, 9], [10, 11, 12], [1, 2, 3],
  ][quarter - 1]

  const quarterPayslips = payslips.filter(
    p => p.payrollRun.fy === fy && quarterMonths.includes(p.payrollRun.month)
  )

  const totalTds = quarterPayslips.reduce((s, p) => s + p.tdsDeducted, 0)
  const byEmployee = new Map<string, { name: string; pan?: string; totalPaid: number; tds: number }>()
  for (const p of quarterPayslips) {
    const key = p.employeeContactId
    let e = byEmployee.get(key)
    if (!e) {
      e = { name: p.employeeName, pan: p.employeePan || undefined, totalPaid: 0, tds: 0 }
      byEmployee.set(key, e)
    }
    e.totalPaid += p.grossEarnings
    e.tds += p.tdsDeducted
  }

  return {
    quarter, fy,
    totalDeductees: byEmployee.size,
    totalTds,
    entries: Array.from(byEmployee.entries()).map(([contactId, data]) => ({
      contactId, ...data,
    })),
  }
}
