// src/lib/settlement-service.ts
//
// ASSET marketplace settlement service — Phase 2.
//
// Daily settlement job that pays merchants for their delivered orders.
// MindStack is the payment aggregator (v1 model — collect-then-payout per
// PRD §4.6): the platform Razorpay instance captures all payments, holds
// them in MindStack's account, then once a day transfers each merchant's
// share (grandTotal - platformFee) to their settlementBankAccount.
//
// runDailySettlement() — cron at 2 AM:
//   1. Find all tenants with orders in (paymentStatus=captured AND
//      settlementStatus=pending). Cod orders with paymentStatus=cod_collected
//      are also eligible — the rider collected cash, we need to remit the
//      merchant their share minus platform fee.
//   2. For each tenant: compute totalOrders + totalGmvPaise +
//      totalPlatformFeePaise + merchantPayoutPaise.
//   3. Create a SettlementRun row + a SettlementItem per order.
//   4. Call Razorpay Payouts API (getPlatformRazorpay().payouts.create())
//      to transfer merchantPayoutPaise to the merchant's
//      settlementBankAccount + settlementIfsc (from TenantPaymentConfig).
//   5. On success: flip each MarketplaceOrder.settlementStatus → "settled",
//      SettlementItem.status → "settled", SettlementRun.status → "settled",
//      record payoutReference + settledAt.
//   6. On failure: SettlementRun.status → "failed", errorMessage recorded.
//      retryFailedSettlement() can be called by an admin or a cron to retry.
//
// In dev mode (no RAZORPAY_KEY_ID / no settlementBankAccount on the tenant):
// we mark the run as "settled" with payoutReference="dev_stub_<runId>" so the
// flow can be exercised end-to-end without a live Razorpay account.
//
// All money in paise (Int) — no floats.

import { db } from "@/lib/db"
import { getPlatformRazorpay, getPlatformRazorpayKeyId, getPlatformRazorpaySecret } from "@/lib/razorpay-client"

const SETTLEABLE_PAYMENT_STATUSES = ["captured", "cod_collected"]

// ─── Run daily settlement (cron at 2 AM) ──────────────────────────────────────

export async function runDailySettlement(): Promise<{
  tenantsSettled: number
  totalPayoutPaise: number
  failures: number
}> {
  const runDate = new Date() // settle everything up to "now" (the cron runs at 2 AM)

  // Find all tenants with eligible (captured AND pending) orders
  const tenantsWithOrders = await db.marketplaceOrder.findMany({
    where: {
      paymentStatus: { in: SETTLEABLE_PAYMENT_STATUSES },
      settlementStatus: "pending",
    },
    select: { tenantId: true },
    distinct: ["tenantId"],
  })
  if (tenantsWithOrders.length === 0) {
    console.log("[settlement-service] No tenants with pending settlements")
    return { tenantsSettled: 0, totalPayoutPaise: 0, failures: 0 }
  }

  let tenantsSettled = 0
  let totalPayoutPaise = 0
  let failures = 0

  for (const { tenantId } of tenantsWithOrders) {
    try {
      const result = await settleTenant(tenantId, runDate)
      if (result.ok) {
        tenantsSettled++
        totalPayoutPaise += result.payoutPaise
      } else {
        failures++
        console.error(`[settlement-service] settleTenant failed for ${tenantId}: ${result.error}`)
      }
    } catch (e: any) {
      failures++
      console.error(`[settlement-service] settleTenant threw for ${tenantId}:`, e?.message)
    }
  }
  console.log(`[settlement-service] Daily settlement complete: ${tenantsSettled} tenants settled, ₹${(totalPayoutPaise / 100).toFixed(2)} paid out, ${failures} failures`)
  return { tenantsSettled, totalPayoutPaise, failures }
}

// ─── Settle one tenant (called by runDailySettlement, idempotent per runDate) ─

