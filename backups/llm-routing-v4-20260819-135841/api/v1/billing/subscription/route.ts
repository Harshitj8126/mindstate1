import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig } from "@/lib/api-helpers"
import { PLANS, type PlanTier } from "@/lib/plans"
import { z } from "zod"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const subscription = await db.subscription.findUnique({
    where: { tenantId: ctx.tenant.id },
    include: { invoices: { orderBy: { createdAt: "desc" }, take: 20 } },
  })
  if (!subscription) return errorResponse("No subscription found", 404)

  const plan = getPlanConfig(subscription.plan)

  return json({
    subscription: {
      id: subscription.id,
      plan: subscription.plan,
      status: subscription.status,
      amount: subscription.amount,
      currency: subscription.currency,
      currentPeriodStart: subscription.currentPeriodStart.toISOString(),
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() || null,
      planConfig: plan,
    },
    usage: {
      queriesUsed: ctx.tenant.queryCountMonth,
      queryLimit: plan.queryLimit,
      usagePercent: plan.queryLimit > 0 ? Math.round((ctx.tenant.queryCountMonth / plan.queryLimit) * 100) : 0,
    },
    invoices: subscription.invoices.map((inv) => ({
      id: inv.id,
      amount: inv.amount,
      status: inv.status,
      invoiceNumber: inv.invoiceNumber,
      periodStart: inv.periodStart.toISOString(),
      periodEnd: inv.periodEnd.toISOString(),
      createdAt: inv.createdAt.toISOString(),
    })),
    plans: Object.values(PLANS),
  })
}

const subscribeSchema = z.object({
  plan: z.enum(["student", "starter", "growth", "professional", "business"]),
  billingCycle: z.enum(["monthly", "annual"]).default("monthly"),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = subscribeSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  const { plan: planTier, billingCycle } = parsed.data

  const planConfig = PLANS[planTier as PlanTier]
  const amount = billingCycle === "annual" ? planConfig.annual : planConfig.monthly

  // Update subscription (simulated Razorpay — in production this creates a real subscription)
  const existing = await db.subscription.findUnique({ where: { tenantId: ctx.tenant.id } })
  const now = new Date()
  const periodEnd = new Date(now)
  if (existing?.status === "trialing") {
    periodEnd.setDate(now.getDate() + 30)
  } else if (billingCycle === "annual") {
    periodEnd.setFullYear(now.getFullYear() + 1)
  } else {
    periodEnd.setMonth(now.getMonth() + 1)
  }

  const subscription = await db.subscription.update({
    where: { tenantId: ctx.tenant.id },
    data: {
      plan: planTier,
      status: "active",
      amount,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    },
  })

  // Update tenant plan tier
  await db.tenant.update({
    where: { id: ctx.tenant.id },
    data: { planTier },
  })

  // Generate invoice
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

  return json({
    success: true,
    subscription: {
      plan: subscription.plan,
      status: subscription.status,
      amount: subscription.amount,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString(),
    },
    invoice: {
      invoiceNumber,
      amount,
      gstBreakdown: { base: Math.round(baseAmount), cgst: Math.round(gst / 2), sgst: Math.round(gst / 2), total: amount },
      hsnCode: "998314",
    },
    message: `Plan upgraded to ${planConfig.name}. ${billingCycle === "annual" ? "Annual" : "Monthly"} billing active. GST invoice generated.`,
  })
}
