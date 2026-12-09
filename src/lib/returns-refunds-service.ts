// src/lib/returns-refunds-service.ts
//
// ASSET marketplace returns + refunds workflow — Phase 2.
//
// 5-step return flow (per PRD §4.9):
//
//   1. Consumer initiates return          → initiateReturn()
//      Validates order is delivered + return window open + items are returnable
//      per the refund policy snapshot stored on the order at checkout time.
//      Creates OrderReturn row with status="initiated".
//
//   2. Merchant approves / rejects        → approveReturn() / rejectReturn() / partialApproveReturn()
//      On approve: status="approved", schedule Porter pickup (stub — Phase 3
//      adds Porter reverse logistics). On reject: status="rejected".
//
//   3. Porter pickup (consumer → merchant) → scheduleReturnPickup()
//      Creates a DeliveryOrder with marketplaceOrderId + returnId metadata.
//      Stub for Phase 2 (just records the pickup intent).
//
//   4. Merchant inspects returned items   → inspectReturn()
//      Merchant inspects goods at the store, sets inspectionStatus +
//      inspectionNotes. On approved: status="inspected", creates OrderRefund
//      via processRefund(). On rejected: status="rejected" (no refund).
//
//   5. Refund processed                   → processRefund()
//      Calls Razorpay Refunds API (stub in dev) against the platform Razorpay
//      instance (since MindStack is the aggregator). On success: OrderRefund
//      status="processed", MarketplaceOrder.paymentStatus="refunded" (full)
//      or "partially_refunded" (partial). Webhook handler updates status on
//      Razorpay confirmation.
//
// Refund amount calculation (per PRD §4.9.3):
//   - Full refund:       amountPaise = grandTotalPaise (no restocking fee, no return shipping)
//   - Partial refund:    amountPaise = (itemSubtotal - restockingFee) + proportionalGst - returnShippingFee
//   - Store credit:      amountPaise = refundAmount * 1.1 (10% bonus for retention)
//   - Platform concession: MindStack eats the cost (rare — goodwill gestures)
//
// All money in paise (Int) — no floats.

import { db } from "@/lib/db"
import { sendSms } from "@/lib/sms-service"
import { getPlatformRazorpay, getPlatformRazorpayKeyId, getPlatformRazorpaySecret } from "@/lib/razorpay-client"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fyTag(date: Date = new Date()): string {
  // Indian financial year: Apr 1 → Mar 31. "2026-27" for FY 2026-27.
  const y = date.getFullYear()
  const m = date.getMonth() // 0=Jan, 3=Apr
  const startYear = m < 3 ? y - 1 : y // before Apr → previous FY
  return `${startYear}-${(startYear + 1).toString().slice(-2)}`
}

async function nextReturnNumber(tenantId: string): Promise<string> {
  const fy = fyTag()
  const prefix = `RET-${fy}-`
  const count = await db.orderReturn.count({
    where: { tenantId, returnNumber: { startsWith: prefix } },
  })
  const seq = (count + 1).toString().padStart(4, "0")
  return `${prefix}${seq}`
}

async function nextRefundNumber(tenantId: string): Promise<string> {
  const fy = fyTag()
  const prefix = `REF-${fy}-`
  const count = await db.orderRefund.count({
    where: { tenantId, refundNumber: { startsWith: prefix } },
  })
  const seq = (count + 1).toString().padStart(4, "0")
  return `${prefix}${seq}`
}

function fmtAmount(paise: number): string { return (paise / 100).toFixed(2) }

async function loadOrderPhone(orderId: string): Promise<string | null> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { customerSnapshotJson: true },
  })
  if (!order) return null
  try {
    const snap = JSON.parse(order.customerSnapshotJson || "{}")
    return snap?.phone || null
  } catch { return null }
}

// ─── 1. Consumer initiates a return ──────────────────────────────────────────

export interface InitiateReturnParams {
  consumerId: string
  orderId: string
  items: Array<{ listingId: string; quantity: number; reason: string }>
  returnReason: string
  returnNotes?: string
  imageUrls?: string[]
}

