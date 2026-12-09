import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"
import {
  getRoleDefinitions,
  getRolesForIndustry,
  getAllRoleConfigs,
  getTotalMonthlyFee,
  updateRoleConfig,
  type RoleId,
  type AutonomyTier,
} from "@/lib/ai-employee-roles"

// ─── GET /api/v1/ops/ai-employee ──────────────────────────────────────────────
// Returns the 7 AI Employee roles with their per-tenant config + activity log.
// Uses the canonical role definitions from src/lib/ai-employee-roles.ts.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  // Bootstrap + fetch all per-tenant role configs (active + inactive)
  const configs = await getAllRoleConfigs(ctx.tenant.id)
  const configByRoleId = new Map(configs.map((c) => [c.roleId, c]))

  const definitions = getRoleDefinitions()
  const roles = definitions.map((def) => {
    const cfg = configByRoleId.get(def.id)
    return {
      roleId: def.id,
      roleName: def.name,
      description: def.description,
      capabilities: def.capabilities,
      industries: def.industries,
      monthlyFee: cfg?.monthlyFee ?? def.monthlyFee,
      isActive: cfg?.isActive ?? false,
      autonomyTier: cfg?.autonomyTier ?? def.autonomyTier,
      configId: cfg?.id ?? null,
    }
  })

  // Industry-specific recommendation
  const recommendedRoleIds = new Set(
    getRolesForIndustry(ctx.tenant.businessType).map((r) => r.id)
  )
  const rolesWithRecommendation = roles.map((r) => ({
    ...r,
    recommendedForIndustry: recommendedRoleIds.has(r.roleId),
  }))

  // Activity log: AI action proposals + insight reports + broadcasts sent today
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const [proposals, insights, broadcasts, reminders] = await Promise.all([
    db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: startOfDay } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, proposalType: true, title: true, status: true, createdAt: true, result: true },
    }),
    db.insightReport.findMany({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: startOfDay } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, reportType: true, period: true, createdAt: true },
    }),
    db.broadcast.findMany({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: startOfDay } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, name: true, status: true, sentCount: true, failedCount: true, recipientCount: true, createdAt: true },
    }),
    db.reminderDispatch.findMany({
      where: { tenantId: ctx.tenant.id, sentAt: { gte: startOfDay } },
      orderBy: { sentAt: "desc" },
      take: 10,
      select: { id: true, customerName: true, message: true, status: true, sentAt: true },
    }),
  ])

  const activity = [
    ...proposals.map((p) => ({
      at: p.createdAt,
      role: proposalToRole(p.proposalType),
      action: `${p.proposalType} — ${p.title}`,
      status: p.status,
      detail: p.result?.slice(0, 120) || "",
    })),
    ...insights.map((i) => ({
      at: i.createdAt,
      role: "R6",
      action: `Daily insight generated — period ${i.period}`,
      status: "executed",
      detail: "",
    })),
    ...broadcasts.map((b) => ({
      at: b.createdAt,
      role: "R5",
      action: `Broadcast ${b.name} (${b.status}) — ${b.sentCount}/${b.recipientCount} sent`,
      status: b.status,
      detail: "",
    })),
    ...reminders.map((r) => ({
      at: r.sentAt!,
      role: "R1",
      action: `Reminder sent to ${r.customerName || "customer"}: ${r.message?.slice(0, 80) || ""}`,
      status: r.status,
      detail: "",
    })),
  ].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 25)

  const activeCount = roles.filter((r) => r.isActive).length
  const totalMonthly = await getTotalMonthlyFee(ctx.tenant.id)

  return json({
    roles: rolesWithRecommendation,
    activity,
    summary: {
      totalRoles: roles.length,
      activeRoles: activeCount,
      totalMonthlyFee: totalMonthly,
      industry: ctx.tenant.businessType,
    },
  })
}

function proposalToRole(proposalType: string): string {
  switch (proposalType) {
    case "recommendation": return "R2"
    case "broadcast": return "R5"
    case "reminder": return "R1"
    case "insight": return "R6"
    case "reorder": return "R4"
    case "followup": return "R3"
    default: return "R7"
  }
}

// ─── POST /api/v1/ops/ai-employee ─────────────────────────────────────────────
// Toggle a role on/off, update autonomy tier, or change monthly fee.
const updateSchema = z.object({
  roleId: z.string().min(1),
  isActive: z.boolean().optional(),
  autonomyTier: z.number().int().min(0).max(3).optional(),
  monthlyFee: z.number().min(0).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  // Phase F1 gap-fix C8: only the owner can toggle AI Employee roles (changes subscription billing)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can activate or configure AI Employee roles", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { roleId, isActive, autonomyTier, monthlyFee } = parsed.data
  const cfg = await updateRoleConfig(
    ctx.tenant.id,
    roleId as RoleId,
    {
      isActive,
      autonomyTier: autonomyTier as AutonomyTier | undefined,
      monthlyFee,
    }
  )
  if (!cfg) return errorResponse("Unknown role ID", 404)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "ai_employee_role_updated",
      roleId,
      isActive,
      autonomyTier,
      monthlyFee,
    },
  }).catch(() => {})

  return json({ config: cfg })
}
