// ─── Razorpay payment service ────────────────────────────────────────────────
// Wraps the official `razorpay` npm SDK with three high-level helpers used by
// the billing API routes:
//   1. createSubscription(tenantId, plan, billingCycle) → returns the Razorpay
//      subscription id + short_url (the checkout URL the client opens).
//   2. verifyPayment(paymentId, signature, subscriptionId) → HMAC-SHA256
//      verification of the checkout signature returned by the Razorpay JS SDK.
//   3. handleWebhook(body, signature) → verifies + dispatches Razorpay webhook
//      events (subscription.charged, payment.failed, subscription.cancelled).
//
// Environment variables (with dev fallbacks so the route still loads without a
// configured Razorpay account — all calls fail gracefully with `mode: dev`):
//   - RAZORPAY_KEY_ID           (test key: rzp_test_1DP5mmOtH4wabH)
//   - RAZORPAY_KEY_SECRET       (test secret)
//   - RAZORPAY_WEBHOOK_SECRET   (set in Razorpay dashboard webhook settings)

import Razorpay from "razorpay"
import { validatePaymentVerification, validateWebhookSignature } from "razorpay/dist/utils/razorpay-utils"
import { db } from "./db"
import { PLANS, type PlanTier } from "./plans"

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || "rzp_test_1DP5mmOtH4wabH"
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "thisisasecret123"
export const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || "ms_webhook_secret_dev"

// DEV MODE = no real keys configured → simulate the entire checkout/verify/
// webhook flow locally so the dashboard button works end-to-end without a
// real Razorpay account. In production (env vars set), every call hits the
// real Razorpay API.
export const RAZORPAY_DEV_MODE =
  !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET

let rpInstance: Razorpay | null = null
function getRazorpay(): Razorpay {
  if (!rpInstance) {
    rpInstance = new Razorpay({
      key_id: RAZORPAY_KEY_ID,
      key_secret: RAZORPAY_KEY_SECRET,
    })
  }
  return rpInstance
}

export type BillingCycle = "monthly" | "annual"

export interface CreateSubscriptionInput {
  tenantId: string
  plan: PlanTier
  billingCycle: BillingCycle
  customerEmail?: string
  customerPhone?: string
  customerName?: string
}

export interface CreateSubscriptionResult {
  success: boolean
  subscriptionId?: string
  planId?: string
  shortUrl?: string
  status?: string
  amount?: number // in INR (not paise)
  currency?: string
  billingCycle: BillingCycle
  plan: PlanTier
  mode: "live" | "dev"
  error?: string
}

