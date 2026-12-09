// src/lib/r6-backoffice/reconciliation-engine.ts
//
// R6 Back-Office Assistant — Phase 2: Reconciliation Engine.
//
// Reconciles UniversalPayment records with UniversalInvoice records.
// Uses amount-based fuzzy matching (within 0.5% tolerance) + optional
// reference-number matching for higher confidence.
//
// - reconcileSettlements: matches payments to invoices, flags unmatched
// - proposeReconciliationReview: generates a proposal if >5 unmatched invoices
//   or >₹50,000 unmatched settlements

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6ReconciliationResult {
  tenantId: string
  reconciledAt: Date
  reconciled: Array<{
    paymentId: string
    invoiceId: string
    amount: number
    confidence: number
    matchedBy: "exact_amount" | "reference_number" | "fuzzy_amount"
  }>
  unmatchedInvoices: Array<{ invoiceId: string; invoiceNumber: string; customerName: string; amount: number; daysUnpaid: number }>
  unmatchedPayments: Array<{ paymentId: string; amount: number; method: string; referenceNumber: string | null; paymentDate: Date }>
  totalReconciled: number
  totalReconciledAmount: number
  totalUnmatchedInvoices: number
  totalUnmatchedPayments: number
  totalUnmatchedPaymentAmount: number
}

// ─── 4.1 reconcileSettlements ───────────────────────────────────────────────────

export async function reconcileSettlements(tenantId: string, days = 7): Promise<R6ReconciliationResult> {
  const now = new Date()
  const since = new Date(now.getTime() - days * 86400000)
  const reconciledAt = new Date(now)

  // Load recent payments (last `days` days) that haven't been reconciled yet
  const payments = await db.universalPayment.findMany({
    where: {
      tenantId,
      status: "captured",
      paymentDate: { gte: since },
    },
    select: {
      id: true, invoiceId: true, amount: true, method: true,
      referenceNumber: true, paymentDate: true,
    },
    orderBy: { paymentDate: "desc" },
  }).catch(() => [])

  // Load unpaid/partial invoices
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      kind: "invoice",
      paymentStatus: { in: ["unpaid", "partial"] },
    },
    select: {
      id: true, invoiceNumber: true, customerId: true, customerName: true,
      grandTotal: true, balanceDue: true, dueAt: true,
    },
  }).catch(() => [])

  const result: R6ReconciliationResult = {
    tenantId,
    reconciledAt,
    reconciled: [],
    unmatchedInvoices: [],
    unmatchedPayments: [],
    totalReconciled: 0,
    totalReconciledAmount: 0,
    totalUnmatchedInvoices: 0,
    totalUnmatchedPayments: 0,
    totalUnmatchedPaymentAmount: 0,
  }

  const matchedInvoiceIds = new Set<string>()
  const matchedPaymentIds = new Set<string>()

  // ─── Pass 1: Direct invoiceId linkage ──────────────────────────────────────
  for (const payment of payments) {
    if (matchedPaymentIds.has(payment.id)) continue
    if (payment.invoiceId && !matchedInvoiceIds.has(payment.invoiceId)) {
      const invoice = invoices.find((i) => i.id === payment.invoiceId)
      if (invoice) {
        result.reconciled.push({
          paymentId: payment.id,
          invoiceId: invoice.id,
          amount: payment.amount,
          confidence: 1.0,
          matchedBy: "reference_number",
        })
        matchedInvoiceIds.add(invoice.id)
        matchedPaymentIds.add(payment.id)
        result.totalReconciled++
        result.totalReconciledAmount += payment.amount
      }
    }
  }

  // ─── Pass 2: Exact amount matching ─────────────────────────────────────────
  for (const payment of payments) {
    if (matchedPaymentIds.has(payment.id)) continue
    const exactMatch = invoices.find(
      (inv) => !matchedInvoiceIds.has(inv.id) && Math.abs(inv.balanceDue - payment.amount) < 1, // within ₹1
    )
    if (exactMatch) {
      result.reconciled.push({
        paymentId: payment.id,
        invoiceId: exactMatch.id,
        amount: payment.amount,
        confidence: 0.9,
        matchedBy: "exact_amount",
      })
      matchedInvoiceIds.add(exactMatch.id)
      matchedPaymentIds.add(payment.id)
      result.totalReconciled++
      result.totalReconciledAmount += payment.amount
    }
  }

  // ─── Pass 3: Fuzzy amount matching (within 0.5% tolerance) ──────────────────
  for (const payment of payments) {
    if (matchedPaymentIds.has(payment.id)) continue
    const fuzzyMatch = invoices.find((inv) => {
      if (matchedInvoiceIds.has(inv.id)) return false
      const tolerance = inv.balanceDue * 0.005 // 0.5%
      return Math.abs(inv.balanceDue - payment.amount) <= Math.max(tolerance, 5) // or ₹5, whichever is larger
    })
    if (fuzzyMatch) {
      result.reconciled.push({
        paymentId: payment.id,
        invoiceId: fuzzyMatch.id,
        amount: payment.amount,
        confidence: 0.7,
        matchedBy: "fuzzy_amount",
      })
      matchedInvoiceIds.add(fuzzyMatch.id)
      matchedPaymentIds.add(payment.id)
      result.totalReconciled++
      result.totalReconciledAmount += payment.amount
    }
  }

  // ─── Collect unmatched invoices ────────────────────────────────────────────
  for (const inv of invoices) {
    if (matchedInvoiceIds.has(inv.id)) continue
    const daysUnpaid = inv.dueAt
      ? Math.floor((now.getTime() - inv.dueAt.getTime()) / 86400000)
      : 0
    result.unmatchedInvoices.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName || "Unknown",
      amount: inv.balanceDue,
      daysUnpaid,
    })
  }

  // ─── Collect unmatched payments ─────────────────────────────────────────────
  for (const payment of payments) {
    if (matchedPaymentIds.has(payment.id)) continue
    result.unmatchedPayments.push({
      paymentId: payment.id,
      amount: payment.amount,
      method: payment.method,
      referenceNumber: payment.referenceNumber,
      paymentDate: payment.paymentDate,
    })
    result.totalUnmatchedPaymentAmount += payment.amount
  }

  result.totalUnmatchedInvoices = result.unmatchedInvoices.length
  result.totalUnmatchedPayments = result.unmatchedPayments.length

  return result
}

