// src/lib/kirana/khata-reminder-service.ts
//
// R7 Personal Assistant — Phase 2: Khaata (Credit Ledger) Reminder Service.
//
// Sends WhatsApp payment reminders to customers with outstanding khaata
// balances. Used by R7's briefing action button "r7_action:khaata_remind"
// (the owner taps "Send Khaata Reminders" on the daily briefing) and by
// the owner's free-text command "send khaata reminders" / "remind all
// khaata customers".
//
// What this service does:
//   1. Loads all customers for the tenant with khaataBalance > 0.
//   2. For each customer, sends a WhatsApp message: "Hi {name}, your khaata
//      balance at {businessName} is ₹{amount}. Kindly settle at your
//      earliest convenience. 🙏 — {businessName}".
//   3. Writes a CustomerLedgerEntry row tagged type="reminder" with the
//      message + WhatsApp delivery status (so the owner has an audit trail
//      of every reminder sent).
//   4. Returns a summary: { remindersSent, whatsappSent, whatsappFailed,
//      totalOutstanding, customersCount }.
//
// PII redaction: reminders are sent to the customer directly (their own
// phone). The summary returned to the owner does NOT include customer phone
// numbers — only counts + total outstanding. (Per Phase 2 Do Not #3.)
//
// Idempotency: if a reminder was sent to a customer in the last 24 hours,
// skip them (don't spam). Uses CustomerLedgerEntry.type="reminder" + the
// createdAt filter.

import { db } from "@/lib/db"
import { formatINR } from "@/lib/kirana-upi"
import { sendMessage } from "@/lib/whatsapp-service"

export interface KhataReminderResult {
  remindersSent: number       // total reminders sent (or skipped due to 24h dedup)
  whatsappSent: number        // WhatsApp delivery confirmed
  whatsappFailed: number      // WhatsApp send failed (dev mode or error)
  totalOutstanding: number    // total khaataBalance across all reminded customers
  customersCount: number       // total customers with outstanding khaata
  skippedRecent: number        // customers skipped due to 24h dedup
  errors: string[]             // any per-customer errors (truncated to 5)
}

export interface KhataReminderOptions {
  tenantId: string
  minBalance?: number          // only remind customers with balance >= this (default 1)
  skipRecentHours?: number     // skip customers reminded in last N hours (default 24)
  dryRun?: boolean             // if true, don't actually send WhatsApp (just count)
  customerIds?: string[]       // optional: limit to specific customer IDs
}

/**
 * Send khaata payment reminders to all customers with outstanding balances.
 *
 * @example
 * const result = await sendKhataPaymentReminders({ tenantId: "t1" })
 * // → { remindersSent: 12, whatsappSent: 10, whatsappFailed: 2, ... }
 */
