import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { PLANS, isAiEmployeeTier, getAiEmployeeTier, AI_EMPLOYEE_TIER_LIST } from "@/lib/plans"

// ─── Enterprise-Grade Session Persistence ────────────────────────────────────
//
// GET /api/v1/auth/me
//
// This route distinguishes three states:
//   1. Token VALID + DB UP    → 200 with full user/tenant/chatbot context
//   2. Token VALID + DB DOWN  → 503 "Service Unavailable (database reconnecting)"
//      The frontend keeps the user's session — they stay on the dashboard.
//      The api-client retries 503 for up to 70s (watchdog restart window).
//   3. Token INVALID/EXPIRED  → 401 "Not authenticated"
//      The frontend calls clearAuth() and redirects to login.
//
// CRITICAL: a DB transient failure (OOM restart, connection drop) MUST NEVER
// return 401. That would log the user out even though their JWT is valid for
// 7 days. The #1 cause of "logged in then immediately redirected to login"
// was the old code returning 401 when getAuthContext threw a DB error.

function jsonStatus(body: unknown, status: number) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

export async function GET(req: NextRequest) {
  try {
    // Env audit
    if (!process.env.DATABASE_URL) {
      console.error("[auth/me] Missing DATABASE_URL")
      return errorResponse("Server misconfiguration: Missing environment variables.", 500)
    }

    // ─── Auth context check ────────────────────────────────────────────────
    // getAuthContext now catches DB errors internally and returns a token-only
    // context (tenant.id === "__token_only__") instead of throwing. So this
    // outer try/catch should only fire for truly unexpected errors.
    let ctx
    try {
      ctx = await getAuthContext(req)
    } catch (authErr) {
      // This should never happen now (getAuthContext catches DB errors
      // internally), but if it does, return 503 not 401 — the token might
      // still be valid.
      console.error("[auth/me] getAuthContext threw (returning 503):", authErr)
      return jsonStatus(
        { error: "Service temporarily unavailable. Please wait a moment.", retry: true },
        503,
      )
    }

    // Token invalid/expired/revoked → 401 (real logout)
    if (!ctx) return errorResponse("Not authenticated", 401)

    // ─── DB-DOWN detection ──────────────────────────────────────────────────
    // getAuthContext returns a synthetic tenant with id="__token_only__" when
    // the DB is down. In that case, return 503 so the frontend keeps the
    // user's session and retries.
    if (ctx.tenant.id === "__token_only__") {
      console.warn("[auth/me] DB down — returning 503 (session preserved)")
      return jsonStatus(
        {
          user: {
            id: ctx.user.id,
            email: ctx.user.email,
            name: ctx.user.name,
            role: ctx.user.role,
            isActive: ctx.user.isActive,
            scope: ctx.user.scope,
          },
          tenant: ctx.tenant,
          needsBusinessSetup: false,
          chatbot: null,
          onboarding: null,
          subscription: null,
          plan: PLANS.growth,
          isAiEmployeeTier: false,
          aiTier: null,
          aiTiers: AI_EMPLOYEE_TIER_LIST,
          _status: "db-down",
          _retry: true,
        },
        503,
      )
    }

    // ─── DB UP — fetch enrichment data ──────────────────────────────────────
    let chatbot, onboarding, subscription, activeAiRoles: any[] = []
    try {
      ;[chatbot, onboarding, subscription, activeAiRoles] = await Promise.all([
        db.chatbot.findFirst({
          where: { tenantId: ctx.tenant.id },
          orderBy: { createdAt: "asc" },
        }),
        db.onboardingProgress.findUnique({ where: { tenantId: ctx.tenant.id } }),
        db.subscription.findUnique({ where: { tenantId: ctx.tenant.id } }),
        db.aiEmployeeRoleConfig.findMany({
          where: { tenantId: ctx.tenant.id, isActive: true },
          select: {
            roleId: true,
            roleName: true,
            isActive: true,
            autonomyTier: true,
            monthlyFee: true,
          },
          orderBy: { roleId: "asc" },
        }),
      ])
    } catch (dbErr: any) {
      // Enrichment queries failed — return 503 with the token-only context
      // (we have user + tenant from getAuthContext, just not chatbot/onboarding).
      console.error("[auth/me] Enrichment DB error (returning 503):", dbErr?.message || dbErr)
      return jsonStatus(
        {
          user: {
            id: ctx.user.id,
            email: ctx.user.email,
            name: ctx.user.name,
            role: ctx.user.role,
            isActive: ctx.user.isActive,
            scope: ctx.user.scope,
          },
          tenant: ctx.tenant,
          needsBusinessSetup: ctx.tenant.profileComplete === false,
          chatbot: null,
          onboarding: null,
          subscription: null,
          plan: PLANS.growth,
          isAiEmployeeTier: false,
          aiTier: null,
          aiTiers: AI_EMPLOYEE_TIER_LIST,
          _status: "db-down",
          _retry: true,
        },
        503,
      )
    }

    // ─── Full success — 200 with complete context ──────────────────────────
    const tierId = ctx.tenant.planTier
    const aiTier = isAiEmployeeTier(tierId) ? getAiEmployeeTier(tierId) : undefined
    const legacyPlan = PLANS[tierId as keyof typeof PLANS]
    const plan = aiTier
      ? {
          id: aiTier.id,
          name: aiTier.name,
          tagline: aiTier.tagline,
          monthly: aiTier.monthly,
          annual: aiTier.annual,
          queryLimit: aiTier.queryLimit,
          documentLimit: aiTier.documentLimit,
          channels: [],
          maxChatbots: aiTier.maxChatbots,
          features: aiTier.features,
        }
      : legacyPlan || PLANS.growth

    return json({
      user: {
        id: ctx.user.id,
        email: ctx.user.email,
        name: ctx.user.name,
        role: ctx.user.role,
        isActive: ctx.user.isActive,
        scope: ctx.user.scope,
      },
      tenant: ctx.tenant,
      needsBusinessSetup: ctx.tenant.profileComplete === false,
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
      plan,
      isAiEmployeeTier: !!aiTier,
      aiTier: aiTier
        ? {
            id: aiTier.id,
            name: aiTier.name,
            tagline: aiTier.tagline,
            monthly: aiTier.monthly,
            annual: aiTier.annual,
            includedRoles: aiTier.includedRoles,
            queryLimit: aiTier.queryLimit,
            documentLimit: aiTier.documentLimit,
            channelLimit: aiTier.channelLimit,
            maxChatbots: aiTier.maxChatbots,
            proactive: aiTier.proactive,
            apiAccess: aiTier.apiAccess,
            whiteLabel: aiTier.whiteLabel,
            dedicatedSupport: aiTier.dedicatedSupport,
            broadcastLimit: aiTier.broadcastLimit,
            contentGenLimit: aiTier.contentGenLimit,
            storageLimitMb: aiTier.storageLimitMb,
            features: aiTier.features,
            popular: aiTier.popular,
          }
        : null,
      aiTiers: AI_EMPLOYEE_TIER_LIST,
      activeAiRoles,
    })
  } catch (err: any) {
    // Absolute catch — any uncaught error returns 503 (not 401) so the
    // frontend keeps the user's session. Only a verified-invalid token
    // returns 401 (handled by `if (!ctx)` above).
    console.error("[auth/me] Uncaught error (returning 503):", err)
    return jsonStatus(
      { error: "Service temporarily unavailable. Please wait a moment.", retry: true },
      503,
    )
  }
}