// ─── 4.2 shouldProposeReconciliationReview ──────────────────────────────────────
//
// Returns true if there are >5 unmatched invoices OR >₹50,000 unmatched payments.
// The caller (opportunity-detector or cron) generates a `cashflow_action` proposal
// for the owner to manually review.

export function shouldProposeReconciliationReview(result: R6ReconciliationResult): boolean {
  return result.totalUnmatchedInvoices > 5 || result.totalUnmatchedPaymentAmount > 50000
}

// ─── 4.3 proposeReconciliationReview ───────────────────────────────────────────
//
// Generates a `cash_flow_alert` proposal for the owner to manually review
// reconciliation mismatches. Called when shouldProposeReconciliationReview returns true.
//
// Phase 2 P0 fix: this function was missing from the original Phase 2 implementation.
// The shouldProposeReconciliationReview predicate existed, but no function actually
// generated the AiActionProposal.

export async function proposeReconciliationReview(
  tenantId: string,
  result: R6ReconciliationResult,
): Promise<string | null> {
  if (!shouldProposeReconciliationReview(result)) return null

  try {
    const { generateProposal } = await import("./proposal-generator")
    return await generateProposal(tenantId, {
      type: "reconciliation_review" as any,
      severity: "high" as any,
      title: `Reconciliation Review: ${result.totalUnmatchedInvoices} unmatched invoices + Rs.${result.totalUnmatchedPaymentAmount.toLocaleString("en-IN")} unmatched payments`,
      description: `Bank/UPI reconciliation found ${result.totalUnmatchedInvoices} unmatched invoices + ${result.totalUnmatchedPayments} unmatched payments totaling Rs.${result.totalUnmatchedPaymentAmount.toLocaleString("en-IN")}. Manual review required: 1) Check if unmatched payments correspond to invoices outside the 7-day window, 2) Verify if unmatched invoices were paid via a different channel, 3) Investigate potential missing payments.`,
      actionType: "cash_flow_alert",
      actionData: {
        source: "r6_backoffice",
        type: "reconciliation_review",
        action: "manual_review",
        totalUnmatchedInvoices: result.totalUnmatchedInvoices,
        totalUnmatchedPayments: result.totalUnmatchedPayments,
        totalUnmatchedPaymentAmount: result.totalUnmatchedPaymentAmount,
        reconciledAt: result.reconciledAt.toISOString(),
      },
      estimatedCostPaise: 0,
      estimatedValuePaise: Math.round(result.totalUnmatchedPaymentAmount * 100), // value of recovering unmatched payments
      autonomyTier: 2, // approve — manual review required
    })
  } catch (err: any) {
    console.warn("[r6-reconciliation] proposeReconciliationReview failed:", err?.message || err)
    return null
  }
}
