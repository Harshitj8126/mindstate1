// src/lib/r6-backoffice/invoice-manager.ts
//
// R6 Back-Office Assistant — Phase 2: Invoice Manager.
//
// Accounts receivable management. Uses `db.universalInvoice` directly (cross-vertical).
// - getOverdueInvoices: invoices with dueAt < today + not paid
// - detectInvoiceOverduePattern: groups by customerId, flags chronic late payers (3+ overdue),
//   publishes `invoice.overdue_pattern` event per chronic customer (R5 suppresses campaigns
//   to chronic non-payers)
// - getInvoiceAging: aging buckets for accounts receivable

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6Invoice {
  id: string
  invoiceNumber: string
  customerId: string | null
  customerName: string
  customerPhone: string | null
  grandTotal: number
  paidAmount: number
  balanceDue: number
  issuedAt: Date
  dueAt: Date | null
  daysOverdue: number
  paymentStatus: string
}

export interface R6OverduePattern {
  customerId: string
  customerName: string
  overdueCount: number
  totalOverdueAmount: number
  avgDaysLate: number
  pattern: "chronic" | "occasional" | "one-off"
  recommendedAction: "credit_hold" | "reminder_escalation" | "standard_reminder"
}

// ─── 3.1 getOverdueInvoices ─────────────────────────────────────────────────────

export async function getOverdueInvoices(tenantId: string): Promise<R6Invoice[]> {
  const now = new Date()

  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      kind: "invoice",
      paymentStatus: { in: ["unpaid", "partial", "overdue"] },
      dueAt: { lt: now },
    },
    select: {
      id: true, invoiceNumber: true, customerId: true, customerName: true,
      customerPhone: true, grandTotal: true, paidAmount: true, balanceDue: true,
      issuedAt: true, dueAt: true, paymentStatus: true,
    },
    orderBy: { dueAt: "asc" },
  }).catch(() => [])

  return invoices.map((inv) => ({
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    customerId: inv.customerId,
    customerName: inv.customerName || "Unknown",
    customerPhone: inv.customerPhone,
    grandTotal: inv.grandTotal,
    paidAmount: inv.paidAmount,
    balanceDue: inv.balanceDue,
    issuedAt: inv.issuedAt,
    dueAt: inv.dueAt,
    daysOverdue: inv.dueAt ? Math.floor((now.getTime() - inv.dueAt.getTime()) / 86400000) : 0,
    paymentStatus: inv.paymentStatus,
  }))
}

// ─── 3.2 detectInvoiceOverduePattern ────────────────────────────────────────────
//
// Groups overdue invoices by customerId, flags chronic late payers (3+ overdue invoices),
// publishes `invoice.overdue_pattern` event per chronic customer (R5 subscribes + suppresses
// campaigns to chronic non-payers).

export async function detectInvoiceOverduePattern(tenantId: string): Promise<R6OverduePattern[]> {
  const overdueInvoices = await getOverdueInvoices(tenantId)
  if (overdueInvoices.length === 0) return []

  // Group by customerId
  const byCustomer = new Map<string, { invoices: R6Invoice[] }>()
  for (const inv of overdueInvoices) {
    if (!inv.customerId) continue // skip invoices without a linked customer
    if (!byCustomer.has(inv.customerId)) {
      byCustomer.set(inv.customerId, { invoices: [] })
    }
    byCustomer.get(inv.customerId)!.invoices.push(inv)
  }

  const patterns: R6OverduePattern[] = []

  for (const [customerId, { invoices }] of byCustomer) {
    const overdueCount = invoices.length
    const totalOverdueAmount = invoices.reduce((s, i) => s + i.balanceDue, 0)
    const avgDaysLate = invoices.reduce((s, i) => s + i.daysOverdue, 0) / overdueCount

    let patternType: R6OverduePattern["pattern"]
    let recommendedAction: R6OverduePattern["recommendedAction"]

    if (overdueCount >= 3) {
      patternType = "chronic"
      recommendedAction = "credit_hold"
    } else if (overdueCount === 2) {
      patternType = "occasional"
      recommendedAction = "reminder_escalation"
    } else {
      patternType = "one-off"
      recommendedAction = "standard_reminder"
    }

    patterns.push({
      customerId,
      customerName: invoices[0].customerName,
      overdueCount,
      totalOverdueAmount,
      avgDaysLate: Math.round(avgDaysLate),
      pattern: patternType,
      recommendedAction,
    })

    // Publish invoice.overdue_pattern event for chronic customers (R5 suppresses campaigns)
    if (patternType === "chronic") {
      try {
        const { publishR6Event } = await import("./event-publishing")
        await publishR6Event(tenantId, "invoice.overdue_pattern", {
          // PII-safe: truncated customerId (first 8 chars) — never phone/name in event payloads
          customerId: customerId.slice(0, 8),
          customerLabel: `customer ${customerId.slice(0, 8)}`,
          overdueCount,
          totalOverdueAmount,
          avgDaysLate: Math.round(avgDaysLate),
          pattern: patternType,
          recommendedAction,
          source: "R6",
        })
      } catch (err: any) {
        console.warn("[r6-invoice-mgr] publishR6Event(invoice.overdue_pattern) failed:", err?.message || err)
      }

      // Phase 2 P0 fix: generate a credit-hold AiActionProposal for chronic late payers
      // PRD §3.7: "if > 3 invoices from the same customer are overdue, propose a credit-hold"
      try {
        const { generateProposal } = await import("./proposal-generator")
        await generateProposal(tenantId, {
          type: "credit_hold" as any,
          severity: "high" as any,
          title: `Place ${invoices[0].customerName} on Credit Hold (${overdueCount} overdue invoices, Rs.${totalOverdueAmount.toLocaleString("en-IN")})`,
          description: `${invoices[0].customerName} has ${overdueCount} overdue invoices totaling Rs.${totalOverdueAmount.toLocaleString("en-IN")} (avg ${Math.round(avgDaysLate)} days late). Pattern: chronic. Recommended action: credit_hold — stop new credit sales to this customer until outstanding dues are settled.`,
          actionType: "cash_flow_alert",
          actionData: {
            source: "r6_backoffice",
            type: "credit_hold",
            action: "manual_review",
            customerId,
            customerName: invoices[0].customerName,
            overdueCount,
            totalOverdueAmount,
            avgDaysLate: Math.round(avgDaysLate),
            pattern: patternType,
          },
          estimatedCostPaise: 0,
          estimatedValuePaise: Math.round(totalOverdueAmount * 100), // value of preventing further credit losses
          autonomyTier: 2, // approve — credit hold is a significant business decision
        })
      } catch (err: any) {
        console.warn("[r6-invoice-mgr] credit-hold proposal generation failed:", err?.message || err)
      }
    }
  }

  // Sort by totalOverdueAmount descending
  patterns.sort((a, b) => b.totalOverdueAmount - a.totalOverdueAmount)

  return patterns
}