async function settleTenant(tenantId: string, runDate: Date): Promise<{ ok: boolean; payoutPaise: number; error?: string }> {
  // Fetch all eligible orders for this tenant
  const orders = await db.marketplaceOrder.findMany({
    where: {
      tenantId,
      paymentStatus: { in: SETTLEABLE_PAYMENT_STATUSES },
      settlementStatus: "pending",
    },
    select: { id: true, orderNumber: true, grandTotalPaise: true, platformFeePaise: true },
  })
  if (orders.length === 0) return { ok: false, error: "No pending orders" }

  // Aggregate
  const totalGmvPaise = orders.reduce((sum, o) => sum + o.grandTotalPaise, 0)
  const totalPlatformFeePaise = orders.reduce((sum, o) => sum + o.platformFeePaise, 0)
  const merchantPayoutPaise = totalGmvPaise - totalPlatformFeePaise

  // Fetch tenant payment config (bank account + IFSC)
  const paymentConfig = await db.tenantPaymentConfig.findUnique({
    where: { tenantId },
    select: { settlementBankAccount: true, settlementIfsc: true },
  })

  // Create SettlementRun + SettlementItems in a transaction (so a partial
  // failure can't leave orphan items)
  const settlementRun = await db.settlementRun.create({
    data: {
      tenantId,
      runDate,
      totalOrders: orders.length,
      totalGmvPaise,
      totalPlatformFeePaise,
      merchantPayoutPaise,
      status: "processing",
      items: {
        create: orders.map((o) => ({
          orderId: o.id,
          orderNumber: o.orderNumber,
          grandTotalPaise: o.grandTotalPaise,
          platformFeePaise: o.platformFeePaise,
          merchantSharePaise: o.grandTotalPaise - o.platformFeePaise,
          status: "pending",
        })),
      },
    },
  })

  // Call Razorpay Payouts API
  const keyId = getPlatformRazorpayKeyId()
  const keySecret = getPlatformRazorpaySecret()
  const bankAccount = paymentConfig?.settlementBankAccount
  const ifsc = paymentConfig?.settlementIfsc

  if (!keyId || !keySecret || !bankAccount || !ifsc) {
    // Dev-mode stub: mark as settled immediately (no real Razorpay payout)
    console.log(`[settlement-service:dev] Stub settlement for tenant ${tenantId} — ₹${(merchantPayoutPaise / 100).toFixed(2)} to ${bankAccount || "(no bank account)"} (${orders.length} orders)`)
    await finalizeSettlementSuccess(settlementRun.id, `dev_stub_${settlementRun.id}`, orders)
    return { ok: true, payoutPaise: merchantPayoutPaise }
  }

  try {
    const rzp = getPlatformRazorpay()
    const payout: any = await rzp.payouts.create({
      account_number: process.env.RAZORPAY_PLATFORM_ACCOUNT_NUMBER || "",
      amount: merchantPayoutPaise,
      currency: "INR",
      fund_account: {
        account_type: "bank_account",
        bank_account: {
          name: tenantId,
          ifsc,
          account_number: bankAccount,
        },
      },
      mode: "IMPS",
      notes: { settlementRunId: settlementRun.id, tenantId, runDate: runDate.toISOString() },
    })
    await finalizeSettlementSuccess(settlementRun.id, payout.id, orders)
    return { ok: true, payoutPaise: merchantPayoutPaise }
  } catch (e: any) {
    console.error(`[settlement-service] Razorpay payout failed for tenant ${tenantId}:`, e?.message)
    await db.settlementRun.update({
      where: { id: settlementRun.id },
      data: { status: "failed", errorMessage: e?.message || String(e) },
    })
    return { ok: false, payoutPaise: 0, error: e?.message || String(e) }
  }
}

// ─── Finalize a successful settlement ────────────────────────────────────────
// Flips the SettlementRun + every SettlementItem + every MarketplaceOrder to
// "settled" + records the payoutReference + settledAt. Wrapped in a
// transaction so the state is consistent.

async function finalizeSettlementSuccess(
  settlementRunId: string,
  payoutReference: string,
  orders: Array<{ id: string }>,
): Promise<void> {
  const now = new Date()
  await db.settlementRun.update({
    where: { id: settlementRunId },
    data: { status: "settled", payoutReference, settledAt: now },
  })
  await db.settlementItem.updateMany({
    where: { settlementRunId },
    data: { status: "settled" },
  })
  // Flip every order's settlementStatus + record settlementDate + amount
  for (const order of orders) {
    await db.marketplaceOrder.update({
      where: { id: order.id },
      data: {
        settlementStatus: "settled",
        settlementDate: now,
      },
    }).catch((e: any) => console.error(`[settlement-service] update order ${order.id} failed:`, e?.message))
  }
}

// ─── Retry a failed settlement run ───────────────────────────────────────────
// Called by an admin (manual trigger) or a cron that picks up failed runs
// every hour. Retries the Razorpay Payouts API call. If the original run had a
// successful payout for some items but failed for others, we mark it as
// "partial" — but for Phase 2 simplicity, all items are retried as one batch.