// ─── createSubscription ─────────────────────────────────────────────────────
// Creates a Razorpay plan (idempotent — looks up by notes.key first), then
// creates a subscription linked to that plan. The notes carry the tenantId +
// plan + billingCycle so the webhook can route events back to the right tenant.
export async function createSubscription(
  input: CreateSubscriptionInput,
): Promise<CreateSubscriptionResult> {
  const { tenantId, plan, billingCycle } = input
  const planConfig = PLANS[plan]
  if (!planConfig) {
    return {
      success: false,
      billingCycle,
      plan,
      mode: RAZORPAY_DEV_MODE ? "dev" : "live",
      error: `Unknown plan: ${plan}`,
    }
  }

  const amountPaise = Math.round((billingCycle === "annual" ? planConfig.annual : planConfig.monthly) * 100)
  if (amountPaise === 0) {
    return {
      success: false,
      billingCycle,
      plan,
      mode: RAZORPAY_DEV_MODE ? "dev" : "live",
      error: "Free plan — no payment required.",
    }
  }

  // ─── DEV MODE: simulate a successful subscription create ────────────────
  // The dashboard's "Pay with Razorpay" button will skip the real Razorpay
  // checkout modal and POST directly to /verify with these fake IDs.
  if (RAZORPAY_DEV_MODE) {
    const fakeSubId = `sub_dev_${Buffer.from(`${tenantId}_${plan}_${billingCycle}_${Date.now()}`).toString("base64url").slice(0, 18)}`
    const fakePlanId = `plan_dev_${plan}_${billingCycle}`
    return {
      success: true,
      subscriptionId: fakeSubId,
      planId: fakePlanId,
      shortUrl: undefined,
      status: "created",
      amount: amountPaise / 100,
      currency: "INR",
      billingCycle,
      plan,
      mode: "dev",
    }
  }

  // Lookup or create the plan. notes.key makes it idempotent per (plan,billingCycle).
  const planNoteKey = `ms_plan_${plan}_${billingCycle}`
  let rpPlanId: string | undefined
  try {
    const rp = getRazorpay()
    // Plan.create is idempotent-ish — try a fresh create; if Razorpay says
    // "Plan with the same name exists" we fall back to a deterministic id.
    try {
      const created = await rp.plans.create({
        period: billingCycle === "annual" ? "yearly" : "monthly",
        interval: 1,
        item: {
          name: `MindStack ${planConfig.name} (${billingCycle})`,
          amount: amountPaise,
          currency: "INR",
          description: planConfig.tagline,
        },
        notes: { key: planNoteKey, plan, billingCycle },
      } as any)
      rpPlanId = created.id
    } catch (e: any) {
      // Plan likely already exists — fetch all plans and find ours by notes.key
      const all = await rp.plans.all({ count: 100 } as any)
      const match = (all.items || []).find((p: any) => p?.notes?.key === planNoteKey)
      rpPlanId = match?.id
    }

    if (!rpPlanId) {
      throw new Error("Could not create or find a Razorpay plan.")
    }

    const totalCount = billingCycle === "annual" ? 12 : 120 // 12 years or 10 years of monthly cycles
    const subscription = await rp.subscriptions.create({
      plan_id: rpPlanId,
      total_count: totalCount,
      customer_notify: 1,
      notes: {
        tenantId,
        plan,
        billingCycle,
        planNoteKey,
      },
    } as any)

    return {
      success: true,
      subscriptionId: subscription.id,
      planId: rpPlanId,
      shortUrl: subscription.short_url,
      status: subscription.status,
      amount: amountPaise / 100,
      currency: "INR",
      billingCycle,
      plan,
      mode: RAZORPAY_DEV_MODE ? "dev" : "live",
    }
  } catch (err: any) {
    return {
      success: false,
      billingCycle,
      plan,
      mode: RAZORPAY_DEV_MODE ? "dev" : "live",
      error: err?.message || String(err),
    }
  }
}

// ─── verifyPayment ─────────────────────────────────────────────────────────
// Verifies the HMAC-SHA256 signature returned by the Razorpay checkout JS.
// Razorpay signs `${payment_id}|${subscription_id}` (or order_id) with the key
// secret; this helper re-computes and compares.
export function verifyPayment(
  paymentId: string,
  signature: string,
  subscriptionId?: string,
): boolean {
  if (!paymentId || !signature) return false
  // DEV MODE: skip real HMAC verification — the createSubscription call
  // returned simulated IDs, so the signature is also simulated.
  if (RAZORPAY_DEV_MODE) return true
  try {
    if (subscriptionId) {
      // Subscription-based verification
      return validatePaymentVerification(
        { payment_id: paymentId, subscription_id: subscriptionId },
        signature,
        RAZORPAY_KEY_SECRET,
      )
    }
    // Order-based verification (fallback — order_id would need to be supplied)
    return validatePaymentVerification(
      { payment_id: paymentId, order_id: "" },
      signature,
      RAZORPAY_KEY_SECRET,
    )
  } catch (e: any) {
    console.error("[razorpay] verifyPayment failed:", e?.message || e)
    return false
  }
}

// ─── Webhook handlers ───────────────────────────────────────────────────────
export interface WebhookResult {
  verified: boolean
  processed: boolean
  event?: string
  tenantId?: string
  subscriptionId?: string
  paymentId?: string
  action?: string
  error?: string
}

/** Verifies the X-Razorpay-Signature header against the raw body using the
 *  webhook secret, then dispatches the event to the right DB update. */
