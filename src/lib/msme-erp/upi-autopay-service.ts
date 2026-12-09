// upi-autopay-service.ts — UPI AutoPay subscription tracking.
// MSME ERP Phase 3.

import { db } from "../db"

export async function createSubscription(tenantId: string, input: {
  customerContactId: string; customerVpa: string; amount: number; frequency: string; startDate: Date; endDate?: Date; linkedInvoiceId?: string
}) {
  const subscriptionRef = `UMRN-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const nextChargeDate = new Date(input.startDate)
  // Advance nextChargeDate by frequency.
  switch (input.frequency) {
    case "monthly": nextChargeDate.setMonth(nextChargeDate.getMonth() + 1); break
    case "weekly": nextChargeDate.setDate(nextChargeDate.getDate() + 7); break
    case "quarterly": nextChargeDate.setMonth(nextChargeDate.getMonth() + 3); break
    case "yearly": nextChargeDate.setFullYear(nextChargeDate.getFullYear() + 1); break
  }
  return db.msmeUpiAutopaySubscription.create({
    data: {
      tenantId, customerContactId: input.customerContactId, subscriptionRef,
      customerVpa: input.customerVpa, amount: input.amount, frequency: input.frequency,
      startDate: input.startDate, endDate: input.endDate || null,
      nextChargeDate: input.startDate, linkedInvoiceId: input.linkedInvoiceId || null,
      status: "active",
    },
  })
}

export async function getSubscriptions(tenantId: string, filter: { status?: string; customerContactId?: string } = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.customerContactId) where.customerContactId = filter.customerContactId
  return db.msmeUpiAutopaySubscription.findMany({ where, orderBy: { createdAt: "desc" }, include: { payments: { take: 5, orderBy: { chargeDate: "desc" } } } })
}

export async function pauseSubscription(tenantId: string, subscriptionId: string, untilDate?: Date) {
  return db.msmeUpiAutopaySubscription.update({ where: { id: subscriptionId }, data: { status: "paused", pauseUntil: untilDate || null } })
}

export async function resumeSubscription(tenantId: string, subscriptionId: string) {
  return db.msmeUpiAutopaySubscription.update({ where: { id: subscriptionId }, data: { status: "active", pauseUntil: null } })
}

export async function cancelSubscription(tenantId: string, subscriptionId: string, reason?: string) {
  return db.msmeUpiAutopaySubscription.update({ where: { id: subscriptionId }, data: { status: "cancelled", cancelReason: reason || null } })
}

export async function chargeSubscriptions(tenantId?: string) {
  const now = new Date()
  const where: any = { status: "active", nextChargeDate: { lte: now } }
  if (tenantId) where.tenantId = tenantId

  const subs = await db.msmeUpiAutopaySubscription.findMany({ where })
  let successCount = 0

  for (const sub of subs) {
    // Mock charge (80% success).
    const isSuccess = Math.random() > 0.2
    const payment = await db.msmeUpiAutopayPayment.create({
      data: {
        tenantId: sub.tenantId, subscriptionId: sub.id, chargeDate: now,
        amount: sub.amount, status: isSuccess ? "success" : "failed",
        upiRefNumber: isSuccess ? `UTR-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}` : null,
        failureReason: isSuccess ? null : "Insufficient balance",
        linkedInvoiceId: sub.linkedInvoiceId,
      },
    })
    if (isSuccess) successCount++

    // Advance nextChargeDate.
    const next = new Date(sub.nextChargeDate)
    switch (sub.frequency) {
      case "monthly": next.setMonth(next.getMonth() + 1); break
      case "weekly": next.setDate(next.getDate() + 7); break
      case "quarterly": next.setMonth(next.getMonth() + 3); break
      case "yearly": next.setFullYear(next.getFullYear() + 1); break
      default: next.setDate(next.getDate() + 30)
    }
    await db.msmeUpiAutopaySubscription.update({ where: { id: sub.id }, data: { nextChargeDate: next } })
  }
  return { charged: subs.length, success: successCount }
}

export async function getUpcomingCharges(tenantId: string, days = 7) {
  const now = new Date()
  const future = new Date(now.getTime() + days * 86400000)
  return db.msmeUpiAutopaySubscription.findMany({ where: { tenantId, status: "active", nextChargeDate: { gte: now, lte: future } }, orderBy: { nextChargeDate: "asc" } })
}
