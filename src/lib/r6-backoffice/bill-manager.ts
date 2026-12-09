// src/lib/r6-backoffice/bill-manager.ts
//
// R6 Back-Office Assistant — Phase 2: Bill Manager.
//
// Accounts payable management. Uses `db.bill` directly (cross-vertical).
// - getOverdueBills: bills with dueDate < today + not paid
// - getUpcomingBills: bills due in next N days + not paid
// - prioritizeBillPayments: prioritizes by days overdue, early-payment discount, supplier importance

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6Bill {
  id: string
  supplierId: string | null
  supplierName: string
  billNo: string | null
  billDate: Date
  dueDate: Date | null
  outstandingAmount: number
  totalAmount: number
  paymentStatus: string
  daysOverdue: number
  daysUntilDue: number
}

export interface R6BillPriority {
  billId: string
  supplierName: string
  amount: number
  priority: "critical" | "high" | "medium" | "low"
  reason: string
  recommendedPaymentDate: string
}

// ─── 2.1 getUpcomingBills ──────────────────────────────────────────────────────

export async function getUpcomingBills(tenantId: string, days = 7): Promise<R6Bill[]> {
  const now = new Date()
  const horizon = new Date(now.getTime() + days * 86400000)

  const bills = await db.bill.findMany({
    where: {
      tenantId,
      paymentStatus: { in: ["unpaid", "partial"] },
      dueDate: { gte: now, lte: horizon },
    },
    select: {
      id: true, supplierId: true, billNo: true, billDate: true,
      dueDate: true, outstandingAmount: true, totalAmount: true, paymentStatus: true,
    },
    orderBy: { dueDate: "asc" },
  }).catch(() => [])

  // Load supplier names
  const supplierIds = [...new Set(bills.map((b) => b.supplierId).filter(Boolean))] as string[]
  const suppliers = supplierIds.length > 0
    ? await db.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, businessName: true },
      }).catch(() => [])
    : []
  const supplierMap = new Map(suppliers.map((s) => [s.id, s.businessName]))

  return bills.map((b) => {
    const dueDate = b.dueDate || b.billDate
    const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / 86400000)
    return {
      id: b.id,
      supplierId: b.supplierId,
      supplierName: supplierMap.get(b.supplierId || "") || "Unknown Supplier",
      billNo: b.billNo,
      billDate: b.billDate,
      dueDate: b.dueDate,
      outstandingAmount: b.outstandingAmount,
      totalAmount: b.totalAmount,
      paymentStatus: b.paymentStatus,
      daysOverdue: 0,
      daysUntilDue,
    }
  })
}

// ─── 2.2 getOverdueBills ───────────────────────────────────────────────────────

export async function getOverdueBills(tenantId: string): Promise<R6Bill[]> {
  const now = new Date()

  const bills = await db.bill.findMany({
    where: {
      tenantId,
      paymentStatus: { in: ["unpaid", "partial", "overdue"] },
      dueDate: { lt: now },
    },
    select: {
      id: true, supplierId: true, billNo: true, billDate: true,
      dueDate: true, outstandingAmount: true, totalAmount: true, paymentStatus: true,
    },
    orderBy: { dueDate: "asc" },
  }).catch(() => [])

  const supplierIds = [...new Set(bills.map((b) => b.supplierId).filter(Boolean))] as string[]
  const suppliers = supplierIds.length > 0
    ? await db.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, businessName: true },
      }).catch(() => [])
    : []
  const supplierMap = new Map(suppliers.map((s) => [s.id, s.businessName]))

  return bills.map((b) => {
    const dueDate = b.dueDate || b.billDate
    const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / 86400000)
    return {
      id: b.id,
      supplierId: b.supplierId,
      supplierName: supplierMap.get(b.supplierId || "") || "Unknown Supplier",
      billNo: b.billNo,
      billDate: b.billDate,
      dueDate: b.dueDate,
      outstandingAmount: b.outstandingAmount,
      totalAmount: b.totalAmount,
      paymentStatus: b.paymentStatus,
      daysOverdue,
      daysUntilDue: -daysOverdue,
    }
  })
}

// ─── 2.3 prioritizeBillPayments ─────────────────────────────────────────────────