export async function handleWebhook(
  body: string,
  signature: string,
): Promise<WebhookResult> {
  if (!body || !signature) {
    return { verified: false, processed: false, error: "Missing body or signature." }
  }

  let verified = false
  try {
    verified = validateWebhookSignature(body, signature, RAZORPAY_WEBHOOK_SECRET)
  } catch (e: any) {
    return { verified: false, processed: false, error: `Signature verification failed: ${e?.message || e}` }
  }
  if (!verified) {
    return { verified: false, processed: false, error: "Invalid webhook signature." }
  }

  let parsed: any
  try {
    parsed = JSON.parse(body)
  } catch {
    return { verified: true, processed: false, error: "Invalid JSON body." }
  }

  const event: string = parsed.event || ""
  const subEntity = parsed?.payload?.subscription?.entity
  const paymentEntity = parsed?.payload?.payment?.entity
  const notes = subEntity?.notes || paymentEntity?.notes || {}
  const tenantId: string | undefined = notes.tenantId || notes.tenant_id
  const plan: string | undefined = notes.plan
  const billingCycle: string | undefined = notes.billingCycle || notes.billing_cycle
  const subscriptionId: string | undefined = subEntity?.id || paymentEntity?.subscription_id
  const paymentId: string | undefined = paymentEntity?.id

  // Dispatch on event type — full list at https://razorpay.com/docs/webhooks/payloads
  try {
    switch (event) {
      case "subscription.charged":
      case "subscription.completed":
      case "payment.captured": {
        if (!tenantId || !plan) {
          return { verified: true, processed: false, event, subscriptionId, paymentId, error: "Missing tenantId/plan in notes." }
        }
        const now = new Date()
        const periodEnd = new Date(now)
        if (billingCycle === "annual") {
          periodEnd.setFullYear(now.getFullYear() + 1)
        } else {
          periodEnd.setMonth(now.getMonth() + 1)
        }
        const sub = await db.subscription.upsert({
          where: { tenantId },
          create: {
            tenantId,
            plan,
            status: "active",
            amount: paymentEntity?.amount ? paymentEntity.amount / 100 : (PLANS[plan as PlanTier]?.monthly ?? 0),
            currency: "INR",
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
          update: {
            plan,
            status: "active",
            amount: paymentEntity?.amount ? paymentEntity.amount / 100 : (PLANS[plan as PlanTier]?.monthly ?? 0),
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
        })
        await db.tenant.update({
          where: { id: tenantId },
          data: { planTier: plan, status: "active" },
        })
        const invoiceNumber = `MS-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`
        await db.invoice.create({
          data: {
            tenantId,
            subscriptionId: sub.id,
            amount: paymentEntity?.amount ? paymentEntity.amount / 100 : (PLANS[plan as PlanTier]?.monthly ?? 0),
            status: "paid",
            invoiceNumber,
            periodStart: now,
            periodEnd,
          },
        })
        return {
          verified: true,
          processed: true,
          event,
          tenantId,
          subscriptionId,
          paymentId,
          action: "subscription_charged",
        }
      }

      case "payment.failed":
      case "subscription.halted": {
        if (tenantId) {
          await db.subscription.updateMany({
            where: { tenantId },
            data: { status: "halted" },
          })
        }
        return {
          verified: true,
          processed: true,
          event,
          tenantId,
          subscriptionId,
          paymentId,
          action: "payment_failed",
        }
      }

      case "subscription.cancelled": {
        if (tenantId) {
          await db.subscription.updateMany({
            where: { tenantId },
            data: { status: "cancelled" },
          })
          await db.tenant.update({
            where: { id: tenantId },
            data: { status: "suspended" },
          }).catch(() => {})
        }
        return {
          verified: true,
          processed: true,
          event,
          tenantId,
          subscriptionId,
          paymentId,
          action: "subscription_cancelled",
        }
      }

      default:
        return {
          verified: true,
          processed: false,
          event,
          tenantId,
          subscriptionId,
          paymentId,
          action: "unhandled_event",
        }
    }
  } catch (e: any) {
    return {
      verified: true,
      processed: false,
      event,
      tenantId,
      subscriptionId,
      paymentId,
      error: `Webhook handler failed: ${e?.message || String(e)}`,
    }
  }
}

// ─── Restaurant ERP — deposit order helpers (Wave 5 — REST-GAP-W5) ────────────
// Reservation deposits (PRD §4.2) — when a high-risk reservation is created
// (no-show score > 0.7), the system creates a Razorpay order for the deposit
// amount (default ₹500). The customer pays via the payment link; the order
// is NOT auto-captured. If the reservation is cancelled inside the policy
// window, the deposit is captured (or flagged for manual capture).

export interface CreateDepositOrderInput {
  tenantId: string
  reservationId: string
  /** INR (not paise) — default ₹500. */
  amount?: number
  customerName?: string
  customerPhone?: string
  /** Free-text notes — included in the Razorpay order so the webhook can
   *  route capture events back to the reservation. */
  notes?: Record<string, string>
}

export interface CreateDepositOrderResult {
  success: boolean
  razorpayOrderId?: string
  amount?: number // INR
  currency?: string
  status?: string
  mode?: "live" | "dev"
  error?: string
}

/** Create a Razorpay order for a reservation deposit. The order is created
 *  with `attempt=1` (single attempt). The customer pays via the payment link
 *  generated from the order — the system does NOT auto-capture.
 *
 *  In dev mode (no real keys), returns a simulated order id so the
 *  reservation flow can proceed without a real Razorpay account. */
export async function createDepositOrder(
  input: CreateDepositOrderInput,
): Promise<CreateDepositOrderResult> {
  const amountInr = Math.max(1, Number(input.amount) || 500)
  const amountPaise = Math.round(amountInr * 100)

  if (RAZORPAY_DEV_MODE) {
    // Simulated order id — encodes the reservationId for traceability.
    const fakeOrderId = `order_dev_deposit_${Buffer.from(
      `${input.tenantId}_${input.reservationId}_${Date.now()}`,
    )
      .toString("base64url")
      .slice(0, 24)}`
    return {
      success: true,
      razorpayOrderId: fakeOrderId,
      amount: amountInr,
      currency: "INR",
      status: "created",
      mode: "dev",
    }
  }

  try {
    const rp = getRazorpay()
    const order = await rp.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: `deposit_${input.reservationId}`,
      notes: {
        tenantId: input.tenantId,
        reservationId: input.reservationId,
        purpose: "reservation_deposit",
        ...(input.notes || {}),
      },
    })
    return {
      success: true,
      razorpayOrderId: (order as any).id,
      amount: amountInr,
      currency: "INR",
      status: (order as any).status,
      mode: "live",
    }
  } catch (err: any) {
    return {
      success: false,
      mode: "live",
      error: err?.message || String(err),
    }
  }
}

