import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import {
  PLANS,
  AI_EMPLOYEE_TIERS,
  AI_EMPLOYEE_TIER_LIST,
  getAiEmployeeTier,
  isAiEmployeeTier,
  type AiEmployeeTier,
  type AiEmployeeTierId,
  type PlanTier,
} from "@/lib/plans"
import { z } from "zod"

// ─── GET /api/v1/billing/subscription ────────────────────────────────────────
// Returns the current subscription + plan config + recent invoices + both the
// legacy PLANS ladder AND the new AI_EMPLOYEE_TIERS ladder (so the billing tab
// can render both side by side).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const subscription = await db.subscription.findUnique({
    where: { tenantId: ctx.tenant.id },
    include: { invoices: { orderBy: { createdAt: "desc" }, take: 20 } },
  })
  if (!subscription) return errorResponse("No subscription found", 404)

  const plan = getPlanConfig(subscription.plan)
  const aiTier = getAiEmployeeTier(subscription.plan)
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId: ctx.tenant.id, isActive: true },
    orderBy: { roleId: "asc" },
    select: { roleId: true, roleName: true, monthlyFee: true, autonomyTier: true },
  })

  // Compute the role cost breakdown: roles included in tier (free) vs add-on roles.
  const includedRoles = aiTier ? new Set(aiTier.includedRoles) : new Set<string>()
  const rolesBreakdown = activeRoles.map((r) => ({
    roleId: r.roleId,
    roleName: r.roleName,
    monthlyFee: r.monthlyFee,
    autonomyTier: r.autonomyTier,
    includedInTier: includedRoles.has(r.roleId),
  }))
  const extraRolesCost = rolesBreakdown
    .filter((r) => !r.includedInTier)
    .reduce((sum, r) => sum + r.monthlyFee, 0)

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
      aiTierConfig: aiTier ?? null,
      isAiEmployeeTier: aiTier !== undefined,
    },
    usage: {
      queriesUsed: ctx.tenant.queryCountMonth,
      queryLimit: aiTier?.queryLimit ?? plan.queryLimit,
      usagePercent:
        (aiTier?.queryLimit ?? plan.queryLimit) > 0
          ? Math.round((ctx.tenant.queryCountMonth / (aiTier?.queryLimit ?? plan.queryLimit)) * 100)
          : 0,
    },
    activeRoles: rolesBreakdown,
    extraRolesCost,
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
    aiTiers: AI_EMPLOYEE_TIER_LIST,
  })
}

// ─── POST /api/v1/billing/subscription ──────────────────────────────────────
// Subscribe / upgrade / downgrade. Accepts either a legacy plan id
// (student|starter|growth|professional|business) or an AI Employee tier id
// (ai_chatbot|ai_assistant|ai_employee|ai_workforce).
//
// On AI Employee tier change:
//   - Auto-activates the roles included in the new tier (R1-R7 subset)
//   - Auto-deactivates roles NOT included in the new tier (unless the owner has
//     explicitly paid for them as add-ons — but in this MVP we drop them; the
//     owner can re-add them in the AI Employee tab if desired)
//   - Computes total monthly fee = tier price + extra role add-on fees
//   - Generates a GST-compliant invoice (HSN 998314, CGST/SGST @9% each)