export async function initiateReturn(params: InitiateReturnParams) {
  const order = await db.marketplaceOrder.findFirst({
    where: { id: params.orderId, consumerId: params.consumerId },
  })
  if (!order) throw new Error("Order not found for this consumer")
  if (order.orderState !== "delivered" && order.orderState !== "completed") {
    throw new Error(`Return can only be initiated for delivered orders (current: ${order.orderState})`)
  }
  const windowCheck = await isReturnWindowOpen(params.orderId)
  if (!windowCheck.open) throw new Error(windowCheck.reason || "Return window has closed")

  // Validate items are returnable per the policy snapshot on the order
  const itemsSnapshot: any[] = JSON.parse(order.itemsSnapshotJson || "[]")
  const requestedIds = new Set(params.items.map((it) => it.listingId))
  for (const item of itemsSnapshot) {
    if (!requestedIds.has(item.listingId)) continue
    const policy = item.refundPolicySnapshot
    if (policy && policy.isReturnable === false) {
      throw new Error(`Item "${item.title}" is non-returnable per the refund policy`)
    }
  }

  const returnNumber = await nextReturnNumber(order.tenantId)
  const isFull = params.items.length === itemsSnapshot.length &&
    params.items.every((it) => {
      const snap = itemsSnapshot.find((s) => s.listingId === it.listingId)
      return snap && snap.quantity === it.quantity
    })
  const returnType = isFull ? "full" : "partial"

  const ret = await db.orderReturn.create({
    data: {
      orderId: order.id,
      tenantId: order.tenantId,
      returnNumber,
      consumerId: params.consumerId,
      returnReason: params.returnReason,
      returnNotes: params.returnNotes || null,
      returnImageUrls: params.imageUrls && params.imageUrls.length > 0
        ? JSON.stringify(params.imageUrls) : null,
      returnType,
      itemsJson: JSON.stringify(params.items),
      status: "initiated",
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "order",
      fromStatus: order.orderState,
      toStatus: order.orderState, // no orderState change yet — return is parallel
      reason: `return_initiated:${ret.returnNumber}`,
      actorType: "consumer",
      actorId: params.consumerId,
      metadata: JSON.stringify({ returnId: ret.id, returnType, itemCount: params.items.length }),
    },
  })
  console.log(`[returns-refunds] Return ${ret.returnNumber} initiated for order ${order.orderNumber}`)

  // Notify merchant (console.log for Phase 2 — Phase 2 webhooks will wire to inbox)
  console.log(`[returns-refunds:merchant] Return ${ret.returnNumber} initiated for order ${order.orderNumber}`)
  return ret
}

// ─── 2. List + get returns ───────────────────────────────────────────────────

export interface ReturnListFilters { status?: string; orderId?: string }