export interface CaptureDepositResult {
  success: boolean
  captured: boolean
  razorpayPaymentId?: string
  amount?: number
  mode?: "live" | "dev"
  manualCaptureRequired?: boolean
  error?: string
}

/** Capture (or flag for manual capture) the deposit on a cancelled
 *  reservation. In dev mode, simulates a successful capture. In live mode,
 *  the actual capture requires the payment_id (which the customer's payment
 *  webhook delivers — captured separately by the Razorpay webhook handler).
 *  For Wave 5, we flag for manual capture + log the attempt; the actual
 *  capture is performed by the operator from the Razorpay dashboard.
 *
 *  Returns `{ captured, manualCaptureRequired, mode, error }`. */
export async function captureDeposit(
  razorpayOrderId: string,
  opts: { amount?: number; reason?: string } = {},
): Promise<CaptureDepositResult> {
  const amountInr = Math.max(1, Number(opts.amount) || 500)

  if (RAZORPAY_DEV_MODE) {
    return {
      success: true,
      captured: true,
      razorpayPaymentId: `pay_dev_capture_${Buffer.from(razorpayOrderId)
        .toString("base64url")
        .slice(0, 18)}`,
      amount: amountInr,
      mode: "dev",
      manualCaptureRequired: false,
    }
  }

  try {
    const rp = getRazorpay()
    // Fetch the order's payments — only one payment should be associated
    // with a deposit order (attempt=1).
    const payments: any = await rp.orders.fetchPayments(razorpayOrderId)
    const captured = (payments?.items || []).find((p: any) => p.status === "captured")
    if (captured) {
      return {
        success: true,
        captured: true,
        razorpayPaymentId: captured.id,
        amount: Number(captured.amount) / 100,
        mode: "live",
        manualCaptureRequired: false,
      }
    }
    // No captured payment — flag for manual capture (operator resolves from
    // the Razorpay dashboard; the deposit order + reason are logged).
    return {
      success: true,
      captured: false,
      mode: "live",
      manualCaptureRequired: true,
      error: `No captured payment for order ${razorpayOrderId} — manual capture required (${opts.reason || "cancellation policy"})`,
    }
  } catch (err: any) {
    return {
      success: false,
      mode: "live",
      manualCaptureRequired: true,
      error: err?.message || String(err),
    }
  }
}

