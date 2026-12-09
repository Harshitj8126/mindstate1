// src/lib/r6-backoffice/context-builder.ts
//
// R6 Back-Office Assistant — Phase 1A: Back-Office Context Builder.
// Loads all the data R6 needs to make back-office decisions in parallel.

import { db } from "@/lib/db"
import {
  getSalesReport, getStaffSchedule, getComplianceItems, getKhaataDues, getInventorySnapshot,
  type R6SalesSummary, type R6StaffSummary, type R6ComplianceSummary, type R6KhaataSummary, type R6InventorySummary,
} from "./vertical-dispatchers"

export interface R6BackOfficeContext {
  tenantId: string
  businessType: string
  businessName: string
  sales: R6SalesSummary
  cashBalance: number
  bankAccounts: Array<{ id: string; bankName: string; accountNumber: string; currentBalance: number }>
  todayTransactions: number
  khaata: R6KhaataSummary
  inventory: R6InventorySummary
  staff: R6StaffSummary
  compliance: R6ComplianceSummary
  recentAnomalies: any[]
  recentReports: Array<{ id: string; reportType: string; period: string; createdAt: Date }>
  pendingApprovals: Array<{ id: string; roleId: string; proposalType: string; title: string; createdAt: Date }>
  preferences: any | null
  recentActions: any[]
}

export async function buildR6BackOfficeContext(tenantId: string): Promise<R6BackOfficeContext> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true },
  })
  if (!tenant) throw new Error(`[r6] Tenant ${tenantId} not found`)

  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000)
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)

  const [
    sales, staff, compliance, khaata, inventory,
    cashBalanceResult, bankAccountsResult, todayTxnCount,
    recentReports, pendingApprovals, preferences, recentActions,
  ] = await Promise.all([
    getSalesReport(tenantId, tenant.businessType).catch(() => null),
    getStaffSchedule(tenantId, tenant.businessType).catch(() => null),
    getComplianceItems(tenantId, tenant.businessType).catch(() => null),
    getKhaataDues(tenantId, tenant.businessType).catch(() => null),
    getInventorySnapshot(tenantId, tenant.businessType).catch(() => null),
    db.bankAccount.aggregate({
      where: { tenantId, status: "active" }, _sum: { currentBalance: true },
    }).catch(() => ({ _sum: { currentBalance: 0 } })),
    db.bankAccount.findMany({
      where: { tenantId, status: "active" },
      select: { id: true, bankName: true, accountNumber: true, currentBalance: true },
    }).catch(() => []),
    db.cashbankTransaction.count({
      where: { tenantId, transactionDate: { gte: startOfToday } },
    }).catch(() => 0),
    db.insightReport.findMany({
      where: { tenantId, createdAt: { gte: sevenDaysAgo } },
      select: { id: true, reportType: true, period: true, createdAt: true },
      orderBy: { createdAt: "desc" }, take: 10,
    }).catch(() => []),
    db.aiActionProposal.findMany({
      where: { tenantId, status: "pending", roleId: { in: ["R4", "R5", "R6", "R7"] } },
      select: { id: true, roleId: true, proposalType: true, title: true, createdAt: true },
      orderBy: { createdAt: "desc" }, take: 20,
    }).catch(() => []),
    db.r6BackOfficePreferences.findUnique({ where: { tenantId } }).catch(() => null),
    db.aiActionLog.findMany({
      where: { tenantId, roleId: "R6" }, orderBy: { createdAt: "desc" }, take: 100,
    }).catch(() => []),
  ])

  return {
    tenantId, businessType: tenant.businessType, businessName: tenant.name,
    sales: sales || {
      businessType: tenant.businessType, todayRevenue: 0, todayOrders: 0,
      weekRevenue: 0, monthRevenue: 0, topProducts: [],
    },
    cashBalance: cashBalanceResult._sum?.currentBalance || 0,
    bankAccounts: bankAccountsResult.map((b) => ({
      id: b.id, bankName: b.bankName, accountNumber: b.accountNumber, currentBalance: b.currentBalance,
    })),
    todayTransactions: todayTxnCount,
    khaata: khaata || {
      totalOutstanding: 0, customersWithDues: 0,
      agingBuckets: { "0-7": 0, "8-15": 0, "16-30": 0, "31-60": 0, "60+": 0 }, topDebtors: [],
    },
    inventory: inventory || { lowStockCount: 0, criticalStockCount: 0, totalStockValue: 0 },
    staff: staff || {
      businessType: tenant.businessType, shiftsToday: 0, presentCount: 0, absentCount: 0,
      lateArrivals: 0, noShows: 0, onLeave: 0, staff: [],
    },
    compliance: compliance || { businessType: tenant.businessType, items: [] },
    recentAnomalies: [],
    recentReports, pendingApprovals, preferences, recentActions,
  }
}
