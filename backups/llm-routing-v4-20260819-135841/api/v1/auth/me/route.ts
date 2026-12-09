import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { PLANS } from "@/lib/plans"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const [chatbot, onboarding, subscription] = await Promise.all([
    db.chatbot.findFirst({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "asc" },
    }),
    db.onboardingProgress.findUnique({ where: { tenantId: ctx.tenant.id } }),
    db.subscription.findUnique({ where: { tenantId: ctx.tenant.id } }),
  ])

  return json({
    user: ctx.user,
    tenant: ctx.tenant,
    chatbot: chatbot
      ? {
          id: chatbot.id,
          name: chatbot.name,
          avatarUrl: chatbot.avatarUrl,
          brandColor: chatbot.brandColor,
          tone: chatbot.tone,
          welcomeMsg: chatbot.welcomeMsg,
          fallbackMsg: chatbot.fallbackMsg,
          escalationMsg: chatbot.escalationMsg,
          language: chatbot.language,
          businessHoursStart: chatbot.businessHoursStart,
          businessHoursEnd: chatbot.businessHoursEnd,
          isActive: chatbot.isActive,
        }
      : null,
    onboarding: onboarding
      ? {
          step1Named: onboarding.step1Named,
          step2Uploaded: onboarding.step2Uploaded,
          step3Whatsapp: onboarding.step3Whatsapp,
          step4Widget: onboarding.step4Widget,
          step5Test: onboarding.step5Test,
          completedAt: onboarding.completedAt ? onboarding.completedAt.toISOString() : null,
        }
      : null,
    subscription: subscription
      ? {
          plan: subscription.plan,
          status: subscription.status,
          amount: subscription.amount,
          currentPeriodEnd: subscription.currentPeriodEnd ? subscription.currentPeriodEnd.toISOString() : null,
        }
      : null,
    plan: PLANS[(ctx.tenant.planTier as keyof typeof PLANS) || "growth"],
  })
}