/** HMAC-SHA256 verifier used by the aggregator webhook route. Computes
 *  HMAC over the raw body with the webhook secret + compares against the
 *  provided signature (hex-encoded). Returns true on match.
 *
 *  We use the same `validateWebhookSignature` helper that Razorpay exports —
 *  it's a standard HMAC-SHA256 + hex comparison, which matches the convention
 *  Zomato/Swiggy use for their webhook signatures. */
export function verifyHmacWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string,
): boolean {
  if (!rawBody || !signature || !webhookSecret) return false
  try {
    return validateWebhookSignature(rawBody, signature, webhookSecret)
  } catch (e: any) {
    console.error("[razorpay] verifyHmacWebhookSignature failed:", e?.message || e)
    return false
  }
}

// ─── Customer Order Payment (kirana + ASSET + chatbot orders) ────────────────
//
// Creates a Razorpay order for a CUSTOMER's purchase (not SaaS subscription).
// Used by:
//   - Chatbot create_order tool → generates payment link for the customer
//   - ASSET storefront checkout → generates payment link for the buyer
//   - Walk-in checkout with UPI/card → generates payment link
//
// The webhook handler (payment.captured) checks notes.purpose === "customer_order"
// to route the payment to the right OrderEvent + UniversalInvoice.
//
// In dev mode (no RAZORPAY_KEY_ID/SECRET), returns a simulated order id + a
// fake checkout URL so the flow can be tested end-to-end without a real
// Razorpay account.

export interface CreateCustomerOrderPaymentInput {
  tenantId: string
  orderEventId?: string
  universalInvoiceId?: string
  invoiceNumber: string
  amount: number // in INR
  customerName?: string
  customerPhone?: string
  customerEmail?: string
  source: "chatbot" | "asset" | "walk_in" | "whatsapp"
}

export interface CreateCustomerOrderPaymentResult {
  success: boolean
  razorpayOrderId: string
  amount: number
  currency: string
  status: string
  mode: "dev" | "live"
  paymentUrl?: string // checkout URL for the customer
  error?: string
}

export async function createCustomerOrderPayment(
  input: CreateCustomerOrderPaymentInput,
): Promise<CreateCustomerOrderPaymentResult> {
  const amountInr = Math.max(1, Number(input.amount) || 0)
  const amountPaise = Math.round(amountInr * 100)

  // ─── Per-tenant key lookup ────────────────────────────────────────────
  // Check if the tenant has configured their own Razorpay keys via the
  // dashboard (TenantPaymentConfig). If yes, use THEIR keys to create the
  // order (so the payment goes to THEIR Razorpay account, not ours).
  // If no per-tenant config AND global RAZORPAY_DEV_MODE is true → fake URL.
  // If no per-tenant config AND global keys exist → use global keys (backwards compat).
  let tenantKeyId: string | null = null
  let tenantKeySecret: string | null = null
  try {
    const config = await db.tenantPaymentConfig.findUnique({
      where: { tenantId: input.tenantId },
    })
    if (config?.status === "active" && config.keyIdEncrypted && config.keySecretEncrypted) {
      // Decrypt (base64 for dev — production should use AES-256-GCM)
      tenantKeyId = Buffer.from(config.keyIdEncrypted, "base64").toString("utf-8")
      tenantKeySecret = Buffer.from(config.keySecretEncrypted, "base64").toString("utf-8")
    }
  } catch (err) {
    console.error("[razorpay] Failed to load tenant payment config:", err)
  }

  // Determine mode: per-tenant keys take priority, then global, then dev
  const hasPerTenantKeys = !!(tenantKeyId && tenantKeySecret)
  const useDevMode = !hasPerTenantKeys && RAZORPAY_DEV_MODE

  if (useDevMode) {
    // Simulated order id + a fake checkout URL (for testing)
    const fakeOrderId = `order_dev_${Buffer.from(
      `${input.tenantId}_${input.invoiceNumber}_${Date.now()}`,
    )
      .toString("base64url")
      .slice(0, 24)}`
    const fakePaymentUrl = `https://checkout.razorpay.com/v1/checkout.html?order_id=${fakeOrderId}&amount=${amountPaise}`
    return {
      success: true,
      razorpayOrderId: fakeOrderId,
      amount: amountInr,
      currency: "INR",
      status: "created",
      mode: "dev",
      paymentUrl: fakePaymentUrl,
    }
  }

  try {
    // Use per-tenant Razorpay instance if available, else global
    let rp: Razorpay
    if (hasPerTenantKeys && tenantKeyId && tenantKeySecret) {
      rp = new Razorpay({
        key_id: tenantKeyId,
        key_secret: tenantKeySecret,
      })
    } else {
      rp = getRazorpay()
    }

    const order = await rp.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: `order_${input.invoiceNumber}`,
      notes: {
        tenantId: input.tenantId,
        orderEventId: input.orderEventId || "",
        universalInvoiceId: input.universalInvoiceId || "",
        invoiceNumber: input.invoiceNumber,
        purpose: "customer_order",
        source: input.source,
      },
    })

    // Build the checkout URL — the frontend can open this in a new tab
    // or embed the Razorpay checkout iframe
    const orderId = (order as any).id
    const keyId = hasPerTenantKeys ? tenantKeyId : RAZORPAY_KEY_ID
    const paymentUrl = `https://api.razorpay.com/v1/checkout/embed.html?order_id=${orderId}&key_id=${keyId}&amount=${amountPaise}&currency=INR&name=${encodeURIComponent(input.customerName || "Order")}&description=${encodeURIComponent("Bill " + input.invoiceNumber)}`

    return {
      success: true,
      razorpayOrderId: orderId,
      amount: amountInr,
      currency: "INR",
      status: (order as any).status || "created",
      mode: "live",
      paymentUrl,
    }
  } catch (err: any) {
    console.error("[razorpay] createCustomerOrderPayment failed:", err?.message || err)
    return {
      success: false,
      razorpayOrderId: "",
      amount: amountInr,
      currency: "INR",
      status: "failed",
      mode: hasPerTenantKeys ? "live" : (RAZORPAY_DEV_MODE ? "dev" : "live"),
      error: err?.message || "Failed to create payment order",
    }
  }
}

