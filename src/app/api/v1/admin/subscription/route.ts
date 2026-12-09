import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getTrialInfo } from "@/lib/trial-service"
import { getAiEmployeeTier, AI_EMPLOYEE_TIER_LIST, PLANS, PLAN_LIST } from "@/lib/plans"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/admin/subscription
// Owner-only. Returns the tenant's subscription + trial state + the full
// plan/tier ladder (so the admin tab can render the upgrade CTA + the trial
// banner can render "X days left"). The trial banner uses `trial.daysLeft`
// directly.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can view subscription details", 403)
  }
  const sub = await db.subscription.findUnique({
    where: { tenantId: ctx.tenant.id },
    select: {
      id: true, plan: true, status: true, amount: true, currency: true,
      currentPeriodStart: true, currentPeriodEnd: true, trialEndsAt: true,
      createdAt: true,
    },
  })
  const trial = await getTrialInfo(ctx.tenant.id)
  const aiTier = getAiEmployeeTier(ctx.tenant.planTier)
  return json({
    subscription: sub
      ? {
          id: sub.id,
          plan: sub.plan,
          status: sub.status,
          amount: sub.amount,
          currency: sub.currency,
          currentPeriodStart: sub.currentPeriodStart.toISOString(),
          currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
          trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
          createdAt: sub.createdAt.toISOString(),
        }
      : null,
    trial,
    aiTierConfig: aiTier ?? null,
    isAiEmployeeTier: aiTier !== undefined,
    plans: PLAN_LIST,
    aiTiers: AI_EMPLOYEE_TIER_LIST,
  })
}
