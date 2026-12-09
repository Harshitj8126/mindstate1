// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — ADD-ON BILLING SERVICE — Razorpay payment gateway for top-ups
// ════════════════════════════════════════════════════════════════════════════
//
// This service wires the Phase 9 add-on purchase flow through Razorpay so
// the owner pays real money before the UsageAllowanceOverride takes effect.
// It mirrors the existing subscription billing pattern in razorpay-service.ts:
//
//   1. createAddOnOrder(tenantId, { metric, quantity })
//      → creates a Razorpay order + an AddOnPurchase row with status="pending"
//      → returns { orderId, amountInr, currency, checkoutOptions, addOnPurchaseId }
//
//   2. The client opens the Razorpay checkout modal using the returned order
//      ID + key. After the customer pays, Razorpay returns the payment_id +
//      signature to the client.
//
//   3. verifyAddOnPayment(tenantId, { razorpay_payment_id, razorpay_order_id, razorpay_signature })
//      → verifies the HMAC signature against the Razorpay secret
//      → flips the AddOnPurchase to status="paid" + sets paidAt + razorpay fields
//      → creates the UsageAllowanceOverride (the actual limit increment)
//      → returns the new effective limit
//
//   4. handleAddOnWebhookEvent(body, signature) — the Razorpay webhook receiver
//      handles payment.captured events with notes.addOnPurchaseId. This is the
//      async backup to step 3 (in case the client-side verify call fails).
//
// In DEV MODE (when RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are unset), the
// createAddOnOrder returns a simulated order ID + the verify always passes.
// The override is still created so the dev-mode admin console can exercise
// the full flow without real money.

import Razorpay from "razorpay"
import { validatePaymentVerification } from "razorpay/dist/utils/razorpay-utils"
import { db } from "./db"
import { logEvent } from "./api-helpers"
import { ADDON_PRICES, getEffectiveLimit, type Phase9Metric } from "./usage-service-v2"

// ─── Config ──────────────────────────────────────────────────────────────
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || "rzp_test_1DP5mmOtH4wabH"
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "thisisasecret123"
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || "ms_webhook_secret_dev"
export const RAZORPAY_DEV_MODE = !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET

let razorpayInstance: Razorpay | null = null
function getRazorpay(): Razorpay {
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: RAZORPAY_KEY_ID,
      key_secret: RAZORPAY_KEY_SECRET,
    })
  }
  return razorpayInstance
}

// ─── Types ──────────────────────────────────────────────────────────────
export interface CreateAddOnOrderInput {
  tenantId: string
  metric: Phase9Metric
  quantity: number
  customerEmail?: string
  customerName?: string
  customerPhone?: string
}

export interface CreateAddOnOrderResult {
  success: boolean
  mode: "live" | "dev"
  addOnPurchaseId: string
  orderId?: string
  amountInr: number
  currency: string
  metric: Phase9Metric
  quantity: number
  unitPriceInr: number
  unitLabel: string
  error?: string
  // Pre-populated checkout options for the Razorpay JS SDK on the client.
  checkout?: {
    key_id: string
    order_id: string
    amount: number // paise
    currency: string
    name: string
    description: string
    prefill: { name: string; email: string; contact: string }
    notes: { tenantId: string; metric: string; quantity: number; addOnPurchaseId: string }
  }
}

export interface VerifyAddOnPaymentInput {
  tenantId: string
  razorpay_payment_id: string
  razorpay_order_id: string
  razorpay_signature: string
}

export interface VerifyAddOnPaymentResult {
  verified: boolean
  addOnPurchaseId: string
  metric: Phase9Metric
  quantity: number
  amountInr: number
  newEffectiveLimit: number
  error?: string
}

export interface AddOnWebhookResult {
  verified: boolean
  processed: boolean
  event?: string
  addOnPurchaseId?: string
  tenantId?: string
  error?: string
}

// ─── computeAddOnAmount — shared by create + verify ─────────────────────
function computeAddOnAmount(metric: Phase9Metric, quantity: number): {
  amountInr: number
  unitPriceInr: number
  unitLabel: string
  additionalLimit: number
} {
  const price = ADDON_PRICES[metric]
  const unitPriceInr = price.unitPriceInr
  const amountInr = unitPriceInr * quantity
  let additionalLimit: number
  switch (metric) {
    case "ai_usage": additionalLimit = quantity * 1000; break
    case "broadcasts": additionalLimit = quantity * 100; break
    case "team_seats": additionalLimit = quantity; break
    case "connected_channels": additionalLimit = quantity; break
  }
  return { amountInr, unitPriceInr, unitLabel: price.unitLabel, additionalLimit }
}

function currentMonthKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  return `${y}-${m}`
}

function endOfMonth(date: Date = new Date()): Date {
  const d = new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0)
  return new Date(d.getTime() - 1)
}

// ─── createAddOnOrder ──────────────────────────────────────────────────────
// Creates a Razorpay order + an AddOnPurchase row with status="pending".
// The UsageAllowanceOverride is NOT created yet — it's created by
// verifyAddOnPayment after the payment is confirmed.
//
// In DEV MODE, the Razorpay order is simulated (no real API call) + the
// returned order_id is `order_dev_<base64>`. The client can still call
// verifyAddOnPayment with a fake signature + it will pass (dev mode skips
// the HMAC check).
export async function createAddOnOrder(
  input: CreateAddOnOrderInput,
): Promise<CreateAddOnOrderResult> {
  if (input.quantity <= 0) throw new Error("Quantity must be positive")
  if (!["team_seats", "ai_usage", "broadcasts", "connected_channels"].includes(input.metric)) {
    throw new Error("Invalid add-on metric")
  }

  const { amountInr, unitPriceInr, unitLabel } = computeAddOnAmount(input.metric, input.quantity)
  const monthKey = currentMonthKey()
  const amountPaise = Math.round(amountInr * 100)

  // 1) Create the AddOnPurchase row with status="pending" FIRST so we have
  //    the addOnPurchaseId to embed in the Razorpay order notes.
  const purchase = await db.addOnPurchase.create({
    data: {
      tenantId: input.tenantId,
      metric: input.metric,
      quantity: input.quantity,
      amountInr,
      status: "pending",
      appliesToMonthKey: monthKey,
    },
  })

  // 2) Create the Razorpay order (real API call in live mode, simulated in dev).
  let orderId: string
  let mode: "live" | "dev"
  try {
    if (RAZORPAY_DEV_MODE) {
      // Dev mode — simulate the order ID.
      orderId = `order_dev_${Buffer.from(`${purchase.id}`).toString("base64url")}`
      mode = "dev"
    } else {
      // Live mode — real Razorpay API call.
      const order = await getRazorpay().orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt: `addon_${purchase.id.slice(-12)}`,
        notes: {
          tenantId: input.tenantId,
          metric: input.metric,
          quantity: String(input.quantity),
          addOnPurchaseId: purchase.id,
        },
      })
      orderId = order.id
      mode = "live"
    }
  } catch (e: any) {
    // Order creation failed — flip the purchase to "failed" + return the error.
    await db.addOnPurchase.update({
      where: { id: purchase.id },
      data: { status: "failed", notes: `Razorpay order creation failed: ${e?.message || String(e)}` },
    })
    return {
      success: false,
      mode: RAZORPAY_DEV_MODE ? "dev" : "live",
      addOnPurchaseId: purchase.id,
      amountInr,
      currency: "INR",
      metric: input.metric,
      quantity: input.quantity,
      unitPriceInr,
      unitLabel,
      error: e?.message || "Failed to create Razorpay order",
    }
  }

  // 3) Persist the order ID on the AddOnPurchase row.
  await db.addOnPurchase.update({
    where: { id: purchase.id },
    data: { razorpayOrderId: orderId },
  })

  await logEvent({
    tenantId: input.tenantId,
    eventType: "addon_order_created",
    properties: {
      addOnPurchaseId: purchase.id,
      metric: input.metric,
      quantity: input.quantity,
      amountInr,
      orderId,
      mode,
    },
  }).catch(() => {})

  return {
    success: true,
    mode,
    addOnPurchaseId: purchase.id,
    orderId,
    amountInr,
    currency: "INR",
    metric: input.metric,
    quantity: input.quantity,
    unitPriceInr,
    unitLabel,
    checkout: {
      key_id: RAZORPAY_KEY_ID,
      order_id: orderId,
      amount: amountPaise,
      currency: "INR",
      name: "MindStack AI",
      description: `Add-on: ${input.quantity} × ${unitLabel} (${input.metric.replace("_", " ")})`,
      prefill: {
        name: input.customerName || "",
        email: input.customerEmail || "",
        contact: input.customerPhone || "",
      },
      notes: {
        tenantId: input.tenantId,
        metric: input.metric,
        quantity: input.quantity,
        addOnPurchaseId: purchase.id,
      } as any,
    },
  }
}