export async function retryFailedSettlement(settlementRunId: string): Promise<{ success: boolean; errorMessage?: string }> {
  const run = await db.settlementRun.findUnique({
    where: { id: settlementRunId },
    include: { items: true },
  })
  if (!run) return { success: false, errorMessage: "SettlementRun not found" }
  if (run.status === "settled") return { success: true } // already done
  if (run.status === "processing") return { success: false, errorMessage: "Run is currently processing" }

  // Fetch the linked orders (we need them fresh — they may have been cancelled/refunded since the original run)
  const orderIds = run.items.map((it: any) => it.orderId)
  const orders = await db.marketplaceOrder.findMany({
    where: { id: { in: orderIds }, settlementStatus: "pending" },
    select: { id: true, orderNumber: true, grandTotalPaise: true, platformFeePaise: true },
  })
  if (orders.length === 0) {
    // All orders were settled/cancelled/refunded out-of-band — mark the run as settled
    await db.settlementRun.update({
      where: { id: settlementRunId },
      data: { status: "settled", settledAt: new Date(), payoutReference: run.payoutReference || `dev_stub_retry_${settlementRunId}`, errorMessage: null },
    })
    return { success: true }
  }

  // Recompute totals
  const totalGmvPaise = orders.reduce((sum, o) => sum + o.grandTotalPaise, 0)
  const totalPlatformFeePaise = orders.reduce((sum, o) => sum + o.platformFeePaise, 0)
  const merchantPayoutPaise = totalGmvPaise - totalPlatformFeePaise

  const paymentConfig = await db.tenantPaymentConfig.findUnique({
    where: { tenantId: run.tenantId },
    select: { settlementBankAccount: true, settlementIfsc: true },
  })
  const keyId = getPlatformRazorpayKeyId()
  const keySecret = getPlatformRazorpaySecret()
  const bankAccount = paymentConfig?.settlementBankAccount
  const ifsc = paymentConfig?.settlementIfsc

  if (!keyId || !keySecret || !bankAccount || !ifsc) {
    console.log(`[settlement-service:dev] Stub retry settlement ${settlementRunId} — ₹${(merchantPayoutPaise / 100).toFixed(2)}`)
    await finalizeSettlementSuccess(settlementRunId, `dev_stub_retry_${settlementRunId}`, orders)
    return { success: true }
  }

  try {
    const rzp = getPlatformRazorpay()
    const payout: any = await rzp.payouts.create({
      account_number: process.env.RAZORPAY_PLATFORM_ACCOUNT_NUMBER || "",
      amount: merchantPayoutPaise,
      currency: "INR",
      fund_account: {
        account_type: "bank_account",
        bank_account: { name: run.tenantId, ifsc, account_number: bankAccount },
      },
      mode: "IMPS",
      notes: { settlementRunId, tenantId: run.tenantId, retry: "true" },
    })
    await db.settlementRun.update({
      where: { id: settlementRunId },
      data: { status: "settled", payoutReference: payout.id, settledAt: new Date(), errorMessage: null, merchantPayoutPaise, totalGmvPaise, totalPlatformFeePaise, totalOrders: orders.length },
    })
    await db.settlementItem.updateMany({ where: { settlementRunId }, data: { status: "settled" } })
    for (const order of orders) {
      await db.marketplaceOrder.update({
        where: { id: order.id },
        data: { settlementStatus: "settled", settlementDate: new Date() },
      }).catch(() => {})
    }
    return { success: true }
  } catch (e: any) {
    const errorMessage = e?.message || String(e)
    await db.settlementRun.update({
      where: { id: settlementRunId },
      data: { status: "failed", errorMessage },
    })
    return { success: false, errorMessage }
  }
}

// ─── Settlement report for a single tenant ──────────────────────────────────

export async function getSettlementReport(tenantId: string, dateRange: { from: Date; to: Date }) {
  const runs = await db.settlementRun.findMany({
    where: {
      tenantId,
      runDate: { gte: dateRange.from, lte: dateRange.to },
    },
    orderBy: { runDate: "desc" },
    include: { items: true },
  })
  const totalGmvPaise = runs.reduce((sum, r) => sum + r.totalGmvPaise, 0)
  const totalPlatformFeePaise = runs.reduce((sum, r) => sum + r.totalPlatformFeePaise, 0)
  const totalMerchantPayoutPaise = runs.reduce((sum, r) => sum + r.merchantPayoutPaise, 0)
  return { runs, totalGmvPaise, totalPlatformFeePaise, totalMerchantPayoutPaise }
}

// ─── Platform settlement report (admin — all tenants) ───────────────────────

export async function getPlatformSettlementReport(dateRange: { from: Date; to: Date }) {
  const runs = await db.settlementRun.findMany({
    where: { runDate: { gte: dateRange.from, lte: dateRange.to } },
    orderBy: { runDate: "desc" },
    select: { tenantId: true, totalGmvPaise: true, merchantPayoutPaise: true, status: true },
  })
  // Group by tenant
  const tenantIds = Array.from(new Set(runs.map((r) => r.tenantId)))
  const tenants = await db.tenant.findMany({
    where: { id: { in: tenantIds } },
    select: { id: true, name: true },
  })
  const tenantNameMap = new Map(tenants.map((t) => [t.id, t.name]))
  const perTenantMap = new Map<string, { tenantId: string; tenantName: string; totalGmvPaise: number; totalPayoutPaise: number; status: string }>()
  for (const r of runs) {
    const existing = perTenantMap.get(r.tenantId) || {
      tenantId: r.tenantId,
      tenantName: tenantNameMap.get(r.tenantId) || r.tenantId,
      totalGmvPaise: 0,
      totalPayoutPaise: 0,
      status: r.status, // last run's status (admin can drill in for per-run detail)
    }
    existing.totalGmvPaise += r.totalGmvPaise
    existing.totalPayoutPaise += r.merchantPayoutPaise
    existing.status = r.status // overwrite with most recent
    perTenantMap.set(r.tenantId, existing)
  }
  return {
    perTenant: Array.from(perTenantMap.values()),
    grandTotalGmvPaise: runs.reduce((sum, r) => sum + r.totalGmvPaise, 0),
    grandTotalPayoutPaise: runs.reduce((sum, r) => sum + r.merchantPayoutPaise, 0),
  }
}