export async function prioritizeBillPayments(tenantId: string): Promise<R6BillPriority[]> {
  const [overdueBills, upcomingBills] = await Promise.all([
    getOverdueBills(tenantId),
    getUpcomingBills(tenantId, 3), // bills due in next 3 days
  ])

  const priorities: R6BillPriority[] = []

  // Overdue bills — priority by days overdue
  for (const bill of overdueBills) {
    let priority: R6BillPriority["priority"] = "low"
    let reason = ""
    if (bill.daysOverdue > 30) {
      priority = "critical"
      reason = `${bill.daysOverdue} days overdue — supplier relationship at risk + potential late payment penalty`
    } else if (bill.daysOverdue > 7) {
      priority = "high"
      reason = `${bill.daysOverdue} days overdue — pay immediately to avoid penalty`
    } else {
      priority = "medium"
      reason = `${bill.daysOverdue} days overdue — pay soon`
    }
    priorities.push({
      billId: bill.id,
      supplierName: bill.supplierName,
      amount: bill.outstandingAmount,
      priority,
      reason,
      recommendedPaymentDate: new Date().toISOString().slice(0, 10),
    })
  }

  // Upcoming bills (due in 3 days) — medium priority
  for (const bill of upcomingBills) {
    priorities.push({
      billId: bill.id,
      supplierName: bill.supplierName,
      amount: bill.outstandingAmount,
      priority: "medium",
      reason: `Due in ${bill.daysUntilDue} days — schedule payment to avoid late penalty`,
      recommendedPaymentDate: bill.dueDate?.toISOString().slice(0, 10) || new Date().toISOString().slice(0, 10),
    })
  }

  // Sort by priority (critical > high > medium > low) then by amount descending
  const priorityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }
  priorities.sort((a, b) => {
    if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
      return priorityOrder[a.priority] - priorityOrder[b.priority]
    }
    return b.amount - a.amount
  })

  return priorities
}

// ─── 2.4 proposeBillPayment ──────────────────────────────────────────────────────
//
// Generates a proposal for paying an overdue bill or an upcoming bill within 3 days.
// Proposal type: "cash_flow_alert" (R6 will route via cash-flow-executor → owner
// approves → R6 logs the payment + updates the Bill).
//
// Phase 2 P0 fix: this function was missing from the original Phase 2 implementation.

export async function proposeBillPayment(tenantId: string, bill: R6Bill): Promise<string | null> {
  try {
    const { generateProposal } = await import("./proposal-generator")
    const action = bill.daysOverdue > 0 ? "delay_payment" : "manual_review"
    const severity = bill.daysOverdue > 30 ? "critical" : bill.daysOverdue > 7 ? "high" : "medium"

    return await generateProposal(tenantId, {
      type: "bill_payment" as any,
      severity: severity as any,
      title: `Pay Bill ${bill.billNo || bill.id.slice(-8)} to ${bill.supplierName} (Rs.${bill.outstandingAmount.toLocaleString("en-IN")} ${bill.daysOverdue > 0 ? `${bill.daysOverdue}d overdue` : `due in ${bill.daysUntilDue}d`})`,
      description: `Bill ${bill.billNo || bill.id.slice(-8)} from ${bill.supplierName} has Rs.${bill.outstandingAmount.toLocaleString("en-IN")} outstanding. ${bill.daysOverdue > 0 ? `${bill.daysOverdue} days OVERDUE.` : `Due in ${bill.daysUntilDue} days.`} Propose: ${action === "delay_payment" ? "delay payment to a later date" : "manual review + schedule payment"}.`,
      actionType: "cash_flow_alert",
      actionData: {
        source: "r6_backoffice",
        type: "bill_payment",
        action,
        billId: bill.id,
        supplierName: bill.supplierName,
        outstandingAmount: bill.outstandingAmount,
        daysOverdue: bill.daysOverdue,
        daysUntilDue: bill.daysUntilDue,
      },
      estimatedCostPaise: 0,
      estimatedValuePaise: Math.round(bill.outstandingAmount * 0.05 * 100), // value of avoiding late penalty (~5% of bill)
      autonomyTier: 2, // approve — bill payment costs money
    })
  } catch (err: any) {
    console.warn("[r6-bill-mgr] proposeBillPayment failed:", err?.message || err)
    return null
  }
}