// ─── verifyAddOnPayment ────────────────────────────────────────────────────
// Verifies the Razorpay checkout signature + flips the AddOnPurchase to
// "paid" + creates the UsageAllowanceOverride. This is the synchronous
// client-facing confirmation. The webhook (handleAddOnWebhookEvent) is the
// async backup.
//
// In DEV MODE, the signature check is skipped (always passes).
export async function verifyAddOnPayment(
  input: VerifyAddOnPaymentInput,
): Promise<VerifyAddOnPaymentResult> {
  const { tenantId, razorpay_payment_id, razorpay_order_id, razorpay_signature } = input

  // 1) Find the AddOnPurchase by the razorpay_order_id.
  const purchase = await db.addOnPurchase.findFirst({
    where: { tenantId, razorpayOrderId: razorpay_order_id },
  })
  if (!purchase) {
    return {
      verified: false,
      addOnPurchaseId: "",
      metric: "team_seats" as Phase9Metric,
      quantity: 0,
      amountInr: 0,
      newEffectiveLimit: 0,
      error: "AddOnPurchase not found for this Razorpay order ID",
    }
  }

  // 2) Verify the signature. In dev mode, skip the check.
  let valid = true
  if (!RAZORPAY_DEV_MODE) {
    try {
      valid = validatePaymentVerification(
        { order_id: razorpay_order_id, payment_id: razorpay_payment_id },
        razorpay_signature,
        RAZORPAY_KEY_SECRET,
      )
    } catch {
      valid = false
    }
  }

  if (!valid) {
    await logEvent({
      tenantId,
      eventType: "addon_payment_verify_failed",
      properties: {
        addOnPurchaseId: purchase.id,
        orderId: razorpay_order_id,
        paymentId: razorpay_payment_id,
      },
    }).catch(() => {})
    return {
      verified: false,
      addOnPurchaseId: purchase.id,
      metric: purchase.metric as Phase9Metric,
      quantity: purchase.quantity,
      amountInr: purchase.amountInr,
      newEffectiveLimit: 0,
      error: "Payment signature verification failed",
    }
  }

  // 3) Flip the AddOnPurchase to "paid" + create the UsageAllowanceOverride
  //    in a single transaction.
  const { additionalLimit } = computeAddOnAmount(purchase.metric as Phase9Metric, purchase.quantity)
  await db.$transaction([
    db.addOnPurchase.update({
      where: { id: purchase.id },
      data: {
        status: "paid",
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        paidAt: new Date(),
      },
    }),
    db.usageAllowanceOverride.create({
      data: {
        tenantId,
        metric: purchase.metric,
        additionalLimit,
        reason: "purchased",
        expiresAt:
          purchase.metric === "ai_usage" || purchase.metric === "broadcasts"
            ? endOfMonth()
            : null,
      },
    }),
  ])

  const newEffectiveLimit = await getEffectiveLimit(tenantId, purchase.metric as Phase9Metric)

  await logEvent({
    tenantId,
    eventType: "addon_payment_verified",
    properties: {
      addOnPurchaseId: purchase.id,
      metric: purchase.metric,
      quantity: purchase.quantity,
      amountInr: purchase.amountInr,
      paymentId: razorpay_payment_id,
      newEffectiveLimit,
    },
  }).catch(() => {})

  return {
    verified: true,
    addOnPurchaseId: purchase.id,
    metric: purchase.metric as Phase9Metric,
    quantity: purchase.quantity,
    amountInr: purchase.amountInr,
    newEffectiveLimit,
  }
}

