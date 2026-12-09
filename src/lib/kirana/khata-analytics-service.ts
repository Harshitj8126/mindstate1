// src/lib/kirana/khata-analytics-service.ts
//
// R7 Personal Assistant — Phase 2: Khaata Aging Analytics Service.
//
// Computes the aging of outstanding khaata balances: how much is 0-30 days
// old, 31-60 days, 61-90 days, and 90+ days overdue. Used by R7's insight
// handler ("what's my khaata aging?") + the dashboard's khaata analytics
// tab.
//
// The aging is computed by walking the customer's CustomerLedgerEntry rows
// backward from their current khaataBalance: each "due" or "credit" entry
// adds to the balance, each "payment" or "due_adjustment" entry reduces it.
// We bucket the remaining balance by the age of the entries that
// contributed to it (oldest-first allocation).
//
// Algorithm (per customer):
//   1. Load all CustomerLedgerEntry rows for this customer, ordered
//      createdAt DESC (most recent first).
//   2. Walk backward: track the "remaining balance" — start with the
//      customer's current khaataBalance, then for each entry, determine
//      how much of the *current* balance is attributable to that entry.
//      - For "due"/"credit"/"sale" entries (positive amount = customer owes
//        more): allocate min(entry.amount, remaining) to the entry's age
//        bucket, then subtract from remaining.
//      - For "payment"/"due_adjustment"/"return" entries (negative amount =
//        customer owes less): these reduce the older balances first (which
//        we've already passed in the DESC walk). Skip them for bucketing
//        (they don't contribute to the current balance's age).
//   3. Once remaining == 0, all the current balance has been allocated to
//      age buckets.
//
// This is the standard FIFO allocation used in accounts receivable aging.
//
// PII: the per-customer breakdown includes only the customer's name (first
// name only) + their outstanding amount — NOT their phone number. (Per
// Phase 2 Do Not #3.)

import { db } from "@/lib/db"
import { formatINR } from "@/lib/kirana-upi"

export interface KhataAgingBucket {
  bucket: string               // "0-30 days" | "31-60 days" | "61-90 days" | "90+ days"
  customerCount: number
  totalOutstanding: number
  topCustomers: Array<{
    customerId: string
    name: string                 // first name only (PII redaction)
    amount: number
    daysOverdue: number          // midpoint of the bucket range
  }>
}

export interface KhataAgingResult {
  tenantId: string
  totalOutstanding: number
  totalCustomers: number
  buckets: KhataAgingBucket[]
  computedAt: Date
}

export interface KhataAgingOptions {
  tenantId: string
  includeZero?: boolean          // include customers with 0 balance (default false)
  topNPerBucket?: number         // how many top customers to include per bucket (default 5)
}

const BUCKET_DEFS = [
  { name: "0-30 days", min: 0, max: 30, midpoint: 15 },
  { name: "31-60 days", min: 31, max: 60, midpoint: 45 },
  { name: "61-90 days", min: 61, max: 90, midpoint: 75 },
  { name: "90+ days", min: 91, max: Number.MAX_SAFE_INTEGER, midpoint: 120 },
] as const

/**
 * Compute the khaata aging for a tenant.
 *
 * @example
 * const aging = await getKhataAging({ tenantId: "t1" })
 * // → { totalOutstanding: 125000, totalCustomers: 8, buckets: [...] }
 */
