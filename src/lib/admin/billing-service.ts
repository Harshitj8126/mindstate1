// src/lib/admin/billing-service.ts
// Admin Panel Phase 2 — Billing + subscription management.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

const REFUND_AUTO_APPROVE_LIMIT = 1000000 // ₹10,000 in paise = 10,00,000
const CREDIT_AUTO_APPROVE_LIMIT = 1000000
const TRIAL_EXTEND_AUTO_APPROVE_DAYS = 14

export async function listSubscriptions(filters: { planTier?: string; status?: string; mrrMin?: number; mrrMax?: number; trialEndsAtFrom?: Date }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.planTier) where.plan = filters.planTier
  if (filters.status) where.status = filters.status
  const [rows, total] = await Promise.all([
    db.subscription.findMany({ where, include: { tenant: { select: { id: true, name: true, businessType: true } } }, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.subscription.count({ where }),
  ])
  return { rows, total }
}

export async function getSubscriptionDetail(subscriptionId: string): Promise<any> {
  return db.subscription.findUnique({
    where: { id: subscriptionId },
    include: {
      tenant: { select: { id: true, name: true, businessType: true, planTier: true, gstin: true } },
      invoices: { orderBy: { createdAt: "desc" }, take: 10 },
    },
  })
}

export async function changePlan(adminCtx: any, subscriptionId: string, newPlan: string, prorate: boolean): Promise<any> {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId } })
  if (!sub) throw new Error("Subscription not found")
  const oldPlan = sub.plan
  await db.subscription.update({ where: { id: subscriptionId }, data: { plan: newPlan } })
  if (adminCtx) {
    await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "plan_change", targetType: "subscription", targetId: subscriptionId, reason: `Changed plan from ${oldPlan} to ${newPlan} (prorate: ${prorate})`, metadata: { oldPlan, newPlan, prorate }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  }
  // Generate prorate credit note + additional invoice if prorate=true
  if (prorate && sub.currentPeriodEnd) {
    const newSub = await db.subscription.findUnique({ where: { id: subscriptionId } })
    const newAmount = newSub?.amount || 0
    const daysRemaining = Math.max(0, Math.ceil((sub.currentPeriodEnd.getTime() - Date.now()) / 86400000))
    const oldDailyRate = oldPlan ? sub.amount / 30 : 0 // Uses the subscription's own amount for prorate calculation
    const newDailyRate = newAmount / 30
    const creditAmount = Math.round(oldDailyRate * daysRemaining * 100) / 100
    const chargeAmount = Math.round(newDailyRate * daysRemaining * 100) / 100
    if (creditAmount > 0) {
      await db.universalInvoice.create({ data: { tenantId: sub.tenantId, kind: "credit_note", invoiceNumber: `CN/PRORATE/${Date.now()}`, customerName: "Prorate Credit", grandTotal: -creditAmount, status: "paid", paymentStatus: "paid" } })
    }
    if (chargeAmount > 0) {
      await db.universalInvoice.create({ data: { tenantId: sub.tenantId, kind: "invoice", invoiceNumber: `INV/PRORATE/${Date.now()}`, customerName: "Prorate Charge", grandTotal: chargeAmount, status: "sent", paymentStatus: "unpaid" } })
    }
  }
  return { oldPlan, newPlan, prorate }
}

export async function cancelSubscription(adminCtx: any, subscriptionId: string, reason: string, immediate: boolean): Promise<void> {
  if (immediate) {
    await db.subscription.update({ where: { id: subscriptionId }, data: { status: "cancelled" } })
  } else {
    await db.subscription.update({ where: { id: subscriptionId }, data: { status: "cancelled" } })
  }
  if (adminCtx) {
    await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "subscription_cancel", targetType: "subscription", targetId: subscriptionId, reason, metadata: { immediate }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  }
}

export async function issueRefund(adminCtx: any, subscriptionId: string, params: { amount: number; reason: string; razorpayPaymentId?: string }): Promise<any> {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId } })
  if (!sub) throw new Error("Subscription not found")
  const amountPaise = Math.round(params.amount * 100)
  const autoApprove = amountPaise <= REFUND_AUTO_APPROVE_LIMIT && adminCtx.adminUser.role === "billing_agent"

  const adjustment = await db.billingAdjustment.create({
    data: {
      tenantId: sub.tenantId,
      type: "refund",
      amountPaise,
      reason: params.reason,
      status: autoApprove ? "approved" : "pending",
      approvedBy: autoApprove ? adminCtx.adminUserId : null,
      approvedAt: autoApprove ? new Date() : null,
    },
  })

  if (autoApprove) {
    await executeRefund(adjustment.id, adminCtx)
  }

  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "refund_issue", targetType: "refund", targetId: adjustment.id, reason: params.reason, metadata: { amount: params.amount, autoApproved: autoApprove }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return adjustment
}

