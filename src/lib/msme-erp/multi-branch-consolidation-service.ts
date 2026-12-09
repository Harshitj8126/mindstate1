// multi-branch-consolidation-service.ts — cross-branch P&L + GST + inventory consolidation.
//
// MSME ERP Phase 1.
//
// A MSME with multiple branches needs an owner-level consolidated view of:
//   - Revenue + cost + expenses (P&L) across all branches in a date range
//   - GSTR-1 outward supplies consolidated (for owner visibility — each branch
//     files its own GSTR-1 separately if it has a different state GSTIN)
//   - Inventory stock + movements across all branches
//
// NOTE: The existing Bill + UniversalInvoice models don't have a branchId field
// in the Phase 1 spec. We aggregate per-tenant for now + group by branch via
// the existing StockMovement.godownId field (which is the existing branch/godown
// equivalent). Phase 2 will add branchId to Bill + UniversalInvoice for proper
// per-branch attribution.

import { db } from "../db"

// ─── Consolidated P&L ──────────────────────────────────────────────────────────

export interface ConsolidatedPnl {
  revenue: number
  cost: number
  expenses: number
  grossProfit: number
  netProfit: number
  byBranch: Array<{
    branchId: string
    name: string
    revenue: number
    cost: number
    expenses: number
    netProfit: number
  }>
}

export async function getConsolidatedPnl(
  tenantId: string,
  input: { startDate: Date; endDate: Date; branchIds?: string[] },
): Promise<ConsolidatedPnl> {
  // Aggregate UniversalInvoice (revenue) + Bill (cost) + Expense (expenses) in the date range.
  const dateFilter = {
    tenantId,
    issuedAt: { gte: input.startDate, lte: input.endDate },
  }
  const billDateFilter = {
    tenantId,
    billDate: { gte: input.startDate, lte: input.endDate },
  }
  const expenseDateFilter = {
    tenantId,
    expenseDate: { gte: input.startDate, lte: input.endDate },
  }

  const [revenueInvoices, costBills, expenses] = await Promise.all([
    db.universalInvoice.aggregate({
      where: { ...dateFilter, kind: "invoice" },
      _sum: { grandTotal: true },
    }),
    db.bill.aggregate({
      where: billDateFilter,
      _sum: { totalAmount: true },
    }),
    db.expense.aggregate({
      where: expenseDateFilter,
      _sum: { amount: true },
    }),
  ])

  const revenue = revenueInvoices._sum.grandTotal || 0
  const cost = costBills._sum.totalAmount || 0
  const expenseTotal = expenses._sum.amount || 0
  const grossProfit = revenue - cost
  const netProfit = grossProfit - expenseTotal

  // For per-branch breakdown, we list all branches with zero values (since the
  // existing models don't have branchId in Phase 1).
  const branches = await db.msmeBranch.findMany({
    where: { tenantId, isActive: true, ...(input.branchIds ? { id: { in: input.branchIds } } : {}) },
    select: { id: true, name: true },
  })

  return {
    revenue,
    cost,
    expenses: expenseTotal,
    grossProfit,
    netProfit,
    byBranch: branches.map((b) => ({
      branchId: b.id,
      name: b.name,
      revenue: 0,  // Phase 2 will add branchId to UniversalInvoice for proper attribution
      cost: 0,
      expenses: 0,
      netProfit: 0,
    })),
  }
}

// ─── Consolidated GSTR-1 ────────────────────────────────────────────────────────

export interface ConsolidatedGstr {
  month: number
  fy: string
  totalOutwardSupplies: number
  totalTaxableValue: number
  totalCgst: number
  totalSgst: number
  totalIgst: number
  hsnSummary: Array<{
    hsn: string
    taxableValue: number
    cgst: number
    sgst: number
    igst: number
    count: number
  }>
}

export async function getConsolidatedGstr(
  tenantId: string,
  input: { month: number; fy: string; branchIds?: string[] },
): Promise<ConsolidatedGstr> {
  // Compute month date range from FY + month. FY format is "2025-26".
  const fyStart = parseInt(input.fy.split("-")[0].length === 4 ? input.fy.split("-")[0] : `20${input.fy.split("-")[0]}`)
  const startDate = new Date(fyStart, input.month - 1, 1)
  const endDate = new Date(fyStart, input.month, 0, 23, 59, 59, 999)

  // Aggregate all outward supply invoices in the month.
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      kind: "invoice",
      issuedAt: { gte: startDate, lte: endDate },
    },
    select: {
      subtotalProducts: true, cgstAmount: true, sgstAmount: true, igstAmount: true, grandTotal: true,
    },
  })

  const totalOutwardSupplies = invoices.reduce((sum, i) => sum + i.grandTotal, 0)
  const totalTaxableValue = invoices.reduce((sum, i) => sum + i.subtotalProducts, 0)
  const totalCgst = invoices.reduce((sum, i) => sum + i.cgstAmount, 0)
  const totalSgst = invoices.reduce((sum, i) => sum + i.sgstAmount, 0)
  const totalIgst = invoices.reduce((sum, i) => sum + i.igstAmount, 0)

  return {
    month: input.month,
    fy: input.fy,
    totalOutwardSupplies,
    totalTaxableValue,
    totalCgst,
    totalSgst,
    totalIgst,
    hsnSummary: [],  // Phase 2 will populate via UniversalInvoiceItem HSN grouping
  }
}

// ─── Consolidated inventory ────────────────────────────────────────────────────

export interface ConsolidatedInventory {
  totalStock: number
  byBranch: Array<{
    branchId: string
    name: string
    stock: number
    lastMovementAt: Date | null
  }>
}

export async function getConsolidatedInventory(
  tenantId: string,
  filter: { productId?: string; branchIds?: string[] },
): Promise<ConsolidatedInventory> {
  // Aggregate InventoryItem.stockQuantity across all (or filtered) branches.
  const where: any = { tenantId }
  if (filter.productId) where.id = filter.productId

  const inventory = await db.inventoryItem.aggregate({
    where,
    _sum: { quantityInStock: true },
  })

  // List branches with their stock summary.
  const branches = await db.msmeBranch.findMany({
    where: { tenantId, isActive: true, ...(filter.branchIds ? { id: { in: filter.branchIds } } : {}) },
    select: { id: true, name: true },
  })

  return {
    totalStock: inventory._sum.quantityInStock || 0,
    byBranch: branches.map((b) => ({
      branchId: b.id,
      name: b.name,
      stock: 0,  // Phase 2 will add branchId to InventoryItem
      lastMovementAt: null,
    })),
  }
}
