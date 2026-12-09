// ─────────────────────────────────────────────────────────────────────────────
// Khata Phase 2 — Monthly Billing Service
// ─────────────────────────────────────────────────────────────────────────────
// Generates monthly KhataBill rows for customers with outstanding khaataBalance,
// sends the WhatsApp bill with a UPI payment link, and exposes a paginated
// list + detail API for the dashboard's "Bills" sub-tab.
//
// Billing cycle (per PRD §3.3):
//   1st of every month at 9 AM IST:
//     For each customer with khaataBalance > 0:
//       → Generate a KhataBill (monthly summary):
//         - Billing period: 1st to last day of PREVIOUS month
//         - Opening balance: khaataBalance at start of the billing period
//           (computed from the ledger: balanceAfter of the last entry BEFORE
//           the billing period, or 0 if no prior entries)
//         - Total purchases: sum of type="sale" entries in the period
//         - Total payments: sum of type="payment" + "due_adjustment" entries
//           (negative amounts) in the period
//         - Closing balance: khaataBalance at end of the billing period
//           (computed from the ledger: balanceAfter of the last entry IN the
//           period, or the opening balance if no entries in the period)
//         - Credit limit: Customer.creditLimit at bill-generation time
//         - Available credit: creditLimit - closingBalance
//       → Send WhatsApp bill with UPI link for the closing balance
//       → Create KhataBill row (stored for audit + dashboard)
//
// Companion files:
//   - schema.prisma → KhataBill model, AiReminderLog.khataBillId + customerId
//     fields (Phase 2), Tenant.khaataAutoSuspend (Phase 2)
//   - khata-reminder-service.ts → 7d/15d/30d reminders (Phase 2)
//   - cron/khata-monthly-billing route → calls sendMonthlyKhataBills for all
//     tenants with khaataEnabled=true on the 1st of every month
//   - dashboard KiranaKhataBillsView → lists + details bills (Phase 2)
//
// Critical Do Not (from PRD §8 + Phase 2 prompt):
//   1. Do NOT send bills more than once per month per customer. Check if a
//      KhataBill already exists for the (tenantId, customerId, billingPeriod).
//   2. Do NOT send bills to customers with khaataBalance = 0 (they have
//      nothing to pay).
//   4. Do NOT include other customers' balances in the WhatsApp bill.
//   5. Do NOT forget the UPI link — every bill must include a payment link.

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { generateUPILink, formatINR } from "@/lib/kirana-upi"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface GenerateMonthlyBillInput {
  tenantId: string
  customerId: string
  billingPeriod: string // "YYYY-MM"
}

export interface KhataBillRow {
  id: string
  tenantId: string
  customerId: string
  customerPhone: string
  customerName: string
  billNumber: string
  billingPeriod: string
  openingBalance: number
  totalPurchases: number
  totalPayments: number
  closingBalance: number
  creditLimit: number
  availableCredit: number
  status: string
  sentAt: Date
  paidAt: Date | null
  createdAt: Date
}

export interface BillDetail extends KhataBillRow {
  // The ledger entries for the billing period (itemized purchases + payments).
  // Used by the dashboard's bill-detail drawer.
  ledger: Array<{
    id: string
    type: string
    amount: number
    balanceBefore: number
    balanceAfter: number
    paymentMethod: string | null
    referenceType: string | null
    referenceId: string | null
    description: string | null
    createdAt: Date
  }>
}

export interface ListBillsFilters {
  billingPeriod?: string
  status?: string
  customerId?: string
  limit?: number
  offset?: number
}