const subscribeSchema = z.object({
  plan: z.enum([
    // Legacy plans
    "student", "starter", "growth", "professional", "business",
    // AI Employee tiers
    "ai_chatbot", "ai_assistant", "ai_employee", "ai_workforce",
  ]),
  billingCycle: z.enum(["monthly", "annual"]).default("monthly"),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = subscribeSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  const { plan: newTierId, billingCycle } = parsed.data

  // Resolve the price + config for the new tier/plan.
  const aiTier = getAiEmployeeTier(newTierId)
  let baseAmount: number
  let planName: string
  if (aiTier) {
    baseAmount = billingCycle === "annual" ? aiTier.annual : aiTier.monthly
    planName = aiTier.name
  } else {
    const planConfig = PLANS[newTierId as PlanTier]
    if (!planConfig) return errorResponse("Unknown plan", 422)
    baseAmount = billingCycle === "annual" ? planConfig.annual : planConfig.monthly
    planName = planConfig.name
  }

  // ─── Compute add-on role cost (only for AI Employee tiers) ──────────────
  // Roles that are NOT included in the new tier but the owner has explicitly
  // activated are billed at their monthlyFee as add-ons. Roles that ARE
  // included in the new tier are free.
  let extraRolesCost = 0
  const newIncludedRoles = aiTier ? new Set(aiTier.includedRoles) : new Set<string>()
  if (aiTier) {
    const activeRoles = await db.aiEmployeeRoleConfig.findMany({
      where: { tenantId: ctx.tenant.id, isActive: true },
      select: { roleId: true, monthlyFee: true },
    })
    extraRolesCost = activeRoles
      .filter((r) => !newIncludedRoles.has(r.roleId))
      .reduce((sum, r) => sum + r.monthlyFee, 0)
  }
  const totalAmount = baseAmount + extraRolesCost

  // ─── Update subscription (simulated Razorpay) ────────────────────────────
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
      plan: newTierId,
      status: "active",
      amount: totalAmount,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    },
  })

  // Update tenant plan tier
  await db.tenant.update({
    where: { id: ctx.tenant.id },
    data: { planTier: newTierId },
  })

  // ─── Auto-activate / deactivate roles for AI Employee tiers ────────────
  let roleChanges: {
    activated: string[]
    deactivated: string[]
  } = { activated: [], deactivated: [] }

  if (aiTier) {
    roleChanges = await syncRolesForTier(ctx.tenant.id, aiTier)
  }

  // ─── Generate GST-compliant invoice ─────────────────────────────────────
  // HSN 998314 (IT/ITeS — SaaS subscription). 18% GST split equally as
  // CGST @9% + SGST @9% (intra-state). The base amount is GST-inclusive in
  // our pricing model so we back-calculate the taxable value + tax components.
  const gstRate = 0.18
  const taxableValue = Math.round(totalAmount / (1 + gstRate))
  const totalGst = totalAmount - taxableValue
  const cgst = Math.round(totalGst / 2)
  const sgst = totalGst - cgst
  const invoiceNumber = `MS-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`

  await db.invoice.create({
    data: {
      tenantId: ctx.tenant.id,
      subscriptionId: subscription.id,
      amount: totalAmount,
      status: "paid",
      invoiceNumber,
      periodStart: now,
      periodEnd,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "subscription_upgraded",
      plan: newTierId,
      billingCycle,
      baseAmount,
      extraRolesCost,
      totalAmount,
      invoiceNumber,
      hsn: "998314",
      gstBreakdown: { taxableValue, cgst, sgst, totalGst },
      roleChanges,
    },
  }).catch(() => {})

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
      amount: totalAmount,
      gstBreakdown: {
        taxableValue,
        cgst,
        sgst,
        totalGst,
        total: totalAmount,
      },
      hsnCode: "998314",
      // Legacy alias kept for backwards compat with the existing billing tab
      base: taxableValue,
    },
    roleChanges,
    isAiEmployeeTier: aiTier !== undefined,
    message: aiTier
      ? `Plan upgraded to ${planName}. ${billingCycle === "annual" ? "Annual" : "Monthly"} billing active. ${roleChanges.activated.length} role(s) auto-activated, ${roleChanges.deactivated.length} role(s) auto-deactivated. GST invoice generated (HSN 998314).`
      : `Plan upgraded to ${planName}. ${billingCycle === "annual" ? "Annual" : "Monthly"} billing active. GST invoice generated (HSN 998314).`,
  })
}

// ─── syncRolesForTier(tenantId, tier) ────────────────────────────────────────
// Activates the roles included in the new tier and deactivates roles not
// included. Idempotent — if a role config row already exists with the right
// isActive state, leaves it untouched. Bootstrap missing rows so the AI
// Employee dashboard shows all 7 cards on next load.
//
// Returns { activated: [...roleIds], deactivated: [...roleIds] } so the
// billing route can log + surface the changes in the response.
async function syncRolesForTier(
  tenantId: string,
  tier: AiEmployeeTier,
): Promise<{ activated: string[]; deactivated: string[] }> {
  const included = new Set(tier.includedRoles)
  const allRoles = [
    "R1", "R2", "R3", "R4", "R5", "R6", "R7",
  ] as const

  // Look up canonical role metadata (name + monthlyFee) from AI_EMPLOYEE_TIERS
  // by importing ROLE_DEFINITIONS lazily (avoid circular import with ai-employee-roles).
  const { getRoleDefinition } = await import("@/lib/ai-employee-roles")

  // Bootstrap missing role config rows for all 7 roles.
  const existing = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId },
  })
  const existingByRole = new Map(existing.map((r) => [r.roleId, r]))
  const missing = allRoles.filter((r) => !existingByRole.has(r))
  if (missing.length > 0) {
    await db.aiEmployeeRoleConfig.createMany({
      data: missing.map((r) => {
        const def = getRoleDefinition(r)
        return {
          tenantId,
          roleId: r,
          roleName: def?.name ?? r,
          isActive: false,
          autonomyTier: def?.autonomyTier ?? 2,
          monthlyFee: def?.monthlyFee ?? 999,
        }
      }),
    })
  }

  // Now read fresh rows and update isActive to match tier inclusion.
  const freshRows = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId },
    orderBy: { roleId: "asc" },
  })

  const activated: string[] = []
  const deactivated: string[] = []

  for (const row of freshRows) {
    const shouldBeActive = included.has(row.roleId)
    if (row.isActive === shouldBeActive) continue

    // Sync the monthlyFee with the canonical definition so plan-tier changes
    // never leave a stale fee (in case the operator adjusted it manually).
    const def = getRoleDefinition(row.roleId)
    const canonicalFee = def?.monthlyFee ?? row.monthlyFee

    await db.aiEmployeeRoleConfig.update({
      where: { id: row.id },
      data: {
        isActive: shouldBeActive,
        roleName: def?.name ?? row.roleName,
        monthlyFee: canonicalFee,
      },
    })

    if (shouldBeActive) activated.push(row.roleId)
    else deactivated.push(row.roleId)
  }

  return { activated, deactivated }
}

// Re-export for type-checking only (kept here so unused imports above don't trip lint)
export const _aiEmployeeTiers = AI_EMPLOYEE_TIERS
export const _isAiEmployeeTier = isAiEmployeeTier
export type _AiEmployeeTierId = AiEmployeeTierId