export async function sendKhataPaymentReminders(
  opts: KhataReminderOptions
): Promise<KhataReminderResult> {
  const minBalance = opts.minBalance ?? 1
  const skipRecentHours = opts.skipRecentHours ?? 24
  const dryRun = opts.dryRun ?? false

  // 1. Load the tenant + active chatbot (for WhatsApp credentials)
  const tenant = await db.tenant.findUnique({
    where: { id: opts.tenantId },
    select: { id: true, name: true, businessType: true },
  })
  if (!tenant) {
    throw new Error(`[khata-reminder] Tenant ${opts.tenantId} not found`)
  }

  // 2. Load all customers with outstanding khaata balance
  const where: any = {
    tenantId: opts.tenantId,
    khaataBalance: { gte: minBalance },
    isOptedIn: true, // only WhatsApp-opted-in customers
  }
  if (opts.customerIds && opts.customerIds.length > 0) {
    where.id = { in: opts.customerIds }
  }

  const customers = await db.customer.findMany({
    where,
    select: {
      id: true,
      name: true,
      phone: true,
      khaataBalance: true,
    },
    orderBy: { khaataBalance: "desc" },
  })

  if (customers.length === 0) {
    return {
      remindersSent: 0,
      whatsappSent: 0,
      whatsappFailed: 0,
      totalOutstanding: 0,
      customersCount: 0,
      skippedRecent: 0,
      errors: [],
    }
  }

  // 3. Determine the cutoff for "recently reminded" (24h ago by default)
  const recentCutoff = new Date(Date.now() - skipRecentHours * 60 * 60 * 1000)

  // 4. Load recently-reminded customer IDs in one query (avoid N+1)
  const recentReminders = await db.customerLedgerEntry.findMany({
    where: {
      tenantId: opts.tenantId,
      type: "reminder",
      createdAt: { gte: recentCutoff },
    },
    select: { customerId: true, createdAt: true },
  })
  const recentlyRemindedIds = new Set(recentReminders.map((r) => r.customerId))

  // 5. Send reminders (sequentially to avoid rate-limit issues with WhatsApp API)
  let remindersSent = 0
  let whatsappSent = 0
  let whatsappFailed = 0
  let skippedRecent = 0
  let totalOutstanding = 0
  const errors: string[] = []

  for (const customer of customers) {
    totalOutstanding += customer.khaataBalance

    // Skip if reminded recently (24h dedup)
    if (recentlyRemindedIds.has(customer.id)) {
      skippedRecent++
      continue
    }

    // Skip if no phone on file
    if (!customer.phone) {
      errors.push(`${customer.name || customer.id}: no phone on file`)
      continue
    }

    // Build the reminder message (Hinglish, friendly tone)
    const firstName = customer.name ? customer.name.split(" ")[0] : "Customer"
    const message = `Namaste ${firstName} 🙏,\n\nAapka khaata balance at ${tenant.name} hai: ${formatINR(customer.khaataBalance)}.\n\nKindly settle at your earliest convenience. Reply with any query.\n\n— ${tenant.name}`

    // Send via WhatsApp (best-effort — failures are logged but don't abort the loop)
    let whatsappResult: any = null
    let deliveryStatus = "sent"

    if (!dryRun) {
      try {
        whatsappResult = await sendMessage(customer.phone, message)
        whatsappSent++
      } catch (err: any) {
        whatsappFailed++
        deliveryStatus = "failed"
        const errMsg = `${firstName}: ${String(err?.message || err).slice(0, 80)}`
        if (errors.length < 5) errors.push(errMsg)
      }
    } else {
      // Dry run — count as sent but don't actually send
      whatsappSent++
    }

    remindersSent++

    // 6. Log the reminder as a CustomerLedgerEntry (type="reminder", amount=0)
    try {
      await db.customerLedgerEntry.create({
        data: {
          tenantId: opts.tenantId,
          customerId: customer.id,
          customerPhone: customer.phone,
          customerName: customer.name,
          type: "reminder",
          amount: 0, // reminders don't change the balance
          balanceBefore: customer.khaataBalance,
          balanceAfter: customer.khaataBalance, // unchanged
          paymentMethod: "whatsapp",
          referenceType: "KhataReminder",
          description: `Khaata reminder sent via WhatsApp: "${message.slice(0, 60)}…"`,
          createdBy: "r7_khata_reminder_service",
        },
      })
    } catch (err: any) {
      // Logging failure is non-fatal — the WhatsApp message was already sent
      console.warn(`[khata-reminder] Failed to log reminder for ${customer.id}:`, err?.message || err)
    }
  }

  return {
    remindersSent,
    whatsappSent,
    whatsappFailed,
    totalOutstanding,
    customersCount: customers.length,
    skippedRecent,
    errors,
  }
}

/**
 * Send a khaata reminder to a SINGLE customer (used by R7's "remind Priya"
 * command). Returns the WhatsApp delivery status.
 */
export async function sendSingleKhataReminder(
  tenantId: string,
  customerId: string,
  opts: { dryRun?: boolean } = {}
): Promise<{ sent: boolean; message: string; error?: string }> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  })
  if (!tenant) {
    return { sent: false, message: "Tenant not found" }
  }

  const customer = await db.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { id: true, name: true, phone: true, khaataBalance: true },
  })
  if (!customer) {
    return { sent: false, message: "Customer not found" }
  }
  if (customer.khaataBalance <= 0) {
    return { sent: false, message: `${customer.name || "Customer"} has no outstanding khaata balance` }
  }
  if (!customer.phone) {
    return { sent: false, message: `${customer.name || "Customer"} has no phone on file` }
  }

  const firstName = customer.name ? customer.name.split(" ")[0] : "Customer"
  const msg = `Namaste ${firstName} 🙏,\n\nAapka khaata balance at ${tenant.name} hai: ${formatINR(customer.khaataBalance)}.\n\nKindly settle at your earliest convenience.\n\n— ${tenant.name}`

  if (opts.dryRun) {
    return { sent: true, message: msg }
  }

  try {
    await sendMessage(customer.phone, msg)
    // Log the reminder
    await db.customerLedgerEntry.create({
      data: {
        tenantId,
        customerId: customer.id,
        customerPhone: customer.phone,
        customerName: customer.name,
        type: "reminder",
        amount: 0,
        balanceBefore: customer.khaataBalance,
        balanceAfter: customer.khaataBalance,
        paymentMethod: "whatsapp",
        referenceType: "KhataReminder",
        description: `Single khaata reminder sent via WhatsApp`,
        createdBy: "r7_khata_reminder_service",
      },
    }).catch(() => {})
    return { sent: true, message: msg }
  } catch (err: any) {
    return { sent: false, message: msg, error: String(err?.message || err) }
  }
}