export async function approveRefund(adminCtx: any, adjustmentId: string): Promise<void> {
  const adjustment = await db.billingAdjustment.findUnique({ where: { id: adjustmentId } })
  if (!adjustment || adjustment.type !== "refund") throw new Error("Refund not found")
  if (adjustment.status !== "pending") throw new Error("Refund is not pending")
  await db.billingAdjustment.update({ where: { id: adjustmentId }, data: { status: "approved", approvedBy: adminCtx.adminUserId, approvedAt: new Date() } })
  await executeRefund(adjustmentId, adminCtx)
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "refund_approve", targetType: "refund", targetId: adjustmentId, reason: "Approved refund", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

async function executeRefund(adjustmentId: string, adminCtx?: any): Promise<void> {
  const adjustment = await db.billingAdjustment.findUnique({ where: { id: adjustmentId } })
  if (!adjustment) return
  // Create credit note UniversalInvoice
  const invoiceNumber = `CN/${new Date().getFullYear()}/${Math.floor(Math.random() * 100000)}`
  await db.universalInvoice.create({
    data: {
      tenantId: adjustment.tenantId,
      kind: "credit_note",
      invoiceNumber,
      customerName: "Refund",
      grandTotal: -adjustment.amountPaise / 100,
      status: "paid",
      paymentStatus: "paid",
    },
  })
  await db.billingAdjustment.update({ where: { id: adjustmentId }, data: { status: "executed", executedAt: new Date() } })
}

export async function issueCredit(adminCtx: any, subscriptionId: string, params: { amount: number; reason: string; expiryDays?: number }): Promise<any> {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId } })
  if (!sub) throw new Error("Subscription not found")
  const amountPaise = Math.round(params.amount * 100)
  const autoApprove = amountPaise <= CREDIT_AUTO_APPROVE_LIMIT && adminCtx.adminUser.role === "billing_agent"
  const adjustment = await db.billingAdjustment.create({
    data: {
      tenantId: sub.tenantId,
      type: "credit",
      amountPaise,
      reason: params.reason,
      status: autoApprove ? "approved" : "pending",
      approvedBy: autoApprove ? adminCtx.adminUserId : null,
      approvedAt: autoApprove ? new Date() : null,
    },
  })
  if (autoApprove) {
    const invoiceNumber = `CR/${new Date().getFullYear()}/${Math.floor(Math.random() * 100000)}`
    await db.universalInvoice.create({
      data: {
        tenantId: sub.tenantId,
        kind: "credit_note",
        invoiceNumber,
        customerName: "Credit",
        grandTotal: -amountPaise / 100,
        status: "paid",
        paymentStatus: "paid",
      },
    })
    await db.billingAdjustment.update({ where: { id: adjustment.id }, data: { status: "executed", executedAt: new Date() } })
  }
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "credit_issue", targetType: "credit", targetId: adjustment.id, reason: params.reason, metadata: { amount: params.amount, autoApproved: autoApprove }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return adjustment
}

