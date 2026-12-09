import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { verifyPayment } from "@/lib/razorpay-service"
import { PLANS, type PlanTier } from "@/lib/plans"
import { z } from "zod"

const verifySchema = z.object({
  razorpay_payment_id: z.string().min(1),
  razorpay_subscription_id: z.string().min(1).optional(),
  razorpay_signature: z.string().min(1),
  plan: z.enum(["student", "starter", "growth", "professional", "business"]).optional(),
  billingCycle: z.enum(["monthly", "annual"]).optional(),
})

// ─── POST /api/v1/billing/razorpay/verify ──────────────────────────────────
// Verifies the Razorpay checkout signature returned by the JS SDK after a
// successful payment. If the signature is valid, the subscription is marked
// "active" and an invoice is generated (the webhook also does this — verify
// is the synchronous client-facing confirmation).
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = verifySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature, plan, billingCycle } = parsed.data

  const valid = verifyPayment(
    razorpay_payment_id,
    razorpay_signature,
    razorpay_subscription_id,
  )

  if (!valid) {
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "razorpay_payment_verify_failed",
      properties: {
        paymentId: razorpay_payment_id,
        subscriptionId: razorpay_subscription_id || null,
      },
    })
    return errorResponse("Payment signature verification failed", 400)
  }

  // Determine the plan + billing cycle: prefer the request body, fall back to
  // the existing subscription record, then to the tenant's current plan tier.
  const existingSub = await db.subscription.findUnique({ where: { tenantId: ctx.tenant.id } })
  const planTier: PlanTier = (plan as PlanTier) || (existingSub?.plan as PlanTier) || (ctx.tenant.planTier as PlanTier)
  const cycle = billingCycle || "monthly"
  const planConfig = PLANS[planTier]
  const amount = cycle === "annual" ? planConfig.annual : planConfig.monthly

  const now = new Date()
  const periodEnd = new Date(now)
  if (cycle === "annual") periodEnd.setFullYear(now.getFullYear() + 1)
  else periodEnd.setMonth(now.getMonth() + 1)

  const subscription = await db.subscription.upsert({
    where: { tenantId: ctx.tenant.id },
    create: {
      tenantId: ctx.tenant.id,
      plan: planTier,
      status: "active",
      amount,
      currency: "INR",
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    },
    update: {
      plan: planTier,
      status: "active",
      amount,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    },
  })

  await db.tenant.update({
    where: { id: ctx.tenant.id },
    data: { planTier: planTier, status: "active" },
  })

  const invoiceNumber = `MS-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`
  const gstRate = 0.18
  const baseAmount = amount / (1 + gstRate)
  const gst = amount - baseAmount
  await db.invoice.create({
    data: {
      tenantId: ctx.tenant.id,
      subscriptionId: subscription.id,
      amount,
      status: "paid",
      invoiceNumber,
      periodStart: now,
      periodEnd,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "razorpay_payment_verified",
    properties: {
      paymentId: razorpay_payment_id,
      subscriptionId: razorpay_subscription_id || subscription.id,
      plan: planTier,
      billingCycle: cycle,
      amount,
    },
  })

  return json({
    success: true,
    verified: true,
    plan: planTier,
    billingCycle: cycle,
    amount,
    currentPeriodEnd: periodEnd.toISOString(),
    invoice: {
      invoiceNumber,
      amount,
      gstBreakdown: { base: Math.round(baseAmount), cgst: Math.round(gst / 2), sgst: Math.round(gst / 2), total: amount },
      hsnCode: "998314",
    },
    message: `Payment verified. ${planConfig.name} plan is now active. GST invoice ${invoiceNumber} generated.`,
  })
}