export interface ListBillsResult {
  bills: KhataBillRow[]
  total: number
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Returns the first + last day of the billing period (YYYY-MM). The billing
 * period is the FULL month (1st to last day). Throws if the format is invalid.
 */
function getBillingPeriodRange(billingPeriod: string): { start: Date; end: Date } {
  const match = billingPeriod.match(/^(\d{4})-(\d{2})$/)
  if (!match) {
    throw new Error(`Invalid billingPeriod format: "${billingPeriod}" — expected "YYYY-MM"`)
  }
  const year = parseInt(match[1], 10)
  const month = parseInt(match[2], 10) // 1-12
  if (month < 1 || month > 12) {
    throw new Error(`Invalid billingPeriod month: "${billingPeriod}" — month must be 01-12`)
  }
  // Start: 1st of the month, 00:00:00.000 local time
  const start = new Date(year, month - 1, 1, 0, 0, 0, 0)
  // End: 1st of the NEXT month, 00:00:00.000 local time (exclusive — used for
  // `createdAt < end` queries so we capture all entries on the last day).
  const end = new Date(year, month, 1, 0, 0, 0, 0)
  return { start, end }
}

/**
 * Format a billing period "YYYY-MM" as a human-readable "Month Year" string
 * for the WhatsApp bill message. e.g. "2026-10" → "October 2026".
 */
function formatBillingPeriodHuman(billingPeriod: string): string {
  const { start } = getBillingPeriodRange(billingPeriod)
  return start.toLocaleDateString("en-IN", { month: "long", year: "numeric" })
}

/**
 * Looks up the tenant's UPI VPA + name for the payment link. Checks
 * StoreDirectory first (the canonical kirana UPI config), then the chatbot
 * config (some tenants configure UPI on the chatbot), then TenantPaymentConfig
 * (the ASSET marketplace payment config — may have a UPI VPA in a future
 * field). Returns null if no VPA is configured (the bill is still sent, but
 * the UPI link is omitted with a "Please visit the store to pay" note).
 */
async function getTenantUpiVpa(tenantId: string): Promise<{ vpa: string; name: string } | null> {
  // 1. StoreDirectory (kirana vertical's UPI config)
  const storeDirectory = await db.storeDirectory.findUnique({
    where: { tenantId },
    select: { upiVpa: true, upiName: true, name: true },
  })
  if (storeDirectory?.upiVpa) {
    return {
      vpa: storeDirectory.upiVpa,
      name: storeDirectory.upiName || storeDirectory.name,
    }
  }
  // 2. Chatbot config (some tenants configure UPI on the chatbot row)
  const chatbot = await db.chatbot.findFirst({
    where: { tenantId, isActive: true },
    select: { upiVpa: true, name: true } as any,
  }).catch(() => null)
  if (chatbot && (chatbot as any).upiVpa) {
    return {
      vpa: (chatbot as any).upiVpa,
      name: (chatbot as any).name || "Shop",
    }
  }
  // 3. TenantPaymentConfig (the ASSET marketplace payment config — may have
  // a UPI VPA field added in a future phase)
  const paymentConfig = await (db as any).tenantPaymentConfig?.findFirst({
    where: { tenantId },
    select: { upiVpa: true, settlementBankAccount: true },
  }).catch(() => null)
  if (paymentConfig?.upiVpa) {
    return { vpa: paymentConfig.upiVpa, name: "Shop" }
  }
  return null
}

/**
 * Generates a unique bill number for the (tenantId, billingPeriod). Format:
 * "KHATA-YYYY-MM-NNNN" where NNNN is a per-tenant-per-month sequence. The
 * unique constraint on (tenantId, billNumber) enforces uniqueness.
 */
async function generateBillNumber(tenantId: string, billingPeriod: string): Promise<string> {
  // Count existing bills for this tenant + billing period — the next number
  // is count + 1. (Race-condition-safe because the unique constraint will
  // reject duplicates + the caller can retry.)
  const existingCount = await db.khataBill.count({
    where: { tenantId, billingPeriod },
  })
  const sequence = String(existingCount + 1).padStart(4, "0")
  return `KHATA-${billingPeriod}-${sequence}`
}

// ─── 1. generateMonthlyBill ──────────────────────────────────────────────────

/**
 * Generates a KhataBill for the given (tenantId, customerId, billingPeriod).
 *
 * The bill summarizes the customer's khata activity for the billing period
 * (1st to last day of the month):
 *   - Opening balance: balanceAfter of the last ledger entry BEFORE the
 *     billing period (or 0 if no prior entries).
 *   - Total purchases: sum of type="sale" entries' amounts (positive).
 *   - Total payments: sum of |amount| for type="payment" + "due_adjustment"
 *     entries (negative amounts → we take the absolute value).
 *   - Closing balance: balanceAfter of the last ledger entry IN the billing
 *     period (or the opening balance if no entries in the period).
 *   - Credit limit + available credit: from the Customer row at
 *     bill-generation time.
 *
 * Idempotency: if a KhataBill already exists for the (tenantId, customerId,
 * billingPeriod), returns the existing bill instead of creating a duplicate
 * (Critical Do Not #1 — don't send bills more than once per month per
 * customer).
 *
 * Does NOT send the WhatsApp bill — that's done by sendMonthlyKhataBills
 * (which calls this function then sends the WhatsApp message). This
 * separation lets the dashboard's "Send Bill Now" button regenerate a bill
 * without re-sending the WhatsApp.
 */
export async function generateMonthlyBill(input: GenerateMonthlyBillInput): Promise<KhataBillRow> {
  const { start, end } = getBillingPeriodRange(input.billingPeriod)

  // Load the customer (must exist + belong to this tenant).
  const customer = await db.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: {
      id: true,
      name: true,
      phone: true,
      khaataBalance: true,
      creditLimit: true,
      khaataStatus: true,
    },
  })
  if (!customer) {
    throw new Error(`Customer ${input.customerId} not found for tenant ${input.tenantId}`)
  }

  // Idempotency check — if a bill already exists for this period, return it.
  const existingBill = await db.khataBill.findFirst({
    where: { tenantId: input.tenantId, customerId: input.customerId, billingPeriod: input.billingPeriod },
  })
  if (existingBill) {
    return existingBill as KhataBillRow
  }

  // Compute the opening balance: balanceAfter of the last ledger entry
  // BEFORE the billing period started. If there are no prior entries, the
  // opening balance is 0.
  const lastEntryBeforePeriod = await db.customerLedgerEntry.findFirst({
    where: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      createdAt: { lt: start },
    },
    orderBy: { createdAt: "desc" },
    select: { balanceAfter: true },
  })
  const openingBalance = lastEntryBeforePeriod?.balanceAfter ?? 0

  // Load all ledger entries in the billing period.
  const entries = await db.customerLedgerEntry.findMany({
    where: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      createdAt: { gte: start, lt: end },
    },
    orderBy: { createdAt: "asc" },
    select: {
      type: true,
      amount: true,
      balanceAfter: true,
    },
  })

  // Compute total purchases + total payments.
  // - Purchases: sum of type="sale" entries (positive amounts).
  // - Payments: sum of |amount| for type="payment" + "due_adjustment" entries
  //   (these have negative amounts — we take the absolute value).
  let totalPurchases = 0
  let totalPayments = 0
  for (const entry of entries) {
    if (entry.type === "sale") {
      totalPurchases += entry.amount
    } else if (entry.type === "payment" || entry.type === "due_adjustment") {
      totalPayments += Math.abs(entry.amount)
    }
    // Other entry types (return, credit, change_not_returned, due) are NOT
    // included in the bill summary — they're rare + would confuse the
    // customer. The closing balance (computed below) still reflects them.
  }

  // Compute the closing balance: balanceAfter of the last entry IN the
  // period, or the opening balance if no entries in the period.
  const closingBalance = entries.length > 0
    ? entries[entries.length - 1].balanceAfter
    : openingBalance

  // Generate the bill number + create the KhataBill row.
  const billNumber = await generateBillNumber(input.tenantId, input.billingPeriod)
  const bill = await db.khataBill.create({
    data: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      customerPhone: customer.phone || "",
      customerName: customer.name || "",
      billNumber,
      billingPeriod: input.billingPeriod,
      openingBalance,
      totalPurchases,
      totalPayments,
      closingBalance,
      creditLimit: customer.creditLimit,
      availableCredit: Math.max(0, customer.creditLimit - closingBalance),
      status: "sent", // will be flipped to "paid"/"partial"/"overdue" by the reminder cron
      sentAt: new Date(),
    },
  })

  return bill as KhataBillRow
}

