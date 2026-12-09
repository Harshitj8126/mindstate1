// src/lib/coaching-erp/branch-pnl-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Branch P&L service: revenue, expenses, faculty payout, royalty, net profit,
// consolidated P&L.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (branch-pnl-service)

import { db } from "../db"

// ─── period helpers ─────────────────────────────────────────────────────────
// period = "YYYY-MM"
function periodToRange(period: string): { fromDate: Date; toDate: Date } {
  const [year, mon] = period.split("-").map(Number)
  if (!year || !mon) throw new Error("period must be YYYY-MM")
  return {
    fromDate: new Date(Date.UTC(year, mon - 1, 1)),
    toDate: new Date(Date.UTC(year, mon, 0, 23, 59, 59)),
  }
}

// ─── getBranchRevenue ────────────────────────────────────────────────────────
// Sum of CoachingFeeRecord.amount where status="paid" AND student.branchId = branchId
// AND paymentDate in range.
export async function getBranchRevenue(tenantId: string, branchId: string, range: { fromDate?: string | Date; toDate?: string | Date }) {
  const fromDate = range.fromDate instanceof Date ? range.fromDate : range.fromDate ? new Date(range.fromDate) : undefined
  const toDate = range.toDate instanceof Date ? range.toDate : range.toDate ? new Date(range.toDate) : undefined

  const where: any = {
    tenantId,
    status: "paid",
    student: { branchId },
  }
  if (fromDate || toDate) {
    where.paymentDate = {}
    if (fromDate) where.paymentDate.gte = fromDate
    if (toDate) where.paymentDate.lte = toDate
  }
  const rows = await db.coachingFeeRecord.findMany({
    where,
    select: { amount: true },
  })
  const revenue = rows.reduce((s, r) => s + (r.amount || 0), 0)
  return { revenue, count: rows.length }
}

// ─── getBranchExpenses ──────────────────────────────────────────────────────
// For Phase 2, Expense model doesn't yet have branchId, so expenses are 0.
// (Phase 5+ will add branchId to Expense.)
export async function getBranchExpenses(_tenantId: string, _branchId: string, _period: string) {
  return { expenses: 0, count: 0 }
}

// ─── getBranchFacultyPayout ────────────────────────────────────────────────
// Sum of CoachPayroll.netPayout where status="paid" AND faculty.branchId = branchId
// AND payPeriod matches.
export async function getBranchFacultyPayout(tenantId: string, branchId: string, period: string) {
  const rows = await db.coachPayroll.findMany({
    where: {
      tenantId,
      payPeriod: period,
      status: "paid",
      faculty: { branchId },
    },
    select: { netPayout: true },
  })
  const payout = rows.reduce((s, r) => s + (r.netPayout || 0), 0)
  return { payout, count: rows.length }
}

// ─── getBranchRoyalty ────────────────────────────────────────────────────────
// Sum of CoachRoyalty.royaltyAmount where branchId AND payPeriod matches
// (only for franchise branches).
export async function getBranchRoyalty(tenantId: string, branchId: string, period: string) {
  const rows = await db.coachRoyalty.findMany({
    where: {
      tenantId,
      branchId,
      payPeriod: period,
    },
    select: { royaltyAmount: true, status: true },
  })
  const royalty = rows.reduce((s, r) => s + (r.royaltyAmount || 0), 0)
  return { royalty, count: rows.length }
}

// ─── getBranchNetProfit ────────────────────────────────────────────────────
// netProfit = revenue - expenses - facultyPayout - royalty
export async function getBranchNetProfit(tenantId: string, branchId: string, period: string) {
  const range = periodToRange(period)
  const [revenue, expenses, facultyPayout, royalty] = await Promise.all([
    getBranchRevenue(tenantId, branchId, range),
    getBranchExpenses(tenantId, branchId, period),
    getBranchFacultyPayout(tenantId, branchId, period),
    getBranchRoyalty(tenantId, branchId, period),
  ])

  const netProfit = revenue.revenue - expenses.expenses - facultyPayout.payout - royalty.royalty
  return {
    branchId,
    period,
    revenue: revenue.revenue,
    expenses: expenses.expenses,
    facultyPayout: facultyPayout.payout,
    royalty: royalty.royalty,
    netProfit,
  }
}

// ─── getConsolidatedPnL ────────────────────────────────────────────────────
// All branches summed + per-branch breakdown.
export async function getConsolidatedPnL(tenantId: string, period: string) {
  const branches = await db.coachBranch.findMany({
    where: { tenantId },
    select: { id: true, name: true, isFranchise: true },
  })

  const perBranch: any[] = []
  let totalRevenue = 0, totalExpenses = 0, totalFacultyPayout = 0, totalRoyalty = 0

  for (const b of branches) {
    const pnl = await getBranchNetProfit(tenantId, b.id, period)
    perBranch.push({
      branchId: b.id,
      branchName: b.name,
      isFranchise: b.isFranchise,
      ...pnl,
    })
    totalRevenue += pnl.revenue
    totalExpenses += pnl.expenses
    totalFacultyPayout += pnl.facultyPayout
    totalRoyalty += pnl.royalty
  }

  return {
    period,
    totalRevenue,
    totalExpenses,
    totalFacultyPayout,
    totalRoyalty,
    totalNetProfit: totalRevenue - totalExpenses - totalFacultyPayout - totalRoyalty,
    branches: perBranch,
  }
}
