// src/lib/coaching-erp/payroll-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Payroll service: generate (per-period, per-faculty), list, approve, pay
// via mock Razorpay X, stats.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (payroll-service)
//
// Mock Razorpay X: in dev mode (or always for Phase 2), `payViaRazorpayX`
// does NOT call the real Razorpay X payout API. It creates a UniversalPayment
// row with method="razorpay_x" + status="success" + a fake txnId. Production
// mode would call `razorpay-service.createPayout()` (which is Phase 5+ work).

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ListPayrollFilter {
  facultyId?: string
  payPeriod?: string          // "2026-01"
  status?: string              // draft|approved|paid
  limit?: number
  offset?: number
}

// ─── generatePayroll ────────────────────────────────────────────────────────
// For each active faculty in tenant: count CoachFacultyClassLog in payPeriod
// (YYYY-MM) × payoutAmount if payoutType === "per_class"; else use payoutAmount
// for monthly. Calculate totalPayout, netPayout = totalPayout - deductions,
// status = draft. Upsert on [tenantId, facultyId, payPeriod] unique.
export async function generatePayroll(tenantId: string, payPeriod: string) {
  if (!/^\d{4}-\d{2}$/.test(payPeriod)) throw new Error("payPeriod must be YYYY-MM")

  const [year, mon] = payPeriod.split("-").map(Number)
  const fromDate = new Date(Date.UTC(year, mon - 1, 1))
  const toDate = new Date(Date.UTC(year, mon, 0, 23, 59, 59))

  const activeFaculties = await db.coachFaculty.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, payoutType: true, payoutAmount: true },
  })

  if (activeFaculties.length === 0) return { generated: 0, payrolls: [] }

  const results: any[] = []
  for (const f of activeFaculties) {
    // Count classes in this period
    const classesCount = await db.coachFacultyClassLog.count({
      where: { tenantId, facultyId: f.id, date: { gte: fromDate, lte: toDate } },
    })

    let totalPayout = 0
    if (f.payoutType === "per_class") {
      totalPayout = classesCount * (f.payoutAmount || 0)
    } else if (f.payoutType === "per_batch") {
      // Count distinct batches taught in the period
      const batches = await db.coachFacultyClassLog.findMany({
        where: { tenantId, facultyId: f.id, date: { gte: fromDate, lte: toDate } },
        select: { batchId: true },
        distinct: ["batchId"],
      })
      totalPayout = batches.length * (f.payoutAmount || 0)
    } else if (f.payoutType === "per_student") {
      // Count distinct students who attended the faculty's classes in this period
      // For simplicity in Phase 2, we use 0 (proper student-class mapping is Phase 3+)
      totalPayout = 0
    } else {
      // monthly_salary
      totalPayout = f.payoutAmount || 0
    }

    const netPayout = totalPayout // deductionsJson not yet implemented (Phase 5+)

    const payroll = await db.coachPayroll.upsert({
      where: {
        tenantId_facultyId_payPeriod: {
          tenantId,
          facultyId: f.id,
          payPeriod,
        },
      },
      update: {
        payoutType: f.payoutType,
        payoutAmount: f.payoutAmount,
        classesCount,
        totalPayout,
        netPayout,
      },
      create: {
        tenantId,
        facultyId: f.id,
        payPeriod,
        payoutType: f.payoutType,
        payoutAmount: f.payoutAmount,
        classesCount,
        totalPayout,
        netPayout,
        status: "draft",
      },
    })
    results.push(payroll)
  }

  await logEvent({
    tenantId,
    eventType: "coaching_payroll_generated",
    properties: { payPeriod, generated: results.length },
  })

  return { generated: results.length, payrolls: results }
}

