// smart-reminder-service.ts — 5-level escalation payment reminders.
// MSME ERP Phase 3.

import { db } from "../db"

const LEVELS = [
  { daysPast: 0, level: 1, name: "gentle", channel: "whatsapp", message: "Namaste {name}, invoice {inv} ₹{amount} is due today. Please pay via {upi}. Thank you." },
  { daysPast: 3, level: 2, name: "firm", channel: "whatsapp", message: "Dear {name}, invoice {inv} ₹{amount} is 3 days overdue. Please pay within 7 days. UPI: {upi}" },
  { daysPast: 15, level: 3, name: "final_notice", channel: "whatsapp", message: "Final notice: {inv} ₹{amount} is 15 days overdue. Pay immediately to avoid Samadhaan filing. UPI: {upi}" },
  { daysPast: 30, level: 4, name: "samadhaan_ref", channel: "whatsapp", message: "Reminder: Per MSMED Act, payment beyond 45 days attracts 3x bank rate interest. Invoice {inv} ₹{amount}. Pay now." },
  { daysPast: 60, level: 5, name: "legal_notice", channel: "whatsapp", message: "Final legal notice: Invoice {inv} ₹{amount} is {days} days overdue. Legal proceedings under MSMED Act Section 17/18 will follow if not paid in 7 days." },
]

export async function escalateReminders(tenantId?: string) {
  const now = new Date()
  let sentCount = 0

  for (const lvl of LEVELS) {
    const cutoff = new Date(now.getTime() - lvl.daysPast * 86400000)
    const where: any = {
      kind: "invoice",
      paymentStatus: { not: "paid" },
      dueAt: { lt: cutoff },
    }
    if (tenantId) where.tenantId = tenantId

    const invoices = await db.universalInvoice.findMany({ where, select: { id: true, invoiceNumber: true, customerName: true, grandTotal: true } })
    for (const inv of invoices) {
      // Check if we already sent this level for this invoice.
      const existing = await db.msmeAiReminderLog.findFirst({
        where: { tenantId: inv.tenantId || tenantId || "", invoiceId: inv.id, level: lvl.level },
      })
      if (existing) continue

      const msg = lvl.message
        .replace("{name}", inv.customerName)
        .replace("{inv}", inv.invoiceNumber)
        .replace("{amount}", String(inv.grandTotal))
        .replace("{upi}", "upi://pay")
        .replace("{days}", String(lvl.daysPast))

      await db.msmeAiReminderLog.create({
        data: {
          tenantId: tenantId || inv.tenantId || "",
          customerContactId: "unknown",
          invoiceId: inv.id,
          level: lvl.level,
          levelName: lvl.name,
          scheduledAt: now,
          sentAt: now,
          channel: lvl.channel,
          status: "sent",
          payloadJson: JSON.stringify({ message: msg }),
        },
      })
      sentCount++
    }
  }
  return sentCount
}

export async function getReminderLog(tenantId: string, filter: { level?: number; customerContactId?: string; startDate?: Date; endDate?: Date } = {}) {
  const where: any = { tenantId }
  if (filter.level) where.level = filter.level
  if (filter.customerContactId) where.customerContactId = filter.customerContactId
  if (filter.startDate || filter.endDate) {
    where.sentAt = {}
    if (filter.startDate) where.sentAt.gte = filter.startDate
    if (filter.endDate) where.sentAt.lte = filter.endDate
  }
  return db.msmeAiReminderLog.findMany({ where, orderBy: { sentAt: "desc" }, take: 50 })
}