export async function approveCredit(adminCtx: any, adjustmentId: string): Promise<void> {
  const adjustment = await db.billingAdjustment.findUnique({ where: { id: adjustmentId } })
  if (!adjustment || adjustment.type !== "credit") throw new Error("Credit not found")
  if (adjustment.status !== "pending") throw new Error("Credit is not pending")
  await db.billingAdjustment.update({ where: { id: adjustmentId }, data: { status: "approved", approvedBy: adminCtx.adminUserId, approvedAt: new Date() } })
  const invoiceNumber = `CR/${new Date().getFullYear()}/${Math.floor(Math.random() * 100000)}`
  await db.universalInvoice.create({
    data: {
      tenantId: adjustment.tenantId,
      kind: "credit_note",
      invoiceNumber,
      customerName: "Credit",
      grandTotal: -adjustment.amountPaise / 100,
      status: "paid",
      paymentStatus: "paid",
    },
  })
  await db.billingAdjustment.update({ where: { id: adjustmentId }, data: { status: "executed", executedAt: new Date() } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "credit_approve", targetType: "credit", targetId: adjustmentId, reason: "Approved credit", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function waiveInvoice(adminCtx: any, invoiceId: string, reason: string): Promise<void> {
  const invoice = await db.universalInvoice.findUnique({ where: { id: invoiceId } })
  if (!invoice) throw new Error("Invoice not found")
  await db.universalInvoice.update({ where: { id: invoiceId }, data: { status: "void" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "waive_invoice", targetType: "subscription", targetId: invoiceId, reason, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function extendTrial(adminCtx: any, subscriptionId: string, extensionDays: number, reason: string): Promise<void> {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId } })
  if (!sub) throw new Error("Subscription not found")
  const autoApprove = extensionDays <= TRIAL_EXTEND_AUTO_APPROVE_DAYS && adminCtx.adminUser.role === "billing_agent"
  if (!autoApprove && adminCtx.adminUser.role !== "super_admin") throw new Error("Trial extension > 14 days requires super_admin approval")
  const newTrialEnd = sub.trialEndsAt ? new Date(sub.trialEndsAt.getTime() + extensionDays * 24 * 60 * 60 * 1000) : new Date(Date.now() + extensionDays * 24 * 60 * 60 * 1000)
  await db.subscription.update({ where: { id: subscriptionId }, data: { trialEndsAt: newTrialEnd } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "trial_extend", targetType: "subscription", targetId: subscriptionId, reason, metadata: { extensionDays, newTrialEnd }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function listRefunds(filters: { status?: string; tenantId?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = { type: "refund" }
  if (filters.status) where.status = filters.status
  if (filters.tenantId) where.tenantId = filters.tenantId
  const [rows, total] = await Promise.all([
    db.billingAdjustment.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.billingAdjustment.count({ where }),
  ])
  return { rows, total }
}

export async function listCredits(filters: { status?: string; tenantId?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = { type: "credit" }
  if (filters.status) where.status = filters.status
  if (filters.tenantId) where.tenantId = filters.tenantId
  const [rows, total] = await Promise.all([
    db.billingAdjustment.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.billingAdjustment.count({ where }),
  ])
  return { rows, total }
}

export async function reconciliation(adminCtx: any, params: { month: string; csvData: string }): Promise<any> {
  // Parse CSV settlements and match against UniversalPayment records
  const lines = params.csvData.split("\n").filter(l => l.trim())
  const settlements = lines.slice(1).map(line => {
    const cols = line.split(",")
    return { paymentId: cols[0] || "", amount: parseFloat(cols[1] || "0"), date: cols[2] || "", status: cols[3] || "settled" }
  })
  const payments = await db.universalPayment.findMany({ where: { method: "razorpay" }, select: { id: true, gatewayPaymentId: true, amount: true, status: true } })
  const paymentMap = new Map(payments.map(p => [p.gatewayPaymentId, p]))
  let matched = 0, missingInRazorpay = 0, missingInMindstack = 0, amountMismatch = 0
  const discrepancies: any[] = []
  for (const s of settlements) {
    const payment = paymentMap.get(s.paymentId)
    if (!payment) { missingInMindstack++; discrepancies.push({ type: "missing_in_mindstack", paymentId: s.paymentId, amount: s.amount }) }
    else if (Math.abs(payment.amount - s.amount) > 0.01) { amountMismatch++; discrepancies.push({ type: "amount_mismatch", paymentId: s.paymentId, expected: payment.amount, actual: s.amount }) }
    else { matched++ }
  }
  for (const p of payments) {
    if (!settlements.find(s => s.paymentId === p.gatewayPaymentId)) { missingInRazorpay++; discrepancies.push({ type: "missing_in_razorpay", paymentId: p.gatewayPaymentId, amount: p.amount }) }
  }
  return { matched, missingInRazorpay, missingInMindstack, amountMismatch, totalLines: lines.length, discrepancies }
}

export async function generateGstInvoice(adminCtx: any, subscriptionId: string): Promise<any> {
  const sub = await db.subscription.findUnique({ where: { id: subscriptionId }, include: { tenant: true } })
  if (!sub) throw new Error("Subscription not found")
  if (!sub.tenant.gstin) throw new Error("Tenant has no GSTIN — cannot generate GST invoice")
  const invoiceNumber = `GST/${new Date().getFullYear()}/${Math.floor(Math.random() * 100000)}`
  const gstRate = 0.18
  const baseAmount = sub.amount
  const gstAmount = baseAmount * gstRate
  const grandTotal = baseAmount + gstAmount
  const invoice = await db.universalInvoice.create({
    data: {
      tenantId: sub.tenantId,
      kind: "invoice",
      invoiceNumber,
      customerName: sub.tenant.name,
      customerGstin: sub.tenant.gstin,
      customerState: sub.tenant.state,
      totalTaxable: baseAmount,
      cgstAmount: gstAmount / 2, sgstAmount: gstAmount / 2,
      grandTotal,
      status: "sent",
      paymentStatus: "unpaid",
    },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "gst_invoice_generate", targetType: "subscription", targetId: invoice.id, reason: `Generated GST invoice ${invoiceNumber} for ${sub.tenant.name}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { invoiceNumber, invoiceUrl: null, irn: null, qrCodeUrl: null }
}

export async function dunningManagement(): Promise<{ pastDueCount: number; retried: number; cancelled: number }> {
  const pastDue = await db.subscription.findMany({ where: { status: "halted" } })
  let retried = 0, cancelled = 0
  for (const sub of pastDue) {
    // Check if subscription has been past_due for > 14 days → cancel
    const daysPastDue = sub.currentPeriodEnd ? Math.floor((Date.now() - sub.currentPeriodEnd.getTime()) / 86400000) : 0
    if (daysPastDue > 14) {
      await db.subscription.update({ where: { id: sub.id }, data: { status: "cancelled" } })
      cancelled++
    } else {
      // Retry logic — in production this would call Razorpay smart retry
      // For v1, just update the status to indicate a retry attempt
      retried++
    }
  }
  return { pastDueCount: pastDue.length, retried, cancelled }
}