// ─── listPayrolls ────────────────────────────────────────────────────────────
export async function listPayrolls(tenantId: string, filter: ListPayrollFilter = {}) {
  const where: any = { tenantId }
  if (filter.facultyId) where.facultyId = filter.facultyId
  if (filter.payPeriod) where.payPeriod = filter.payPeriod
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachPayroll.findMany({
      where,
      include: { faculty: { select: { id: true, name: true, phone: true } } },
      orderBy: { payPeriod: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachPayroll.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getPayroll ────────────────────────────────────────────────────────────
export async function getPayroll(tenantId: string, id: string) {
  const payroll = await db.coachPayroll.findFirst({
    where: { id, tenantId },
    include: { faculty: { select: { id: true, name: true, phone: true, bankAccountJson: true } } },
  })
  if (!payroll) return null
  return {
    ...payroll,
    bankAccountParsed: payroll.faculty?.bankAccountJson ? JSON.parse(payroll.faculty.bankAccountJson) : null,
  }
}

// ─── updatePayroll (pre-approval edits) ────────────────────────────────────
export async function updatePayroll(tenantId: string, id: string, patch: { totalPayout?: number; netPayout?: number; deductionsJson?: string | object | null }) {
  const payroll = await db.coachPayroll.findFirst({ where: { id, tenantId } })
  if (!payroll) throw new Error("Payroll not found")
  if (payroll.status !== "draft") throw new Error(`Cannot edit payroll in status "${payroll.status}" — only draft payrolls can be edited`)
  const data: any = {}
  if (patch.totalPayout !== undefined) data.totalPayout = patch.totalPayout
  if (patch.netPayout !== undefined) data.netPayout = patch.netPayout
  if (patch.deductionsJson !== undefined) {
    data.deductionsJson = patch.deductionsJson
      ? (typeof patch.deductionsJson === "string" ? patch.deductionsJson : JSON.stringify(patch.deductionsJson))
      : null
  }
  return db.coachPayroll.update({ where: { id }, data })
}

// ─── approvePayroll ──────────────────────────────────────────────────────────
export async function approvePayroll(tenantId: string, payrollId: string, userId: string) {
  const payroll = await db.coachPayroll.findFirst({ where: { id: payrollId, tenantId }, select: { id: true, status: true } })
  if (!payroll) throw new Error("Payroll not found")
  if (payroll.status !== "draft") throw new Error(`Cannot approve payroll in status "${payroll.status}" — only draft payrolls can be approved`)

  const updated = await db.coachPayroll.update({
    where: { id: payrollId },
    data: {
      status: "approved",
      approvedBy: userId,
      approvedAt: new Date(),
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_payroll_approved",
    properties: { payrollId, approvedBy: userId },
  })
  return updated
}

// ─── payViaRazorpayX (MOCK) ─────────────────────────────────────────────────
// Phase 2 mock: creates a UniversalPayment with method="razorpay_x" +
// status="success" + fake txnId="rxpayout_dev_<timestamp>". Updates payroll
// status → paid + paidAt + universalPaymentId.
//
// PRODUCTION NOTE: replace the mock block with `razorpay-service.createPayout()`
// to call Razorpay X API. The UniversalPayment row should still be created to
// keep the audit trail consistent.
export async function payViaRazorpayX(tenantId: string, payrollId: string) {
  const payroll = await db.coachPayroll.findFirst({
    where: { id: payrollId, tenantId },
    include: { faculty: { select: { id: true, name: true, phone: true } } },
  })
  if (!payroll) throw new Error("Payroll not found")
  if (payroll.status !== "approved") throw new Error(`Cannot pay payroll in status "${payroll.status}" — must be approved first`)

  const txnId = `rxpayout_dev_${Date.now()}`

  // Create UniversalPayment row (mock Razorpay X payout)
  const payment = await db.universalPayment.create({
    data: {
      tenantId,
      amount: payroll.netPayout,
      method: "razorpay",
      status: "captured",         // success
      gatewayStatus: "captured",
      gatewayPaymentId: txnId,
      referenceNumber: txnId,
      note: `Payout for ${payroll.faculty?.name || "faculty"} — period ${payroll.payPeriod}`,
      paymentDate: new Date(),
    },
  })

  const updated = await db.coachPayroll.update({
    where: { id: payrollId },
    data: {
      status: "paid",
      paidAt: new Date(),
      universalPaymentId: payment.id,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_payroll_paid",
    properties: {
      payrollId,
      universalPaymentId: payment.id,
      txnId,
      amount: payroll.netPayout,
    },
  })

  return { payroll: updated, payment, txnId }
}

// ─── getPayrollStats ─────────────────────────────────────────────────────────
export async function getPayrollStats(tenantId: string, payPeriod: string) {
  const payrolls = await db.coachPayroll.findMany({
    where: { tenantId, payPeriod },
    select: { status: true, totalPayout: true, netPayout: true },
  })
  const total = payrolls.length
  const draft = payrolls.filter((p) => p.status === "draft").length
  const approved = payrolls.filter((p) => p.status === "approved").length
  const paid = payrolls.filter((p) => p.status === "paid").length
  const totalNet = payrolls.reduce((s, p) => s + (p.netPayout || 0), 0)
  const totalPaid = payrolls.filter((p) => p.status === "paid").reduce((s, p) => s + (p.netPayout || 0), 0)
  return { payPeriod, total, draft, approved, paid, totalNet, totalPaid }
}