export async function getKhataAging(
  opts: KhataAgingOptions
): Promise<KhataAgingResult> {
  const includeZero = opts.includeZero ?? false
  const topN = opts.topNPerBucket ?? 5

  // 1. Load all customers with khaataBalance > 0 (or 0+ if includeZero)
  const customerWhere: any = {
    tenantId: opts.tenantId,
  }
  if (includeZero) {
    customerWhere.khaataBalance = { gte: 0 }
  } else {
    customerWhere.khaataBalance = { gt: 0 }
  }

  const customers = await db.customer.findMany({
    where: customerWhere,
    select: {
      id: true,
      name: true,
      khaataBalance: true,
    },
    orderBy: { khaataBalance: "desc" },
  })

  const now = Date.now()
  const DAY_MS = 24 * 60 * 60 * 1000

  // 2. For each customer, walk the ledger backward to age the balance
  // Initialize empty buckets
  const buckets: KhataAgingBucket[] = BUCKET_DEFS.map((b) => ({
    bucket: b.name,
    customerCount: 0,
    totalOutstanding: 0,
    topCustomers: [],
  }))

  let totalOutstanding = 0
  let totalCustomers = 0

  for (const customer of customers) {
    if (customer.khaataBalance <= 0) continue
    totalCustomers++
    totalOutstanding += customer.khaataBalance

    // Load this customer's ledger entries (DESC by createdAt)
    let entries: any[] = []
    try {
      entries = await db.customerLedgerEntry.findMany({
        where: { tenantId: opts.tenantId, customerId: customer.id },
        orderBy: { createdAt: "desc" },
        select: { type: true, amount: true, createdAt: true },
        take: 500, // safety cap — ledgers shouldn't exceed 500 entries
      })
    } catch {
      entries = []
    }

    // Walk backward, FIFO-allocating the current balance to each entry's age bucket
    let remaining = customer.khaataBalance
    const customerBuckets: Record<string, number> = {
      "0-30 days": 0,
      "31-60 days": 0,
      "61-90 days": 0,
      "90+ days": 0,
    }

    for (const entry of entries) {
      if (remaining <= 0.001) break // fully allocated

      // Only positive-contributing entries (due, credit, sale) get aged
      const isPositive = ["due", "credit", "sale", "change_not_returned"].includes(entry.type)
      if (!isPositive) continue

      const entryAmount = Math.abs(entry.amount)
      if (entryAmount <= 0) continue

      // How much of THIS entry is still part of the current balance?
      const allocated = Math.min(entryAmount, remaining)
      remaining -= allocated

      // Compute the age of this entry in days
      const ageDays = Math.floor((now - entry.createdAt.getTime()) / DAY_MS)
      const bucketName =
        ageDays <= 30 ? "0-30 days" :
        ageDays <= 60 ? "31-60 days" :
        ageDays <= 90 ? "61-90 days" :
        "90+ days"
      customerBuckets[bucketName] += allocated
    }

    // If there's still remaining balance (no ledger entries found — likely a
    // pre-ledger balance from before the CustomerLedgerEntry system was
    // introduced), bucket it as "90+ days" (conservative assumption).
    if (remaining > 0.001) {
      customerBuckets["90+ days"] += remaining
    }

    // Distribute the customer's bucketed amounts into the global buckets
    for (const bucket of buckets) {
      const amount = customerBuckets[bucket.bucket]
      if (amount > 0) {
        bucket.customerCount++
        bucket.totalOutstanding += amount
        // Track top customers per bucket
        if (bucket.topCustomers.length < topN) {
          const bucketDef = BUCKET_DEFS.find((b) => b.name === bucket.bucket)!
          bucket.topCustomers.push({
            customerId: customer.id,
            name: customer.name ? customer.name.split(" ")[0] : "Unknown",
            amount,
            daysOverdue: bucketDef.midpoint,
          })
          // Re-sort by amount DESC
          bucket.topCustomers.sort((a, b) => b.amount - a.amount)
        } else {
          // Replace the smallest if this is bigger
          const smallest = bucket.topCustomers[bucket.topCustomers.length - 1]
          if (amount > smallest.amount) {
            const bucketDef = BUCKET_DEFS.find((b) => b.name === bucket.bucket)!
            bucket.topCustomers[bucket.topCustomers.length - 1] = {
              customerId: customer.id,
              name: customer.name ? customer.name.split(" ")[0] : "Unknown",
              amount,
              daysOverdue: bucketDef.midpoint,
            }
            bucket.topCustomers.sort((a, b) => b.amount - a.amount)
          }
        }
      }
    }
  }

  return {
    tenantId: opts.tenantId,
    totalOutstanding,
    totalCustomers,
    buckets,
    computedAt: new Date(),
  }
}

/**
 * Format the khaata aging result as a WhatsApp-friendly message.
 */
export function formatKhataAgingForWhatsApp(aging: KhataAgingResult): string {
  if (aging.totalOutstanding <= 0) {
    return `🏦 Khaata aging: No outstanding dues. All clear! 🎉`
  }

  let msg = `🏦 Khaata aging:\n\n`
  msg += `Total outstanding: ${formatINR(aging.totalOutstanding)} across ${aging.totalCustomers} customers\n\n`

  for (const bucket of aging.buckets) {
    if (bucket.customerCount === 0) continue
    msg += `📅 ${bucket.bucket}: ${bucket.customerCount} customers, ${formatINR(bucket.totalOutstanding)}\n`
    for (const c of bucket.topCustomers.slice(0, 3)) {
      msg += `   • ${c.name} — ${formatINR(c.amount)}\n`
    }
    if (bucket.customerCount > 3) {
      msg += `   …and ${bucket.customerCount - 3} more\n`
    }
  }

  msg += `\nReply "send reminders" to nudge the 31+ day customers.`
  return msg
}