// ─── 3.3 getInvoiceAging ─────────────────────────────────────────────────────────
//
// Aging buckets for accounts receivable (0-30, 31-60, 61-90, 90+ days overdue).

export async function getInvoiceAging(tenantId: string): Promise<{
  totalOverdue: number
  invoiceCount: number
  buckets: { "0-30": number; "31-60": number; "61-90": number; "90+": number }
  topDebtors: Array<{ customerId: string; customerName: string; balanceDue: number; oldestDays: number }>
}> {
  const overdue = await getOverdueInvoices(tenantId)

  const buckets = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
  for (const inv of overdue) {
    if (inv.daysOverdue <= 30) buckets["0-30"] += inv.balanceDue
    else if (inv.daysOverdue <= 60) buckets["31-60"] += inv.balanceDue
    else if (inv.daysOverdue <= 90) buckets["61-90"] += inv.balanceDue
    else buckets["90+"] += inv.balanceDue
  }

  // Top debtors (by total balanceDue per customer)
  const byCustomer = new Map<string, { customerName: string; balanceDue: number; oldestDays: number }>()
  for (const inv of overdue) {
    if (!inv.customerId) continue
    const existing = byCustomer.get(inv.customerId)
    if (existing) {
      existing.balanceDue += inv.balanceDue
      existing.oldestDays = Math.max(existing.oldestDays, inv.daysOverdue)
    } else {
      byCustomer.set(inv.customerId, {
        customerName: inv.customerName,
        balanceDue: inv.balanceDue,
        oldestDays: inv.daysOverdue,
      })
    }
  }
  const topDebtors = Array.from(byCustomer.entries())
    .map(([customerId, data]) => ({ customerId, ...data }))
    .sort((a, b) => b.balanceDue - a.balanceDue)
    .slice(0, 5)

  return {
    totalOverdue: overdue.reduce((s, i) => s + i.balanceDue, 0),
    invoiceCount: overdue.length,
    buckets,
    topDebtors,
  }
}

// ─── 3.3 proposeInvoiceReminder ─────────────────────────────────────────────────
//
// Generates a reminder proposal for a single overdue invoice, dispatched via
// the Phase 1B executeR6ReminderProposal. The escalation level is computed from
// days overdue (gentle 0-15d, firm 15-30d, final_notice 30-60d, samadhaan 60+d).
//
// Phase 2 P0 fix: this function was missing from the original Phase 2 implementation.

export async function proposeInvoiceReminder(tenantId: string, invoice: R6Invoice): Promise<string | null> {
  try {
    const { generateProposal } = await import("./proposal-generator")
    const daysOverdue = invoice.daysOverdue
    const reminderType = daysOverdue > 60 ? "msme_escalation" : daysOverdue > 30 ? "msme_escalation" : "invoice_followup"
    const severity = daysOverdue > 60 ? "high" : daysOverdue > 30 ? "medium" : "low"

    return await generateProposal(tenantId, {
      type: "invoice_reminder" as any,
      severity: severity as any,
      title: `Send Reminder to ${invoice.customerName} for Invoice ${invoice.invoiceNumber} (Rs.${invoice.balanceDue.toLocaleString("en-IN")} ${daysOverdue}d overdue)`,
      description: `Invoice ${invoice.invoiceNumber} for ${invoice.customerName} is ${daysOverdue} days overdue with Rs.${invoice.balanceDue.toLocaleString("en-IN")} outstanding. Escalation level: ${daysOverdue > 60 ? "samadhaan_ref" : daysOverdue > 30 ? "final_notice" : daysOverdue > 15 ? "firm" : "gentle"}.`,
      actionType: "reminder",
      actionData: {
        source: "r6_backoffice",
        type: "invoice_reminder",
        reminderType,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        balanceDue: invoice.balanceDue,
        daysOverdue,
      },
      estimatedCostPaise: 100, // WhatsApp cost
      estimatedValuePaise: Math.round(invoice.balanceDue * 0.30 * 100), // 30% collection rate
      autonomyTier: 1, // notify
    })
  } catch (err: any) {
    console.warn("[r6-invoice-mgr] proposeInvoiceReminder failed:", err?.message || err)
    return null
  }
}