// ─── 2. sendMonthlyKhataBills ─────────────────────────────────────────────────

/**
 * Generates + sends the monthly khata bill to every customer with
 * khaataBalance > 0 for the given tenant. Called by the monthly billing cron
 * on the 1st of every month at 9 AM IST.
 *
 * The billingPeriod defaults to the PREVIOUS month (the bill summarizes the
 * month that just ended). e.g. if today is 2026-10-01, the billingPeriod is
 * "2026-09".
 *
 * For each customer with khaataBalance > 0:
 *   1. Calls generateMonthlyBill (idempotent — skips if a bill already exists).
 *   2. Sends the WhatsApp bill with a UPI payment link.
 *   3. Writes an AiReminderLog row (type="khata_bill") for audit.
 *
 * Returns a summary: { billsGenerated, billsSkipped (already existed),
 *   whatsappSent, whatsappFailed }.
 */
export async function sendMonthlyKhataBills(input: {
  tenantId: string
  billingPeriod?: string // defaults to the previous month
}): Promise<{
  billsGenerated: number
  billsSkipped: number
  whatsappSent: number
  whatsappFailed: number
}> {
  // Default billingPeriod: previous month.
  let billingPeriod = input.billingPeriod
  if (!billingPeriod) {
    const now = new Date()
    // If today is the 1st of the month, the previous month is the one we want.
    // If today is any other day, we still use the previous month (the cron
    // runs on the 1st, but this function can be called manually at any time).
    const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    billingPeriod = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, "0")}`
  }

  // Load the tenant's name + UPI config for the WhatsApp bill message.
  const tenant = await db.tenant.findUnique({
    where: { id: input.tenantId },
    select: { name: true, businessType: true, khaataEnabled: true },
  })
  if (!tenant) {
    throw new Error(`Tenant ${input.tenantId} not found`)
  }
  if (tenant.businessType !== "retail") {
    // Skip — khata is retail-only.
    return { billsGenerated: 0, billsSkipped: 0, whatsappSent: 0, whatsappFailed: 0 }
  }
  if (!tenant.khaataEnabled) {
    // Skip — khata is not enabled for this tenant.
    return { billsGenerated: 0, billsSkipped: 0, whatsappSent: 0, whatsappFailed: 0 }
  }

  // Find all customers with khaataBalance > 0 (Critical Do Not #2 — don't
  // bill customers with a zero balance).
  const customersWithBalance = await db.customer.findMany({
    where: {
      tenantId: input.tenantId,
      khaataBalance: { gt: 0 },
    },
    select: { id: true },
  })

  const upiConfig = await getTenantUpiVpa(input.tenantId)
  const periodHuman = formatBillingPeriodHuman(billingPeriod)

  let billsGenerated = 0
  let billsSkipped = 0
  let whatsappSent = 0
  let whatsappFailed = 0

  for (const customer of customersWithBalance) {
    try {
      // Check if a bill already exists for this period (idempotency —
      // Critical Do Not #1). generateMonthlyBill also checks internally,
      // but we check here first so we can count "skipped" vs "generated"
      // separately for the cron summary.
      const existing = await db.khataBill.findFirst({
        where: {
          tenantId: input.tenantId,
          customerId: customer.id,
          billingPeriod,
        },
        select: { id: true },
      })
      const isExisting = !!existing

      // Generate (or fetch the existing) bill.
      const bill = await generateMonthlyBill({
        tenantId: input.tenantId,
        customerId: customer.id,
        billingPeriod,
      })

      if (isExisting) {
        billsSkipped++
      } else {
        billsGenerated++
      }

      // ─── Phase 3 gap-fix (H4): WhatsApp send idempotency ──────────────────
      // Critical Do Not #6 — "Do NOT send bills more than once per month per
      // customer." The bill row is idempotent (generateMonthlyBill returns
      // the existing bill if one exists). But the WhatsApp send must ALSO
      // be idempotent — re-running the cron should NOT re-send the WhatsApp
      // message to every customer. We skip the send + the AiReminderLog
      // write for already-existing bills (the original send + log happened
      // when the bill was first generated).
      //
      // (The owner can manually re-send a bill via the dashboard's "Send
      // Bill Now" button — that's a separate code path that bypasses this
      // idempotency check.)
      if (isExisting) {
        // Bill already exists — skip the WhatsApp send (no duplicate).
        // (billsSkipped was already incremented above.)
        continue
      }

      // Build the WhatsApp bill message.
      const upiLink = upiConfig
        ? generateUPILink({
            vpa: upiConfig.vpa,
            name: upiConfig.name,
            amount: bill.closingBalance,
            description: `Khata bill ${bill.billingPeriod}`,
            transactionId: bill.billNumber.replace(/[^a-zA-Z0-9]/g, "").slice(0, 35),
          })
        : null

      const message =
        `📊 Your ${tenant.name} khata bill for ${periodHuman}:\n\n` +
        `Opening balance: ${formatINR(bill.openingBalance)}\n` +
        `Purchases this month: ${formatINR(bill.totalPurchases)}\n` +
        `Payments this month: ${formatINR(bill.totalPayments)}\n` +
        `─────────────────────\n` +
        `Current outstanding: ${formatINR(bill.closingBalance)}\n` +
        `Credit limit: ${formatINR(bill.creditLimit)}\n` +
        `Available credit: ${formatINR(bill.availableCredit)}\n\n` +
        (upiLink
          ? `Pay now: ${upiLink}\n` +
            `Or pay partial: Reply with the amount (e.g. '5000')\n\n`
          : `Please visit the store to settle your balance.\n\n`) +
        `Thank you for shopping with us! 🙏`

      const waResult = await sendMessage(bill.customerPhone, message)
      if (waResult.success) {
        whatsappSent++
      } else {
        whatsappFailed++
      }

      // Write the AiReminderLog row for audit (type="khata_bill").
      await db.aiReminderLog.create({
        data: {
          tenantId: input.tenantId,
          customerPhone: bill.customerPhone,
          reminderType: "khata_bill",
          status: waResult.success ? "sent" : "failed",
          messageId: waResult.messageId || null,
          khataBillId: bill.id,
          customerId: customer.id,
        },
      }).catch((e: any) => {
        // The reminder log is best-effort — don't fail the bill send if the
        // log write fails (e.g. FK constraint).
        console.error(`[khata-billing] AiReminderLog write failed for bill ${bill.id}:`, e?.message || e)
      })
    } catch (err: any) {
      console.error(`[khata-billing] Failed to generate/send bill for customer ${customer.id}:`, err?.message || err)
      whatsappFailed++
    }
  }

  return { billsGenerated, billsSkipped, whatsappSent, whatsappFailed }
}

// ─── 3. getBillDetail ─────────────────────────────────────────────────────────

/**
 * Returns the KhataBill + the CustomerLedgerEntry rows for the billing period
 * (itemized purchases + payments). Used by the dashboard's bill-detail drawer.
 *
 * Throws if the bill doesn't exist or doesn't belong to this tenant.
 */
export async function getBillDetail(input: {
  tenantId: string
  billId: string
}): Promise<BillDetail> {
  const bill = await db.khataBill.findFirst({
    where: { id: input.billId, tenantId: input.tenantId },
  })
  if (!bill) {
    throw new Error(`Bill ${input.billId} not found for tenant ${input.tenantId}`)
  }

  const { start, end } = getBillingPeriodRange(bill.billingPeriod)
  const ledger = await db.customerLedgerEntry.findMany({
    where: {
      tenantId: input.tenantId,
      customerId: bill.customerId,
      createdAt: { gte: start, lt: end },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      type: true,
      amount: true,
      balanceBefore: true,
      balanceAfter: true,
      paymentMethod: true,
      referenceType: true,
      referenceId: true,
      description: true,
      createdAt: true,
    },
  })

  return { ...(bill as KhataBillRow), ledger }
}

// ─── 4. listBills ──────────────────────────────────────────────────────────────

/**
 * Returns a paginated list of KhataBill rows for the dashboard. Filters by
 * billingPeriod, status, customerId. Sorted by billingPeriod DESC (most
 * recent first) + billNumber ASC.
 */
export async function listBills(input: {
  tenantId: string
  filters?: ListBillsFilters
}): Promise<ListBillsResult> {
  const where: any = { tenantId: input.tenantId }
  if (input.filters?.billingPeriod) where.billingPeriod = input.filters.billingPeriod
  if (input.filters?.status) where.status = input.filters.status
  if (input.filters?.customerId) where.customerId = input.filters.customerId

  const limit = Math.min(200, Math.max(1, input.filters?.limit ?? 50))
  const offset = Math.max(0, input.filters?.offset ?? 0)

  const [bills, total] = await Promise.all([
    db.khataBill.findMany({
      where,
      orderBy: [{ billingPeriod: "desc" }, { billNumber: "asc" }],
      take: limit,
      skip: offset,
    }),
    db.khataBill.count({ where }),
  ])

  return {
    bills: bills as KhataBillRow[],
    total,
  }
}