export async function listReturns(
  tenantId: string,
  filters: ReturnListFilters,
  pagination: { limit: number; offset: number },
) {
  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  if (filters.orderId) where.orderId = filters.orderId
  const [rows, total] = await Promise.all([
    db.orderReturn.findMany({
      where,
      orderBy: { initiatedAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.orderReturn.count({ where }),
  ])
  return { rows, total }
}

export async function listReturnsForConsumer(
  consumerId: string,
  pagination: { limit: number; offset: number },
) {
  const where = { consumerId }
  const [rows, total] = await Promise.all([
    db.orderReturn.findMany({
      where,
      orderBy: { initiatedAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.orderReturn.count({ where }),
  ])
  return { rows, total }
}

export async function getReturn(tenantId: string, returnId: string) {
  return db.orderReturn.findFirst({ where: { id: returnId, tenantId } })
}

// ─── 3. Merchant approves / rejects / partial-approves ──────────────────────

export async function approveReturn(
  tenantId: string,
  returnId: string,
  params: { refundAmountPaise: number; notes?: string; actorUserId: string },
) {
  const ret = await db.orderReturn.findFirst({ where: { id: returnId, tenantId } })
  if (!ret) throw new Error("Return not found")
  if (ret.status !== "initiated") throw new Error(`Return is in status ${ret.status} — cannot approve`)
  await db.orderReturn.update({
    where: { id: returnId },
    data: {
      status: "approved",
      inspectionNotes: params.notes || null,
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: ret.orderId,
      track: "order",
      fromStatus: "delivered",
      toStatus: "delivered",
      reason: `return_approved:${ret.returnNumber}`,
      actorType: "merchant",
      actorId: params.actorUserId,
      metadata: JSON.stringify({ returnId, refundAmountPaise: params.refundAmountPaise }),
    },
  })
  // Schedule Porter pickup (stub — Phase 3 adds real Porter reverse logistics)
  await scheduleReturnPickup(returnId).catch((e) =>
    console.error("[returns-refunds] scheduleReturnPickup failed:", e?.message),
  )
  return { ok: true, refundAmountPaise: params.refundAmountPaise }
}

export async function rejectReturn(
  tenantId: string,
  returnId: string,
  reason: string,
  actorUserId: string,
) {
  const ret = await db.orderReturn.findFirst({ where: { id: returnId, tenantId } })
  if (!ret) throw new Error("Return not found")
  if (ret.status !== "initiated") throw new Error(`Return is in status ${ret.status} — cannot reject`)
  await db.orderReturn.update({
    where: { id: returnId },
    data: { status: "rejected", inspectionNotes: reason },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: ret.orderId,
      track: "order",
      fromStatus: "delivered",
      toStatus: "delivered",
      reason: `return_rejected:${ret.returnNumber}`,
      actorType: "merchant",
      actorId: actorUserId,
      metadata: JSON.stringify({ returnId, rejectionReason: reason }),
    },
  })
  // Notify consumer
  const phone = await loadOrderPhone(ret.orderId)
  if (phone) await sendSms(phone, `Your return request ${ret.returnNumber} was rejected. Reason: ${reason}`).catch(() => {})
  return { ok: true }
}

export async function partialApproveReturn(
  tenantId: string,
  returnId: string,
  params: {
    approvedItems: Array<{ listingId: string; quantity: number }>
    rejectedItems: Array<{ listingId: string; reason: string }>
    refundAmountPaise: number
    notes: string
    actorUserId: string
  },
) {
  const ret = await db.orderReturn.findFirst({ where: { id: returnId, tenantId } })
  if (!ret) throw new Error("Return not found")
  if (ret.status !== "initiated") throw new Error(`Return is in status ${ret.status} — cannot partial-approve`)
  await db.orderReturn.update({
    where: { id: returnId },
    data: {
      status: "approved",
      inspectionStatus: "partial_approved",
      inspectionNotes: params.notes,
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: ret.orderId,
      track: "order",
      fromStatus: "delivered",
      toStatus: "delivered",
      reason: `return_partial_approved:${ret.returnNumber}`,
      actorType: "merchant",
      actorId: params.actorUserId,
      metadata: JSON.stringify({
        returnId,
        approvedItems: params.approvedItems,
        rejectedItems: params.rejectedItems,
        refundAmountPaise: params.refundAmountPaise,
      }),
    },
  })
  await scheduleReturnPickup(returnId).catch((e) =>
    console.error("[returns-refunds] scheduleReturnPickup (partial) failed:", e?.message),
  )
  return { ok: true }
}

// ─── 4. Schedule Porter return pickup (consumer → merchant) ────────────────
// Phase 2 stub — records the pickup intent on the OrderReturn row + creates
// a placeholder DeliveryOrder. Phase 3 will wire this to Porter's reverse
// logistics API (the existing createDelivery() from delivery-tracker.ts).

export async function scheduleReturnPickup(returnId: string): Promise<{ deliveryOrderId: string }> {
  const ret = await db.orderReturn.findUnique({ where: { id: returnId } })
  if (!ret) throw new Error("Return not found")
  if (ret.pickupOrderId) return { deliveryOrderId: ret.pickupOrderId } // idempotent
  const order = await db.marketplaceOrder.findUnique({
    where: { id: ret.orderId },
    select: { tenantId: true, orderNumber: true, deliveryOrderId: true, deliverySnapshotJson: true, customerSnapshotJson: true },
  })
  if (!order) throw new Error("Linked MarketplaceOrder not found")
  // Create a placeholder DeliveryOrder (Phase 3 wires to Porter reverse logistics)
  const delivery = await db.deliveryOrder.create({
    data: {
      tenantId: ret.tenantId,
      orderInvoiceNumber: `${order.orderNumber}-RET-${ret.returnNumber}`,
      orderEventId: null,
      status: "created",
      // Swap pickup/drop for return (consumer → merchant)
      pickupLat: 0, pickupLng: 0, pickupAddress: "Consumer address (return pickup)",
      dropLat: 0, dropLng: 0, dropAddress: "Merchant store (return drop)",
      marketplaceOrderId: order.id,
      isMarketplaceOrder: true,
    },
  })
  await db.orderReturn.update({
    where: { id: returnId },
    data: { pickupOrderId: delivery.id, pickupStatus: "scheduled" },
  })
  console.log(`[returns-refunds] Return ${ret.returnNumber} pickup scheduled (stub delivery ${delivery.id})`)
  return { deliveryOrderId: delivery.id }
}

// ─── 5. Merchant inspects returned items ────────────────────────────────────

export async function inspectReturn(
  tenantId: string,
  returnId: string,
  params: {
    inspectionStatus: "approved" | "rejected" | "partial_approved"
    inspectionNotes?: string
    refundAmountPaise: number
    actorUserId: string
  },
) {
  const ret = await db.orderReturn.findFirst({ where: { id: returnId, tenantId } })
  if (!ret) throw new Error("Return not found")
  if (ret.status !== "approved" && ret.status !== "picked_up") {
    throw new Error(`Return is in status ${ret.status} — cannot inspect`)
  }
  await db.orderReturn.update({
    where: { id: returnId },
    data: {
      status: "inspected",
      inspectionStatus: params.inspectionStatus,
      inspectionNotes: params.inspectionNotes || null,
      inspectedAt: new Date(),
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: ret.orderId,
      track: "order",
      fromStatus: "delivered",
      toStatus: "delivered",
      reason: `return_inspected:${ret.returnNumber}:${params.inspectionStatus}`,
      actorType: "merchant",
      actorId: params.actorUserId,
      metadata: JSON.stringify({ returnId, inspectionStatus: params.inspectionStatus, refundAmountPaise: params.refundAmountPaise }),
    },
  })
  // On approved / partial_approved → process the refund
  if (params.inspectionStatus === "approved" || params.inspectionStatus === "partial_approved") {
    const order = await db.marketplaceOrder.findUnique({ where: { id: ret.orderId } })
    if (!order) throw new Error("Linked MarketplaceOrder not found")
    const refund = await processRefund({
      orderId: ret.orderId,
      returnId: ret.id,
      refundAmountPaise: params.refundAmountPaise,
      refundType: ret.returnType === "full" ? "full" : "partial",
      refundMethod: "source",
      reason: `return_inspection_${params.inspectionStatus}`,
    })
    await db.orderReturn.update({
      where: { id: returnId },
      data: { refundId: refund.id, status: "refunded" },
    })
    await db.orderStatusHistory.create({
      data: {
        orderId: ret.orderId,
        track: "payment",
        fromStatus: order.paymentStatus,
        toStatus: "refunded",
        reason: `return_refund_processed:${ret.returnNumber}`,
        actorType: "merchant",
        actorId: params.actorUserId,
        metadata: JSON.stringify({ refundId: refund.id, amountPaise: params.refundAmountPaise }),
      },
    })
    // Notify consumer
    const phone = await loadOrderPhone(ret.orderId)
    if (phone) await sendSms(phone, `Your refund of ₹${fmtAmount(params.refundAmountPaise)} for return ${ret.returnNumber} has been initiated.`).catch(() => {})
  } else {
    // Rejected inspection — no refund
    const phone = await loadOrderPhone(ret.orderId)
    if (phone) await sendSms(phone, `Your return ${ret.returnNumber} inspection failed. Reason: ${params.inspectionNotes || "items did not pass inspection"}.`).catch(() => {})
  }
  return { ok: true, inspectionStatus: params.inspectionStatus }
}

// ─── 6. Process refund via Razorpay Refunds API ──────────────────────────────

export interface ProcessRefundParams {
  orderId: string
  returnId?: string
  refundAmountPaise: number
  refundType: "full" | "partial" | "store_credit" | "platform_concession"
  refundMethod: "source" | "store_credit" | "wallet"
  reason: string
}

export async function processRefund(params: ProcessRefundParams) {
  const order = await db.marketplaceOrder.findUnique({ where: { id: params.orderId } })
  if (!order) throw new Error("Order not found")
  if (!order.razorpayPaymentId && params.refundMethod === "source") {
    // For COD orders or non-Razorpay payments, source refunds are impossible —
    // fall back to store_credit automatically + record the reason.
    console.warn(`[returns-refunds] Order ${order.orderNumber} has no razorpayPaymentId — falling back to store_credit`)
    params.refundMethod = "store_credit"
  }
  const refundNumber = await nextRefundNumber(order.tenantId)

  // Create the refund ledger row first (so even if Razorpay call fails, the
  // refund intent is recorded + can be retried).
  const refund = await db.orderRefund.create({
    data: {
      orderId: order.id,
      tenantId: order.tenantId,
      returnId: params.returnId || null,
      refundNumber,
      refundType: params.refundType,
      amountPaise: params.refundAmountPaise,
      reason: params.reason,
      refundMethod: params.refundMethod,
      status: "initiated",
    },
  })

  // ─── Phase 5: wallet/store-credit refunds credit the consumer's wallet ────
  // When the merchant (or the consumer's selection) asks for a "store_credit"
  // or "wallet" refund, we credit the consumer's wallet + add a 10% bonus
  // (incentive for choosing wallet over source-refund). The bonus is capped at
  // ₹500 per refund by wallet-service.refundToWallet. The OrderRefund ledger
  // row records the bonus amount in metadata so the merchant dashboard can
  // show "₹X refunded to wallet + ₹Y bonus".
  //
  // We do NOT call Razorpay in this branch — the wallet is the platform's
  // own ledger, so the refund settles internally with no gateway movement.
  if (
    (params.refundMethod === "store_credit" || params.refundMethod === "wallet") &&
    order.consumerId
  ) {
    try {
      const { refundToWallet } = await import("./wallet-service")
      const walletResult = await refundToWallet(
        order.consumerId,
        order.id,
        params.refundAmountPaise,
      )
      await db.orderRefund.update({
        where: { id: refund.id },
        data: {
          status: "processed",
          processedAt: new Date(),
          metadata: JSON.stringify({
            mode: "wallet_credit",
            walletTransactionId: walletResult.transactionId,
            creditedPaise: walletResult.creditedPaise,
            bonusPaise: walletResult.bonusPaise,
            balanceAfterPaise: walletResult.balanceAfterPaise,
          }),
        },
      })
      console.log(
        `[returns-refunds] Wallet refund ${refund.refundNumber}: credited ₹${(walletResult.creditedPaise / 100).toFixed(2)} + ₹${(walletResult.bonusPaise / 100).toFixed(2)} bonus to consumer ${order.consumerId}`,
      )
    } catch (e: any) {
      console.error(`[returns-refunds] Wallet credit failed for ${refund.refundNumber}:`, e?.message)
      await db.orderRefund.update({
        where: { id: refund.id },
        data: { status: "failed", metadata: JSON.stringify({ error: e?.message || String(e) }) },
      })
    }
  } else {
    // Call Razorpay Refunds API (stub in dev mode if no RAZORPAY_KEY_ID)
    const keyId = getPlatformRazorpayKeyId()
    const keySecret = getPlatformRazorpaySecret()
    if (!keyId || !keySecret || !order.razorpayPaymentId) {
      // Dev-mode stub: mark as processed immediately (no real Razorpay call)
      console.log(`[returns-refunds:dev] Stub refund ${refund.refundNumber} for ₹${fmtAmount(params.refundAmountPaise)} on order ${order.orderNumber} (no RAZORPAY creds or no payment id)`)
      await db.orderRefund.update({
        where: { id: refund.id },
        data: { status: "processed", processedAt: new Date(), metadata: JSON.stringify({ mode: "dev_stub" }) },
      })
    } else {
      try {
        const rzp = getPlatformRazorpay()
        const rzpRefund: any = await rzp.payments.refund(order.razorpayPaymentId, {
          amount: params.refundAmountPaise,
          notes: { refundNumber: refund.refundNumber, orderId: order.id, reason: params.reason },
        })
        await db.orderRefund.update({
          where: { id: refund.id },
          data: {
            razorpayRefundId: rzpRefund.id,
            status: rzpRefund.status === "processed" ? "processed" : "pending",
            processedAt: rzpRefund.status === "processed" ? new Date() : null,
            metadata: JSON.stringify({ razorpayRefundId: rzpRefund.id, razorpayStatus: rzpRefund.status }),
          },
        })
      } catch (e: any) {
        console.error(`[returns-refunds] Razorpay refund failed for ${refund.refundNumber}:`, e?.message)
        await db.orderRefund.update({
          where: { id: refund.id },
          data: { status: "failed", metadata: JSON.stringify({ error: e?.message || String(e) }) },
        })
      }
    }
  }

  // Flip MarketplaceOrder.paymentStatus (full refund → refunded; partial → partially_refunded)
  const isFullRefund = params.refundType === "full" ||
    params.refundAmountPaise >= order.grandTotalPaise
  const newPaymentStatus = isFullRefund ? "refunded" : "partially_refunded"
  await db.marketplaceOrder.update({
    where: { id: order.id },
    data: { paymentStatus: newPaymentStatus },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "payment",
      fromStatus: order.paymentStatus,
      toStatus: newPaymentStatus,
      reason: `refund_processed:${refund.refundNumber}:${params.refundType}`,
      actorType: "system",
      metadata: JSON.stringify({ refundId: refund.id, amountPaise: params.refundAmountPaise, refundMethod: params.refundMethod }),
    },
  })
  return refund
}

// ─── 7. Handle Razorpay refund webhook ──────────────────────────────────────
// Called by payment-service.routeWebhookEvent on `refund.processed`. Updates
// the OrderRefund.status from "pending" → "processed" / "failed" based on the
// Razorpay webhook payload.

export async function handleRefundWebhook(refundId: string, status: string): Promise<void> {
  // refundId here is the Razorpay refund ID (rfu_xxx) — look up by razorpayRefundId
  const refund = await db.orderRefund.findFirst({ where: { razorpayRefundId: refundId } })
  if (!refund) {
    console.warn(`[returns-refunds] handleRefundWebhook: no OrderRefund for razorpayRefundId ${refundId}`)
    return
  }
  const newStatus = status === "processed" ? "processed" : status === "failed" ? "failed" : "pending"
  await db.orderRefund.update({
    where: { id: refund.id },
    data: {
      status: newStatus,
      processedAt: newStatus === "processed" ? new Date() : refund.processedAt,
    },
  })
  console.log(`[returns-refunds] Refund ${refund.refundNumber} status updated → ${newStatus}`)
}

// ─── 8. Compute refund amount ────────────────────────────────────────────────
// Per PRD §4.9.3. The items array is the consumer's requested return items
// (each { listingId, quantity, reason }). The refundPolicySnapshot is read
// from the order (per-item snapshots — the listing-level policy at order time).
//
// Returns amountPaise + breakdown so the UI can show the consumer exactly
// what's deducted (restocking fee, return shipping, proportional GST).

export async function computeRefundAmount(
  orderId: string,
  items: Array<{ listingId: string; quantity: number; reason: string }>,
  refundPolicySnapshot?: any,
): Promise<{
  amountPaise: number
  breakdown: { itemSubtotal: number; restockingFee: number; gstProportional: number; returnShippingFee: number }
}> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { itemsSnapshotJson: true, refundPolicySnapshotJson: true, grandTotalPaise: true },
  })
  if (!order) throw new Error("Order not found")
  const itemsSnapshot: any[] = JSON.parse(order.itemsSnapshotJson || "[]")
  let itemSubtotal = 0
  let gstProportional = 0
  let restockingFeePct = 0
  let returnShippingFee = 0
  for (const req of items) {
    const snap = itemsSnapshot.find((s) => s.listingId === req.listingId)
    if (!snap) continue
    const policy = refundPolicySnapshot || snap.refundPolicySnapshot
    const lineSubtotalPaise = Math.round(snap.lineTotal * 100) // lineTotal is in rupees
    // Proportional refund for the requested quantity
    const qtyRatio = req.quantity / snap.quantity
    const refundSubtotal = Math.round(lineSubtotalPaise * qtyRatio)
    itemSubtotal += refundSubtotal
    // GST proportional — extract from inclusive price: gst = subtotal - subtotal/(1+rate)
    const rate = (snap.gstRate || 0) / 100
    if (rate > 0) gstProportional += Math.round(refundSubtotal - refundSubtotal / (1 + rate))
    // Policy deductions
    if (policy) {
      restockingFeePct = Math.max(restockingFeePct, policy.restockingFeePct || 0)
      returnShippingFee = Math.max(returnShippingFee, Math.round((policy.returnShippingFee || 0) * 100))
    }
  }
  const restockingFee = Math.round((itemSubtotal * restockingFeePct) / 100)
  const amountPaise = Math.max(0, itemSubtotal - restockingFee - returnShippingFee + gstProportional)
  return {
    amountPaise,
    breakdown: {
      itemSubtotal,
      restockingFee,
      gstProportional,
      returnShippingFee,
    },
  }
}

// ─── 9. Check if return window is open ───────────────────────────────────────

export async function isReturnWindowOpen(orderId: string): Promise<{
  open: boolean
  endsAt?: Date
  reason?: string
}> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: { orderState: true, deliveredAt: true, returnWindowEndsAt: true, refundPolicySnapshotJson: true, itemsSnapshotJson: true },
  })
  if (!order) return { open: false, reason: "Order not found" }
  if (order.orderState !== "delivered" && order.orderState !== "completed") {
    return { open: false, reason: `Order is in state ${order.orderState} — only delivered/completed orders can be returned` }
  }
  if (!order.returnWindowEndsAt) {
    // Compute on the fly if missing (defensive — should have been set by markDelivered)
    const endsAt = computeReturnWindowEndsAtSafe(order)
    return { open: endsAt.getTime() > Date.now(), endsAt, reason: endsAt.getTime() > Date.now() ? undefined : "Return window has closed" }
  }
  const open = order.returnWindowEndsAt.getTime() > Date.now()
  return {
    open,
    endsAt: order.returnWindowEndsAt,
    reason: open ? undefined : `Return window closed at ${order.returnWindowEndsAt.toISOString()}`,
  }
}

function computeReturnWindowEndsAtSafe(order: {
  deliveredAt?: Date | null
  refundPolicySnapshotJson?: string | null
  itemsSnapshotJson?: string | null
}): Date {
  const deliveredAt = order.deliveredAt || new Date()
  let returnWindowDays = 7
  try {
    const snap = order.refundPolicySnapshotJson ? JSON.parse(order.refundPolicySnapshotJson) : null
    if (snap && typeof snap.returnWindowDays === "number") returnWindowDays = snap.returnWindowDays
    else if (order.itemsSnapshotJson) {
      const items = JSON.parse(order.itemsSnapshotJson)
      if (Array.isArray(items)) {
        const daysList = items
          .map((it: any) => it?.refundPolicySnapshot?.returnWindowDays)
          .filter((d: any) => typeof d === "number")
        if (daysList.length > 0) returnWindowDays = Math.max(...daysList)
      }
    }
  } catch { /* use default */ }
  return new Date(deliveredAt.getTime() + returnWindowDays * 24 * 60 * 60 * 1000)
}