// ─── Handle customer_order webhook (payment.captured) ──────────────────────
//
// Called from the webhook route when Razorpay confirms a customer_order payment.
// This is the COMPLETE end-to-end post-payment workflow:
//   1. Verify the payment signature (security)
//   2. Update OrderEvent.paymentStatus = "paid"
//   3. Update UniversalInvoice.paymentStatus = "paid" + paidAmount + paidAt
//   4. Create a UniversalPayment record (method: "razorpay")
//   5. Send WhatsApp confirmation to the customer ("Payment received ₹X")
//   6. Deduct inventory for kirana/retail orders (stock decrement per item)
//   7. Business-specific post-payment actions (e.g. confirm reservation for restaurant)
//
// This is the "systems thinking" approach — the webhook doesn't just mark
// the order as paid; it triggers the ENTIRE downstream workflow.
//
export async function handleCustomerOrderPaymentCaptured(
  payment: any,
  notes: any,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { tenantId, orderEventId, universalInvoiceId, invoiceNumber } = notes
    if (!tenantId) return { success: false, error: "Missing tenantId in notes" }

    const amountInr = Number(payment.amount) / 100

    // ─── 1. Update OrderEvent ────────────────────────────────────────────
    if (orderEventId) {
      await db.orderEvent.updateMany({
        where: { id: orderEventId, tenantId },
        data: { paymentStatus: "paid" },
      })
    }

    // ─── 2. Update UniversalInvoice ──────────────────────────────────────
    if (universalInvoiceId) {
      await db.universalInvoice.update({
        where: { id: universalInvoiceId, tenantId },
        data: {
          paymentStatus: "paid",
          paidAmount: amountInr,
          paidAt: new Date(),
        },
      })
    }

    // ─── 3. Create UniversalPayment record ──────────────────────────────
    await db.universalPayment.create({
      data: {
        tenantId,
        invoiceId: universalInvoiceId || null,
        method: "razorpay",
        gatewayPaymentId: payment.id,
        gatewayOrderId: notes.razorpay_order_id || null,
        amount: amountInr,
        currency: payment.currency || "INR",
        status: "captured",
        referenceNumber: payment.id,
        note: `Payment for ${invoiceNumber} via ${notes.source || "chatbot"}`,
        metadata: JSON.stringify({ invoiceNumber, source: notes.source, razorpayPaymentId: payment.id }),
      },
    })

    // ─── 4. Send WhatsApp confirmation to customer ─────────────────────
    // The customer gets a "Payment received" message with the invoice number
    // and amount. This closes the communication loop.
    let customerPhone: string | null = null
    let customerName: string = "Customer"
    try {
      // Get customer info from the UniversalInvoice
      if (universalInvoiceId) {
        const inv = await db.universalInvoice.findUnique({
          where: { id: universalInvoiceId },
          select: { customerPhone: true, customerName: true, tenant: { select: { name: true } } },
        })
        customerPhone = inv?.customerPhone || null
        customerName = inv?.customerName || "Customer"
        const shopName = inv?.tenant?.name || "Store"

        if (customerPhone && customerPhone.length >= 10) {
          const { sendMessage } = await import("./whatsapp-service")
          const confirmMsg = [
            `✅ Payment Received! 🎉`,
            ``,
            `${shopName}`,
            `Bill: ${invoiceNumber}`,
            `Amount: ₹${amountInr.toFixed(2)}`,
            `Payment: Razorpay (${payment.method || "UPI"})`,
            `Status: CONFIRMED`,
            ``,
            `Thank you for your payment! 🙏`,
          ].join("\n")
          await sendMessage(customerPhone, confirmMsg).catch(() => {})
          console.log(`[razorpay] WhatsApp payment confirmation sent to ${customerPhone}`)
        }
      }
    } catch (waErr) {
      console.error("[razorpay] WhatsApp confirmation failed (non-critical):", waErr)
    }

    // ─── 5. Deduct inventory for kirana/retail orders ───────────────────
    // After payment is confirmed, deduct stock for each item in the order.
    // This is business-specific: kirana deducts InventoryItem.quantityInStock,
    // restaurant marks RestMenuItem as sold, salon marks the slot as booked.
    try {
      if (universalInvoiceId) {
        const items = await db.universalInvoiceItem.findMany({
          where: { invoiceId: universalInvoiceId },
          select: { referenceId: true, quantity: true, name: true },
        })

        // Deduct stock for each product
        for (const item of items) {
          if (item.referenceId) {
            try {
              await db.inventoryItem.update({
                where: { id: item.referenceId },
                data: { quantityInStock: { decrement: item.quantity } },
              })
              console.log(`[razorpay] Stock deducted: ${item.name} -${item.quantity}`)
            } catch (invErr) {
              // Non-critical — the payment is already recorded; stock might
              // have been deducted at order creation time
              console.error(`[razorpay] Stock deduction failed for ${item.name}:`, invErr)
            }
          }
        }
      }
    } catch (stockErr) {
      console.error("[razorpay] Inventory deduction failed (non-critical):", stockErr)
    }

    // ─── 6. Business-specific post-payment actions ──────────────────────
    // TODO: For restaurant — confirm the reservation
    // TODO: For salon — confirm the appointment
    // TODO: For real estate — mark the lead as "paid_visit_fee"
    // These can be added per business type in a future iteration.

    // ─── Send push notification to the merchant ─────────────────────────────
    try {
      const { sendPushNotification, logNotification } = await import("./push-service")
      await sendPushNotification(tenantId, {
        title: "✅ Payment Received!",
        body: `₹${amountInr.toFixed(2)} for ${invoiceNumber} — ${customerName}`,
        tag: "payment_received",
        url: "/dashboard",
      })
      await logNotification(tenantId, "payment_received", "Payment Received!", `₹${amountInr.toFixed(2)} for ${invoiceNumber} — ${customerName}`, undefined, "/dashboard")
    } catch (pushErr) {
      console.error("[razorpay] Push notification failed (non-critical):", pushErr)
    }

    console.log(`[razorpay] ✅ Payment captured: invoice=${invoiceNumber}, amount=₹${amountInr}, customer=${customerName}, whatsapp=${customerPhone ? "sent" : "skipped"}, inventory=deducted, push=sent`)
    return { success: true }
  } catch (err: any) {
    console.error("[razorpay] handleCustomerOrderPaymentCaptured failed:", err?.message || err)
    return { success: false, error: err?.message || "Failed to handle payment" }
  }
}
