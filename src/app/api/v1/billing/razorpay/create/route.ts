import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createSubscription, type BillingCycle } from "@/lib/razorpay-service"
import { PLANS, type PlanTier } from "@/lib/plans"
import { z } from "zod"

const createSchema = z.object({
  plan: z.enum(["student", "starter", "growth", "professional", "business"]),
  billingCycle: z.enum(["monthly", "annual"]).default("monthly"),
})

// ─── POST /api/v1/billing/razorpay/create ──────────────────────────────────
// Creates a Razorpay subscription and returns the subscription_id + short_url
// (the checkout URL the dashboard's "Pay with Razorpay" button opens). The
// Razorpay JS SDK on the client opens the checkout modal using these values.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { plan, billingCycle } = parsed.data as { plan: PlanTier; billingCycle: BillingCycle }

  const planConfig = PLANS[plan]
  if (!planConfig) return errorResponse("Unknown plan", 400)
  if (planConfig.monthly === 0) {
    return errorResponse("Free plan — no payment required.", 400)
  }

  // Load the user record so we can pass email/phone to Razorpay for receipts
  const user = await db.user.findUnique({
    where: { id: ctx.user.id },
    select: { email: true, name: true },
  })
  const tenant = await db.tenant.findUnique({
    where: { id: ctx.tenant.id },
    select: { whatsappNumber: true, name: true },
  })

  const result = await createSubscription({
    tenantId: ctx.tenant.id,
    plan,
    billingCycle,
    customerEmail: user?.email,
    customerName: user?.name || tenant?.name || undefined,
    customerPhone: tenant?.whatsappNumber || undefined,
  })

  if (!result.success) {
    return json(
      {
        success: false,
        mode: result.mode,
        error: result.error,
        plan,
        billingCycle,
      },
      502,
    )
  }

  // Persist a pending subscription record so the dashboard knows a checkout
  // is in progress. The webhook will flip it to "active" once charged.
  await db.subscription.upsert({
    where: { tenantId: ctx.tenant.id },
    create: {
      tenantId: ctx.tenant.id,
      plan,
      status: "trialing",
      amount: result.amount || planConfig.monthly,
      currency: "INR",
      currentPeriodStart: new Date(),
    },
    update: {
      plan,
      amount: result.amount || planConfig.monthly,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "razorpay_subscription_created",
    properties: {
      plan,
      billingCycle,
      subscriptionId: result.subscriptionId,
      planId: result.planId,
      amount: result.amount,
      mode: result.mode,
    },
  })

  return json({
    success: true,
    mode: result.mode,
    subscriptionId: result.subscriptionId,
    planId: result.planId,
    shortUrl: result.shortUrl,
    status: result.status,
    amount: result.amount,
    currency: result.currency,
    plan,
    billingCycle,
    keyId: process.env.RAZORPAY_KEY_ID || "rzp_test_1DP5mmOtH4wabH",
    // Pre-populated checkout options for the client Razorpay SDK
    checkout: {
      name: tenant?.name || "MindStack AI",
      description: `${planConfig.name} — ${billingCycle === "annual" ? "Annual" : "Monthly"}`,
      subscription_id: result.subscriptionId,
      amount: Math.round((result.amount || 0) * 100), // paise
      currency: "INR",
      prefill: {
        name: user?.name || tenant?.name || "",
        email: user?.email || "",
        contact: tenant?.whatsappNumber || "",
      },
      notes: {
        tenantId: ctx.tenant.id,
        plan,
        billingCycle,
      },
    },
  })
}