// ─── handleAddOnWebhookEvent ──────────────────────────────────────────────
// The Razorpay webhook receiver for add-on purchases. Handles
// `payment.captured` + `payment.failed` events with notes.addOnPurchaseId.
// This is the async backup to verifyAddOnPayment — if the client-side verify
// call fails (e.g. user closes the modal before the fetch resolves), the
// webhook still flips the purchase to "paid" + creates the override.
//
// Returns the result so the route can log it + respond to Razorpay.
export async function handleAddOnWebhookEvent(
  rawBody: string,
  signature: string,
): Promise<AddOnWebhookResult> {
  // Verify the webhook signature first.
  let verified = false
  if (RAZORPAY_DEV_MODE) {
    // In dev mode, accept any signature (for local testing).
    verified = true
  } else {
    try {
      const crypto = await import("crypto")
      const expected = crypto
        .createHmac("sha256", RAZORPAY_WEBHOOK_SECRET)
        .update(rawBody)
        .digest("hex")
      verified = expected === signature
    } catch {
      verified = false
    }
  }

  if (!verified) {
    return { verified: false, processed: false, error: "Invalid webhook signature" }
  }

  // Parse the body.
  let parsed: any
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return { verified: true, processed: false, error: "Invalid JSON body" }
  }

  const event = parsed?.event as string | undefined
  if (!event) {
    return { verified: true, processed: false, error: "No event field in payload" }
  }

  // Extract the payment entity + notes.
  const paymentEntity = parsed?.payload?.payment?.entity
  const notes = paymentEntity?.notes || {}
  const addOnPurchaseId = notes.addOnPurchaseId as string | undefined
  const tenantId = notes.tenantId as string | undefined
  const paymentId = paymentEntity?.id as string | undefined

  if (!addOnPurchaseId || !tenantId) {
    // Not an add-on purchase event — let the subscription webhook handle it.
    return {
      verified: true,
      processed: false,
      event,
      error: "No addOnPurchaseId in notes — not an add-on event",
    }
  }

  // Handle the event.
  if (event === "payment.captured") {
    // Find the purchase + flip to paid + create the override.
    const purchase = await db.addOnPurchase.findFirst({
      where: { id: addOnPurchaseId, tenantId },
    })
    if (!purchase) {
      return { verified: true, processed: false, event, addOnPurchaseId, tenantId, error: "AddOnPurchase not found" }
    }
    if (purchase.status === "paid") {
      // Already processed — idempotent.
      return { verified: true, processed: true, event, addOnPurchaseId, tenantId }
    }
    const { additionalLimit } = computeAddOnAmount(purchase.metric as Phase9Metric, purchase.quantity)
    await db.$transaction([
      db.addOnPurchase.update({
        where: { id: purchase.id },
        data: {
          status: "paid",
          razorpayPaymentId: paymentId,
          paidAt: new Date(),
        },
      }),
      db.usageAllowanceOverride.create({
        data: {
          tenantId,
          metric: purchase.metric,
          additionalLimit,
          reason: "purchased",
          expiresAt:
            purchase.metric === "ai_usage" || purchase.metric === "broadcasts"
              ? endOfMonth()
              : null,
        },
      }),
    ])
    await logEvent({
      tenantId,
      eventType: "addon_payment_captured_webhook",
      properties: { addOnPurchaseId, paymentId, metric: purchase.metric, quantity: purchase.quantity },
    }).catch(() => {})
    return { verified: true, processed: true, event, addOnPurchaseId, tenantId }
  }

  if (event === "payment.failed") {
    await db.addOnPurchase.updateMany({
      where: { id: addOnPurchaseId, tenantId },
      data: { status: "failed" },
    })
    await logEvent({
      tenantId,
      eventType: "addon_payment_failed_webhook",
      properties: { addOnPurchaseId, paymentId },
    }).catch(() => {})
    return { verified: true, processed: true, event, addOnPurchaseId, tenantId }
  }

  // Unhandled event — return processed:false so the webhook route knows.
  return {
    verified: true,
    processed: false,
    event,
    addOnPurchaseId,
    tenantId,
    error: `Unhandled event for add-on webhook: ${event}`,
  }
}

// ─── listPendingAddOnPurchases — for the admin console to show pending ───
export async function listPendingAddOnPurchases(tenantId: string) {
  return db.addOnPurchase.findMany({
    where: { tenantId, status: "pending" },
    orderBy: { createdAt: "desc" },
  })
}

// ─── listAddOnPurchaseHistory — full audit trail ─────────────────────────
export async function listAddOnPurchaseHistory(tenantId: string, limit = 50) {
  return db.addOnPurchase.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: limit,
  })
}
